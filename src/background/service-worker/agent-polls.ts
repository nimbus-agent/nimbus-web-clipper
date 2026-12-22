/** Agent lane runs: their deps, the in-worker poll loop, and the alarm that resumes it after eviction. */

import { clearAlarm, ensureAlarm } from "../../browser/alarms.ts";
import type { ItemUrlMap, LaneFindings } from "../../shared/findings.ts";
import { gapsOfBrief, laneFindingsFrom, synthesisFrom } from "../../shared/findings-guards.ts";
import type { AgentError, AgentLane, LaneState } from "../../shared/types.ts";
import {
  AGENT_RUN_CACHE_TTL_MS,
  type RunSubject,
  type StoredRun,
  getRun as storeGetRun,
  listRunning as storeListRunning,
  putItemUrls as storePutItemUrls,
  putRun as storePutRun,
} from "../agent-run-store.ts";
import { getConnection } from "../connection-store.ts";
import { getAgentRun, invokeAgent, resolveItem, resolveItemIds } from "../gateway-client.ts";
import { type RawScopeGap, withLabel } from "../http-json.ts";
import { itemIdsOf, resolveItemUrls } from "../item-urls.ts";
import { getOrigins } from "../origin-store.ts";
import { readAgentRoster } from "./page-reads.ts";
import { POLL_START_MS, pairingChangedSince, pairingGeneration } from "./polling.ts";

/**
 * The EVICTION NET, not the poll cadence.
 *
 * `chrome.alarms` has a ONE-MINUTE floor and agent runs finish in SECONDS, so an
 * alarm-driven poll would turn a two-second answer into a sixty-second wait. The
 * real cadence is the in-worker timer below, which runs while the worker is alive.
 * This alarm exists only so a run whose worker was evicted mid-flight is still
 * picked up and completed.
 */
export const AGENT_POLL_ALARM = "nimbus-agent-poll";
const POLL_MAX_MS = 2_000;

// The pure handlers work with a domain-shaped run (no `expiresAtMs`); this is the
// one place "now" is read and the TTL applied, mirroring how postClipPaced wraps
// postClip with the side effects handleClip itself stays free of.
const agentStoreDeps = {
  getRun: (subject: RunSubject, lane: AgentLane) => storeGetRun(subject, lane, Date.now()),
  // The read, the freshness check and the write all happen inside the
  // store's own single-writer lock — see `putItemUrls`'s doc comment for why
  // that (and not a `getRun` here followed by a `putRun`) is the point.
  putItemUrls: (subject: RunSubject, lane: AgentLane, runId: string, itemUrls: ItemUrlMap) =>
    storePutItemUrls(subject, lane, runId, itemUrls, Date.now()),
};

export const agentRunDeps = {
  getOrigins,
  getConnection,
  resolveItem,
  invokeAgent,
  readAgentRoster,
  ...agentStoreDeps,
  // Persisting a `running` state is also the ONE place a run starts being polled:
  // wrapping the seam here (rather than threading a "start polling" call through
  // handleAgentRun) keeps the pure handler free of the side effect, exactly as
  // postClipPaced wraps postClip above.
  putRun: async (run: Omit<StoredRun, "expiresAtMs">): Promise<void> => {
    const stored: StoredRun = { ...run, expiresAtMs: Date.now() + AGENT_RUN_CACHE_TTL_MS };
    await storePutRun(stored, Date.now());
    if (stored.state.kind === "running") {
      await ensureAlarm(AGENT_POLL_ALARM, 1).catch(() => undefined);
      startAgentPollLoop(stored);
    }
  },
};

export const agentStateDeps = { getOrigins, getConnection, resolveItem, ...agentStoreDeps };

