// src/shared/findings-guards.ts
// Runtime guards for the typed half of an agent answer.
//
// These are written HERE rather than imported from @nimbus-dev/sdk on purpose.
// The SDK's guards (`isWhyBrief` and friends, built by `createBriefGuard`) are
// DISPATCH-level: they check `kind`, `agentVersion`, that `gaps` is an array, two
// numbers, and one bare `Array.isArray(b.findings)`. No element is ever
// validated, so `isWhyBrief` asserts `WhyBrief` over `{ findings: [42, null] }`.
// Rendering from that is the "type narrow, runtime wide" bug this codebase keeps
// hitting: the guard licenses the renderer to trust fields nobody checked.
//
// So each guard validates exactly what its projection declares - every field
// the corresponding `<Lane>Findings` type carries, to the depth it carries it -
// and no further. That is wider than what the renderer reads: `isImpactFinding`
// validates `affectedItemId`, `isOwnershipOwner` validates `externalId`, and
// `isOwnershipCoverage` validates all ten of `OwnershipCoverage`'s counters,
// none of which any renderer touches, because the projection kept the field and
// a projection asserting a field no guard checked is this codebase's
// most-repeated bug ("type narrow, runtime wide"). The other half of the old
// rule still holds, though: an over-strict guard rejects briefs we could have
// rendered, so a projection has no business declaring a field the lane has no
// use for in the first place. The two halves fit together - the guard is only
// ever as strict as the projection makes it, and the projection is kept
// exactly as wide as the lane needs, no wider.

import { excellenceFindingsFrom } from "./excellence.ts";
import type {
  CatchupFindings,
  CatchupItem,
  CatchupSection,
  DecisionEvidence,
  DecisionsEntry,
  DecisionsFindings,
  Evidence,
  ExpertFinding,
  ExpertFindings,
  GapNote,
  GlossaryEntry,
  GlossaryFindings,
  GlossaryMatchedVia,
  GlossarySourceRef,
  HuddleFindings,
  HuddleItem,
  HuddleOmitted,
  ImpactFinding,
  ImpactFindings,
  ItemUrlMap,
  JanitorFindings,
  LaneFindings,
  OncallFindings,
  OncallLink,
  OncallNow,
  OncallShiftView,
  OwnershipCoverage,
  OwnershipFindings,
  OwnershipOwner,
  OwnershipTargetView,
  SynthesisDiscardReason,
  SynthesisProvenance,
  WhyChangeSubject,
  WhyFinding,
  WhyFindings,
  WhyItemSubject,
  WhySubject,
} from "./findings.ts";
import { isObject } from "./is-object.ts";
import type { AgentLane } from "./types.ts";

function isNullableString(v: unknown): v is string | null {
  return v === null || typeof v === "string";
}

function isNullableNumber(v: unknown): v is number | null {
  return v === null || typeof v === "number";
}

function isNullableBoolean(v: unknown): v is boolean | null {
  return v === null || typeof v === "boolean";
}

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

/**
 * Validate a stored `itemUrls` map — a plain object whose every value is a
 * string. This is a client-side field with no wire counterpart (Task 3's own
 * resolution over `/v1/items/resolve-ids`, never anything the gateway sends
 * as part of a brief), so unlike every other guard in this module it has
 * nothing upstream to mirror; storage is still external input, though, so it
 * still needs one.
 *
 * All-or-nothing, like `gapNotesFrom`: one malformed entry (a hand-edited
 * value, a partial write) drops the whole map rather than rendering some
 * links and silently dropping others.
 *
 * `isObject` accepts an array too (`typeof [] === "object"`), so a stored
 * `["a", "b"]` would otherwise pass `Object.values(...).every(isString)` and
 * get cast straight through as an `ItemUrlMap` — harmless in effect (a
 * numeric-string key looks up nothing a real item id would ever produce, so
 * every title just renders as plain text), but it is exactly this codebase's
 * recurring "type narrow, runtime wide" shape: the caller's object passed
 * through rather than rebuilt. Rejected explicitly, and the map is REBUILT
 * from validated entries rather than cast from `raw` — so the return value is
 * always a plain object this module made, never the input handed back.
 * Idempotent: re-running this over its own output must yield an equal map,
 * because `sanitiseState` (agent-run-store.ts) puts a stored map through this
 * same guard on every read, exactly like `findings`.
 */
export function itemUrlMapFrom(raw: unknown): ItemUrlMap | undefined {
  if (!isObject(raw) || Array.isArray(raw)) {
    return undefined;
  }
  const entries = Object.entries(raw);
  return entries.every(([, v]) => typeof v === "string")
    ? (Object.fromEntries(entries) as ItemUrlMap)
    : undefined;
}

const DISCARD_REASONS = [
  "timeout",
  "contract_violation",
  "egress_append_failed",
  "provider_error",
  "empty_result",
] as const;

