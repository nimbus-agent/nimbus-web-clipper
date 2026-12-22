/** What both poll loops share: the first delay, and the pairing generation that retires a poll. */

import { clearRuns } from "../agent-run-store.ts";
import { clearBriefRuns } from "../brief-run-store.ts";

export const POLL_START_MS = 500;

/**
 * Bumped whenever the pairing changes (a successful pair, or unpair) — see
 * `clearRunsAndBumpGeneration` below, the one place this is incremented.
 *
 * Defends against a poll outliving the pairing it started under: `clearRuns()`
 * empties the store, but a `tickAgentPoll` already awaiting `getConnection` or
 * `getAgentRun` completes AFTER that clear and would otherwise `putRun` a brief
 * from the gateway the browser has just left, silently repopulating the store
 * `clearRuns` just emptied. A poll captures this counter when it starts and
 * re-checks it after every await; a mismatch means the pairing moved on under
 * it, so it drops the run from `activeAgentPolls` and writes nothing — not even
 * a terminal `failed` state, which would be exactly the same kind of write this
 * exists to stop.
 *
 * Deliberately a plain module-level integer, not a new abstraction — the
 * simplest thing that lets a poll tell "my pairing" from "the current one".
 */
let pairingGeneration = 0;

/** The value a poll captures when it starts. */
export function currentPairing(): number {
  return pairingGeneration;
}

/** True once `pairingGeneration` has moved on from the value a poll captured
 *  when it started — see that counter's own doc comment. */
export function pairingChangedSince(generation: number): boolean {
  return generation !== pairingGeneration;
}

/**
 * The ONE place `pairingGeneration` is bumped: both `handlePair` (on a
 * confirmed new token) and `handleUnpair` call `clearRuns` — never anywhere
 * else — so wrapping this single seam covers both without touching either
 * handler. Bumped BEFORE the (async) clear itself, so the counter moves the
 * moment the pairing changes rather than after `clearRuns`'s own storage write
 * settles.
 *
 * Bump the generation, then drop every cached answer from the gateway the
 * browser is leaving — agent lane briefs AND research-brief runs alike. A stored
 * report is one gateway's answer, and the next pairing may be a different one.
 *
 * The disclosure log is deliberately NOT cleared here: it records egress that
 * already happened, and a change of pairing does not make it un-happen. Only the
 * user's own "Clear this list" empties it.
 */
export async function clearRunsAndBumpGeneration(): Promise<void> {
  pairingGeneration += 1;
  await clearRuns();
  await clearBriefRuns().catch(() => undefined);
}
