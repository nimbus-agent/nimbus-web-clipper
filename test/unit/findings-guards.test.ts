import { describe, expect, test } from "vitest";
import type {
  CatchupFindings,
  DecisionsFindings,
  ExpertFindings,
  GlossaryFindings,
  ImpactFindings,
  OwnershipFindings,
  SynthesisProvenance,
  WhyFindings,
} from "../../src/shared/findings.ts";
import {
  catchupFindingsFrom,
  decisionsFindingsFrom,
  expertFindingsFrom,
  gapNotesFrom,
  gapsOfBrief,
  glossaryFindingsFrom,
  impactFindingsFrom,
  itemUrlMapFrom,
  laneFindingsFrom,
  ownershipFindingsFrom,
  synthesisFrom,
} from "../../src/shared/findings-guards.ts";

describe("findings types pin the fields we read", () => {
  // The mirrored types (§4.2) can drift from upstream with nothing enforcing it.
  // This is the "discoverability, not enforcement" position registry.ts takes
  // about the Product -> connector id coupling: a rename upstream surfaces here
  // as a failure rather than as a wrong render.
  test("WhyFindings carries the five fields the renderer reads", () => {
    const value: WhyFindings = {
      kind: "why",
      findings: [
        {
          lane: "authorship",
          title: "t",
          detail: "d",
          url: null,
          occurredAt: null,
          entityId: null,
        },
      ],
      subject: null,
      changeSubject: null,
      itemSubject: null,
    };
    expect(Object.keys(value).sort()).toEqual([
      "changeSubject",
      "findings",
      "itemSubject",
      "kind",
      "subject",
    ]);
  });

  test("SynthesisProvenance's used arm carries model and remote", () => {
    const used: SynthesisProvenance = {
      attempted: true,
      used: true,
      model: "llama3",
      remote: false,
    };
    expect(used.attempted && used.used ? used.remote : true).toBe(false);
  });
});

const validWhy = {
  kind: "why",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { ref: "r", line: null },
  subject: null,
  findings: [
    {
      lane: "ticket",
      title: "T",
      detail: "D",
      url: "https://x.test/1",
      occurredAt: 5,
      entityId: null,
    },
  ],
};

describe("gapNotesFrom validates a gaps ARRAY", () => {
  test("accepts well-formed notes and keeps optional remediation", () => {
    const raw = [{ category: "empty_index", detail: "d", remediation: "r" }];
    expect(gapNotesFrom(raw)).toEqual([{ category: "empty_index", detail: "d", remediation: "r" }]);
  });

  test("accepts a note without remediation", () => {
    expect(gapNotesFrom([{ category: "empty_index", detail: "d" }])).toEqual([
      { category: "empty_index", detail: "d" },
    ]);
  });

  test("accepts an empty array", () => {
    // An agent with nothing to report is not the same as a malformed payload.
    expect(gapNotesFrom([])).toEqual([]);
  });

  test("rejects the whole array when any element is malformed", () => {
    // Type narrow, runtime wide is this repo's recurring bug: a shallow
    // Array.isArray check would let `null` through as a GapNote.
    expect(gapNotesFrom([{ category: "empty_index", detail: "d" }, null])).toBeUndefined();
    expect(gapNotesFrom([{ category: 42, detail: "d" }])).toBeUndefined();
    expect(gapNotesFrom([{ category: "not_a_category", detail: "d" }])).toBeUndefined();
  });

  test("returns undefined for anything that is not an array", () => {
    expect(gapNotesFrom(null)).toBeUndefined();
    expect(gapNotesFrom(undefined)).toBeUndefined();
    expect(gapNotesFrom({ gaps: [] })).toBeUndefined();
    expect(gapNotesFrom("nope")).toBeUndefined();
  });
});