const NOT_ATTEMPTED_REASONS = [
  "disabled",
  "no_eligible_provider",
  "reserved_extraction_failed",
] as const;

/**
 * The `{ attempted: false }` arm — synthesis was never attempted, and `reason`
 * says why not. One of `NOT_ATTEMPTED_REASONS`, or the whole object is
 * rejected rather than accepted with a reason the renderer cannot label.
 */
function notAttemptedSynthesis(raw: Record<string, unknown>): SynthesisProvenance | undefined {
  return typeof raw["reason"] === "string" &&
    (NOT_ATTEMPTED_REASONS as readonly string[]).includes(raw["reason"])
    ? { attempted: false, reason: raw["reason"] as (typeof NOT_ATTEMPTED_REASONS)[number] }
    : undefined;
}

/**
 * The `{ attempted: true, used: true }` arm. `remote` is the local/remote bit
 * and is REQUIRED on this arm. A brief that says a model wrote it but will not
 * say where is not one we render a provenance claim from.
 */
function usedSynthesis(raw: Record<string, unknown>): SynthesisProvenance | undefined {
  return typeof raw["model"] === "string" && typeof raw["remote"] === "boolean"
    ? { attempted: true, used: true, model: raw["model"], remote: raw["remote"] }
    : undefined;
}

/**
 * The `{ attempted: true, used: false }` arm — synthesis ran but was
 * discarded. `violations` is accepted only as an array of strings; absent
 * optional keys (`violations`, `detail`) stay ABSENT via the spread-omit
 * idiom below rather than becoming explicit `undefined` values.
 */
function discardedSynthesis(raw: Record<string, unknown>): SynthesisProvenance | undefined {
  if (
    typeof raw["reason"] !== "string" ||
    !(DISCARD_REASONS as readonly string[]).includes(raw["reason"])
  ) {
    return undefined;
  }
  const violations = raw["violations"];
  if (
    violations !== undefined &&
    !(Array.isArray(violations) && violations.every((v) => typeof v === "string"))
  ) {
    return undefined;
  }
  if (raw["detail"] !== undefined && typeof raw["detail"] !== "string") {
    return undefined;
  }
  return {
    attempted: true,
    used: false,
    reason: raw["reason"] as SynthesisDiscardReason,
    ...(violations === undefined ? {} : { violations: violations as string[] }),
    ...(raw["detail"] === undefined ? {} : { detail: raw["detail"] as string }),
  };
}

export function synthesisFrom(raw: unknown): SynthesisProvenance | undefined {
  if (!isObject(raw)) {
    return undefined;
  }
  if (raw["attempted"] === false) {
    return notAttemptedSynthesis(raw);
  }
  if (raw["attempted"] !== true) {
    return undefined;
  }
  if (raw["used"] === true) {
    return usedSynthesis(raw);
  }
  if (raw["used"] !== false) {
    return undefined;
  }
  return discardedSynthesis(raw);
}

const WHY_LANES = [
  "authorship",
  "pull_request",
  "ticket",
  "discussion",
  "driver",
  "downstream",
] as const;

function isWhyFinding(v: unknown): v is WhyFinding {
  return (
    isObject(v) &&
    typeof v["lane"] === "string" &&
    (WHY_LANES as readonly string[]).includes(v["lane"]) &&
    typeof v["title"] === "string" &&
    typeof v["detail"] === "string" &&
    isNullableString(v["url"]) &&
    // Epoch ms. Every timestamp on this wire is a number - the gateway and the
    // SDK both type it so. A date STRING is a malformed value, not an
    // alternative encoding, and must not be parsed into acceptance.
    isNullableNumber(v["occurredAt"]) &&
    isNullableString(v["entityId"])
  );
}

function isWhySubject(v: unknown): v is WhySubject {
  return (
    isObject(v) &&
    typeof v["repoRoot"] === "string" &&
    typeof v["filePath"] === "string" &&
    isNullableNumber(v["lineNo"]) &&
    isNullableString(v["symbol"])
  );
}

function isWhyChangeSubject(v: unknown): v is WhyChangeSubject {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["entityId"] === "string" &&
    typeof v["repo"] === "string" &&
    isNullableNumber(v["number"]) &&
    // NON-NULLABLE here, unlike WhyItemSubject.url. One null-check cannot span
    // the two arms; the types genuinely differ.
    typeof v["url"] === "string" &&
    typeof v["title"] === "string" &&
    isNullableNumber(v["modifiedAt"])
  );
}

function isWhyItemSubject(v: unknown): v is WhyItemSubject {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["entityId"] === "string" &&
    isNullableNumber(v["number"]) &&
    isNullableString(v["url"]) &&
    typeof v["title"] === "string" &&
    isNullableNumber(v["modifiedAt"]) &&
    typeof v["service"] === "string" &&
    typeof v["type"] === "string"
  );
}