// Runs currently being polled by an in-worker loop, keyed by runId. Lets the
// alarm's resume skip a run already being handled locally: unlike the eviction
// case the alarm exists for, Chrome fires a periodic alarm whether or not the
// worker was actually evicted, so without this guard every minute-tick would
// spawn a second, uncoordinated backoff loop for the same still-running run.
// A fresh worker start (real eviction, or this module reloading in tests) means
// an empty Set — exactly the case the alarm needs to be ABLE to resume into.
const activeAgentPolls = new Set<string>();

/**
 * The wire's `failed` status is a NORMAL terminal outcome — the transport
 * worked and the gateway is healthy, the agent itself just could not produce
 * an answer — so it maps to `agent_failed`, never `server_error` (that reason
 * is reserved for a genuinely failed CALL). `failureReason` is the gateway's
 * own free-text explanation of why, and is OPTIONAL on the wire (upstream
 * omits the key entirely rather than sending an empty one); carried through as
 * `detail` when it is present and non-blank, omitted (never `detail:
 * undefined`) otherwise. `scopeGap`, when present, needs the device label
 * attached — only the worker holds a `Connection` here — through the
 * same `withLabel` the handlers attach it with.
 */
function terminalLaneState(
  result:
    | {
        readonly ok: true;
        readonly status: "done";
        readonly brief: string;
        readonly findings?: unknown;
        readonly synthesis?: unknown;
      }
    | { readonly ok: true; readonly status: "failed"; readonly failureReason?: string }
    | { readonly ok: false; readonly reason: AgentError; readonly scopeGap?: RawScopeGap },
  label: string,
  lane: AgentLane,
): LaneState {
  if (result.ok) {
    if (result.status === "done") {
      // The one place `unknown` becomes typed. `gaps` and `synthesis` are read
      // without reference to the lane — both are universal — so they survive a
      // lane whose findings arm does not exist yet (none today; every lane has one).
      const gaps = gapsOfBrief(result.findings);
      const synthesis = synthesisFrom(result.synthesis);
      const findings = laneFindingsFrom(lane, result.findings);
      return {
        kind: "done",
        brief: result.brief,
        ...(gaps === undefined ? {} : { gaps }),
        ...(findings === undefined ? {} : { findings }),
        ...(synthesis === undefined ? {} : { synthesis }),
      };
    }
    return result.failureReason === undefined || result.failureReason.trim() === ""
      ? { kind: "failed", reason: "agent_failed" }
      : { kind: "failed", reason: "agent_failed", detail: result.failureReason };
  }
  const scopeGap = withLabel(label, result.scopeGap);
  return scopeGap === undefined
    ? { kind: "failed", reason: result.reason }
    : { kind: "failed", reason: result.reason, scopeGap };
}

/** The reason the loop is STILL GOING as of the last tick — i.e. what it would
 *  mean to give up right now. `"running"` covers both "never polled yet" and
 *  "the gateway keeps saying running": either way, hitting expiry with no
 *  failure ever observed means the run outlived its own TTL, and `stale` is
 *  the honest answer (re-issue is exactly what `stale` means). A transient
 *  `unreachable`/`server_error` carries forward as itself, so giving up at
 *  expiry reports the failure actually observed, not an invented one. */
type PollContinueReason = "running" | "unreachable" | "server_error";

/**
 * One poll attempt, right now (no delay). `running` and a transient
 * `unreachable`/`server_error` both reschedule via `scheduleAgentPoll` — the
 * run keeps its slot in `activeAgentPolls` while looping. Every other outcome
 * (`done`, the wire's `failed`, or any other `AgentError` — `unauthorized`,
 * `insufficient_scope`, `stale`, …) is terminal: it is written to the store and
 * the loop stops. A `stale` result is terminal like the rest and, per the
 * `AGENT_ERRORS` doc comment, must never trigger a fresh invoke on its own —
 * only an explicit `agent-run` (a lane expand or Re-run) may do that.
 *
 * BOTH give-up paths — expiry, and no connection to poll with — persist a
 * terminal state rather than returning silently. Silently leaving `running` in
 * the store is what C2.1's "never a silent empty lane" done-when exists to
 * rule out: `handleAgentState` would keep answering the CACHED `running` state
 * until the TTL lapsed, then fall back to `collapsed` — a spinner that quietly
 * becomes an empty lane, having told the user nothing.
 */
