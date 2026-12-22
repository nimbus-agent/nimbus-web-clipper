/** Reading the incident lane's rows. */

import { bool } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import {
  type Capped,
  capped,
  cutMark,
  EXCELLENCE_LIMITS,
  isCount,
  rowList,
  type Tally,
  tokenOf,
} from "./values.ts";
import type { IncidentRowView } from "./views.ts";

/** Two tiers in wire order: rows for which `isFirst` holds, then the others. */
function priorityCut<T>(list: readonly T[], isFirst: (x: T) => boolean, max: number): Capped<T> {
  const ordered = [...list.filter(isFirst), ...list.filter((x) => !isFirst(x))];
  return { items: ordered.slice(0, max), dropped: Math.max(0, ordered.length - max) };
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

export function incidentsValueFrom(
  v: unknown,
  tally: Tally,
): readonly IncidentRowView[] | undefined {
  const rows = capped(v, incidentRowFrom, Number.POSITIVE_INFINITY);
  if (rows === undefined) {
    return undefined;
  }
  const picked = priorityCut(rows.items, isDisclosureIncident, EXCELLENCE_LIMITS.incidents);
  tally.incidents += picked.dropped;
  return picked.items;
}
