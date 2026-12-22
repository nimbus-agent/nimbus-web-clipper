// The glossary, decisions and expert findings guards.

import { describe, expect, test } from "vitest";
import type {
  DecisionsFindings,
  ExpertFindings,
  GlossaryFindings,
} from "../../../src/shared/findings.ts";
import {
  decisionsFindingsFrom,
  expertFindingsFrom,
  glossaryFindingsFrom,
} from "../../../src/shared/findings-guards.ts";
import {
  validDecisions,
  validEvidence,
  validEvidenceItem,
  validExpert,
  validGlossary,
  validSource,
} from "./findings-fixtures.ts";

describe("glossaryFindingsFrom", () => {
  test("projects a valid brief, dropping the base fields, stats, and mode", () => {
    // `mode` is on the wire (validGlossary carries it) but is not projected:
    // the renderer never reads it, so the guard does not gate on it either.
    expect(glossaryFindingsFrom(validGlossary)).toEqual({
      kind: "glossary",
      matchedVia: "exact",
      suggestions: [],
      entries: validGlossary.entries,
    });
  });

  test("accepts a miss with suggestions and no entries", () => {
    const miss = {
      ...validGlossary,
      mode: "miss",
      matchedVia: null,
      entries: [],
      suggestions: ["peak"],
    };
    expect(glossaryFindingsFrom(miss)?.kind).toBe("glossary");
  });

  test("accepts an unknown mode — it is not gated on", () => {
    // A field we do not render is not a field we gate on: the day the
    // gateway adds a new `mode` value, this lane must not lose its
    // structured render for a value no renderer would have consulted.
    expect(glossaryFindingsFrom({ ...validGlossary, mode: "something-new" })).not.toBeUndefined();
    const noMode = { ...validGlossary } as Record<string, unknown>;
    delete noMode["mode"];
    expect(glossaryFindingsFrom(noMode)).not.toBeUndefined();
  });

  test("accepts a null definition and a null definitionSource", () => {
    const e = { ...validGlossary.entries[0], definition: null, definitionSource: null };
    expect(glossaryFindingsFrom({ ...validGlossary, entries: [e] })).not.toBeUndefined();
  });

  test("accepts a source whose url is null", () => {
    const e = { ...validGlossary.entries[0], topSources: [{ ...validSource, url: null }] };
    expect(glossaryFindingsFrom({ ...validGlossary, entries: [e] })).not.toBeUndefined();
  });

  test("rejects an unknown matchedVia or definitionSource", () => {
    expect(glossaryFindingsFrom({ ...validGlossary, matchedVia: "fuzzy" })).toBeUndefined();
    const e = { ...validGlossary.entries[0], definitionSource: "guess" };
    expect(glossaryFindingsFrom({ ...validGlossary, entries: [e] })).toBeUndefined();
  });

  test("rejects malformed elements rather than rendering a partial list", () => {
    // The SDK-style shallow guard would admit these; ours must not.
    expect(glossaryFindingsFrom({ ...validGlossary, entries: [42] })).toBeUndefined();
    expect(glossaryFindingsFrom({ ...validGlossary, suggestions: [null] })).toBeUndefined();
    const e = { ...validGlossary.entries[0], topSources: [null] };
    expect(glossaryFindingsFrom({ ...validGlossary, entries: [e] })).toBeUndefined();
    const e2 = { ...validGlossary.entries[0], synonyms: [7] };
    expect(glossaryFindingsFrom({ ...validGlossary, entries: [e2] })).toBeUndefined();
  });

  test("rejects a date string where an epoch number is required", () => {
    const e = { ...validGlossary.entries[0], lastSeenAt: "2026-01-01T00:00:00Z" };
    expect(glossaryFindingsFrom({ ...validGlossary, entries: [e] })).toBeUndefined();
  });
});

describe("GlossaryFindings pins the fields we read", () => {
  // Same reason as the existing WhyFindings pin: these are local mirrors of a
  // type another repo owns, and nothing enforces they stay in step. A rename
  // upstream surfaces here as a failure rather than as a wrong render.
  test("carries exactly the four projected keys", () => {
    const value: GlossaryFindings = {
      kind: "glossary",
      entries: [],
      matchedVia: null,
      suggestions: [],
    };
    expect(Object.keys(value).sort()).toEqual(["entries", "kind", "matchedVia", "suggestions"]);
  });
});

