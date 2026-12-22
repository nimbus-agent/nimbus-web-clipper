// Gap notes, item URL maps, synthesis provenance and laneFindingsFrom.

import { describe, expect, test } from "vitest";
import type { SynthesisProvenance, WhyFindings } from "../../../src/shared/findings.ts";
import {
  gapNotesFrom,
  gapsOfBrief,
  itemUrlMapFrom,
  laneFindingsFrom,
  synthesisFrom,
} from "../../../src/shared/findings-guards.ts";
import { validWhy } from "./findings-fixtures.ts";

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
