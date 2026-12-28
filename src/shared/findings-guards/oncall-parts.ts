/** The pieces of an on-call answer: shifts, sources, deployments, changes, CI runs and prior incidents. */

import type { OncallFindings, OncallLink, OncallNow, OncallShiftView } from "../findings.ts";
import { isStringArray } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isNullableNumber, isNullableString, isOneOf } from "./values.ts";

// The `oncall` guard and its types are still local copies, although the SDK now publishes
// `OncallBrief` (see ROADMAP.md).
// Source of truth: Nimbus `packages/gateway/src/agents/_lib/oncall-types.ts`.
// It validates exactly the projection `OncallFindings` keeps (never `id`, `selection`,
// `truncatedCount`, ...) and rebuilds each object field by field, so it is idempotent
// over its own output - which `sanitiseState` relies on.
const ONCALL_NOW_STATUSES = ["ok", "none_on_call", "no_match", "no_data"] as const;
const ONCALL_SHIFT_SOURCES = ["pagerduty", "jsm"] as const;

function oncallShiftFrom(v: unknown): OncallShiftView | undefined {
  if (
    !isObject(v) ||
    typeof v["userName"] !== "string" ||
    !isNullableString(v["scheduleName"]) ||
    !isNullableString(v["policyName"]) ||
    !isNullableNumber(v["level"]) ||
    !isNullableNumber(v["endMs"]) ||
    typeof v["isMe"] !== "boolean" ||
    !isOneOf(ONCALL_SHIFT_SOURCES, v["source"])
  ) {
    return undefined;
  }
  return {
    userName: v["userName"],
    scheduleName: v["scheduleName"],
    policyName: v["policyName"],
    level: v["level"],
    endMs: v["endMs"],
    isMe: v["isMe"],
    source: v["source"],
  };
}

function oncallShiftsFrom(v: unknown): readonly OncallShiftView[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: OncallShiftView[] = [];
  for (const el of v) {
    const shift = oncallShiftFrom(el);
    if (shift === undefined) {
      return undefined;
    }
    out.push(shift);
  }
  return out;
}

function oncallSourcesFrom(v: unknown): OncallNow["sources"] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: { source: "pagerduty" | "jsm"; stale: boolean }[] = [];
  for (const el of v) {
    if (!isObject(el) || !isOneOf(ONCALL_SHIFT_SOURCES, el["source"])) {
      return undefined;
    }
    if (typeof el["stale"] !== "boolean") {
      return undefined;
    }
    out.push({ source: el["source"], stale: el["stale"] });
  }
  return out;
}

function oncallNowFrom(v: unknown): OncallNow | undefined {
  if (!isObject(v) || !isOneOf(ONCALL_NOW_STATUSES, v["status"]) || !isStringArray(v["gaps"])) {
    return undefined;
  }
  const shifts = oncallShiftsFrom(v["shifts"]);
  const next = oncallShiftsFrom(v["next"]);
  const sources = oncallSourcesFrom(v["sources"]);
  if (shifts === undefined || next === undefined || sources === undefined) {
    return undefined;
  }
  return { status: v["status"], shifts, next, sources, gaps: [...v["gaps"]] };
}

function oncallLinkFrom(v: unknown): OncallLink | undefined {
  if (!isObject(v) || typeof v["title"] !== "string" || !isNullableString(v["url"])) {
    return undefined;
  }
  return { title: v["title"], url: v["url"] };
}

export function oncallLinksFrom(v: unknown): readonly OncallLink[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: OncallLink[] = [];
  for (const el of v) {
    const link = oncallLinkFrom(el);
    if (link === undefined) {
      return undefined;
    }
    out.push(link);
  }
  return out;
}

type OncallDeployment = NonNullable<OncallFindings["deployment"]>;
type OncallChange = NonNullable<OncallFindings["change"]>;
type OncallCiRun = NonNullable<OncallFindings["ciRun"]>;
type OncallPrior = OncallFindings["priorIncidents"][number];

/** `null` is a legitimate "no such lane"; `undefined` is a malformed one. */
export function oncallDeploymentFrom(v: unknown): OncallDeployment | null | undefined {
  if (v === null) {
    return null;
  }
  const link = oncallLinkFrom(v);
  if (
    link === undefined ||
    !isObject(v) ||
    typeof v["environment"] !== "string" ||
    typeof v["startedAtMs"] !== "number" ||
    typeof v["conclusion"] !== "string"
  ) {
    return undefined;
  }
  return {
    ...link,
    environment: v["environment"],
    startedAtMs: v["startedAtMs"],
    conclusion: v["conclusion"],
  };
}

export function oncallChangeFrom(v: unknown): OncallChange | null | undefined {
  if (v === null) {
    return null;
  }
  const link = oncallLinkFrom(v);
  if (
    link === undefined ||
    !isObject(v) ||
    !isNullableNumber(v["additions"]) ||
    !isNullableNumber(v["deletions"]) ||
    !isNullableNumber(v["changedFiles"])
  ) {
    return undefined;
  }
  return {
    ...link,
    additions: v["additions"],
    deletions: v["deletions"],
    changedFiles: v["changedFiles"],
  };
}

export function oncallCiRunFrom(v: unknown): OncallCiRun | null | undefined {
  if (v === null) {
    return null;
  }
  const link = oncallLinkFrom(v);
  if (link === undefined || !isObject(v) || !isNullableString(v["conclusion"])) {
    return undefined;
  }
  return { ...link, conclusion: v["conclusion"] };
}

function oncallPriorFrom(v: unknown): OncallPrior | undefined {
  const link = oncallLinkFrom(v);
  if (
    link === undefined ||
    !isObject(v) ||
    typeof v["closed"] !== "boolean" ||
    !isNullableNumber(v["resolvedAtMs"]) ||
    !isNullableString(v["resolvedByEmail"])
  ) {
    return undefined;
  }
  return {
    ...link,
    closed: v["closed"],
    resolvedAtMs: v["resolvedAtMs"],
    resolvedByEmail: v["resolvedByEmail"],
  };
}

export function oncallPriorsFrom(v: unknown): readonly OncallPrior[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: OncallPrior[] = [];
  for (const el of v) {
    const prior = oncallPriorFrom(el);
    if (prior === undefined) {
      return undefined;
    }
    out.push(prior);
  }
  return out;
}

/** `onCallNow` may be `null` (nothing to look up); a present-but-malformed one rejects. */
export function optionalOncallNow(v: unknown): OncallNow | null | undefined {
  return v === null ? null : oncallNowFrom(v);
}
