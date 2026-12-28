/** Guards for the `catchup` lane's answer. */

import type { CatchupFindings, CatchupItem, CatchupSection } from "../findings.ts";
import { isStringArray } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isNullableString } from "./values.ts";

function isCatchupItem(v: unknown): v is CatchupItem {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["title"] === "string" &&
    typeof v["modifiedAt"] === "number" &&
    typeof v["relevanceScore"] === "number" &&
    isStringArray(v["relevanceReasons"])
  );
}

function isCatchupSection(v: unknown): v is CatchupSection {
  return (
    isObject(v) &&
    typeof v["serviceId"] === "string" &&
    typeof v["totalItemsInWindow"] === "number" &&
    Array.isArray(v["items"]) &&
    v["items"].every(isCatchupItem)
  );
}

function isCatchupInvolvement(v: unknown): v is CatchupFindings["involvement"] {
  return (
    isObject(v) &&
    isStringArray(v["ownedServices"]) &&
    isStringArray(v["activeRepos"]) &&
    isStringArray(v["incidentServices"]) &&
    isStringArray(v["collaboratorPersonIds"])
  );
}

/**
 * `selfPersonId` and `involvement` are kept — see `CatchupFindings`'s own
 * comment for why, unlike `query`, which is dropped like every other lane's
 * echo of its own request. `involvement` is copied through as the ONE object
 * `isCatchupInvolvement` validated, never rebuilt field-by-field: rebuilding it
 * is exactly the flattening that broke `decisionsFindingsFrom`'s idempotence.
 */
export function catchupFindingsFrom(raw: Record<string, unknown>): CatchupFindings | undefined {
  if (!isNullableString(raw["selfPersonId"])) {
    return undefined;
  }
  if (!isCatchupInvolvement(raw["involvement"])) {
    return undefined;
  }
  if (!Array.isArray(raw["sections"]) || !raw["sections"].every(isCatchupSection)) {
    return undefined;
  }
  return {
    kind: "catchup",
    selfPersonId: raw["selfPersonId"],
    involvement: raw["involvement"],
    sections: raw["sections"] as readonly CatchupSection[],
  };
}
