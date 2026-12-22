/** Reading the DORA lane and the feature-flag lane. */

import { nullable, num } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import {
  capped,
  EXCELLENCE_LIMITS,
  isCount,
  isToken,
  type Tally,
  textOf,
  tokenOf,
} from "./values.ts";
import type { DoraMetricView, DoraServiceView, FlagsView } from "./views.ts";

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

export function doraValueFrom(v: unknown): readonly DoraServiceView[] | undefined {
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

export function flagsValueFrom(v: unknown, tally: Tally): FlagsView | undefined {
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
