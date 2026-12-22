/** Reading the concurrent and prior incident lanes, and the freshness rows. */

import type { GapNote } from "../findings.ts";
import { gapNotesFrom } from "../findings-guards.ts";
import { bool, mapAll, nullable, num, str } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isLaneSkip, isTimeBasis, isTriggerStatus } from "./values.ts";
import type {
  IncidentConcurrentLane,
  IncidentConcurrentView,
  IncidentFreshness,
  IncidentFreshnessRow,
  IncidentPriorLane,
  IncidentPriorView,
} from "./views.ts";

function parseConcurrentView(v: unknown): IncidentConcurrentView | null {
  if (
    !isObject(v) ||
    !str(v["recordId"]) ||
    !str(v["triggerItemId"]) ||
    !str(v["source"]) ||
    !nullable(v["severity"], str) ||
    !nullable(v["service"], str) ||
    !num(v["openedAtMs"])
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
  };
}

export function parseConcurrent(v: unknown): IncidentConcurrentLane | null {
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
    !num(v["actions"])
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
  };
}

export function parsePrior(v: unknown): IncidentPriorLane | null {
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

export function parseFreshness(v: unknown): IncidentFreshness | null {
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
export function parseGaps(raw: unknown): GapNote[] | undefined {
  return gapNotesFrom(raw)?.map((g) => ({
    category: g.category,
    detail: g.detail,
    ...(g.remediation === undefined ? {} : { remediation: g.remediation }),
  }));
}