/** `absent | null` both normalise to null: the renderer asks "is there one?". */
function optionalSubject<T>(v: unknown, is: (x: unknown) => x is T): T | null | undefined {
  if (v === undefined || v === null) {
    return null;
  }
  return is(v) ? v : undefined;
}

function whyFindingsFrom(raw: Record<string, unknown>): WhyFindings | undefined {
  if (!Array.isArray(raw["findings"]) || !raw["findings"].every(isWhyFinding)) {
    return undefined;
  }
  const subject = optionalSubject(raw["subject"], isWhySubject);
  const changeSubject = optionalSubject(raw["changeSubject"], isWhyChangeSubject);
  const itemSubject = optionalSubject(raw["itemSubject"], isWhyItemSubject);
  if (subject === undefined || changeSubject === undefined || itemSubject === undefined) {
    return undefined;
  }
  return {
    kind: "why",
    findings: raw["findings"] as readonly WhyFinding[],
    subject,
    changeSubject,
    itemSubject,
  };
}

const GLOSSARY_MATCHED_VIA = ["exact", "synonym"] as const;
const GLOSSARY_DEFINITION_SOURCES = ["llm", "snippet", "manual"] as const;

function isStringArray(v: unknown): v is readonly string[] {
  return Array.isArray(v) && v.every((s) => typeof s === "string");
}

function isGlossarySourceRef(v: unknown): v is GlossarySourceRef {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["title"] === "string" &&
    isNullableString(v["url"]) &&
    typeof v["service"] === "string" &&
    typeof v["modifiedAt"] === "number"
  );
}

function isGlossaryEntry(v: unknown): v is GlossaryEntry {
  return (
    isObject(v) &&
    typeof v["term"] === "string" &&
    isNullableString(v["definition"]) &&
    (v["definitionSource"] === null ||
      (typeof v["definitionSource"] === "string" &&
        (GLOSSARY_DEFINITION_SOURCES as readonly string[]).includes(v["definitionSource"]))) &&
    typeof v["docFreq"] === "number" &&
    typeof v["score"] === "number" &&
    typeof v["serviceSpread"] === "number" &&
    typeof v["firstSeenAt"] === "number" &&
    typeof v["lastSeenAt"] === "number" &&
    Array.isArray(v["topSources"]) &&
    v["topSources"].every(isGlossarySourceRef) &&
    isStringArray(v["synonyms"]) &&
    isStringArray(v["nearMisses"])
  );
}

export function glossaryFindingsFrom(raw: Record<string, unknown>): GlossaryFindings | undefined {
  // `mode` is deliberately NOT gated on — the renderer never reads it (it
  // branches on `entries.length` instead), so it is not projected either. See
  // `GlossaryFindings`'s own comment.
  const matchedVia = raw["matchedVia"];
  if (
    matchedVia !== null &&
    !(
      typeof matchedVia === "string" &&
      (GLOSSARY_MATCHED_VIA as readonly string[]).includes(matchedVia)
    )
  ) {
    return undefined;
  }
  if (!Array.isArray(raw["entries"]) || !raw["entries"].every(isGlossaryEntry)) {
    return undefined;
  }
  if (!isStringArray(raw["suggestions"])) {
    return undefined;
  }
  return {
    kind: "glossary",
    matchedVia: matchedVia as GlossaryMatchedVia,
    entries: raw["entries"] as readonly GlossaryEntry[],
    suggestions: raw["suggestions"],
  };
}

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

const EVIDENCE_TYPES = [
  "pr_authored",
  "pr_reviewed",
  "issue_opened",
  "issue_resolved",
  "incident_resolved",
  "commit_authored",
  "chat_mention",
  "chat_post",
] as const;

const CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;

function isEvidence(v: unknown): v is Evidence {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["type"] === "string" &&
    (EVIDENCE_TYPES as readonly string[]).includes(v["type"]) &&
    typeof v["serviceId"] === "string" &&
    typeof v["title"] === "string" &&
    typeof v["modifiedAt"] === "number" &&
    typeof v["weight"] === "number"
  );
}

function isExpertFinding(v: unknown): v is ExpertFinding {
  return (
    isObject(v) &&
    typeof v["personId"] === "string" &&
    typeof v["displayName"] === "string" &&
    Array.isArray(v["evidence"]) &&
    v["evidence"].every(isEvidence) &&
    typeof v["score"] === "number" &&
    typeof v["confidence"] === "string" &&
    (CONFIDENCE_LEVELS as readonly string[]).includes(v["confidence"])
  );
}