describe("itemUrlMapFrom validates a stored itemUrls map", () => {
  test("accepts a well-formed map", () => {
    const raw = { "github:acme/web#1": "https://github.com/acme/web/pull/1" };
    expect(itemUrlMapFrom(raw)).toEqual(raw);
  });

  test("accepts an empty map", () => {
    expect(itemUrlMapFrom({})).toEqual({});
  });

  test("rejects a map with a non-string value", () => {
    expect(itemUrlMapFrom({ "github:acme/web#1": 42 })).toBeUndefined();
  });

  // `isObject` is `typeof v === "object" && v !== null`, which is also true of
  // an array — so `["a", "b"]` used to pass `Object.values(...).every(isString)`
  // and get cast straight through as an `ItemUrlMap`. Rejected explicitly now,
  // rather than relying on a downstream string-key lookup missing by luck.
  test("rejects an array, even one whose every element is a string", () => {
    expect(itemUrlMapFrom(["a", "b"])).toBeUndefined();
    expect(itemUrlMapFrom([])).toBeUndefined();
  });

  test("returns undefined for anything that is not an object", () => {
    expect(itemUrlMapFrom(null)).toBeUndefined();
    expect(itemUrlMapFrom(undefined)).toBeUndefined();
    expect(itemUrlMapFrom("nope")).toBeUndefined();
    expect(itemUrlMapFrom(42)).toBeUndefined();
  });

  // The map goes through this same guard on every `getRun` (`sanitiseState`
  // in agent-run-store.ts), exactly like `findings` — so parsing its own
  // output must yield an equal map, not a shrinking or reshaping one.
  test("is idempotent: parsing its own output yields an equal map", () => {
    const raw = {
      "github:acme/web#1": "https://github.com/acme/web/pull/1",
      "github:acme/web#2": "https://github.com/acme/web/pull/2",
    };
    const once = itemUrlMapFrom(raw);
    expect(itemUrlMapFrom(once)).toEqual(once);
  });
});

describe("gapsOfBrief reads gaps OFF a brief object", () => {
  test("extracts and validates the array", () => {
    expect(gapsOfBrief({ kind: "why", gaps: [{ category: "empty_index", detail: "d" }] })).toEqual([
      { category: "empty_index", detail: "d" },
    ]);
  });

  test("returns undefined for a non-object, a missing key, or a malformed element", () => {
    expect(gapsOfBrief(null)).toBeUndefined();
    expect(gapsOfBrief({})).toBeUndefined();
    expect(gapsOfBrief({ gaps: "nope" })).toBeUndefined();
    expect(gapsOfBrief({ gaps: [null] })).toBeUndefined();
  });

  test("reads gaps from a brief whose lane has no findings arm", () => {
    // This is the whole point: six of seven lanes have no arm in C8.1, and their
    // gaps must still reach the panel.
    expect(
      gapsOfBrief({ kind: "glossary", gaps: [{ category: "empty_index", detail: "d" }] }),
    ).toEqual([{ category: "empty_index", detail: "d" }]);
  });
});

describe("synthesisFrom", () => {
  test("accepts the not-attempted arm", () => {
    expect(synthesisFrom({ attempted: false, reason: "disabled" })).toEqual({
      attempted: false,
      reason: "disabled",
    });
  });

  test("accepts the used arm and preserves remote", () => {
    expect(synthesisFrom({ attempted: true, used: true, model: "m", remote: true })).toEqual({
      attempted: true,
      used: true,
      model: "m",
      remote: true,
    });
  });

  test("accepts the discarded arm with violations and detail", () => {
    const raw = {
      attempted: true,
      used: false,
      reason: "contract_violation",
      violations: ["v"],
      detail: "d",
    };
    expect(synthesisFrom(raw)).toEqual(raw);
  });

  test("rejects an unknown discard reason and a used arm missing remote", () => {
    expect(synthesisFrom({ attempted: true, used: false, reason: "guardrail" })).toBeUndefined();
    expect(synthesisFrom({ attempted: true, used: true, model: "m" })).toBeUndefined();
  });

  test("rejects a not-attempted arm whose reason it cannot label", () => {
    expect(synthesisFrom({ attempted: false, reason: "bored" })).toBeUndefined();
    expect(synthesisFrom({ attempted: false, reason: 3 })).toBeUndefined();
    expect(synthesisFrom({ attempted: false })).toBeUndefined();
  });

  test("a discarded arm with no violations and no detail keeps both keys ABSENT", () => {
    const out = synthesisFrom({ attempted: true, used: false, reason: "contract_violation" });
    // toEqual cannot see the difference between an absent key and an explicit
    // `undefined` one; the projection promises absence, so assert the key set.
    expect(out).toEqual({ attempted: true, used: false, reason: "contract_violation" });
    expect(Object.keys(out ?? {}).sort()).toEqual(["attempted", "reason", "used"]);
  });

  test("rejects a discarded arm whose violations are not all strings", () => {
    const base = { attempted: true, used: false, reason: "contract_violation" };
    expect(synthesisFrom({ ...base, violations: ["ok", 7] })).toBeUndefined();
    expect(synthesisFrom({ ...base, violations: "one" })).toBeUndefined();
  });

  test("rejects a discarded arm whose detail is present but not a string", () => {
    expect(
      synthesisFrom({ attempted: true, used: false, reason: "contract_violation", detail: 404 }),
    ).toBeUndefined();
  });

  test("rejects an `attempted` or `used` flag that is not a boolean", () => {
    expect(
      synthesisFrom({ attempted: "yes", used: true, model: "m", remote: false }),
    ).toBeUndefined();
    expect(synthesisFrom({ attempted: true, used: 1, model: "m", remote: false })).toBeUndefined();
    expect(synthesisFrom({ attempted: true, reason: "contract_violation" })).toBeUndefined();
  });

  test("returns undefined for anything that is not an object", () => {
    expect(synthesisFrom(null)).toBeUndefined();
    expect(synthesisFrom("synthesis")).toBeUndefined();
  });
});

