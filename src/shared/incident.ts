// src/shared/incident.ts
// The parts of the gateway's incident record (N8.2) the panel renders — the
// third hand-mirrored gateway type, after `oncall` (findings-guards.ts) and
// `pr_prereview` (prereview.ts). Source of truth, in the Nimbus monorepo:
// `packages/gateway/src/incident/incident-record-types.ts` (`IncidentRecordV1`,
// gateway-local) and `packages/gateway/src/ipc/http-server/incident-read.ts`
// (the `GET /v1/incidents` 200 envelope `{ id, version, status, assembledAtMs,
// record, markdown }`).
//
// Only what the panel renders is mirrored, under the gateway's own field names
// and types: the `chat`, `data`, `onCall`, `history` and `counts` lanes,
// `binding.via`, `freshness.onCallStale`, six trigger fields and the markdown
// are dropped. One deliberate widening: the gateway types `trigger.service` as
// its closed `TriggerService` union; here it is a `string`, so a gateway that
// adds a trigger source does not turn every record unreadable. `GapNote` comes
// type-only through `./findings.ts` (the single SDK import site).
//
// Both parsers REBUILD the view from validated fields and never hand their
// input back, and both run the same field validators: the HTTP one reads the
// envelope (and requires `record.schema === 1`), the message-boundary one reads
// a view already built.
import type { GapNote } from "./findings.ts";
import { gapNotesFrom } from "./findings-guards.ts";
import { isObject } from "./is-object.ts";

export type TriggerStatus = "open" | "closed" | "unknown";
export type TimeBasis = "provider" | "observed" | "none";

export type TimeValue = { readonly ms: number | null; readonly basis: TimeBasis };

/** The gateway's `TriggerBlock` minus `providerId`, `statusRaw`, `severityRaw`,
 *  `firstObservedMs`, `assigneeCount` and `slaStatus`. */
export type IncidentTrigger = {
  readonly itemId: string;
  /** Upstream `TriggerService` (`pagerduty`, `jira`, …), widened — see the header. */
  readonly service: string;
  readonly type: string;
  readonly title: string;
  readonly url: string | null;
  readonly status: TriggerStatus;
  /** The normalised severity label (Bigeye: null). */
  readonly severity: string | null;
  readonly opened: TimeValue;
  readonly closed: TimeValue;
};

/** The gateway's `BindingBlock` minus `via`. */
export type IncidentBinding = {
  readonly bound: boolean;
  readonly service: string | null;
  readonly unboundReason: "excluded" | "unknown" | "metadata_unreadable" | null;
};

export type DeploymentView = {
  readonly id: string;
  readonly title: string;
  readonly url: string | null;
  readonly provider: string;
  readonly environment: string;
  readonly sha: string;
  readonly ref: string;
  readonly startedAtMs: number;
  readonly finishedAtMs: number | null;
  readonly conclusion: string;
  readonly minutesBeforeOpen: number;
  readonly rule: "last_deployment_before_open";
};

export type PrView = {
  readonly id: string;
  readonly title: string;
  readonly url: string | null;
  readonly service: string;
  readonly mergedAtMs: number | null;
  readonly additions: number | null;
  readonly deletions: number | null;
  readonly changedFiles: number | null;
  readonly rule: "graph:deployed+merged_as" | "merge_commit_sha";
};

export type CiView = {
  readonly id: string;
  readonly title: string;
  readonly url: string | null;
  readonly service: string;
  readonly conclusion: string | null;
  readonly atMs: number;
  readonly rule: "graph:built_by" | "ci_run_external_id";
};

export type IncidentChangeLane = {
  /** Why the lane did not run, null when it ran. */
  readonly skipped: "unbound" | "no_open_time" | null;
  readonly deployment: DeploymentView | null;
  /** A `correlates_with` edge from the deployment to the trigger exists. */
  readonly graphCorrelated: boolean | null;
  readonly pr: PrView | null;
  readonly ci: CiView | null;
};

export type IncidentConcurrentView = {
  readonly recordId: string;
  readonly triggerItemId: string;
  readonly source: string;
  readonly severity: string | null;
  readonly service: string | null;
  readonly openedAtMs: number;
  readonly rule: "concurrent_30m";
};

export type IncidentConcurrentLane = {
  readonly skipped: "no_open_time" | null;
  readonly total: number;
  readonly records: readonly IncidentConcurrentView[];
};

