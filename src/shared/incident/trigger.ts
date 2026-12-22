/** Reading what set the incident off, and what the service is bound to. */

import { bool, nullable, num, str } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isTimeBasis, isTriggerStatus, oneOf } from "./values.ts";
import type { IncidentBinding, IncidentTrigger, TimeValue } from "./views.ts";

const UNBOUND_REASONS = ["excluded", "unknown", "metadata_unreadable"] as const;
const isUnboundReason = oneOf(UNBOUND_REASONS);

function parseTime(v: unknown): TimeValue | null {
  if (!isObject(v) || !nullable(v["ms"], num) || !isTimeBasis(v["basis"])) {
    return null;
  }
  return { ms: v["ms"], basis: v["basis"] };
}

export function parseTrigger(v: unknown): IncidentTrigger | null {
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

export function parseBinding(v: unknown): IncidentBinding | null {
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
