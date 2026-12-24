// What the panel and popup ask about a page: lookups, resolve, fetch and the agent lanes.
import {
  type AgentStateResponse,
  isAgentRunRequest,
  isAgentStateRequest,
  isClipLookupRequest,
  isFetchRequest,
  isRecogniseRequest,
  isRelatedRequest,
  isResolveRequest,
} from "../../shared/messages.ts";
import type { AgentLane } from "../../shared/types.ts";
import { getConnection, markStale } from "../connection-store.ts";
import { fetchItem, postRelated, resolveItem } from "../gateway-client.ts";
import {
  handleAgentRun,
  handleAgentState,
  handleClipLookup,
  handleFetch,
  handleRecognise,
  handleRelated,
  handleResolve,
} from "../handlers.ts";
import { getOrigins } from "../origin-store.ts";
import { agentRunDeps, agentStateDeps } from "./agent-polls.ts";
import { resolveDeps } from "./page-reads.ts";
import { answers, type RoutesFor } from "./routing.ts";

/** The answer to an `agent-run` or `agent-state` request whose handler rejected:
 *  that lane, failed with `server_error`. */
function failedLaneReply({ lane }: { readonly lane: AgentLane }): AgentStateResponse {
  return { kind: "agent-state", lane, state: { kind: "failed", reason: "server_error" } };
}

export const pageRoutes: RoutesFor<
  "clip-lookup" | "related" | "recognise" | "resolve" | "fetch" | "agent-run" | "agent-state"
> = {
  // Never-clip-twice. The handler folds every failure but a refused token into `none`;
  // the fallback only covers it throwing anyway, with `none`.
  "clip-lookup": answers(
    isClipLookupRequest,
    (message, sender) =>
      handleClipLookup(
        { getConnection, resolveItem, noteUnauthorized: markStale },
        message,
        sender,
      ),
    () => ({ kind: "clip-lookup", state: "none" }),
  ),
  related: answers(
    isRelatedRequest,
    (message) => handleRelated({ getConnection, postRelated }, message),
    () => ({ kind: "related", ok: false, reason: "server_error" }),
  ),
  recognise: answers(
    isRecogniseRequest,
    (message) => handleRecognise({ getOrigins }, message),
    // The recogniser itself cannot throw, so this is the storage read failing.
    // Report THAT — never a fabricated `{ok:false}` recognition, which the
    // watcher could not tell apart from a genuinely unrecognised page and would
    // render as "you navigated away" on a page the user never left.
    () => ({ kind: "recognition", ok: false, reason: "server_error" }),
  ),
  resolve: answers(
    isResolveRequest,
    (message) => handleResolve(resolveDeps, message),
    () => ({
      kind: "resolve",
      ok: false,
      recognition: { ok: false, reason: "unknown-host" },
      reason: "server_error",
    }),
  ),
  fetch: answers(
    isFetchRequest,
    (message) => handleFetch({ getConnection, getOrigins, fetchItem }, message),
    () => ({
      kind: "fetch",
      ok: false,
      recognition: { ok: false, reason: "unknown-host" },
      reason: "server_error",
    }),
  ),
  "agent-run": answers(
    isAgentRunRequest,
    (message) => handleAgentRun(agentRunDeps, message),
    failedLaneReply,
  ),
  "agent-state": answers(
    isAgentStateRequest,
    (message) => handleAgentState(agentStateDeps, message),
    failedLaneReply,
  ),
};
