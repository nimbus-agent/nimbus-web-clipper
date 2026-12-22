/** The closed value sets the record's fields are checked against. */

import type { TimeBasis, TriggerStatus } from "./views.ts";

const TRIGGER_STATUSES = ["open", "closed", "unknown"] as const satisfies readonly TriggerStatus[];
const TIME_BASES = ["provider", "observed", "none"] as const satisfies readonly TimeBasis[];
const LANE_SKIPS = ["unbound", "no_open_time"] as const;

/** A closed-union check: the runtime list IS the type. */
export function oneOf<const T extends string>(values: readonly T[]): (v: unknown) => v is T {
  return (v: unknown): v is T => typeof v === "string" && (values as readonly string[]).includes(v);
}

export const isTriggerStatus = oneOf(TRIGGER_STATUSES);
export const isTimeBasis = oneOf(TIME_BASES);
export const isLaneSkip = oneOf(LANE_SKIPS);