export function expertFindingsFrom(raw: Record<string, unknown>): ExpertFindings | undefined {
  if (!Array.isArray(raw["ranked"]) || !raw["ranked"].every(isExpertFinding)) {
    return undefined;
  }
  return {
    kind: "expert",
    ranked: raw["ranked"] as readonly ExpertFinding[],
  };
}

const IMPACT_CATEGORIES = [
  "service",
  "pipeline",
  "dashboard",
  "oncall_rotation",
  "downstream_repo",
] as const;

/**
 * `affectedItemId` is validated because it is a field the wire sends and the
 * projection keeps (see `ImpactFindings`'s comment on why) — not because the
 * renderer reads it. It is a `graph_entity.id`, not an item id.
 */
function isImpactFinding(v: unknown): v is ImpactFinding {
  return (
    isObject(v) &&
    typeof v["category"] === "string" &&
    (IMPACT_CATEGORIES as readonly string[]).includes(v["category"]) &&
    typeof v["affectedItemId"] === "string" &&
    typeof v["affectedTitle"] === "string" &&
    typeof v["serviceId"] === "string" &&
    typeof v["hops"] === "number" &&
    typeof v["pathSummary"] === "string"
  );
}

export function impactFindingsFrom(raw: Record<string, unknown>): ImpactFindings | undefined {
  if (!isNullableString(raw["startEntityId"])) {
    return undefined;
  }
  if (!Array.isArray(raw["affected"]) || !raw["affected"].every(isImpactFinding)) {
    return undefined;
  }
  return {
    kind: "impact",
    startEntityId: raw["startEntityId"],
    affected: raw["affected"] as readonly ImpactFinding[],
  };
}

function isCatchupItem(v: unknown): v is CatchupItem {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["title"] === "string" &&
    typeof v["modifiedAt"] === "number" &&
    typeof v["relevanceScore"] === "number" &&
    isStringArray(v["relevanceReasons"])
  );
}

function isCatchupSection(v: unknown): v is CatchupSection {
  return (
    isObject(v) &&
    typeof v["serviceId"] === "string" &&
    typeof v["totalItemsInWindow"] === "number" &&
    Array.isArray(v["items"]) &&
    v["items"].every(isCatchupItem)
  );
}

function isCatchupInvolvement(v: unknown): v is CatchupFindings["involvement"] {
  return (
    isObject(v) &&
    isStringArray(v["ownedServices"]) &&
    isStringArray(v["activeRepos"]) &&
    isStringArray(v["incidentServices"]) &&
    isStringArray(v["collaboratorPersonIds"])
  );
}

/**
 * `selfPersonId` and `involvement` are kept — see `CatchupFindings`'s own
 * comment for why, unlike `query`, which is dropped like every other lane's
 * echo of its own request. `involvement` is copied through as the ONE object
 * `isCatchupInvolvement` validated, never rebuilt field-by-field: rebuilding it
 * is exactly the flattening that broke `decisionsFindingsFrom`'s idempotence.
 */
export function catchupFindingsFrom(raw: Record<string, unknown>): CatchupFindings | undefined {
  if (!isNullableString(raw["selfPersonId"])) {
    return undefined;
  }
  if (!isCatchupInvolvement(raw["involvement"])) {
    return undefined;
  }
  if (!Array.isArray(raw["sections"]) || !raw["sections"].every(isCatchupSection)) {
    return undefined;
  }
  return {
    kind: "catchup",
    selfPersonId: raw["selfPersonId"],
    involvement: raw["involvement"],
    sections: raw["sections"] as readonly CatchupSection[],
  };
}

const OWNERSHIP_TARGET_KINDS = ["source_file", "directory", "service"] as const;

/**
 * `externalId` is validated even though the renderer never displays it — same
 * reasoning as `isImpactFinding`'s `affectedItemId` above: it is a field the
 * wire sends and the projection keeps verbatim, so a malformed one is a
 * malformed owner, not a row this client renders with a hole in it.
 */
function isOwnershipOwner(v: unknown): v is OwnershipOwner {
  return (
    isObject(v) &&
    typeof v["externalId"] === "string" &&
    typeof v["label"] === "string" &&
    typeof v["share"] === "number" &&
    typeof v["resolved"] === "boolean"
  );
}

/**
 * `ownerCount`, `ownersAboveFloor` and `truncated` are `number | null` /
 * `boolean | null` on the wire, and `null` there means NOT RECORDED — never
 * zero, never "not truncated" (the SDK's own doc comment on
 * `OwnershipTargetView` says so). `isNullableNumber`/`isNullableBoolean`
 * accept and preserve `null` rather than coercing it, so that distinction
 * survives into the stored projection.
 */
