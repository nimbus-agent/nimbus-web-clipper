/** Running an agent lane and reading its state. */

import type {
  AgentRunRequest,
  AgentStateRequest,
  AgentStateResponse,
} from "../../shared/messages.ts";
import type { AgentError, AgentLane, LaneState, ScopeGap } from "../../shared/types.ts";
import { withLabel } from "../http-json.ts";
import type { AgentRunDeps, AgentStateDeps, InvokeResult } from "./agent-deps.ts";
import { agentParams } from "./agent-params.ts";
import { resolveForAgent, subjectFor } from "./lane-subject.ts";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * `busy` (429) is a normal, brief condition — upstream sizes `Retry-After` at one
 * second because a run slot frees when a run FINISHES, in seconds. So this backs
 * off by exactly that long and retries ONCE.
 *
 * A second `busy` within that window means genuine contention, not something a
 * longer wait would fix, and the lane's own re-run affordance covers it from
 * here — so THAT specific case reports `server_error` rather than backing off
 * again or surfacing `busy` (which is not a member of `AgentError`). Any OTHER
 * failure on the retry is the real answer and must be reported as itself:
 * collapsing e.g. a 403 to `server_error` would strip its `scopeGap` and tell
 * the user Nimbus is broken when they need to grant a scope.
 */
async function invokeWithRetry(
  deps: AgentRunDeps,
  origin: string,
  token: string,
  lane: AgentLane,
  params: unknown,
): Promise<InvokeResult> {
  const first = await deps.invokeAgent(origin, token, lane, params);
  if (first.ok || first.reason !== "busy") {
    return first;
  }
  await delay(first.retryAfterMs);
  const second = await deps.invokeAgent(origin, token, lane, params);
  if (second.ok) {
    return second;
  }
  return second.reason === "busy" ? { ok: false, reason: "server_error" } : second;
}

/** Build the response for a `failed` lane, attaching the scope gap only when
 *  one is present — never a fabricated one. */
function failedResponse(
  lane: AgentLane,
  reason: AgentError,
  scopeGap?: ScopeGap,
): AgentStateResponse {
  const state: LaneState =
    scopeGap === undefined ? { kind: "failed", reason } : { kind: "failed", reason, scopeGap };
  return { kind: "agent-state", lane, state };
}

/**
 * Expand a lane: resolve the page first (the item id keys the cache, the title
 * feeds `expert`), return any cached NON-`collapsed` state without invoking —
 * re-invoking a `running` or `done` lane would be a second agent run and, on a
 * gateway with an LLM configured, a second model call for one question — then
 * invoke and persist `{kind:"running", runId}`.
 */
export async function handleAgentRun(
  deps: AgentRunDeps,
  req: AgentRunRequest,
): Promise<AgentStateResponse> {
  const resolved = await resolveForAgent(deps, req);
  if (!resolved.ok) {
    return failedResponse(req.lane, resolved.reason, resolved.scopeGap);
  }

  const subject = subjectFor(resolved);
  const cached = await deps.getRun(subject, req.lane);
  // Only `running` and `done` short-circuit. A `failed` state is not an answer, and
  // `agent-run` only arrives from an explicit user action — expanding a lane or
  // pressing Re-run — so re-asking is what the user just asked for. It also self-heals:
  // the moment they grant the missing scope, the next expand succeeds instead of
  // replaying a stale 403 for the rest of the TTL.
  if (cached !== null && (cached.state.kind === "running" || cached.state.kind === "done")) {
    return { kind: "agent-state", lane: req.lane, state: cached.state };
  }

  // One extra loopback GET per lane expansion, and the whole price of never
  // withholding a working lane. Read fresh rather than cached with the pairing, for
  // the same reason `handleResolve` does: an upgraded gateway must be reflected
  // without re-pairing. A failed read is `unavailable`, never a throw — the lane
  // must still run. Only the `item` scope's `agentParams` branch ever consults the
  // version (`expert` on `pr`), so a `service`/`term`/`file`/`summoned`/`resource` lane pays nothing for it.
  const roster =
    resolved.scope === "item"
      ? await deps
          .readAgentRoster(resolved.origin, resolved.token)
          .catch(() => ({ unavailable: true as const }))
      : null;
  const rosterVersion = roster === null || "unavailable" in roster ? null : roster.version;

  const params = agentParams(req.lane, resolved, rosterVersion);
  const invoked = await invokeWithRetry(deps, resolved.origin, resolved.token, req.lane, params);
  if (!invoked.ok) {
    return failedResponse(req.lane, invoked.reason, withLabel(resolved.label, invoked.scopeGap));
  }
  const state = { kind: "running" as const, runId: invoked.runId };
  await deps.putRun({ subject, lane: req.lane, runId: invoked.runId, state });
  return { kind: "agent-state", lane: req.lane, state };
}

/** Poll a lane's current state. Read-only: never invokes, so it is safe to call
 *  on the panel's own ~1s repaint cadence without spending a run slot. */
export async function handleAgentState(
  deps: AgentStateDeps,
  req: AgentStateRequest,
): Promise<AgentStateResponse> {
  const resolved = await resolveForAgent(deps, req);
  if (!resolved.ok) {
    return failedResponse(req.lane, resolved.reason, resolved.scopeGap);
  }
  const cached = await deps.getRun(subjectFor(resolved), req.lane);
  return { kind: "agent-state", lane: req.lane, state: cached?.state ?? { kind: "collapsed" } };
}