describe("laneFindingsFrom", () => {
  test("projects a valid why brief, dropping the base fields", () => {
    expect(laneFindingsFrom("why", validWhy)).toEqual({
      kind: "why",
      findings: [
        {
          lane: "ticket",
          title: "T",
          detail: "D",
          url: "https://x.test/1",
          occurredAt: 5,
          entityId: null,
        },
      ],
      subject: null,
      changeSubject: null,
      itemSubject: null,
    });
  });

  test("rejects the shallow shapes the SDK's own guard would admit", () => {
    // createBriefGuard checks only Array.isArray(b.findings) - see spec 4.3.
    expect(laneFindingsFrom("why", { ...validWhy, findings: [42, null] })).toBeUndefined();
  });

  test("rejects a finding with an unknown lane or a non-number occurredAt", () => {
    expect(
      laneFindingsFrom("why", {
        ...validWhy,
        findings: [{ ...validWhy.findings[0], lane: "nope" }],
      }),
    ).toBeUndefined();
    expect(
      laneFindingsFrom("why", {
        ...validWhy,
        findings: [{ ...validWhy.findings[0], occurredAt: "2026-01-01T00:00:00Z" }],
      }),
    ).toBeUndefined();
  });

  test("rejects when findings.kind disagrees with the lane asked about", () => {
    expect(laneFindingsFrom("why", { ...validWhy, kind: "expert" })).toBeUndefined();
  });

  // `WhyChangeSubject.url` is non-nullable, unlike `WhyItemSubject.url`
  // (`string | null`) — the split the spec and two code comments make the
  // most noise about (why-view.ts, findings-guards.ts), and previously
  // unpinned by any test.
  test("rejects a changeSubject whose url is null — that field is non-nullable", () => {
    expect(
      laneFindingsFrom("why", {
        ...validWhy,
        changeSubject: {
          itemId: "i",
          entityId: "e",
          repo: "acme/web",
          number: 1,
          url: null,
          title: "t",
          modifiedAt: null,
        },
      }),
    ).toBeUndefined();
  });

  test("rejects a malformed itemSubject", () => {
    expect(
      laneFindingsFrom("why", {
        ...validWhy,
        itemSubject: {
          itemId: "i",
          entityId: "e",
          number: null,
          url: null,
          title: "t",
          modifiedAt: null,
          service: "jira",
          // `type` missing entirely — isWhyItemSubject requires it.
        },
      }),
    ).toBeUndefined();
  });

  // The FILE subject — `nimbus why` asked about a line of a file. Kept as the
  // object the gateway sent; every other subject arm normalises absent to null.
  const fileSubject = {
    repoRoot: "/home/u/src/web",
    filePath: "src/app.ts",
    lineNo: 42,
    symbol: "boot",
  };

  test("keeps a well-formed file subject, with or without a line and symbol", () => {
    expect(laneFindingsFrom("why", { ...validWhy, subject: fileSubject })).toMatchObject({
      kind: "why",
      subject: fileSubject,
    });
    const bare = { ...fileSubject, lineNo: null, symbol: null };
    expect(laneFindingsFrom("why", { ...validWhy, subject: bare })).toMatchObject({
      subject: bare,
    });
  });

  test.each([
    ["a non-string repoRoot", { repoRoot: 1 }],
    ["a missing filePath", { filePath: undefined }],
    ["a string lineNo", { lineNo: "42" }],
    ["a non-string symbol", { symbol: 7 }],
  ])("rejects a file subject with %s rather than rendering it", (_why, over) => {
    expect(
      laneFindingsFrom("why", { ...validWhy, subject: { ...fileSubject, ...over } }),
    ).toBeUndefined();
  });

  const changeSubject = {
    itemId: "github:acme/web#1",
    entityId: "e1",
    repo: "acme/web",
    number: 1,
    url: "https://github.com/acme/web/pull/1",
    title: "Auth rewrite",
    modifiedAt: 1_700_000_000_000,
  };

  test("keeps a well-formed change subject", () => {
    expect(laneFindingsFrom("why", { ...validWhy, changeSubject })).toMatchObject({
      changeSubject,
    });
  });

  test("rejects a change subject whose title or modifiedAt is malformed", () => {
    expect(
      laneFindingsFrom("why", { ...validWhy, changeSubject: { ...changeSubject, title: null } }),
    ).toBeUndefined();
    expect(
      laneFindingsFrom("why", {
        ...validWhy,
        changeSubject: { ...changeSubject, modifiedAt: "2026-01-01" },
      }),
    ).toBeUndefined();
  });
});

