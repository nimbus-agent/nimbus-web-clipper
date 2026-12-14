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

import { bool, nullable, num, str } from "./guard-primitives.ts";
import { isObject } from "./is-object.ts";

export type LaneResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

export type ExcellenceOwnerView = { readonly value: string; readonly source: string };

export type ExcellenceServiceView = {
  readonly id: string;
  readonly declared: boolean;
  readonly owners: readonly ExcellenceOwnerView[];
  /** Set when the guard dropped owners from this row. */
  readonly cut?: true;
};

export type ChangeRowView =
  | {
      readonly id: string;
      readonly kind: "active";
      readonly prs: number | null;
      readonly prGap: string | null;
      readonly deploys: number | null;
      readonly deployGap: string | null;
      readonly total: number;
    }
  | { readonly id: string; readonly kind: "quiet" }
  | {
      readonly id: string;
      readonly kind: "not_measurable";
      readonly gaps: readonly string[];
      readonly cut?: true;
    };

export type DoraMetricView = {
  readonly name: string;
  readonly value: number | null;
  readonly unit: string;
  readonly gap: string | null;
};

export type DoraServiceView = { readonly id: string; readonly metrics: readonly DoraMetricView[] };

export type FlagsView =
  | { readonly kind: "unbound" }
  | {
      readonly kind: "counts";
      readonly stale: number;
      readonly fresh: number;
      readonly notJudged: number;
      readonly archived: number;
      readonly notApplicable: number;
      readonly staleKeys: readonly string[];
      readonly unsynced: readonly string[];
      readonly zeroRows: readonly string[];
      readonly emptyBindings: readonly string[];
      readonly unboundServices: readonly string[];
    };

export type IncidentRowView =
  | {
      readonly id: string;
      readonly kind: "count";
      readonly open: number;
      readonly capped: boolean;
      readonly unknown: number;
      readonly unsynced: readonly string[];
      readonly cut?: true;
    }
  | { readonly id: string; readonly kind: "no_bindings" }
  | {
      readonly id: string;
      readonly kind: "no_data";
      readonly unsynced: readonly string[];
      readonly cut?: true;
    }
  | {
      readonly id: string;
      readonly kind: "unsynced";
      readonly sources: readonly string[];
      readonly cut?: true;
    };

/** What the guard dropped, by list. `top` and metrics are not counted: the gateway already bounds them for display. */
export type ExcellenceOmitted = {
  readonly services: number;
  readonly changeRows: number;
  readonly incidents: number;
  readonly staleKeys: number;
  readonly flagLines: number;
};

export type ExcellenceFindings = {
  readonly kind: "excellence";
  readonly generatedAt: number;
  readonly query: { readonly windowDays: number };
  readonly services: readonly ExcellenceServiceView[];
  readonly change: LaneResult<{
    readonly rows: readonly ChangeRowView[];
    readonly top: readonly string[];
  }>;
  readonly dora: LaneResult<readonly DoraServiceView[]>;
  readonly flags: LaneResult<FlagsView>;
  readonly incidents: LaneResult<readonly IncidentRowView[]>;
  readonly omitted: ExcellenceOmitted;
};

/** Identifier/token strings over this length reject the answer; free text over `EXCELLENCE_TEXT_MAX` is cut. */
export const EXCELLENCE_ID_MAX = 256;
export const EXCELLENCE_TEXT_MAX = 280;

export const EXCELLENCE_LIMITS = {
  services: 50,
  owners: 10,
  changeRows: 50,
  top: 3,
  doraServices: 10,
  metrics: 8,
  incidents: 50,
  staleKeys: 10,
  flagList: 20,
  rowList: 10,
} as const;

type Tally = { -readonly [K in keyof ExcellenceOmitted]: number };

type Capped<T> = { readonly items: T[]; readonly dropped: number };

function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function isToken(v: unknown): v is string {
  return str(v) && v.length <= EXCELLENCE_ID_MAX;
}

function tokenOf(v: unknown): string | undefined {
  return isToken(v) ? v : undefined;
}

function textOf(v: unknown): string | undefined {
  if (!str(v)) {
    return undefined;
  }
  return v.length > EXCELLENCE_TEXT_MAX ? `${v.slice(0, EXCELLENCE_TEXT_MAX)}…` : v;
}

/** All-or-nothing over every element (dropped ones included), then keep the first `max`. */
function capped<T>(
  raw: unknown,
  one: (x: unknown) => T | undefined,
  max: number,
): Capped<T> | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const all: T[] = [];
  for (const el of raw) {
    const v = one(el);
    if (v === undefined) {
      return undefined;
    }
    all.push(v);
  }
  return { items: all.slice(0, max), dropped: Math.max(0, all.length - max) };
}

/** A projection's `cut` is absent or exactly `true`; anything else is malformed (undefined). */
function priorCut(v: Record<string, unknown>): boolean | undefined {
  const c = v["cut"];
  if (c === undefined) {
    return false;
  }
  return c === true ? true : undefined;
}

