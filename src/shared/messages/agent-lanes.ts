/** Running an agent lane and reading its state. */

import {
  gapNotesFrom,
  itemUrlMapFrom,
  laneFindingsFrom,
  synthesisFrom,
} from "../findings-guards.ts";
import { isObject } from "../is-object.ts";
import { isNormalisedResourceRef } from "../resource-ref.ts";
import { isNormalisedTerm } from "../term.ts";
import { AGENT_ERRORS, type AgentError, type AgentLane, type LaneState } from "../types.ts";
import { isAgentLane, isScopeGap } from "./shared-guards.ts";

/**
 * What a lane is being asked about, beyond the page it was asked from. Shared by
 * both agent messages because the run and the poll must agree exactly: they key
 * the same cache entry, so a poll that omitted a field the run carried would look
 * up a different subject and report `collapsed` forever.
 *
 * Both fields arrive from a CONTENT SCRIPT and are therefore untrusted, which is
 * why each is narrowed below rather than merely typed here.
 */
interface LaneInput {
  /**
   * The candidate the user picked out of an ambiguous resolve (C2.5). Honoured
   * by the handler only after it confirms the id appears in the candidate set
   * that resolve itself produced — an id the gateway never offered is refused.
   */
  readonly itemId?: string;
  /**
   * The selected term for a `{input:"term"}` lane. Already normalised by
   * `normaliseTerm` (shared/term.ts) before it is sent; the guard re-checks that,
   * so an unnormalised or over-long term never reaches the handler.
   */
  readonly term?: string;
  /**
   * The selected resource id for a `{input:"resource"}` lane. Already normalised by
   * `normaliseResourceRef` (shared/resource-ref.ts); the guard re-checks it.
   */
  readonly resourceRef?: string;
}

/** Expand a lane: run its agent (or return the cached state if one already
 *  exists for this subject and lane — expanding a `done` lane must not re-invoke). */
export interface AgentRunRequest extends LaneInput {
  readonly kind: "agent-run";
  readonly lane: AgentLane;
  readonly pageUrl: string;
}

/** Poll a lane's current state. Read-only — never invokes. */
export interface AgentStateRequest extends LaneInput {
  readonly kind: "agent-state";
  readonly lane: AgentLane;
  readonly pageUrl: string;
}

/** Both `agent-run` and `agent-state` answer with the lane's current state —
 *  starting or polling converge on the same shape the panel repaints from. */
export interface AgentStateResponse {
  readonly kind: "agent-state";
  readonly lane: AgentLane;
  readonly state: LaneState;
}

/** Exported so `agent-run-store.ts`'s storage guard can reuse this instead of
 *  hand-rolling a second copy — the exact drift class (a predicate that claims
 *  `v is X` while checking fewer fields than X has) that already shipped once
 *  in this repo as `isResolvedItem`, and that `isLaneState` below was itself
 *  making with a bare `typeof v["reason"] === "string"` check before this. */
export function isAgentError(v: unknown): v is AgentError {
  return typeof v === "string" && (AGENT_ERRORS as readonly string[]).includes(v);
}

/**
 * The three optional lane inputs, narrowed identically for the run and the poll.
 *
 * `itemId` is checked for shape only — whether it names a real candidate is a
 * question about a resolve answer this module has never seen, so the handler
 * verifies it against the candidate set and refuses an id the gateway never
 * offered. An empty string is rejected here because it can only be a bug: it
 * would key a cache entry under nothing.
 *
 * `term` must arrive ALREADY normalised. The guard re-runs `normaliseTerm` and
 * demands the input equals its own normal form, so an over-long or whitespace-
 * ragged term is refused at the boundary rather than rewritten by it — a guard
 * that quietly repaired its input would be validating nothing. The panel does
 * the normalising, and renders the refusal copy itself, because it is the side
 * that still has the user in front of it.
 */
function hasValidLaneInput(v: Record<string, unknown>): boolean {
  const itemId = v["itemId"];
  const term = v["term"];
  const resourceRef = v["resourceRef"];
  return (
    (itemId === undefined || (typeof itemId === "string" && itemId !== "")) &&
    (term === undefined || isNormalisedTerm(term)) &&
    (resourceRef === undefined || isNormalisedResourceRef(resourceRef))
  );
}

export function isAgentRunRequest(v: unknown): v is AgentRunRequest {
  return (
    isObject(v) &&
    v["kind"] === "agent-run" &&
    isAgentLane(v["lane"]) &&
    typeof v["pageUrl"] === "string" &&
    hasValidLaneInput(v)
  );
}

export function isAgentStateRequest(v: unknown): v is AgentStateRequest {
  return (
    isObject(v) &&
    v["kind"] === "agent-state" &&
    isAgentLane(v["lane"]) &&
    typeof v["pageUrl"] === "string" &&
    hasValidLaneInput(v)
  );
}

/**
 * Every arm of a `LaneState`, with the `done` arm's rule supplied by the caller.
 *
 * A lane state is read back in two places — the SW→panel boundary below and the
 * run store (`agent-run-store.ts`), whose storage is external input too. Every
 * arm but `done` must be checked identically by both, so it is written once
 * here; a new `LaneState` kind is then one edit, not two that can disagree. The
 * `done` arm differs ON PURPOSE — the store's guard discards a whole run on
 * `false`, so it checks `brief` only — and each caller states its own rule at
 * the call.
 *
 * `failed`: a known reason, with the optional scope gap and detail each ABSENT
 * or well-formed. Any other `kind` is not a lane state at all.
 */
export function isLaneStateWith(
  v: unknown,
  isDone: (state: Record<string, unknown>) => boolean,
): v is LaneState {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "collapsed") {
    return true;
  }
  if (v["kind"] === "running") {
    return typeof v["runId"] === "string";
  }
  if (v["kind"] === "done") {
    return isDone(v);
  }
  return (
    v["kind"] === "failed" &&
    isAgentError(v["reason"]) &&
    (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"])) &&
    (v["detail"] === undefined || typeof v["detail"] === "string")
  );
}

/**
 * Guards the DOMAIN state crossing the SW→panel boundary — not the wire shape.
 * The wire's `status`/`runId`/`failureReason` vocabulary is parsed in
 * gateway-client.ts and never reaches here (mirrors isResolveOutcome/isLedgerOutcome
 * above).
 */
function isLaneState(v: unknown, lane: AgentLane): v is LaneState {
  return isLaneStateWith(v, (done) => {
    if (typeof done["brief"] !== "string") {
      return false;
    }
    // Each optional field must be ABSENT or well-formed. Re-uses the same
    // predicates the SW narrowed with, rather than a second hand-rolled copy —
    // the predicate-vs-type drift class that already shipped once as
    // `isResolvedItem`. `lane` is in scope here because the envelope carries it.
    return (
      (done["gaps"] === undefined || gapNotesFrom(done["gaps"]) !== undefined) &&
      (done["synthesis"] === undefined || synthesisFrom(done["synthesis"]) !== undefined) &&
      (done["findings"] === undefined || laneFindingsFrom(lane, done["findings"]) !== undefined) &&
      (done["itemUrls"] === undefined || itemUrlMapFrom(done["itemUrls"]) !== undefined)
    );
  });
}

export function isAgentStateResponse(v: unknown): v is AgentStateResponse {
  return (
    isObject(v) &&
    v["kind"] === "agent-state" &&
    isAgentLane(v["lane"]) &&
    isLaneState(v["state"], v["lane"])
  );
}