const validSource = {
  itemId: "github:acme/web#1",
  title: "Auth rewrite",
  url: "https://example.test/pr/1",
  service: "github",
  modifiedAt: 1_700_000_000_000,
};

const validGlossary = {
  kind: "glossary",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { term: "peek", limit: 5 },
  mode: "term",
  matchedVia: "exact",
  suggestions: [],
  stats: { total: 1, pending: 0, vetoed: 0, manual: 0, lastPassAt: null, truncatedSources: 0 },
  entries: [
    {
      term: "peek",
      definition: "A read that does not consume.",
      definitionSource: "snippet",
      docFreq: 6,
      score: 0.82,
      serviceSpread: 2,
      firstSeenAt: 1_600_000_000_000,
      lastSeenAt: 1_700_000_000_000,
      topSources: [validSource],
      synonyms: ["peeking"],
      nearMisses: ["peak"],
    },
  ],
};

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

const validEvidence = {
  kind: "pr",
  entityId: "e1",
  itemId: "github:acme/web#7",
  label: "Adopt SQLite WAL",
  url: "https://example.test/pr/7",
  occurredAt: 1_700_000_000_000,
};

const validDecisions = {
  kind: "decisions",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { sinceMs: 1, service: "github", minConfidence: 0.5, explain: false },
  stats: { total: 1, pending: 0, extracted: 1, vetoed: 0, lastPassAt: null, truncatedSources: 2 },
  entries: [
    {
      id: "d1",
      statement: "Use WAL mode for the index database.",
      rationale: "Concurrent readers during a sync pass.",
      alternatives: ["Rollback journal"],
      confidence: 0.9,
      decidedAt: 1_700_000_000_000,
      hasAdr: true,
      extractionSource: "snippet",
      evidence: [validEvidence],
      explain: [],
      matchedVia: "repo",
    },
  ],
};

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

const validEvidenceItem = {
  itemId: "github:acme/web#7",
  type: "pr_authored",
  serviceId: "github",
  title: "Adopt SQLite WAL",
  modifiedAt: 1_700_000_000_000,
  weight: 0.6,
};

const validExpert = {
  kind: "expert",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { topicOrFile: "src/index.ts", itemUrl: null },
  ranked: [
    {
      personId: "person:1",
      displayName: "Ada Lovelace",
      evidence: [validEvidenceItem],
      score: 0.91,
      confidence: "high",
    },
  ],
};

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

const validImpactFinding = {
  // `affectedItemId` is a `graph_entity.id`, not an item id - see findings.ts.
  // It is still accepted here (the field exists on the wire), just never
  // projected or rendered.
  category: "service",
  affectedItemId: "entity:456",
  affectedTitle: "billing-service",
  serviceId: "billing",
  hops: 1,
  pathSummary: "billing-service depends directly on payments-api",
};