type RowList<T> = { readonly items: T[]; readonly cut: boolean };

/** A per-row list cut at `max`; `cut` is true when this pass dropped items or the input already said so. */
function rowList<T>(
  v: Record<string, unknown>,
  key: string,
  one: (x: unknown) => T | undefined,
  max: number,
): RowList<T> | undefined {
  const list = capped(v[key], one, max);
  const prior = priorCut(v);
  if (list === undefined || prior === undefined) {
    return undefined;
  }
  return { items: list.items, cut: list.dropped > 0 || prior };
}

function cutMark(cut: boolean): { readonly cut?: true } {
  return cut ? { cut: true } : {};
}

function ownerFrom(v: unknown): ExcellenceOwnerView | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  const value = textOf(v["value"]);
  const source = tokenOf(v["source"]);
  return value === undefined || source === undefined ? undefined : { value, source };
}

function serviceFrom(v: unknown): ExcellenceServiceView | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  const id = tokenOf(v["id"]);
  const owners = rowList(v, "owners", ownerFrom, EXCELLENCE_LIMITS.owners);
  if (id === undefined || !bool(v["declared"]) || owners === undefined) {
    return undefined;
  }
  return { id, declared: v["declared"], owners: owners.items, ...cutMark(owners.cut) };
}

function activeRowFrom(id: string, v: Record<string, unknown>): ChangeRowView | undefined {
  const { prs, prGap, deploys, deployGap, total } = v;
  if (
    !nullable(prs, isCount) ||
    !nullable(prGap, isToken) ||
    !nullable(deploys, isCount) ||
    !nullable(deployGap, isToken) ||
    !isCount(total)
  ) {
    return undefined;
  }
  return { id, kind: "active", prs, prGap, deploys, deployGap, total };
}

function changeRowFrom(v: unknown): ChangeRowView | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  const id = tokenOf(v["id"]);
  if (id === undefined) {
    return undefined;
  }
  switch (v["kind"]) {
    case "quiet":
      return { id, kind: "quiet" };
    case "active":
      return activeRowFrom(id, v);
    case "not_measurable": {
      const gaps = rowList(v, "gaps", tokenOf, EXCELLENCE_LIMITS.rowList);
      return gaps === undefined
        ? undefined
        : { id, kind: "not_measurable", gaps: gaps.items, ...cutMark(gaps.cut) };
    }
    default:
      return undefined;
  }
}

function isDisclosureRow(r: ChangeRowView): boolean {
  return (
    r.kind === "not_measurable" ||
    (r.kind === "active" && (r.prGap !== null || r.deployGap !== null))
  );
}

/**
 * Three tiers, each in wire order but the first: the `top` rows in `top` order, then the rows that
 * disclose a gap, then the rest. A ranked service the gateway listed late must survive the cut.
 */
function selectChangeRows(
  rows: readonly ChangeRowView[],
  top: readonly string[],
  max: number,
): Capped<ChangeRowView> {
  const byId = new Map<string, ChangeRowView>();
  for (const r of rows) {
    if (!byId.has(r.id)) {
      byId.set(r.id, r);
    }
  }
  const ranked = new Set<ChangeRowView>();
  for (const id of top) {
    const r = byId.get(id);
    if (r !== undefined) {
      ranked.add(r);
    }
  }
  const rest = rows.filter((r) => !ranked.has(r));
  const ordered = [
    ...ranked,
    ...rest.filter(isDisclosureRow),
    ...rest.filter((r) => !isDisclosureRow(r)),
  ];
  return { items: ordered.slice(0, max), dropped: Math.max(0, ordered.length - max) };
}

/** Two tiers in wire order: rows for which `isFirst` holds, then the others. */
function priorityCut<T>(list: readonly T[], isFirst: (x: T) => boolean, max: number): Capped<T> {
  const ordered = [...list.filter(isFirst), ...list.filter((x) => !isFirst(x))];
  return { items: ordered.slice(0, max), dropped: Math.max(0, ordered.length - max) };
}

function changeValueFrom(
  v: unknown,
  tally: Tally,
): { rows: readonly ChangeRowView[]; top: readonly string[] } | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  const rows = capped(v["rows"], changeRowFrom, Number.POSITIVE_INFINITY);
  // `top` is display-bounded by the gateway already; its cut is not recorded in `omitted`.
  const top = capped(v["top"], tokenOf, EXCELLENCE_LIMITS.top);
  if (rows === undefined || top === undefined) {
    return undefined;
  }
  const picked = selectChangeRows(rows.items, top.items, EXCELLENCE_LIMITS.changeRows);
  tally.changeRows += picked.dropped;
  return { rows: picked.items, top: top.items };
}

function doraMetricFrom(v: unknown): DoraMetricView | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  const { name, value, unit, gap } = v;
  if (!isToken(name) || !nullable(value, num) || !isToken(unit) || !nullable(gap, isToken)) {
    return undefined;
  }
  return { name, value, unit, gap };
}

