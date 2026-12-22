/** Guards for the `impact` lane's answer. */

import type { ImpactFinding, ImpactFindings } from "../findings.ts";
import { isObject } from "../is-object.ts";
import { isNullableString } from "./values.ts";

const IMPACT_CATEGORIES = [
  "service",
  "pipeline",
  "dashboard",
  "oncall_rotation",
  "downstream_repo",
] as const;

/**
 * `affectedItemId` is validated because it is a field the wire sends and the
 * projection keeps (see `ImpactFindings`'s comment on why) — not because the
 * renderer reads it. It is a `graph_entity.id`, not an item id.
 */
function isImpactFinding(v: unknown): v is ImpactFinding {
  return (
    isObject(v) &&
    typeof v["category"] === "string" &&
    (IMPACT_CATEGORIES as readonly string[]).includes(v["category"]) &&
    typeof v["affectedItemId"] === "string" &&
    typeof v["affectedTitle"] === "string" &&
    typeof v["serviceId"] === "string" &&
    typeof v["hops"] === "number" &&
    typeof v["pathSummary"] === "string"
  );
}

export function impactFindingsFrom(raw: Record<string, unknown>): ImpactFindings | undefined {
  if (!isNullableString(raw["startEntityId"])) {
    return undefined;
  }
  if (!Array.isArray(raw["affected"]) || !raw["affected"].every(isImpactFinding)) {
    return undefined;
  }
  return {
    kind: "impact",
    startEntityId: raw["startEntityId"],
    affected: raw["affected"] as readonly ImpactFinding[],
  };
}
