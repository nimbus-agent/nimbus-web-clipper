/** Guards for the `decisions` lane's answer. */

import type { DecisionEvidence, DecisionsEntry, DecisionsFindings } from "../findings.ts";
import { isStringArray } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isNullableNumber, isNullableString } from "./values.ts";

const EVIDENCE_KINDS = ["source", "pr", "commit", "migration", "iac", "adr"] as const;
const EXTRACTION_SOURCES = ["llm", "snippet"] as const;

function isDecisionEvidence(v: unknown): v is DecisionEvidence {
  return (
    isObject(v) &&
    typeof v["kind"] === "string" &&
    (EVIDENCE_KINDS as readonly string[]).includes(v["kind"]) &&
    isNullableString(v["entityId"]) &&
    isNullableString(v["itemId"]) &&
    typeof v["label"] === "string" &&
    isNullableString(v["url"]) &&
    isNullableNumber(v["occurredAt"])
  );
}

function isDecisionsEntry(v: unknown): v is DecisionsEntry {
  return (
    isObject(v) &&
    typeof v["id"] === "string" &&
    typeof v["statement"] === "string" &&
    isNullableString(v["rationale"]) &&
    isStringArray(v["alternatives"]) &&
    typeof v["confidence"] === "number" &&
    typeof v["decidedAt"] === "number" &&
    typeof v["hasAdr"] === "boolean" &&
    (v["extractionSource"] === null ||
      (typeof v["extractionSource"] === "string" &&
        (EXTRACTION_SOURCES as readonly string[]).includes(v["extractionSource"]))) &&
    Array.isArray(v["evidence"]) &&
    v["evidence"].every(isDecisionEvidence)
  );
}

/**
 * The `decisions` truncation count, from either shape `decisionsFindingsFrom`
 * accepts: the wire's nested `stats.truncatedSources` when `stats` is present,
 * else this module's own flat projection. A `stats` that is present but not an
 * object yields nothing. Unchecked here — the caller tests the type.
 */
function truncatedSourcesOf(raw: Record<string, unknown>): unknown {
  const stats = raw["stats"];
  if (stats === undefined) {
    return raw["truncatedSources"];
  }
  return isObject(stats) ? stats["truncatedSources"] : undefined;
}

export function decisionsFindingsFrom(raw: Record<string, unknown>): DecisionsFindings | undefined {
  // NOTE: `agentVersion` is deliberately NOT checked against the literal 1.
  // `DecisionsBrief` types it as `number`, unlike every other brief, so
  // asserting 1 would reject valid briefs.
  if (!Array.isArray(raw["entries"]) || !raw["entries"].every(isDecisionsEntry)) {
    return undefined;
  }
  // Accept the wire shape (stats.truncatedSources) AND this module's own
  // projection (a flat truncatedSources): sanitiseState re-runs this guard over
  // the STORED projection on every read, so a guard that cannot parse its own
  // output silently destroys the findings it just produced.
  const truncated = truncatedSourcesOf(raw);
  if (typeof truncated !== "number") {
    return undefined;
  }
  return {
    kind: "decisions",
    entries: raw["entries"] as readonly DecisionsEntry[],
    truncatedSources: truncated,
  };
}
