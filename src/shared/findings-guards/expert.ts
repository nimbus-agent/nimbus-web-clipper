/** Guards for the `expert` lane's answer. */

import type { Evidence, ExpertFinding, ExpertFindings } from "../findings.ts";
import { isObject } from "../is-object.ts";

const EVIDENCE_TYPES = [
  "pr_authored",
  "pr_reviewed",
  "issue_opened",
  "issue_resolved",
  "incident_resolved",
  "commit_authored",
  "chat_mention",
  "chat_post",
] as const;

const CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;

function isEvidence(v: unknown): v is Evidence {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["type"] === "string" &&
    (EVIDENCE_TYPES as readonly string[]).includes(v["type"]) &&
    typeof v["serviceId"] === "string" &&
    typeof v["title"] === "string" &&
    typeof v["modifiedAt"] === "number" &&
    typeof v["weight"] === "number"
  );
}

function isExpertFinding(v: unknown): v is ExpertFinding {
  return (
    isObject(v) &&
    typeof v["personId"] === "string" &&
    typeof v["displayName"] === "string" &&
    Array.isArray(v["evidence"]) &&
    v["evidence"].every(isEvidence) &&
    typeof v["score"] === "number" &&
    typeof v["confidence"] === "string" &&
    (CONFIDENCE_LEVELS as readonly string[]).includes(v["confidence"])
  );
}

export function expertFindingsFrom(raw: Record<string, unknown>): ExpertFindings | undefined {
  if (!Array.isArray(raw["ranked"]) || !raw["ranked"].every(isExpertFinding)) {
    return undefined;
  }
  return {
    kind: "expert",
    ranked: raw["ranked"] as readonly ExpertFinding[],
  };
}