describe("decisionsFindingsFrom", () => {
  test("projects a valid brief, keeping only truncatedSources from stats", () => {
    const out = decisionsFindingsFrom(validDecisions);
    expect(out?.kind).toBe("decisions");
    expect(out).toMatchObject({ truncatedSources: 2 });
    expect(Object.keys(out ?? {}).sort()).toEqual(["entries", "kind", "truncatedSources"]);
  });

  test("accepts agentVersion values other than 1", () => {
    // DecisionsBrief types agentVersion as `number`, unlike every other brief's
    // literal 1. Asserting === 1 here would reject valid briefs.
    expect(decisionsFindingsFrom({ ...validDecisions, agentVersion: 2 })).not.toBeUndefined();
  });

  test("accepts nullable rationale, extractionSource, and evidence ids", () => {
    const e = { ...validDecisions.entries[0], rationale: null, extractionSource: null };
    expect(decisionsFindingsFrom({ ...validDecisions, entries: [e] })).not.toBeUndefined();
    const ev = { ...validEvidence, entityId: null, itemId: null, url: null, occurredAt: null };
    const e2 = { ...validDecisions.entries[0], evidence: [ev] };
    expect(decisionsFindingsFrom({ ...validDecisions, entries: [e2] })).not.toBeUndefined();
  });

  test("rejects an unknown evidence kind or extraction source", () => {
    const ev = { ...validEvidence, kind: "tweet" };
    const e = { ...validDecisions.entries[0], evidence: [ev] };
    expect(decisionsFindingsFrom({ ...validDecisions, entries: [e] })).toBeUndefined();
    const e2 = { ...validDecisions.entries[0], extractionSource: "vibes" };
    expect(decisionsFindingsFrom({ ...validDecisions, entries: [e2] })).toBeUndefined();
  });

  test("rejects malformed elements rather than rendering a partial list", () => {
    expect(decisionsFindingsFrom({ ...validDecisions, entries: [null] })).toBeUndefined();
    const e = { ...validDecisions.entries[0], evidence: [42] };
    expect(decisionsFindingsFrom({ ...validDecisions, entries: [e] })).toBeUndefined();
    const e2 = { ...validDecisions.entries[0], alternatives: [null] };
    expect(decisionsFindingsFrom({ ...validDecisions, entries: [e2] })).toBeUndefined();
  });

  test("rejects a missing or non-numeric truncatedSources", () => {
    const s = { ...validDecisions.stats, truncatedSources: "2" };
    expect(decisionsFindingsFrom({ ...validDecisions, stats: s })).toBeUndefined();
    expect(decisionsFindingsFrom({ ...validDecisions, stats: {} })).toBeUndefined();
  });

  test("a present but non-object stats is rejected, not bypassed by a flat count", () => {
    // `stats` being present is what selects the wire shape; a malformed one must not
    // fall back to the projection's flat `truncatedSources` sitting beside it.
    expect(
      decisionsFindingsFrom({ ...validDecisions, stats: null, truncatedSources: 2 }),
    ).toBeUndefined();
    expect(
      decisionsFindingsFrom({ ...validDecisions, stats: 2, truncatedSources: 2 }),
    ).toBeUndefined();
  });
});

describe("DecisionsFindings pins the fields we read", () => {
  test("carries exactly the three projected keys", () => {
    const value: DecisionsFindings = { kind: "decisions", entries: [], truncatedSources: 0 };
    expect(Object.keys(value).sort()).toEqual(["entries", "kind", "truncatedSources"]);
  });
});

describe("expertFindingsFrom", () => {
  test("projects a valid brief, dropping the base fields", () => {
    expect(expertFindingsFrom(validExpert)).toEqual({
      kind: "expert",
      ranked: validExpert.ranked,
    });
  });

  test("rejects a ranked element missing displayName", () => {
    const finding = { ...validExpert.ranked[0] };
    const withoutDisplayName = { ...finding } as Record<string, unknown>;
    delete withoutDisplayName["displayName"];
    expect(expertFindingsFrom({ ...validExpert, ranked: [withoutDisplayName] })).toBeUndefined();
  });

  test("rejects an unknown confidence", () => {
    const finding = { ...validExpert.ranked[0], confidence: "certain" };
    expect(expertFindingsFrom({ ...validExpert, ranked: [finding] })).toBeUndefined();
  });

  test("rejects an unknown evidence type", () => {
    const ev = { ...validEvidenceItem, type: "carrier_pigeon" };
    const finding = { ...validExpert.ranked[0], evidence: [ev] };
    expect(expertFindingsFrom({ ...validExpert, ranked: [finding] })).toBeUndefined();
  });

  test("rejects malformed evidence elements rather than rendering a partial list", () => {
    // The SDK-style shallow guard would admit these; ours must not (§4.3).
    const finding = { ...validExpert.ranked[0], evidence: [42, null] };
    expect(expertFindingsFrom({ ...validExpert, ranked: [finding] })).toBeUndefined();
  });

  test("rejects malformed ranked elements rather than rendering a partial list", () => {
    expect(expertFindingsFrom({ ...validExpert, ranked: [42, null] })).toBeUndefined();
  });
});

describe("ExpertFindings pins the fields we read", () => {
  test("carries exactly the two projected keys", () => {
    const value: ExpertFindings = { kind: "expert", ranked: [] };
    expect(Object.keys(value).sort()).toEqual(["kind", "ranked"]);
  });
});