const validImpact = {
  kind: "impact",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { fileOrPrUrl: "https://github.com/acme/web/pull/42" },
  startEntityId: "entity:123",
  affected: [validImpactFinding],
};

describe("impactFindingsFrom", () => {
  test("projects a valid brief, dropping the base fields and query", () => {
    expect(impactFindingsFrom(validImpact)).toEqual({
      kind: "impact",
      startEntityId: "entity:123",
      affected: validImpact.affected,
    });
  });

  test("accepts a null startEntityId - the start not resolving is a real state", () => {
    expect(impactFindingsFrom({ ...validImpact, startEntityId: null })).toEqual({
      kind: "impact",
      startEntityId: null,
      affected: validImpact.affected,
    });
  });

  test("rejects a missing startEntityId key", () => {
    const without = { ...validImpact } as Record<string, unknown>;
    delete without["startEntityId"];
    expect(impactFindingsFrom(without)).toBeUndefined();
  });

  test("rejects an unknown category", () => {
    const finding = { ...validImpactFinding, category: "database" };
    expect(impactFindingsFrom({ ...validImpact, affected: [finding] })).toBeUndefined();
  });

  test("rejects a non-numeric hops", () => {
    const finding = { ...validImpactFinding, hops: "1" };
    expect(impactFindingsFrom({ ...validImpact, affected: [finding] })).toBeUndefined();
  });

  test("rejects an element missing affectedTitle", () => {
    const finding = { ...validImpactFinding } as Record<string, unknown>;
    delete finding["affectedTitle"];
    expect(impactFindingsFrom({ ...validImpact, affected: [finding] })).toBeUndefined();
  });

  test("rejects malformed elements rather than rendering a partial list", () => {
    // The SDK-style shallow guard would admit these; ours must not (§4.3).
    expect(impactFindingsFrom({ ...validImpact, affected: [null] })).toBeUndefined();
    expect(impactFindingsFrom({ ...validImpact, affected: [42, null] })).toBeUndefined();
  });
});

describe("ImpactFindings pins the fields we read", () => {
  test("carries exactly the three projected keys", () => {
    const value: ImpactFindings = { kind: "impact", startEntityId: null, affected: [] };
    expect(Object.keys(value).sort()).toEqual(["affected", "kind", "startEntityId"]);
  });
});

const validCatchupItem = {
  itemId: "github:acme/web#9",
  title: "Cut the release branch",
  modifiedAt: 1_700_000_000_000,
  relevanceScore: 0.7,
  relevanceReasons: ["you own billing-service"],
};

const validCatchupSection = {
  serviceId: "billing-service",
  totalItemsInWindow: 1,
  items: [validCatchupItem],
};

const validCatchup = {
  kind: "catchup",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { sinceMs: 1_600_000_000_000 },
  selfPersonId: "person:1",
  involvement: {
    ownedServices: ["billing-service"],
    activeRepos: ["acme/web"],
    incidentServices: [],
    collaboratorPersonIds: ["person:2"],
  },
  sections: [validCatchupSection],
};

