/** Guards for the `why` lane's answer. */

import type {
  WhyChangeSubject,
  WhyFinding,
  WhyFindings,
  WhyItemSubject,
  WhySubject,
} from "../findings.ts";
import { isObject } from "../is-object.ts";
import { isNullableNumber, isNullableString, optionalSubject } from "./values.ts";

const WHY_LANES = [
  "authorship",
  "pull_request",
  "ticket",
  "discussion",
  "driver",
  "downstream",
] as const;

function isWhyFinding(v: unknown): v is WhyFinding {
  return (
    isObject(v) &&
    typeof v["lane"] === "string" &&
    (WHY_LANES as readonly string[]).includes(v["lane"]) &&
    typeof v["title"] === "string" &&
    typeof v["detail"] === "string" &&
    isNullableString(v["url"]) &&
    // Epoch ms. Every timestamp on this wire is a number - the gateway and the
    // SDK both type it so. A date STRING is a malformed value, not an
    // alternative encoding, and must not be parsed into acceptance.
    isNullableNumber(v["occurredAt"]) &&
    isNullableString(v["entityId"])
  );
}

function isWhySubject(v: unknown): v is WhySubject {
  return (
    isObject(v) &&
    typeof v["repoRoot"] === "string" &&
    typeof v["filePath"] === "string" &&
    isNullableNumber(v["lineNo"]) &&
    isNullableString(v["symbol"])
  );
}

function isWhyChangeSubject(v: unknown): v is WhyChangeSubject {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["entityId"] === "string" &&
    typeof v["repo"] === "string" &&
    isNullableNumber(v["number"]) &&
    // NON-NULLABLE here, unlike WhyItemSubject.url. One null-check cannot span
    // the two arms; the types genuinely differ.
    typeof v["url"] === "string" &&
    typeof v["title"] === "string" &&
    isNullableNumber(v["modifiedAt"])
  );
}

function isWhyItemSubject(v: unknown): v is WhyItemSubject {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["entityId"] === "string" &&
    isNullableNumber(v["number"]) &&
    isNullableString(v["url"]) &&
    typeof v["title"] === "string" &&
    isNullableNumber(v["modifiedAt"]) &&
    typeof v["service"] === "string" &&
    typeof v["type"] === "string"
  );
}

export function whyFindingsFrom(raw: Record<string, unknown>): WhyFindings | undefined {
  if (!Array.isArray(raw["findings"]) || !raw["findings"].every(isWhyFinding)) {
    return undefined;
  }
  const subject = optionalSubject(raw["subject"], isWhySubject);
  const changeSubject = optionalSubject(raw["changeSubject"], isWhyChangeSubject);
  const itemSubject = optionalSubject(raw["itemSubject"], isWhyItemSubject);
  if (subject === undefined || changeSubject === undefined || itemSubject === undefined) {
    return undefined;
  }
  return {
    kind: "why",
    findings: raw["findings"] as readonly WhyFinding[],
    subject,
    changeSubject,
    itemSubject,
  };
}