export type IncidentPriorView = {
  readonly id: string;
  readonly service: string;
  readonly type: string;
  readonly title: string;
  readonly url: string | null;
  readonly openedAtMs: number | null;
  readonly status: TriggerStatus;
  readonly closedAtMs: number | null;
  readonly closedBasis: TimeBasis;
  /** How many remediation proposals Nimbus executed for that incident. */
  readonly actions: number;
  readonly rule: "same_service_prior";
};

export type IncidentPriorLane = {
  readonly skipped: "unbound" | "no_open_time" | null;
  readonly total: number;
  readonly incidents: readonly IncidentPriorView[];
};

export type IncidentFreshnessRow = {
  readonly service: string;
  readonly connected: boolean;
  readonly lastSyncMs: number | null;
};

/** The gateway's `Freshness` minus `onCallStale`. */
export type IncidentFreshness = {
  readonly rows: readonly IncidentFreshnessRow[];
  readonly chatToMs: number | null;
};

export type IncidentView = {
  readonly status: TriggerStatus;
  readonly version: number;
  readonly assembledAtMs: number;
  readonly trigger: IncidentTrigger;
  readonly binding: IncidentBinding;
  readonly change: IncidentChangeLane;
  readonly concurrent: IncidentConcurrentLane;
  readonly prior: IncidentPriorLane;
  readonly gaps: readonly GapNote[];
  readonly freshness: IncidentFreshness;
};

export const INCIDENT_MISS_REASONS = [
  "not_indexed",
  "unresolvable_url",
  "not_a_trigger",
  "not_assembled",
] as const;

export type IncidentMissReason = (typeof INCIDENT_MISS_REASONS)[number];

export function isIncidentMissReason(v: unknown): v is IncidentMissReason {
  return typeof v === "string" && (INCIDENT_MISS_REASONS as readonly string[]).includes(v);
}

const TRIGGER_STATUSES = ["open", "closed", "unknown"] as const satisfies readonly TriggerStatus[];
const TIME_BASES = ["provider", "observed", "none"] as const satisfies readonly TimeBasis[];
const UNBOUND_REASONS = ["excluded", "unknown", "metadata_unreadable"] as const;
const LANE_SKIPS = ["unbound", "no_open_time"] as const;
const PR_RULES = ["graph:deployed+merged_as", "merge_commit_sha"] as const;
const CI_RULES = ["graph:built_by", "ci_run_external_id"] as const;

function str(v: unknown): v is string {
  return typeof v === "string";
}