async function tickAgentPoll(
  run: StoredRun,
  delayMs: number,
  lastReason: PollContinueReason,
  generation: number,
): Promise<void> {
  // Checked BEFORE the expiry give-up below on purpose: that path also writes
  // (a terminal `stale`/`unreachable`/`server_error` state), and a poll whose
  // pairing has moved on must not write ANYTHING — see pairingGeneration's doc
  // comment.
  if (pairingChangedSince(generation)) {
    activeAgentPolls.delete(run.runId);
    return;
  }
  if (run.expiresAtMs <= Date.now()) {
    activeAgentPolls.delete(run.runId);
    await agentRunDeps.putRun({
      subject: run.subject,
      lane: run.lane,
      runId: run.runId,
      state: { kind: "failed", reason: lastReason === "running" ? "stale" : lastReason },
    });
    return;
  }
  const conn = await getConnection();
  // Re-checked after every await in this function, not only at entry: the
  // whole point is a pairing change that happens WHILE one of these is in
  // flight.
  if (pairingChangedSince(generation)) {
    activeAgentPolls.delete(run.runId);
    return;
  }
  if (conn === null) {
    // No connection to poll with: unlike a transient gateway failure, waiting
    // it out buys nothing — only the user re-pairing can fix this, and Re-run
    // (task 6's own handlers.ts change) is exactly what lets them retry once
    // they have.
    activeAgentPolls.delete(run.runId);
    await agentRunDeps.putRun({
      subject: run.subject,
      lane: run.lane,
      runId: run.runId,
      state: { kind: "failed", reason: "not_paired" },
    });
    return;
  }
  const result = await getAgentRun(conn.origin, conn.token, run.runId);
  if (pairingChangedSince(generation)) {
    activeAgentPolls.delete(run.runId);
    return;
  }
  if (result.ok && result.status === "running") {
    scheduleAgentPoll(run, Math.min(POLL_MAX_MS, delayMs * 1.5), "running", generation);
    return;
  }
  if (!result.ok && (result.reason === "unreachable" || result.reason === "server_error")) {
    scheduleAgentPoll(run, Math.min(POLL_MAX_MS, delayMs * 1.5), result.reason, generation);
    return;
  }
  activeAgentPolls.delete(run.runId);
  const state = terminalLaneState(result, conn.label, run.lane);
  await agentRunDeps.putRun({ subject: run.subject, lane: run.lane, runId: run.runId, state });
  // Fire-and-forget, deliberately NOT awaited: the reader is waiting on the
  // brief just stored above, not on a set of links, and a slow or hanging
  // `resolve-ids` call must never delay that answer landing — see this
  // phase's design spec §2 and the report this task's brief calls for. `why`,
  // `glossary`, `decisions`, `impact`, `ownership` and `oncall` all short-circuit inside
  // `resolveAndPersistItemUrls` via `itemIdsOf` returning `[]`, so this costs
  // nothing on any lane but `expert`/`catchup`.
  if (state.kind === "done" && state.findings !== undefined) {
    void resolveAndPersistItemUrls(run, state.findings, conn.origin, conn.token, generation).catch(
      () => undefined,
    );
  }
}

