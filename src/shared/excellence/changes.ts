/** Reading the service header and the change lane's rows. */

import { bool, nullable } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import {
  type Capped,
  capped,
  cutMark,
  EXCELLENCE_LIMITS,
  isCount,
  isToken,
  rowList,
  type Tally,
  textOf,
  tokenOf,
} from "./values.ts";
import type { ChangeRowView, ExcellenceOwnerView, ExcellenceServiceView } from "./views.ts";

function ownerFrom(v: unknown): ExcellenceOwnerView | undefined {
  if (!isObject(v)) {
    return undefined;
  }
  const value = textOf(v["value"]);
  const source = tokenOf(v["source"]);
  return value === undefined || source === undefined ? undefined : { value, source };
}

export function serviceFrom(v: unknown): ExcellenceServiceView | undefined {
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

export function changeValueFrom(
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