describe("catchupFindingsFrom", () => {
  test("projects a valid brief, dropping the base fields and query", () => {
    expect(catchupFindingsFrom(validCatchup)).toEqual({
      kind: "catchup",
      selfPersonId: "person:1",
      involvement: validCatchup.involvement,
      sections: validCatchup.sections,
    });
  });

  test("accepts a null selfPersonId - an ordinary state, not malformed input", () => {
    expect(catchupFindingsFrom({ ...validCatchup, selfPersonId: null })).toEqual({
      kind: "catchup",
      selfPersonId: null,
      involvement: validCatchup.involvement,
      sections: validCatchup.sections,
    });
  });

  test("accepts empty involvement arrays - an ordinary state, not malformed input", () => {
    const emptyInvolvement = {
      ownedServices: [],
      activeRepos: [],
      incidentServices: [],
      collaboratorPersonIds: [],
    };
    expect(catchupFindingsFrom({ ...validCatchup, involvement: emptyInvolvement })).toEqual({
      kind: "catchup",
      selfPersonId: "person:1",
      involvement: emptyInvolvement,
      sections: validCatchup.sections,
    });
  });

  test("accepts empty sections - a quiet window, not malformed input", () => {
    expect(catchupFindingsFrom({ ...validCatchup, sections: [] })).toEqual({
      kind: "catchup",
      selfPersonId: "person:1",
      involvement: validCatchup.involvement,
      sections: [],
    });
  });

  test("rejects a section whose items is not an array", () => {
    const section = { ...validCatchupSection, items: "nope" };
    expect(catchupFindingsFrom({ ...validCatchup, sections: [section] })).toBeUndefined();
  });

  test("rejects malformed items rather than rendering a partial list", () => {
    // The SDK-style shallow guard would admit these; ours must not (§4.3).
    const section = { ...validCatchupSection, items: [42, null] };
    expect(catchupFindingsFrom({ ...validCatchup, sections: [section] })).toBeUndefined();
  });

  test("rejects a non-string-array relevanceReasons", () => {
    const item = { ...validCatchupItem, relevanceReasons: [1, 2] };
    const section = { ...validCatchupSection, items: [item] };
    expect(catchupFindingsFrom({ ...validCatchup, sections: [section] })).toBeUndefined();
  });

  test("rejects a missing involvement key", () => {
    const without = { ...validCatchup } as Record<string, unknown>;
    delete without["involvement"];
    expect(catchupFindingsFrom(without)).toBeUndefined();
  });

  test("rejects a selfPersonId that is neither a string nor null", () => {
    expect(catchupFindingsFrom({ ...validCatchup, selfPersonId: 7 })).toBeUndefined();
    expect(catchupFindingsFrom({ ...validCatchup, selfPersonId: undefined })).toBeUndefined();
  });

  test("rejects an involvement field that is not a string array", () => {
    const involvement = { ...validCatchup.involvement, ownedServices: [1, 2] };
    expect(catchupFindingsFrom({ ...validCatchup, involvement })).toBeUndefined();
  });
});

describe("CatchupFindings pins the fields we read", () => {
  test("carries exactly the four projected keys", () => {
    const value: CatchupFindings = {
      kind: "catchup",
      selfPersonId: null,
      involvement: {
        ownedServices: [],
        activeRepos: [],
        incidentServices: [],
        collaboratorPersonIds: [],
      },
      sections: [],
    };
    expect(Object.keys(value).sort()).toEqual(["involvement", "kind", "sections", "selfPersonId"]);
  });
});

const validOwnershipOwner = {
  externalId: "person:1",
  label: "Ada Lovelace",
  share: 0.6,
  resolved: true,
};

const validOwnershipTarget = {
  kind: "source_file",
  displayPath: "src/index.ts",
  owners: [validOwnershipOwner],
  ownerCount: 3,
  ownersAboveFloor: 1,
  truncated: false,
};

const validOwnershipCoverage = {
  lastPassAt: 1_700_000_000_000,
  lastDurationMs: 4200,
  rootsTotal: 3,
  rootsCovered: 3,
  rootsWithRemote: 2,
  filesCovered: 120,
  filesExcluded: 4,
  servicesBound: 2,
  ownersEmitted: 9,
  entitiesReaped: 1,
};

const validOwnership = {
  kind: "ownership",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { path: "src/index.ts", service: null, itemUrl: null },
  target: validOwnershipTarget,
  parentDirectory: null,
  service: null,
  coverage: validOwnershipCoverage,
};