/**
 * The second half of a completed `expert`/`catchup` run: resolve its item ids
 * against `/v1/items/resolve-ids` and persist the map alongside the run — a
 * SECOND store write, after the terminal one `tickAgentPoll` already made
 * (design spec §2, §5). Never awaited by the caller; see that call site's own
 * comment for why.
 *
 * Every failure here — nothing to resolve, an older/un-scoped gateway, a
 * network error — ends in "write nothing", exactly as `resolveItemUrls`
 * itself promises: a lane rendering titles as plain text is this phase's
 * NORMAL state, not a degraded one.
 *
 * `pairingChangedSince` is re-checked before AND after the network call,
 * mirroring every other await in `tickAgentPoll` — a pairing change while
 * this is in flight must write nothing, or it would repopulate the store a
 * `clearRuns()` on unpair already emptied (see that counter's own doc
 * comment). Attaching the map itself goes through `putItemUrls`, which does
 * its own read-verify-write ATOMICALLY inside the store's single-writer lock
 * — not a `getRun` here followed by a `putRun` — because a Re-run (task 6)
 * can start a fresh invocation for the same subject+lane while this is in
 * flight, and a plain read out here would leave a gap a Re-run's write could
 * land in and be silently clobbered by. See `putItemUrls`'s own doc comment.
 */
async function resolveAndPersistItemUrls(
  run: StoredRun,
  findings: LaneFindings,
  origin: string,
  token: string,
  generation: number,
): Promise<void> {
  const ids = itemIdsOf(findings);
  if (ids.length === 0 || pairingChangedSince(generation)) {
    return;
  }
  const itemUrls = await resolveItemUrls({ origin, token, resolveItemIds }, ids);
  if (Object.keys(itemUrls).length === 0 || pairingChangedSince(generation)) {
    return;
  }
  await agentRunDeps.putItemUrls(run.subject, run.lane, run.runId, itemUrls);
}

/** Schedule the NEXT poll attempt after `delayMs`. Real `setTimeout`, not
 *  `chrome.alarms` — see `AGENT_POLL_ALARM`'s doc comment for why. `generation`
 *  is the pairing generation the run was started under, carried forward
 *  unchanged from tick to tick — see `pairingGeneration`'s doc comment. */
function scheduleAgentPoll(
  run: StoredRun,
  delayMs: number,
  lastReason: PollContinueReason,
  generation: number,
): void {
  setTimeout(() => {
    tickAgentPoll(run, delayMs, lastReason, generation).catch(() => {
      activeAgentPolls.delete(run.runId);
    });
  }, delayMs);
}

/** Start the in-worker loop for a freshly-persisted `running` run. Idempotent
 *  per runId via `activeAgentPolls` — see its own doc comment. Captures the
 *  CURRENT pairing generation: this run belongs to whichever pairing is live
 *  right now. */
function startAgentPollLoop(run: StoredRun): void {
  if (activeAgentPolls.has(run.runId)) {
    return;
  }
  activeAgentPolls.add(run.runId);
  scheduleAgentPoll(run, POLL_START_MS, "running", pairingGeneration);
}

/**
 * The alarm's job: pick up whatever `listRunning` says is still going — which,
 * after a real eviction, is EVERYTHING (the module-local `activeAgentPolls` was
 * wiped along with the rest of module state) — and poll each ONCE, immediately
 * (no artificial delay: we don't know how long the worker was gone). A run
 * already tracked in `activeAgentPolls` is skipped, not double-polled — see its
 * doc comment. Clears the alarm once nothing is left running, so a periodic
 * alarm does not wake the worker forever for no reason.
 */
export async function resumeAgentPolls(): Promise<void> {
  const running = await storeListRunning(Date.now());
  await Promise.all(
    running
      .filter((run) => !activeAgentPolls.has(run.runId))
      .map((run) => {
        activeAgentPolls.add(run.runId);
        // Captures the CURRENT pairing generation, same as startAgentPollLoop —
        // a resumed run is tracked against whichever pairing is live right now.
        return tickAgentPoll(run, POLL_START_MS, "running", pairingGeneration).catch(() => {
          activeAgentPolls.delete(run.runId);
        });
      }),
  );
  if ((await storeListRunning(Date.now())).length === 0) {
    await clearAlarm(AGENT_POLL_ALARM).catch(() => undefined);
  }
}
