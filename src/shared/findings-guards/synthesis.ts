/** How a brief's synthesis came about: used, discarded or never attempted. */

import type { SynthesisDiscardReason, SynthesisProvenance } from "../findings.ts";
import { isObject } from "../is-object.ts";

const DISCARD_REASONS = [
  "timeout",
  "contract_violation",
  "egress_append_failed",
  "provider_error",
  "empty_result",
] as const;

const NOT_ATTEMPTED_REASONS = [
  "disabled",
  "no_eligible_provider",
  "reserved_extraction_failed",
] as const;

/**
 * The `{ attempted: false }` arm — synthesis was never attempted, and `reason`
 * says why not. One of `NOT_ATTEMPTED_REASONS`, or the whole object is
 * rejected rather than accepted with a reason the renderer cannot label.
 */
function notAttemptedSynthesis(raw: Record<string, unknown>): SynthesisProvenance | undefined {
  return typeof raw["reason"] === "string" &&
    (NOT_ATTEMPTED_REASONS as readonly string[]).includes(raw["reason"])
    ? { attempted: false, reason: raw["reason"] as (typeof NOT_ATTEMPTED_REASONS)[number] }
    : undefined;
}

/**
 * The `{ attempted: true, used: true }` arm. `remote` is the local/remote bit
 * and is REQUIRED on this arm. A brief that says a model wrote it but will not
 * say where is not one we render a provenance claim from.
 */
function usedSynthesis(raw: Record<string, unknown>): SynthesisProvenance | undefined {
  return typeof raw["model"] === "string" && typeof raw["remote"] === "boolean"
    ? { attempted: true, used: true, model: raw["model"], remote: raw["remote"] }
    : undefined;
}

/**
 * The `{ attempted: true, used: false }` arm — synthesis ran but was
 * discarded. `violations` is accepted only as an array of strings; absent
 * optional keys (`violations`, `detail`) stay ABSENT via the spread-omit
 * idiom below rather than becoming explicit `undefined` values.
 */
function discardedSynthesis(raw: Record<string, unknown>): SynthesisProvenance | undefined {
  if (
    typeof raw["reason"] !== "string" ||
    !(DISCARD_REASONS as readonly string[]).includes(raw["reason"])
  ) {
    return undefined;
  }
  const violations = raw["violations"];
  if (
    violations !== undefined &&
    !(Array.isArray(violations) && violations.every((v) => typeof v === "string"))
  ) {
    return undefined;
  }
  if (raw["detail"] !== undefined && typeof raw["detail"] !== "string") {
    return undefined;
  }
  return {
    attempted: true,
    used: false,
    reason: raw["reason"] as SynthesisDiscardReason,
    ...(violations === undefined ? {} : { violations: violations as string[] }),
    ...(raw["detail"] === undefined ? {} : { detail: raw["detail"] as string }),
  };
}

export function synthesisFrom(raw: unknown): SynthesisProvenance | undefined {
  if (!isObject(raw)) {
    return undefined;
  }
  if (raw["attempted"] === false) {
    return notAttemptedSynthesis(raw);
  }
  if (raw["attempted"] !== true) {
    return undefined;
  }
  if (raw["used"] === true) {
    return usedSynthesis(raw);
  }
  if (raw["used"] !== false) {
    return undefined;
  }
  return discardedSynthesis(raw);
}
