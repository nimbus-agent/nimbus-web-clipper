/** Guards for the `oncall` lane's answer. */

import type { OncallFindings } from "../findings.ts";
import { isCount } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import {
  oncallChangeFrom,
  oncallCiRunFrom,
  oncallDeploymentFrom,
  oncallLinksFrom,
  oncallPriorsFrom,
  optionalOncallNow,
} from "./oncall-parts.ts";
import { isNullableNumber, isNullableString, isOneOf } from "./values.ts";

const ONCALL_SYNC_REASONS = ["no_sync_record", "never_synced"] as const;

export function oncallFindingsFrom(raw: Record<string, unknown>): OncallFindings | undefined {
  const { incident, syncFreshness, binding, counts } = raw;
  if (
    !isObject(incident) ||
    !isNullableNumber(incident["openedAtMs"]) ||
    !isObject(syncFreshness) ||
    !isNullableNumber(syncFreshness["lastSyncMs"]) ||
    !(syncFreshness["reason"] === null || isOneOf(ONCALL_SYNC_REASONS, syncFreshness["reason"])) ||
    !isObject(binding) ||
    !isNullableString(binding["nimbusServiceId"]) ||
    !isNullableString(binding["pagerdutyServiceId"]) ||
    !isObject(counts) ||
    !isCount(counts["messages"]) ||
    !isCount(counts["priorIncidents"])
  ) {
    return undefined;
  }
  const onCallNow = optionalOncallNow(raw["onCallNow"]);
  const deployment = oncallDeploymentFrom(raw["deployment"]);
  const change = oncallChangeFrom(raw["change"]);
  const ciRun = oncallCiRunFrom(raw["ciRun"]);
  const messages = oncallLinksFrom(raw["messages"]);
  const priorIncidents = oncallPriorsFrom(raw["priorIncidents"]);
  if (
    onCallNow === undefined ||
    deployment === undefined ||
    change === undefined ||
    ciRun === undefined ||
    messages === undefined ||
    priorIncidents === undefined
  ) {
    return undefined;
  }
  return {
    kind: "oncall",
    incident: { openedAtMs: incident["openedAtMs"] },
    syncFreshness: { lastSyncMs: syncFreshness["lastSyncMs"], reason: syncFreshness["reason"] },
    onCallNow,
    binding: {
      nimbusServiceId: binding["nimbusServiceId"],
      pagerdutyServiceId: binding["pagerdutyServiceId"],
    },
    deployment,
    change,
    ciRun,
    messages,
    priorIncidents,
    counts: { messages: counts["messages"], priorIncidents: counts["priorIncidents"] },
  };
}