function isOwnershipTargetView(v: unknown): v is OwnershipTargetView {
  return (
    isObject(v) &&
    typeof v["kind"] === "string" &&
    (OWNERSHIP_TARGET_KINDS as readonly string[]).includes(v["kind"]) &&
    typeof v["displayPath"] === "string" &&
    Array.isArray(v["owners"]) &&
    v["owners"].every(isOwnershipOwner) &&
    isNullableNumber(v["ownerCount"]) &&
    isNullableNumber(v["ownersAboveFloor"]) &&
    isNullableBoolean(v["truncated"])
  );
}

/**
 * Every one of the ten counters is required, unlike `decisionsFindingsFrom`'s
 * `stats.truncatedSources` (which pulls one field out and leaves the rest
 * unchecked): `OwnershipCoverage` is a single diagnostics object the gateway
 * always sends whole, so a counter missing means a malformed brief, not a
 * brief this client simply renders less of. Only `lastPassAt` is nullable —
 * it is `null` before the first ownership pass has run, which is a real,
 * reportable state ("no pass recorded"), not malformed input.
 */
function isOwnershipCoverage(v: unknown): v is OwnershipCoverage {
  return (
    isObject(v) &&
    isNullableNumber(v["lastPassAt"]) &&
    typeof v["lastDurationMs"] === "number" &&
    typeof v["rootsTotal"] === "number" &&
    typeof v["rootsCovered"] === "number" &&
    typeof v["rootsWithRemote"] === "number" &&
    typeof v["filesCovered"] === "number" &&
    typeof v["filesExcluded"] === "number" &&
    typeof v["servicesBound"] === "number" &&
    typeof v["ownersEmitted"] === "number" &&
    typeof v["entitiesReaped"] === "number"
  );
}

/**
 * `target` and `parentDirectory` both use `optionalSubject` (defined above
 * for `why`'s three subjects): `null` on the wire, or the key absent, both
 * normalise to `null` — an ordinary state ("summary mode, or a path that
 * resolved to no graph entity" per `OwnershipBrief`'s own doc comment), never
 * a rejection. Only a PRESENT-but-malformed value is rejected.
 */
export function ownershipFindingsFrom(raw: Record<string, unknown>): OwnershipFindings | undefined {
  const target = optionalSubject(raw["target"], isOwnershipTargetView);
  const parentDirectory = optionalSubject(raw["parentDirectory"], isOwnershipTargetView);
  if (target === undefined || parentDirectory === undefined) {
    return undefined;
  }
  if (!isOwnershipCoverage(raw["coverage"])) {
    return undefined;
  }
  return {
    kind: "ownership",
    target,
    parentDirectory,
    coverage: raw["coverage"],
  };
}

// The `oncall` guard is local: `@nimbus-dev/sdk` 2.3.0 carries no `OncallBrief`.
// Source of truth: Nimbus `packages/gateway/src/agents/_lib/oncall-types.ts`.
// It validates exactly the projection `OncallFindings` keeps (never `id`, `selection`,
// `truncatedCount`, ...) and rebuilds each object field by field, so it is idempotent
// over its own output - which `sanitiseState` relies on.
const ONCALL_NOW_STATUSES = ["ok", "none_on_call", "no_match", "no_data"] as const;
const ONCALL_SYNC_REASONS = ["no_sync_record", "never_synced"] as const;
const ONCALL_SHIFT_SOURCES = ["pagerduty", "jsm"] as const;

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function oncallShiftFrom(v: unknown): OncallShiftView | undefined {
  if (
    !isObject(v) ||
    typeof v["userName"] !== "string" ||
    !isNullableString(v["scheduleName"]) ||
    !isNullableString(v["policyName"]) ||
    !isNullableNumber(v["level"]) ||
    !isNullableNumber(v["endMs"]) ||
    typeof v["isMe"] !== "boolean" ||
    !isOneOf(ONCALL_SHIFT_SOURCES, v["source"])
  ) {
    return undefined;
  }
  return {
    userName: v["userName"],
    scheduleName: v["scheduleName"],
    policyName: v["policyName"],
    level: v["level"],
    endMs: v["endMs"],
    isMe: v["isMe"],
    source: v["source"],
  };
}

function oncallShiftsFrom(v: unknown): readonly OncallShiftView[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: OncallShiftView[] = [];
  for (const el of v) {
    const shift = oncallShiftFrom(el);
    if (shift === undefined) {
      return undefined;
    }
    out.push(shift);
  }
  return out;
}

function oncallSourcesFrom(v: unknown): OncallNow["sources"] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: { source: "pagerduty" | "jsm"; stale: boolean }[] = [];
  for (const el of v) {
    if (!isObject(el) || !isOneOf(ONCALL_SHIFT_SOURCES, el["source"])) {
      return undefined;
    }
    if (typeof el["stale"] !== "boolean") {
      return undefined;
    }
    out.push({ source: el["source"], stale: el["stale"] });
  }
  return out;
}