function doraServiceFrom(v: unknown): DoraServiceView | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  const id = tokenOf(v["id"]);
  // Metrics are display-bounded; their cut is not recorded in `omitted`.
  const metrics = capped(v["metrics"], doraMetricFrom, EXCELLENCE_LIMITS.metrics);
  return id === undefined || metrics === undefined ? undefined : { id, metrics: metrics.items };
}

function doraValueFrom(v: unknown): readonly DoraServiceView[] | undefined {
  // DORA covers only the ranked services; its cut is not recorded in `omitted`.
  return capped(v, doraServiceFrom, EXCELLENCE_LIMITS.doraServices)?.items;
}

type FlagCounts = Extract<FlagsView, { kind: "counts" }>;

function flagCountsFrom(
  v: Record<string, unknown>,
): Pick<FlagCounts, "stale" | "fresh" | "notJudged" | "archived" | "notApplicable"> | undefined {
  const { stale, fresh, notJudged, archived, notApplicable } = v;
  if (
    !isCount(stale) ||
    !isCount(fresh) ||
    !isCount(notJudged) ||
    !isCount(archived) ||
    !isCount(notApplicable)
  ) {
    return undefined;
  }
  return { stale, fresh, notJudged, archived, notApplicable };
}

function flagsValueFrom(v: unknown, tally: Tally): FlagsView | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  if (v["kind"] === "unbound") {
    return { kind: "unbound" };
  }
  const counts = v["kind"] === "counts" ? flagCountsFrom(v) : undefined;
  const lim = EXCELLENCE_LIMITS.flagList;
  const staleKeys = capped(v["staleKeys"], textOf, EXCELLENCE_LIMITS.staleKeys);
  const unsynced = capped(v["unsynced"], tokenOf, lim);
  const zeroRows = capped(v["zeroRows"], tokenOf, lim);
  const emptyBindings = capped(v["emptyBindings"], textOf, lim);
  const unboundServices = capped(v["unboundServices"], tokenOf, lim);
  if (!counts || !staleKeys || !unsynced || !zeroRows || !emptyBindings || !unboundServices) {
    return undefined;
  }
  tally.staleKeys += staleKeys.dropped;
  tally.flagLines +=
    unsynced.dropped + zeroRows.dropped + emptyBindings.dropped + unboundServices.dropped;
  return {
    kind: "counts",
    ...counts,
    staleKeys: staleKeys.items,
    unsynced: unsynced.items,
    zeroRows: zeroRows.items,
    emptyBindings: emptyBindings.items,
    unboundServices: unboundServices.items,
  };
}

function countIncidentFrom(id: string, v: Record<string, unknown>): IncidentRowView | undefined {
  const { open, capped: isCapped, unknown } = v;
  const unsynced = rowList(v, "unsynced", tokenOf, EXCELLENCE_LIMITS.rowList);
  if (!isCount(open) || !bool(isCapped) || !isCount(unknown) || unsynced === undefined) {
    return undefined;
  }
  return {
    id,
    kind: "count",
    open,
    capped: isCapped,
    unknown,
    unsynced: unsynced.items,
    ...cutMark(unsynced.cut),
  };
}

function incidentRowFrom(v: unknown): IncidentRowView | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  const id = tokenOf(v["id"]);
  if (id === undefined) {
    return undefined;
  }
  switch (v["kind"]) {
    case "count":
      return countIncidentFrom(id, v);
    case "no_bindings":
      return { id, kind: "no_bindings" };
    case "no_data": {
      const unsynced = rowList(v, "unsynced", tokenOf, EXCELLENCE_LIMITS.rowList);
      return unsynced === undefined
        ? undefined
        : { id, kind: "no_data", unsynced: unsynced.items, ...cutMark(unsynced.cut) };
    }
    case "unsynced": {
      const sources = rowList(v, "sources", tokenOf, EXCELLENCE_LIMITS.rowList);
      return sources === undefined
        ? undefined
        : { id, kind: "unsynced", sources: sources.items, ...cutMark(sources.cut) };
    }
    default:
      return undefined;
  }
}

/** A clean count is the only row that reads as "nothing to see": no unsynced source, not capped, none unknown. */
function isDisclosureIncident(r: IncidentRowView): boolean {
  return !(r.kind === "count" && r.unsynced.length === 0 && !r.capped && r.unknown === 0);
}

function incidentsValueFrom(v: unknown, tally: Tally): readonly IncidentRowView[] | undefined {
  const rows = capped(v, incidentRowFrom, Number.POSITIVE_INFINITY);
  if (rows === undefined) {
    return undefined;
  }
  const picked = priorityCut(rows.items, isDisclosureIncident, EXCELLENCE_LIMITS.incidents);
  tally.incidents += picked.dropped;
  return picked.items;
}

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
