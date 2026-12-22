/** Starting an agent run and reading it back. */

import { endpointUrl } from "../../shared/gateway.ts";
import { isObject } from "../../shared/is-object.ts";
import type { AgentError, AgentLane } from "../../shared/types.ts";
import { type RawScopeGap, readJson, scopedRouteFailure } from "../http-json.ts";
import { type FetchLike, getJsonAt, parseRetryAfterMs, postJsonAt } from "./transport.ts";

const AGENT_TIMEOUT_MS = 15_000;

/** `POST /v1/agents/{agent}` — invoke, returning a run id to poll. */
export async function invokeAgent(
  origin: string,
  token: string,
  agent: AgentLane,
  params: unknown,
  doFetch: FetchLike = fetch,
): Promise<
  | { ok: true; runId: string }
  | { ok: false; reason: AgentError; scopeGap?: RawScopeGap }
  | { ok: false; reason: "busy"; retryAfterMs: number }
> {
  let res: Response;
  try {
    res = await postJsonAt(
      doFetch,
      `${endpointUrl(origin, "agents")}/${encodeURIComponent(agent)}`,
      params,
      { authorization: `Bearer ${token}` },
      AGENT_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (res.status === 202) {
    const data = await readJson(res);
    return isObject(data) && typeof data["runId"] === "string"
      ? { ok: true, runId: data["runId"] }
      : { ok: false, reason: "server_error" };
  }
  if (res.status === 429) {
    return {
      ok: false,
      reason: "busy",
      retryAfterMs: parseRetryAfterMs(res.headers.get("retry-after")),
    };
  }
  return await scopedRouteFailure(res);
}

/** The terminal answer a 200 body can carry, or a `server_error` when it is malformed. */
type AgentRunBody =
  | { ok: true; status: "running" }
  | {
      ok: true;
      status: "done";
      brief: string;
      /**
       * The typed brief the markdown was flattened from, and why that markdown
       * looks the way it does. Both are carried as `unknown` deliberately: this
       * function is handed a poll response and does NOT know which agent
       * produced it, so narrowing happens where the lane is known
       * (`terminalLaneState`). Passing `unknown` further than that would be the
       * passthrough `types.ts` forbids - it stops here.
       */
      findings?: unknown;
      synthesis?: unknown;
    }
  | { ok: true; status: "failed"; failureReason?: string }
  | { ok: false; reason: AgentError };

/**
 * Interpret the body of a 200 from `GET /v1/agents/runs/{id}`.
 *
 * Split out of {@link getAgentRun} so that function stays under the
 * cognitive-complexity gate (Sonar `S3776`): every branch here is about the SHAPE of a
 * successful response, while its caller is about HTTP status. Behaviour is unchanged.
 */
function parseAgentRunBody(data: unknown): AgentRunBody {
  if (!isObject(data)) {
    return { ok: false, reason: "server_error" };
  }
  if (data["status"] === "running") {
    return { ok: true, status: "running" };
  }
  // A `done` run with no brief is malformed — rendering an empty lane would
  // violate the phase's "never a silent empty lane" rule.
  if (data["status"] === "done") {
    if (typeof data["brief"] !== "string") {
      return { ok: false, reason: "server_error" };
    }
    // Absent keys stay absent rather than becoming `undefined` values - the
    // store persists this object, and an explicit `findings: undefined` would
    // serialise differently from a missing key.
    return {
      ok: true,
      status: "done",
      brief: data["brief"],
      ...(data["findings"] === undefined ? {} : { findings: data["findings"] }),
      ...(data["synthesis"] === undefined ? {} : { synthesis: data["synthesis"] }),
    };
  }
  if (data["status"] === "failed") {
    if (data["failureReason"] === undefined) {
      return { ok: true, status: "failed" };
    }
    return typeof data["failureReason"] === "string"
      ? { ok: true, status: "failed", failureReason: data["failureReason"] }
      : { ok: false, reason: "server_error" };
  }
  // Unknown status: never treated as a terminal answer.
  return { ok: false, reason: "server_error" };
}

/**
 * `GET /v1/agents/runs/{id}` — poll a run. 404 (unknown) and 410 (expired) both
 * collapse to `stale`: upstream distinguishes unknown-or-lost-to-restart from
 * known-and-expired, but the client's answer to both is to re-issue, never to
 * keep waiting — see `AgentError`'s doc comment.
 */
export async function getAgentRun(
  origin: string,
  token: string,
  runId: string,
  doFetch: FetchLike = fetch,
): Promise<
  | { ok: true; status: "running" }
  | { ok: true; status: "done"; brief: string; findings?: unknown; synthesis?: unknown }
  // `failureReason` is OPTIONAL, not always present: upstream builds the body as
  // `...(run.error === null ? {} : { failureReason: run.error })`
  // (ipc/http-server.ts), so an absent one is a well-formed "the run failed, no
  // explanation given" — not a malformed response. Only a PRESENT-but-non-string
  // value is malformed (falls through to `server_error` below).
  | { ok: true; status: "failed"; failureReason?: string }
  | { ok: false; reason: AgentError; scopeGap?: RawScopeGap }
> {
  let res: Response;
  try {
    res = await getJsonAt(
      doFetch,
      `${endpointUrl(origin, "agentRuns")}/${encodeURIComponent(runId)}`,
      { authorization: `Bearer ${token}` },
      AGENT_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (res.status === 200) {
    return parseAgentRunBody(await readJson(res));
  }
  // Checked before the shared ladder, whose generic 404 arm would otherwise
  // report a lost run as `unsupported` — a gateway with no agents surface.
  if (res.status === 404 || res.status === 410) {
    return { ok: false, reason: "stale" };
  }
  return await scopedRouteFailure(res);
}