describe("ownershipFindingsFrom", () => {
  test("projects a valid brief, dropping the base fields, query and service", () => {
    expect(ownershipFindingsFrom(validOwnership)).toEqual({
      kind: "ownership",
      target: validOwnershipTarget,
      parentDirectory: null,
      coverage: validOwnershipCoverage,
    });
  });

  test("accepts target: null - an ordinary state, not malformed input", () => {
    expect(ownershipFindingsFrom({ ...validOwnership, target: null })).toEqual({
      kind: "ownership",
      target: null,
      parentDirectory: null,
      coverage: validOwnershipCoverage,
    });
  });

  test("accepts and keeps parentDirectory when present", () => {
    const parent = { ...validOwnershipTarget, kind: "directory", displayPath: "src" };
    expect(ownershipFindingsFrom({ ...validOwnership, parentDirectory: parent })).toEqual({
      kind: "ownership",
      target: validOwnershipTarget,
      parentDirectory: parent,
      coverage: validOwnershipCoverage,
    });
  });

  test("accepts truncated: null and preserves it as null, never coercing to false", () => {
    const target = { ...validOwnershipTarget, truncated: null };
    const result = ownershipFindingsFrom({ ...validOwnership, target });
    expect(result?.target?.truncated).toBeNull();
  });

  test("accepts ownerCount/ownersAboveFloor: null - not recorded, not zero", () => {
    const target = { ...validOwnershipTarget, ownerCount: null, ownersAboveFloor: null };
    const result = ownershipFindingsFrom({ ...validOwnership, target });
    expect(result?.target?.ownerCount).toBeNull();
    expect(result?.target?.ownersAboveFloor).toBeNull();
  });

  test("accepts empty owners - an ordinary state, not malformed input", () => {
    const target = { ...validOwnershipTarget, owners: [] };
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toEqual({
      kind: "ownership",
      target,
      parentDirectory: null,
      coverage: validOwnershipCoverage,
    });
  });

  test("rejects an owner missing resolved", () => {
    const owner = { ...validOwnershipOwner } as Record<string, unknown>;
    delete owner["resolved"];
    const target = { ...validOwnershipTarget, owners: [owner] };
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toBeUndefined();
  });

  test("rejects malformed owner elements rather than rendering a partial list", () => {
    // The SDK-style shallow guard would admit these; ours must not (§4.3).
    const target = { ...validOwnershipTarget, owners: [42, null] };
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toBeUndefined();
  });

  test("rejects an unknown target kind", () => {
    const target = { ...validOwnershipTarget, kind: "repository" };
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toBeUndefined();
  });

  test("rejects a coverage object missing a counter", () => {
    const coverage = { ...validOwnershipCoverage } as Record<string, unknown>;
    delete coverage["rootsCovered"];
    expect(ownershipFindingsFrom({ ...validOwnership, coverage })).toBeUndefined();
  });

  test("rejects a missing coverage key entirely", () => {
    const without = { ...validOwnership } as Record<string, unknown>;
    delete without["coverage"];
    expect(ownershipFindingsFrom(without)).toBeUndefined();
  });

  test("accepts coverage.lastPassAt: null - no pass has run yet", () => {
    const coverage = { ...validOwnershipCoverage, lastPassAt: null };
    expect(ownershipFindingsFrom({ ...validOwnership, coverage })?.coverage.lastPassAt).toBeNull();
  });

  test("rejects a present-but-malformed target rather than treating it as absent", () => {
    const target = { ...validOwnershipTarget } as Record<string, unknown>;
    delete target["displayPath"];
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toBeUndefined();
  });
});

describe("OwnershipFindings pins the fields we read", () => {
  test("carries exactly the four projected keys", () => {
    const value: OwnershipFindings = {
      kind: "ownership",
      target: null,
      parentDirectory: null,
      coverage: validOwnershipCoverage,
    };
    expect(Object.keys(value).sort()).toEqual(["coverage", "kind", "parentDirectory", "target"]);
  });
});

// A full `OncallBrief` off the wire (C11.2) — every lane populated, so the
// idempotence case below exercises every nested projection the guard builds.
const oncallShift = {
  userName: "Ada",
  scheduleName: "Primary",
  policyName: null,
  level: 1,
  endMs: 1_700_000_000_000,
  isMe: false,
  source: "pagerduty",
};
const validOncall = {
  kind: "oncall",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 2,
  gaps: [],
  query: { sinceMs: 1, nowMs: 2 },
  selection: "explicit",
  incident: {
    id: "P1",
    title: "db down",
    url: null,
    status: "triggered",
    severity: "P1",
    urgency: "high",
    openedAtMs: 1_699_999_000_000,
    pagerdutyServiceId: "PS",
    assigneeEmails: [],
  },
  otherActiveIncidents: [],
  syncFreshness: { lastSyncMs: 5, ageMs: 60_000, reason: null },
  onCallNow: {
    status: "ok",
    asOfMs: 3,
    shifts: [oncallShift, { ...oncallShift, userName: "Bo", source: "jsm", isMe: true }],
    next: [{ ...oncallShift, userName: "Cy", endMs: null }],
    sources: [{ source: "pagerduty", oldestFetchedMs: 1, stale: false }],
    gaps: ["incomplete service map"],
  },
  binding: { nimbusServiceId: "svc-1", pagerdutyServiceId: "PS" },
  deployment: {
    id: "d",
    title: "deploy",
    url: "https://ci.example/d",
    environment: "prod",
    startedAtMs: 10,
    conclusion: "success",
  },
  change: { id: "c", title: "PR", url: null, additions: 3, deletions: null, changedFiles: 2 },
  ciRun: { id: "r", title: "CI", url: null, conclusion: null },
  messages: [{ id: "m1", title: "msg", url: "https://chat.example/m1" }],
  priorIncidents: [
    {
      id: "p1",
      title: "prior",
      url: null,
      closed: true,
      resolvedAtMs: 7,
      resolvedByEmail: "a@b.c",
    },
  ],
  counts: { messages: 1, priorIncidents: 1 },
  truncatedCount: 0,
};

