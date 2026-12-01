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
          omitted: { prs: 0, tickets: 0, incidents: 0 },
        },
        {
          who: null,
          prs: [],
          tickets: [],
          incidents: [item()],
          omitted: { prs: 0, tickets: 0, incidents: 0 },
        },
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

// What the gateway really sends (Nimbus agents/huddle.ts + federation/query-gate.ts):
// up to 50 items per peer PER NAMESPACE, each snippet up to 280 chars, and the same
// peer's items pushed again for every namespace it answers in. The projection bounds
// itself so an active team still fits the run store's findings budget.
describe("huddleFindingsFrom bounds a real team's answer", () => {
  const H = 3_600_000;
  const many = (n: number, over: Record<string, unknown> = {}) =>
    Array.from({ length: n }, (_, i) =>
      item({ title: `PR ${i}`, modifiedAt: 1_000 * H - i * H, ...over }),
    );
  const brief = (contribution: Record<string, unknown>) => ({
    ...validBrief(),
    contributions: [
      { peerId: "p", who: "Ada", prs: [], tickets: [], incidents: [], ...contribution },
    ],
  });

  it("keeps the five newest items per group and counts the rest", () => {
    const f = huddleFindingsFrom(brief({ prs: many(12).reverse() }));
    const c = f?.contributions[0];
    expect(c?.prs.map((i) => i.title)).toEqual(["PR 0", "PR 1", "PR 2", "PR 3", "PR 4"]);
    expect(c?.omitted).toEqual({ prs: 7, tickets: 0, incidents: 0 });
  });

  it("drops the copies a second namespace adds, and does not count them as more", () => {
    const f = huddleFindingsFrom(brief({ prs: [...many(3), ...many(3)] }));
    expect(f?.contributions[0]?.prs).toHaveLength(3);
    expect(f?.contributions[0]?.omitted.prs).toBe(0);
  });

  it("shortens a long snippet", () => {
    const f = huddleFindingsFrom(brief({ prs: [item({ snippet: "x".repeat(280) })] }));
    expect(f?.contributions[0]?.prs[0]?.snippet.length).toBeLessThanOrEqual(141);
    expect(f?.contributions[0]?.prs[0]?.snippet.endsWith("…")).toBe(true);
  });

  it("stays idempotent once bounded", () => {
    const once = huddleFindingsFrom(
      brief({ prs: [...many(12), ...many(12)], tickets: many(2, { snippet: "y".repeat(280) }) }),
    );
    expect(huddleFindingsFrom(once as unknown as Record<string, unknown>)).toEqual(once);
  });

  it("rejects a malformed omitted count", () => {
    expect(
      huddleFindingsFrom(brief({ omitted: { prs: -1, tickets: 0, incidents: 0 } })),
    ).toBeUndefined();
  });
});