function oncallNowFrom(v: unknown): OncallNow | undefined {
  if (!isObject(v) || !isOneOf(ONCALL_NOW_STATUSES, v["status"]) || !isStringArray(v["gaps"])) {
    return undefined;
  }
  const shifts = oncallShiftsFrom(v["shifts"]);
  const next = oncallShiftsFrom(v["next"]);
  const sources = oncallSourcesFrom(v["sources"]);
  if (shifts === undefined || next === undefined || sources === undefined) {
    return undefined;
  }
  return { status: v["status"], shifts, next, sources, gaps: [...v["gaps"]] };
}

function oncallLinkFrom(v: unknown): OncallLink | undefined {
  if (!isObject(v) || typeof v["title"] !== "string" || !isNullableString(v["url"])) {
    return undefined;
  }
  return { title: v["title"], url: v["url"] };
}

function oncallLinksFrom(v: unknown): readonly OncallLink[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: OncallLink[] = [];
  for (const el of v) {
    const link = oncallLinkFrom(el);
    if (link === undefined) {
      return undefined;
    }
    out.push(link);
  }
  return out;
}

type OncallDeployment = NonNullable<OncallFindings["deployment"]>;
type OncallChange = NonNullable<OncallFindings["change"]>;
type OncallCiRun = NonNullable<OncallFindings["ciRun"]>;
type OncallPrior = OncallFindings["priorIncidents"][number];

/** `null` is a legitimate "no such lane"; `undefined` is a malformed one. */
function oncallDeploymentFrom(v: unknown): OncallDeployment | null | undefined {
  if (v === null) {
    return null;
  }
  const link = oncallLinkFrom(v);
  if (
    link === undefined ||
    !isObject(v) ||
    typeof v["environment"] !== "string" ||
    typeof v["startedAtMs"] !== "number" ||
    typeof v["conclusion"] !== "string"
  ) {
    return undefined;
  }
  return {
    ...link,
    environment: v["environment"],
    startedAtMs: v["startedAtMs"],
    conclusion: v["conclusion"],
  };
}

function oncallChangeFrom(v: unknown): OncallChange | null | undefined {
  if (v === null) {
    return null;
  }
  const link = oncallLinkFrom(v);
  if (
    link === undefined ||
    !isObject(v) ||
    !isNullableNumber(v["additions"]) ||
    !isNullableNumber(v["deletions"]) ||
    !isNullableNumber(v["changedFiles"])
  ) {
    return undefined;
  }
  return {
    ...link,
    additions: v["additions"],
    deletions: v["deletions"],
    changedFiles: v["changedFiles"],
  };
}

function oncallCiRunFrom(v: unknown): OncallCiRun | null | undefined {
  if (v === null) {
    return null;
  }
  const link = oncallLinkFrom(v);
  if (link === undefined || !isObject(v) || !isNullableString(v["conclusion"])) {
    return undefined;
  }
  return { ...link, conclusion: v["conclusion"] };
}

function oncallPriorFrom(v: unknown): OncallPrior | undefined {
  const link = oncallLinkFrom(v);
  if (
    link === undefined ||
    !isObject(v) ||
    typeof v["closed"] !== "boolean" ||
    !isNullableNumber(v["resolvedAtMs"]) ||
    !isNullableString(v["resolvedByEmail"])
  ) {
    return undefined;
  }
  return {
    ...link,
    closed: v["closed"],
    resolvedAtMs: v["resolvedAtMs"],
    resolvedByEmail: v["resolvedByEmail"],
  };
}

function oncallPriorsFrom(v: unknown): readonly OncallPrior[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: OncallPrior[] = [];
  for (const el of v) {
    const prior = oncallPriorFrom(el);
    if (prior === undefined) {
      return undefined;
    }
    out.push(prior);
  }
  return out;
}

/** `onCallNow` may be `null` (nothing to look up); a present-but-malformed one rejects. */
function optionalOncallNow(v: unknown): OncallNow | null | undefined {
  return v === null ? null : oncallNowFrom(v);
}

