// src/shared/incident.ts
// The parts of the gateway's incident record (N8.2) the panel renders — the
// third hand-mirrored gateway type, after `oncall` (findings-guards.ts) and
// `pr_prereview` (prereview.ts). Source of truth, in the Nimbus monorepo:
// `packages/gateway/src/incident/incident-record-types.ts` (`IncidentRecordV1`,
// gateway-local) and `packages/gateway/src/ipc/http-server/incident-read.ts`
// (the `GET /v1/incidents` 200 envelope `{ id, version, status, assembledAtMs,
// record, markdown }`).
//
// Only what the panel needs is mirrored, under the gateway's own field names:
// the `chat`, `data`, `onCall`, `history` and `counts` lanes, `binding.via`,
// `freshness.onCallStale`, six trigger fields, every lane entry's `rule` label
// and the markdown are dropped (ignored when present, never checked). Closed
// unions are enforced only where they change rendered text — trigger status,
// time basis, `unboundReason`, a lane's `skipped` reason. Anything else the
// gateway types as a closed union and the panel shows verbatim stays a
// `string` (`trigger.service`, upstream `TriggerService`), so a gateway that
// adds a value does not turn every record unreadable — it bumps
// `INCIDENT_ENGINE_VERSION`, not `schema`, when a lane changes. `GapNote` comes
// type-only through `./findings.ts` (the single SDK import site).
//
// Both parsers REBUILD the view from validated fields and never hand their
// input back, and both run the same field validators: the HTTP one reads the
// envelope (and requires `record.schema === 1`), the message-boundary one reads
// a view already built.
import { num } from "./guard-primitives.ts";
import { parseChange } from "./incident/changes.ts";
import { parseConcurrent, parseFreshness, parseGaps, parsePrior } from "./incident/lanes.ts";
import { parseBinding, parseTrigger } from "./incident/trigger.ts";
import { isTriggerStatus } from "./incident/values.ts";
import type { IncidentView } from "./incident/views.ts";
import { isObject } from "./is-object.ts";

export type {
  CiView,
  DeploymentView,
  IncidentBinding,
  IncidentChangeLane,
  IncidentConcurrentLane,
  IncidentConcurrentView,
  IncidentFreshness,
  IncidentFreshnessRow,
  IncidentPriorLane,
  IncidentPriorView,
  IncidentTrigger,
  IncidentView,
  PrView,
  TimeBasis,
  TimeValue,
  TriggerStatus,
} from "./incident/views.ts";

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