describe("laneFindingsFrom — the oncall lane", () => {
  test("routes an oncall brief to its own guard", () => {
    expect(laneFindingsFrom("oncall", validOncall)?.kind).toBe("oncall");
  });

  test("rejects a brief whose kind disagrees with the oncall lane", () => {
    expect(laneFindingsFrom("oncall", { ...validOncall, kind: "why" })).toBeUndefined();
  });
});

describe("laneFindingsFrom is idempotent over its own projection", () => {
  // `sanitiseState` (agent-run-store.ts) re-runs `laneFindingsFrom` over the
  // STORED PROJECTION on every read — not the wire object. A guard that
  // cannot parse its own output silently destroys the findings it just
  // produced, on the very next repaint. This was a real, shipped bug:
  // `decisionsFindingsFrom` read `truncatedSources` from the nested wire
  // location (`stats.truncatedSources`) but emitted it flattened onto the
  // projection, so `laneFindingsFrom("decisions", laneFindingsFrom("decisions",
  // wire))` returned `undefined` — the lane silently fell back to prose on
  // every repaint in production. `why` and `glossary` happened to survive only
  // because their projections are already flat.
  //
  // EVERY arm of `LaneFindings` is listed here so a C8.3 arm that skips this
  // property is caught immediately, the same way this one was not.
  const IDEMPOTENCE_CASES: ReadonlyArray<
    readonly [Parameters<typeof laneFindingsFrom>[0], unknown]
  > = [
    ["why", validWhy],
    ["glossary", validGlossary],
    ["decisions", validDecisions],
    ["expert", validExpert],
    ["impact", validImpact],
    ["catchup", validCatchup],
    ["ownership", validOwnership],
    ["oncall", validOncall],
    [
      "janitor",
      {
        kind: "janitor",
        agentVersion: 1,
        generatedAt: 1,
        latencyMs: 1,
        gaps: [],
        query: { resourceRef: "i-0abc123", idleDays: 14 },
        idle: false,
        proposalSuppressed: false,
        cleanupAction: null,
        peersClear: 1,
        peersTouched: [{ peerId: "p", who: "Ada", lastSeenDaysAgo: 2 }],
      },
    ],
    [
      "huddle",
      {
        kind: "huddle",
        agentVersion: 1,
        generatedAt: 1,
        latencyMs: 1,
        gaps: [],
        query: { sinceMs: 86_400_000 },
        contributions: [
          {
            peerId: "peer-1",
            who: "Ada",
            prs: [{ title: "t", snippet: "s", service: "github", modifiedAt: 1 }],
            tickets: [],
            incidents: [],
          },
        ],
      },
    ],
    [
      "excellence",
      {
        kind: "excellence",
        agentVersion: 1,
        generatedAt: 1,
        latencyMs: 1,
        gaps: [],
        query: { service: null, team: null, windowDays: 30 },
        services: [
          { id: "pay", declared: true, owners: [{ value: "team-a", source: "backstage" }] },
        ],
        change: { ok: true, value: { rows: [{ id: "pay", kind: "quiet" }], top: [] } },
        dora: { ok: false, reason: "no DORA data" },
        flags: { ok: false, reason: "no flag provider" },
        incidents: {
          ok: true,
          value: [{ id: "pay", kind: "count", open: 0, capped: false, unknown: 0, unsynced: [] }],
        },
      },
    ],
  ];

  test.each(IDEMPOTENCE_CASES)("%s round-trips through its own projection", (lane, wire) => {
    const once = laneFindingsFrom(lane, wire);
    expect(once).not.toBeUndefined();
    const twice = laneFindingsFrom(lane, once);
    expect(twice).toEqual(once);
  });
});
