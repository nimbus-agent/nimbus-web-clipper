/** Guards more than one message family uses. */

import { isObject } from "../is-object.ts";
import { AGENT_LANES, type AgentLane, type ScopeGap } from "../types.ts";

/** Exported so `agent-run-store.ts`'s storage guard can reuse this instead of
 *  hand-rolling a second copy — the exact drift class (a predicate that claims
 *  `v is X` while checking fewer fields than X has) that already shipped once
 *  in this repo as `isResolvedItem`. */
export function isScopeGap(v: unknown): v is ScopeGap {
  return (
    isObject(v) &&
    typeof v["label"] === "string" &&
    typeof v["required"] === "string" &&
    Array.isArray(v["granted"]) &&
    v["granted"].every((s) => typeof s === "string")
  );
}

export function isAgentLane(v: unknown): v is AgentLane {
  return typeof v === "string" && (AGENT_LANES as readonly string[]).includes(v);
}