export function oncallFindingsFrom(raw: Record<string, unknown>): OncallFindings | undefined {
  const { incident, syncFreshness, binding, counts } = raw;
  if (
    !isObject(incident) ||
    !isNullableNumber(incident["openedAtMs"]) ||
    !isObject(syncFreshness) ||
    !isNullableNumber(syncFreshness["lastSyncMs"]) ||
    !(syncFreshness["reason"] === null || isOneOf(ONCALL_SYNC_REASONS, syncFreshness["reason"])) ||
    !isObject(binding) ||
    !isNullableString(binding["nimbusServiceId"]) ||
    !isNullableString(binding["pagerdutyServiceId"]) ||
    !isObject(counts) ||
    !isCount(counts["messages"]) ||
    !isCount(counts["priorIncidents"])
  ) {
    return undefined;
  }
  const onCallNow = optionalOncallNow(raw["onCallNow"]);
  const deployment = oncallDeploymentFrom(raw["deployment"]);
  const change = oncallChangeFrom(raw["change"]);
  const ciRun = oncallCiRunFrom(raw["ciRun"]);
  const messages = oncallLinksFrom(raw["messages"]);
  const priorIncidents = oncallPriorsFrom(raw["priorIncidents"]);
  if (
    onCallNow === undefined ||
    deployment === undefined ||
    change === undefined ||
    ciRun === undefined ||
    messages === undefined ||
    priorIncidents === undefined
  ) {
    return undefined;
  }
  return {
    kind: "oncall",
    incident: { openedAtMs: incident["openedAtMs"] },
    syncFreshness: { lastSyncMs: syncFreshness["lastSyncMs"], reason: syncFreshness["reason"] },
    onCallNow,
    binding: {
      nimbusServiceId: binding["nimbusServiceId"],
      pagerdutyServiceId: binding["pagerdutyServiceId"],
    },
    deployment,
    change,
    ciRun,
    messages,
    priorIncidents,
    counts: { messages: counts["messages"], priorIncidents: counts["priorIncidents"] },
  };
}

/**
 * One parser per lane, keyed by `AgentLane`.
 *
 * A `Record<AgentLane, ...>` rather than a switch, and that is the exhaustiveness
 * net: adding a lane to `AGENT_LANES` (types.ts) without adding it here fails to
 * compile, because the key set must be total. It carries no unreachable arm, so
 * it costs no permanently-uncovered line - the reason `renderFindings`
 * (panel-view.ts) has no `default` and no `satisfies never` either.
 *
 * A switch was tried first and does NOT work here. `renderFindings` gets
 * exhaustiveness free because its return type has no `undefined` arm; this
 * function's does, for the guard rejection below, so a missing case just falls
 * through. Routing through a `let result: LaneFindings | undefined` does not
 * rescue it - the variable is legally unassigned, definite-assignment analysis
 * never runs, and deleting the `ownership` arm was verified to compile clean.
 * A lane silently returning `undefined` drops it to the prose brief with nothing
 * said, which is precisely the failure this net exists to make impossible.
 */
const LANE_PARSERS: Record<AgentLane, (raw: Record<string, unknown>) => LaneFindings | undefined> =
  {
    why: whyFindingsFrom,
    glossary: glossaryFindingsFrom,
    decisions: decisionsFindingsFrom,
    expert: expertFindingsFrom,
    impact: impactFindingsFrom,
    catchup: catchupFindingsFrom,
    ownership: ownershipFindingsFrom,
    oncall: oncallFindingsFrom,
    huddle: huddleFindingsFrom,
    excellence: excellenceFindingsFrom,
    janitor: janitorFindingsFrom,
  };

// The `huddle` guard rebuilds every object field by field, so a contribution's
// `peerId` - and anything else the wire carries - never reaches the projection,
// and the output parses back to itself for `sanitiseState`. It also BOUNDS the
// answer (see `HuddleFindings`): repeats dropped, each group's newest
// `HUDDLE_GROUP_MAX` kept and the rest counted, snippets shortened. Every step is
// a no-op on its own output, which is what keeps the guard idempotent.

/** Items kept per group (pull requests, tickets, incidents) per teammate. */
export const HUDDLE_GROUP_MAX = 5;
/** A shortened snippet's length in characters, before its ellipsis. */
export const HUDDLE_SNIPPET_MAX = 140;

function shortSnippet(snippet: string): string {
  return snippet.length > HUDDLE_SNIPPET_MAX + 1
    ? `${snippet.slice(0, HUDDLE_SNIPPET_MAX)}…`
    : snippet;
}

/** Repeats out, newest first, at most `HUDDLE_GROUP_MAX` kept; returns what was dropped. */
function boundGroup(items: readonly HuddleItem[]): {
  readonly kept: readonly HuddleItem[];
  readonly dropped: number;
} {
  const seen = new Set<string>();
  const unique: HuddleItem[] = [];
  for (const it of items) {
    const key = JSON.stringify([it.title, it.service, it.modifiedAt]);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(it);
    }
  }
  unique.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return {
    kept: unique.slice(0, HUDDLE_GROUP_MAX),
    dropped: Math.max(0, unique.length - HUDDLE_GROUP_MAX),
  };
}

/** Absent on the wire (nothing omitted yet); present, and validated, on a projection. */
function huddleOmittedFrom(v: unknown): HuddleOmitted | undefined {
  if (v === undefined) {
    return { prs: 0, tickets: 0, incidents: 0 };
  }
  if (!isObject(v) || !isCount(v["prs"]) || !isCount(v["tickets"]) || !isCount(v["incidents"])) {
    return undefined;
  }
  return { prs: v["prs"], tickets: v["tickets"], incidents: v["incidents"] };
}

