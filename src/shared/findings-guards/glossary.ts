/** Guards for the `glossary` lane's answer. */

import type {
  GlossaryEntry,
  GlossaryFindings,
  GlossaryMatchedVia,
  GlossarySourceRef,
} from "../findings.ts";
import { isStringArray } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isNullableString } from "./values.ts";

const GLOSSARY_MATCHED_VIA = ["exact", "synonym"] as const;
const GLOSSARY_DEFINITION_SOURCES = ["llm", "snippet", "manual"] as const;

function isGlossarySourceRef(v: unknown): v is GlossarySourceRef {
  return (
    isObject(v) &&
    typeof v["itemId"] === "string" &&
    typeof v["title"] === "string" &&
    isNullableString(v["url"]) &&
    typeof v["service"] === "string" &&
    typeof v["modifiedAt"] === "number"
  );
}

function isGlossaryEntry(v: unknown): v is GlossaryEntry {
  return (
    isObject(v) &&
    typeof v["term"] === "string" &&
    isNullableString(v["definition"]) &&
    (v["definitionSource"] === null ||
      (typeof v["definitionSource"] === "string" &&
        (GLOSSARY_DEFINITION_SOURCES as readonly string[]).includes(v["definitionSource"]))) &&
    typeof v["docFreq"] === "number" &&
    typeof v["score"] === "number" &&
    typeof v["serviceSpread"] === "number" &&
    typeof v["firstSeenAt"] === "number" &&
    typeof v["lastSeenAt"] === "number" &&
    Array.isArray(v["topSources"]) &&
    v["topSources"].every(isGlossarySourceRef) &&
    isStringArray(v["synonyms"]) &&
    isStringArray(v["nearMisses"])
  );
}

export function glossaryFindingsFrom(raw: Record<string, unknown>): GlossaryFindings | undefined {
  // `mode` is deliberately NOT gated on — the renderer never reads it (it
  // branches on `entries.length` instead), so it is not projected either. See
  // `GlossaryFindings`'s own comment.
  const matchedVia = raw["matchedVia"];
  if (
    matchedVia !== null &&
    !(
      typeof matchedVia === "string" &&
      (GLOSSARY_MATCHED_VIA as readonly string[]).includes(matchedVia)
    )
  ) {
    return undefined;
  }
  if (!Array.isArray(raw["entries"]) || !raw["entries"].every(isGlossaryEntry)) {
    return undefined;
  }
  if (!isStringArray(raw["suggestions"])) {
    return undefined;
  }
  return {
    kind: "glossary",
    matchedVia: matchedVia as GlossaryMatchedVia,
    entries: raw["entries"] as readonly GlossaryEntry[],
    suggestions: raw["suggestions"],
  };
}
