import { describe, expect, it } from "vitest";
import { huddleFindingsFrom } from "../../src/shared/findings-guards.ts";

const item = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  title: "Fix the flaky login test",
  snippet: "Retries the token refresh once",
  service: "github",
  modifiedAt: 1_700_000_000_000,
  ...over,
});

function validBrief(): Record<string, unknown> {
  return {
    kind: "huddle",
    agentVersion: 1,
    generatedAt: 1,
    latencyMs: 2,
    gaps: [],
    query: { sinceMs: 86_400_000 },
    contributions: [
      {
        peerId: "peer-7f3a9c",
        who: "Ada",
        prs: [item()],
        tickets: [item({ title: "PROJ-12", service: "jira" })],
        incidents: [],
      },
      { peerId: "peer-b2", who: null, prs: [], tickets: [], incidents: [item()] },
    ],
  };
}

describe("huddleFindingsFrom", () => {
  it("projects a full brief and drops every peerId", () => {
    const f = huddleFindingsFrom(validBrief());
    expect(f).toEqual({
      kind: "huddle",
      query: { sinceMs: 86_400_000 },
      contributions: [
        {
          who: "Ada",
          prs: [item()],
          tickets: [item({ title: "PROJ-12", service: "jira" })],
          incidents: [],
        },
        { who: null, prs: [], tickets: [], incidents: [item()] },
      ],
    });
    expect(JSON.stringify(f)).not.toContain("peer");
  });

  it("drops fields an item carries beyond the four it keeps", () => {
    const brief = validBrief();
    brief["contributions"] = [
      { peerId: "p", who: "Ada", prs: [item({ url: "https://x" })], tickets: [], incidents: [] },
    ];
    expect(JSON.stringify(huddleFindingsFrom(brief))).not.toContain("https://x");
  });

  it("is idempotent over its own output", () => {
    const once = huddleFindingsFrom(validBrief());
    expect(once).not.toBeUndefined();
    expect(huddleFindingsFrom(once as unknown as Record<string, unknown>)).toEqual(once);
  });

  it.each([
    ["a non-finite modifiedAt", item({ modifiedAt: Number.NaN })],
    ["a non-string title", item({ title: 7 })],
    ["a non-string snippet", item({ snippet: null })],
    ["a non-string service", item({ service: undefined })],
  ])("rejects an item with %s", (_label, bad) => {
    const brief = validBrief();
    brief["contributions"] = [{ peerId: "p", who: "Ada", prs: [bad], tickets: [], incidents: [] }];
    expect(huddleFindingsFrom(brief)).toBeUndefined();
  });

  it("rejects contributions that are not an array", () => {
    expect(huddleFindingsFrom({ ...validBrief(), contributions: {} })).toBeUndefined();
  });

  it("rejects a contribution with a non-string, non-null who", () => {
    const brief = validBrief();
    brief["contributions"] = [{ peerId: "p", who: 3, prs: [], tickets: [], incidents: [] }];
    expect(huddleFindingsFrom(brief)).toBeUndefined();
  });

  it("rejects a contribution missing a group", () => {
    const brief = validBrief();
    brief["contributions"] = [{ peerId: "p", who: "Ada", prs: [], tickets: [] }];
    expect(huddleFindingsFrom(brief)).toBeUndefined();
  });

  it.each([
    ["missing", {}],
    ["zero", { sinceMs: 0 }],
    ["negative", { sinceMs: -1 }],
    ["infinite", { sinceMs: Number.POSITIVE_INFINITY }],
    ["a string", { sinceMs: "86400000" }],
  ])("rejects a query.sinceMs that is %s", (_label, query) => {
    expect(huddleFindingsFrom({ ...validBrief(), query })).toBeUndefined();
  });

  it("rejects a missing query", () => {
    const { query: _q, ...rest } = validBrief();
    expect(huddleFindingsFrom(rest)).toBeUndefined();
  });
});