function huddleItemFrom(v: unknown): HuddleItem | undefined {
  if (
    !isObject(v) ||
    typeof v["title"] !== "string" ||
    typeof v["snippet"] !== "string" ||
    typeof v["service"] !== "string" ||
    typeof v["modifiedAt"] !== "number" ||
    !Number.isFinite(v["modifiedAt"])
  ) {
    return undefined;
  }
  return {
    title: v["title"],
    snippet: shortSnippet(v["snippet"]),
    service: v["service"],
    modifiedAt: v["modifiedAt"],
  };
}

function huddleItemsFrom(v: unknown): readonly HuddleItem[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: HuddleItem[] = [];
  for (const el of v) {
    const item = huddleItemFrom(el);
    if (item === undefined) {
      return undefined;
    }
    out.push(item);
  }
  return out;
}

type HuddleContributionView = HuddleFindings["contributions"][number];

function huddleContributionFrom(v: unknown): HuddleContributionView | undefined {
  if (!isObject(v) || !isNullableString(v["who"])) {
    return undefined;
  }
  const prs = huddleItemsFrom(v["prs"]);
  const tickets = huddleItemsFrom(v["tickets"]);
  const incidents = huddleItemsFrom(v["incidents"]);
  const omitted = huddleOmittedFrom(v["omitted"]);
  if (
    prs === undefined ||
    tickets === undefined ||
    incidents === undefined ||
    omitted === undefined
  ) {
    return undefined;
  }
  const p = boundGroup(prs);
  const t = boundGroup(tickets);
  const i = boundGroup(incidents);
  return {
    who: v["who"],
    prs: p.kept,
    tickets: t.kept,
    incidents: i.kept,
    omitted: {
      prs: omitted.prs + p.dropped,
      tickets: omitted.tickets + t.dropped,
      incidents: omitted.incidents + i.dropped,
    },
  };
}

export function huddleFindingsFrom(raw: Record<string, unknown>): HuddleFindings | undefined {
  const query = raw["query"];
  if (!isObject(query)) {
    return undefined;
  }
  const sinceMs = query["sinceMs"];
  if (typeof sinceMs !== "number" || !Number.isFinite(sinceMs) || sinceMs <= 0) {
    return undefined;
  }
  if (!Array.isArray(raw["contributions"])) {
    return undefined;
  }
  const contributions: HuddleContributionView[] = [];
  for (const el of raw["contributions"]) {
    const c = huddleContributionFrom(el);
    if (c === undefined) {
      return undefined;
    }
    contributions.push(c);
  }
  return { kind: "huddle", query: { sinceMs }, contributions };
}

// The `janitor` guard rebuilds every object, so a touch's `peerId`, the echoed
// `resourceRef` and `cleanupAction` never reach the projection; idempotent over
// its own output for `sanitiseState`.
type JanitorTouchView = JanitorFindings["peersTouched"][number];

function janitorTouchFrom(v: unknown): JanitorTouchView | undefined {
  if (!isObject(v) || !isNullableString(v["who"])) {
    return undefined;
  }
  const days = v["lastSeenDaysAgo"];
  if (days !== null && !isCount(days)) {
    return undefined;
  }
  return { who: v["who"], lastSeenDaysAgo: days };
}

export function janitorFindingsFrom(raw: Record<string, unknown>): JanitorFindings | undefined {
  const query = raw["query"];
  if (!isObject(query)) {
    return undefined;
  }
  const idleDays = query["idleDays"];
  if (!isCount(idleDays) || idleDays < 1) {
    return undefined;
  }
  const { idle, proposalSuppressed, peersClear } = raw;
  if (
    typeof idle !== "boolean" ||
    typeof proposalSuppressed !== "boolean" ||
    !isCount(peersClear) ||
    !Array.isArray(raw["peersTouched"])
  ) {
    return undefined;
  }
  const peersTouched: JanitorTouchView[] = [];
  for (const el of raw["peersTouched"]) {
    const touch = janitorTouchFrom(el);
    if (touch === undefined) {
      return undefined;
    }
    peersTouched.push(touch);
  }
  return {
    kind: "janitor",
    query: { idleDays },
    idle,
    proposalSuppressed,
    peersClear,
    peersTouched,
  };
}

/**
 * Narrow a raw `findings` payload against the lane that asked for it.
 *
 * `undefined` for a payload whose `kind` disagrees with the lane, and for
 * anything malformed once its own lane's guard runs over it. Either one means
 * the same thing to the caller: render the prose brief.
 */
export function laneFindingsFrom(lane: AgentLane, raw: unknown): LaneFindings | undefined {
  if (!isObject(raw) || raw["kind"] !== lane) {
    return undefined;
  }
  return LANE_PARSERS[lane](raw);
}
