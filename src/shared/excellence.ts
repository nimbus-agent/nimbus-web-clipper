// src/shared/excellence.ts
// A local, bounded mirror of the gateway's `excellence` agent answer (N8.5).
//
// Source of truth: Nimbus `packages/gateway/src/agents/_lib/excellence-types.ts`
// (`ExcellenceBrief`; the owner shape is `Sourced<string>` from
// `servicecatalog/service-view.ts`). `@nimbus-dev/sdk` 2.3.0 carries no
// `ExcellenceBrief`, so — like the `oncall` mirror in `findings-guards.ts` — the
// type is mirrored here by hand and guarded at the boundary.
//
// The projection keeps the wire's nesting, so `excellenceFindingsFrom` is
// idempotent: `sanitiseState` re-runs it over its own output on every store
// read, and that must change nothing (an `omitted` count is never doubled, a
// `cut` flag is kept).
//
// Dropped from the wire: `agentVersion`, `latencyMs`, `gaps` (always empty
// today), `query.service` / `query.team` (always null for the `{}` body).

import { changeValueFrom, serviceFrom } from "./excellence/changes.ts";
import { doraValueFrom, flagsValueFrom } from "./excellence/dora-flags.ts";
import { incidentsValueFrom } from "./excellence/incidents.ts";
import { capped, EXCELLENCE_LIMITS, isCount, type Tally, textOf } from "./excellence/values.ts";
import type { ExcellenceFindings, LaneResult } from "./excellence/views.ts";
import { num } from "./guard-primitives.ts";
import { isObject } from "./is-object.ts";

export { EXCELLENCE_ID_MAX, EXCELLENCE_LIMITS, EXCELLENCE_TEXT_MAX } from "./excellence/values.ts";
export type {
  ChangeRowView,
  DoraMetricView,
  DoraServiceView,
  ExcellenceFindings,
  ExcellenceOmitted,
  ExcellenceOwnerView,
  ExcellenceServiceView,
  FlagsView,
  IncidentRowView,
  LaneResult,
} from "./excellence/views.ts";

/** Exactly one of a lane's two arms: `{ok:true,value}` or `{ok:false,reason}`; a mix is rejected. */
function laneFrom<T>(
  v: unknown,
  valueFrom: (x: unknown) => T | undefined,
): LaneResult<T> | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  if (v["ok"] === true && !("reason" in v)) {
    const value = valueFrom(v["value"]);
    return value === undefined ? undefined : { ok: true, value };
  }
  if (v["ok"] === false && !("value" in v)) {
    const reason = textOf(v["reason"]);
    return reason === undefined ? undefined : { ok: false, reason };
  }
  return undefined;
}

const OMITTED_KEYS = ["services", "changeRows", "incidents", "staleKeys", "flagLines"] as const;

/** Absent on the wire → all zeros; on a projection every field must be a count. */
function omittedFrom(v: unknown): Tally | undefined {
  const tally: Tally = { services: 0, changeRows: 0, incidents: 0, staleKeys: 0, flagLines: 0 };
  if (v === undefined) {
    return tally;
  }
  if (!isObject(v)) {
    return undefined;
  }
  for (const key of OMITTED_KEYS) {
    const n = v[key];
    if (!isCount(n)) {
      return undefined;
    }
    tally[key] = n;
  }
  return tally;
}

export function excellenceFindingsFrom(
  raw: Record<string, unknown>,
): ExcellenceFindings | undefined {
  const query = raw["query"];
  if (
    raw["kind"] !== "excellence" ||
    !num(raw["generatedAt"]) ||
    !isObject(query) ||
    !isCount(query["windowDays"])
  ) {
    return undefined;
  }
  const tally = omittedFrom(raw["omitted"]);
  if (tally === undefined) {
    return undefined;
  }
  const services = capped(raw["services"], serviceFrom, EXCELLENCE_LIMITS.services);
  const change = laneFrom(raw["change"], (v) => changeValueFrom(v, tally));
  const dora = laneFrom(raw["dora"], doraValueFrom);
  const flags = laneFrom(raw["flags"], (v) => flagsValueFrom(v, tally));
  const incidents = laneFrom(raw["incidents"], (v) => incidentsValueFrom(v, tally));
  if (!services || !change || !dora || !flags || !incidents) {
    return undefined;
  }
  tally.services += services.dropped;
  return {
    kind: "excellence",
    generatedAt: raw["generatedAt"],
    query: { windowDays: query["windowDays"] },
    services: services.items,
    change,
    dora,
    flags,
    incidents,
    omitted: { ...tally },
  };
}
