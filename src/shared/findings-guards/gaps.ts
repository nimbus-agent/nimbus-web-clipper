/** The gap notes a brief carries, on every lane. */

import type { GapNote } from "../findings.ts";
import { isObject } from "../is-object.ts";

const GAP_CATEGORIES = [
  "missing_entity_type",
  "missing_relation_emit",
  "missing_connector",
  "missing_user_identity",
  "empty_index",
] as const;

function isGapNote(v: unknown): v is GapNote {
  return (
    isObject(v) &&
    typeof v["category"] === "string" &&
    (GAP_CATEGORIES as readonly string[]).includes(v["category"]) &&
    typeof v["detail"] === "string" &&
    (v["remediation"] === undefined || typeof v["remediation"] === "string")
  );
}

/**
 * Validate a `gaps` ARRAY — the field value, not the object holding it.
 *
 * Takes a field so it is symmetric with `synthesisFrom` and `laneFindingsFrom`:
 * every guard in this module validates one field, and `gapsOfBrief` below is the
 * only thing that knows `gaps` lives inside a brief. Two single-purpose
 * functions rather than one that accepts either shape — a guard that takes both
 * cannot tell a caller passing the right thing from one passing the wrong thing.
 *
 * All-or-nothing per array: one malformed note discards the set rather than
 * rendering a partial list under a heading that implies completeness.
 */
export function gapNotesFrom(raw: unknown): readonly GapNote[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  return raw.every(isGapNote) ? (raw as readonly GapNote[]) : undefined;
}

/**
 * Read `gaps` off ANY agent brief, without knowing which agent answered.
 *
 * `gaps` sits on `AgentBriefBase`, so every agent's brief carries it — which is
 * what let C8.1 keep the design's promise of gaps on every lane while only `why`
 * had a findings arm. This is the wire-side reader; the stored side
 * already holds the array and calls `gapNotesFrom` directly.
 */
export function gapsOfBrief(brief: unknown): readonly GapNote[] | undefined {
  return isObject(brief) ? gapNotesFrom(brief["gaps"]) : undefined;
}