function num(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function bool(v: unknown): v is boolean {
  return typeof v === "boolean";
}

function nullable<T>(v: unknown, ok: (x: unknown) => x is T): v is T | null {
  return v === null || ok(v);
}

/** A closed-union check: the runtime list IS the type. */
function oneOf<const T extends string>(values: readonly T[]): (v: unknown) => v is T {
  return (v: unknown): v is T => typeof v === "string" && (values as readonly string[]).includes(v);
}

const isTriggerStatus = oneOf(TRIGGER_STATUSES);
const isTimeBasis = oneOf(TIME_BASES);
const isUnboundReason = oneOf(UNBOUND_REASONS);
const isLaneSkip = oneOf(LANE_SKIPS);
const isPrRule = oneOf(PR_RULES);
const isCiRule = oneOf(CI_RULES);

/** All-or-nothing: one bad element rejects the array (undefined). */
function mapAll<T>(raw: unknown, one: (x: unknown) => T | null): T[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: T[] = [];
  for (const el of raw) {
    const v = one(el);
    if (v === null) {
      return undefined;
    }
    out.push(v);
  }
  return out;
}

/** A nullable sub-object: null passes as null, anything else must parse. */
function parseNullable<T>(raw: unknown, parse: (x: unknown) => T | null): T | null | undefined {
  if (raw === null) {
    return null;
  }
  return parse(raw) ?? undefined;
}

function parseTime(v: unknown): TimeValue | null {
  if (!isObject(v) || !nullable(v["ms"], num) || !isTimeBasis(v["basis"])) {
    return null;
  }
  return { ms: v["ms"], basis: v["basis"] };
}

function parseTrigger(v: unknown): IncidentTrigger | null {
  if (
    !isObject(v) ||
    !str(v["itemId"]) ||
    !str(v["service"]) ||
    !str(v["type"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !isTriggerStatus(v["status"]) ||
    !nullable(v["severity"], str)
  ) {
    return null;
  }
  const opened = parseTime(v["opened"]);
  const closed = parseTime(v["closed"]);
  if (opened === null || closed === null) {
    return null;
  }
  return {
    itemId: v["itemId"],
    service: v["service"],
    type: v["type"],
    title: v["title"],
    url: v["url"],
    status: v["status"],
    severity: v["severity"],
    opened,
    closed,
  };
}

function parseBinding(v: unknown): IncidentBinding | null {
  if (
    !isObject(v) ||
    !bool(v["bound"]) ||
    !nullable(v["service"], str) ||
    !nullable(v["unboundReason"], isUnboundReason)
  ) {
    return null;
  }
  return { bound: v["bound"], service: v["service"], unboundReason: v["unboundReason"] };
}

function parseDeployment(v: unknown): DeploymentView | null {
  if (
    !isObject(v) ||
    !str(v["id"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !str(v["provider"]) ||
    !str(v["environment"]) ||
    !str(v["sha"]) ||
    !str(v["ref"]) ||
    !num(v["startedAtMs"]) ||
    !nullable(v["finishedAtMs"], num) ||
    !str(v["conclusion"]) ||
    !num(v["minutesBeforeOpen"]) ||
    v["rule"] !== "last_deployment_before_open"
  ) {
    return null;
  }
  return {
    id: v["id"],
    title: v["title"],
    url: v["url"],
    provider: v["provider"],
    environment: v["environment"],
    sha: v["sha"],
    ref: v["ref"],
    startedAtMs: v["startedAtMs"],
    finishedAtMs: v["finishedAtMs"],
    conclusion: v["conclusion"],
    minutesBeforeOpen: v["minutesBeforeOpen"],
    rule: "last_deployment_before_open",
  };
}

function parsePr(v: unknown): PrView | null {
  if (
    !isObject(v) ||
    !str(v["id"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !str(v["service"]) ||
    !nullable(v["mergedAtMs"], num) ||
    !nullable(v["additions"], num) ||
    !nullable(v["deletions"], num) ||
    !nullable(v["changedFiles"], num) ||
    !isPrRule(v["rule"])
  ) {
    return null;
  }
  return {
    id: v["id"],
    title: v["title"],
    url: v["url"],
    service: v["service"],
    mergedAtMs: v["mergedAtMs"],
    additions: v["additions"],
    deletions: v["deletions"],
    changedFiles: v["changedFiles"],
    rule: v["rule"],
  };
}

function parseCi(v: unknown): CiView | null {
  if (
    !isObject(v) ||
    !str(v["id"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !str(v["service"]) ||
    !nullable(v["conclusion"], str) ||
    !num(v["atMs"]) ||
    !isCiRule(v["rule"])
  ) {
    return null;
  }
  return {
    id: v["id"],
    title: v["title"],
    url: v["url"],
    service: v["service"],
    conclusion: v["conclusion"],
    atMs: v["atMs"],
    rule: v["rule"],
  };
}

function parseChange(v: unknown): IncidentChangeLane | null {
  if (
    !isObject(v) ||
    !nullable(v["skipped"], isLaneSkip) ||
    !nullable(v["graphCorrelated"], bool)
  ) {
    return null;
  }
  const deployment = parseNullable(v["deployment"], parseDeployment);
  const pr = parseNullable(v["pr"], parsePr);
  const ci = parseNullable(v["ci"], parseCi);
  if (deployment === undefined || pr === undefined || ci === undefined) {
    return null;
  }
  return { skipped: v["skipped"], deployment, graphCorrelated: v["graphCorrelated"], pr, ci };
}

function parseConcurrentView(v: unknown): IncidentConcurrentView | null {
  if (
    !isObject(v) ||
    !str(v["recordId"]) ||
    !str(v["triggerItemId"]) ||
    !str(v["source"]) ||
    !nullable(v["severity"], str) ||
    !nullable(v["service"], str) ||
    !num(v["openedAtMs"]) ||
    v["rule"] !== "concurrent_30m"
  ) {
    return null;
  }
  return {
    recordId: v["recordId"],
    triggerItemId: v["triggerItemId"],
    source: v["source"],
    severity: v["severity"],
    service: v["service"],
    openedAtMs: v["openedAtMs"],
    rule: "concurrent_30m",
  };
}

function parseConcurrent(v: unknown): IncidentConcurrentLane | null {
  if (
    !isObject(v) ||
    (v["skipped"] !== null && v["skipped"] !== "no_open_time") ||
    !num(v["total"])
  ) {
    return null;
  }
  const records = mapAll(v["records"], parseConcurrentView);
  if (records === undefined) {
    return null;
  }
  return { skipped: v["skipped"], total: v["total"], records };
}

function parsePriorView(v: unknown): IncidentPriorView | null {
  if (
    !isObject(v) ||
    !str(v["id"]) ||
    !str(v["service"]) ||
    !str(v["type"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !nullable(v["openedAtMs"], num) ||
    !isTriggerStatus(v["status"]) ||
    !nullable(v["closedAtMs"], num) ||
    !isTimeBasis(v["closedBasis"]) ||
    !num(v["actions"]) ||
    v["rule"] !== "same_service_prior"
  ) {
    return null;
  }
  return {
    id: v["id"],
    service: v["service"],
    type: v["type"],
    title: v["title"],
    url: v["url"],
    openedAtMs: v["openedAtMs"],
    status: v["status"],
    closedAtMs: v["closedAtMs"],
    closedBasis: v["closedBasis"],
    actions: v["actions"],
    rule: "same_service_prior",
  };
}

function parsePrior(v: unknown): IncidentPriorLane | null {
  if (!isObject(v) || !nullable(v["skipped"], isLaneSkip) || !num(v["total"])) {
    return null;
  }
  const incidents = mapAll(v["incidents"], parsePriorView);
  if (incidents === undefined) {
    return null;
  }
  return { skipped: v["skipped"], total: v["total"], incidents };
}

function parseFreshnessRow(v: unknown): IncidentFreshnessRow | null {
  if (
    !isObject(v) ||
    !str(v["service"]) ||
    !bool(v["connected"]) ||
    !nullable(v["lastSyncMs"], num)
  ) {
    return null;
  }
  return { service: v["service"], connected: v["connected"], lastSyncMs: v["lastSyncMs"] };
}

function parseFreshness(v: unknown): IncidentFreshness | null {
  if (!isObject(v) || !nullable(v["chatToMs"], num)) {
    return null;
  }
  const rows = mapAll(v["rows"], parseFreshnessRow);
  if (rows === undefined) {
    return null;
  }
  return { rows, chatToMs: v["chatToMs"] };
}

/** Rebuilt note by note, so a key a gap smuggles in does not ride along. */
function parseGaps(raw: unknown): GapNote[] | undefined {
  return gapNotesFrom(raw)?.map((g) => ({
    category: g.category,
    detail: g.detail,
    ...(g.remediation === undefined ? {} : { remediation: g.remediation }),
  }));
}

/**
 * The shared core of both parsers. `head` carries the row facts (`status`,
 * `version`, `assembledAtMs`), `body` the lanes: the envelope and its `record`
 * for the HTTP parser, the same view twice for the message-boundary one.
 */
function buildView(
  head: Record<string, unknown>,
  body: Record<string, unknown>,
): IncidentView | null {
  if (!isTriggerStatus(head["status"]) || !num(head["version"]) || !num(head["assembledAtMs"])) {
    return null;
  }
  const trigger = parseTrigger(body["trigger"]);
  const binding = parseBinding(body["binding"]);
  const change = parseChange(body["change"]);
  const concurrent = parseConcurrent(body["concurrent"]);
  const prior = parsePrior(body["prior"]);
  const gaps = parseGaps(body["gaps"]);
  const freshness = parseFreshness(body["freshness"]);
  if (
    trigger === null ||
    binding === null ||
    change === null ||
    concurrent === null ||
    prior === null ||
    gaps === undefined ||
    freshness === null
  ) {
    return null;
  }
  return {
    status: head["status"],
    version: head["version"],
    assembledAtMs: head["assembledAtMs"],
    trigger,
    binding,
    change,
    concurrent,
    prior,
    gaps,
    freshness,
  };
}

/** A `GET /v1/incidents` 200 body → the view; null when anything is off,
 *  including a record of any schema but 1. */
export function parseIncidentResponseBody(body: unknown): IncidentView | null {
  if (!isObject(body)) {
    return null;
  }
  const record = body["record"];
  if (!isObject(record) || record["schema"] !== 1) {
    return null;
  }
  return buildView(body, record);
}

/** Validate and rebuild a view crossing a message boundary; as strict as the
 *  HTTP parser, and never the caller's object. */
export function parseIncidentView(v: unknown): IncidentView | null {
  return isObject(v) ? buildView(v, v) : null;
}
