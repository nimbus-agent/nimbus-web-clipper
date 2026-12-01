import { describe, expect, it } from "vitest";
import { janitorFindingsFrom } from "../../src/shared/findings-guards.ts";

function validBrief(): Record<string, unknown> {
  return {
    kind: "janitor",
    agentVersion: 1,
    generatedAt: 1,
    latencyMs: 2,
    gaps: [],
    query: { resourceRef: "arn:aws:s3:::legacy-reports", idleDays: 14 },
    idle: false,
    proposalSuppressed: false,
    cleanupAction: null,
    peersClear: 2,
    peersTouched: [
      { peerId: "peer-7f3a", who: "Ada", lastSeenDaysAgo: 3 },
      { peerId: "peer-b2", who: null, lastSeenDaysAgo: null },
    ],
  };
}

describe("janitorFindingsFrom", () => {
  it("projects a brief, dropping peer ids, the cleanup action and the echoed ref", () => {
    const f = janitorFindingsFrom(validBrief());
    expect(f).toEqual({
      kind: "janitor",
      query: { idleDays: 14 },
      idle: false,
      proposalSuppressed: false,
      peersClear: 2,
      peersTouched: [
        { who: "Ada", lastSeenDaysAgo: 3 },
        { who: null, lastSeenDaysAgo: null },
      ],
    });
    const text = JSON.stringify(f);
    expect(text).not.toContain("peer-");
    expect(text).not.toContain("cleanupAction");
    expect(text).not.toContain("legacy-reports");
  });

  it("is idempotent over its own output", () => {
    const once = janitorFindingsFrom(validBrief());
    expect(once).not.toBeUndefined();
    expect(janitorFindingsFrom(once as unknown as Record<string, unknown>)).toEqual(once);
  });

  it.each([
    ["idleDays 0", { query: { idleDays: 0 } }],
    ["idleDays 1.5", { query: { idleDays: 1.5 } }],
    ["idleDays -1", { query: { idleDays: -1 } }],
    ["idleDays NaN", { query: { idleDays: Number.NaN } }],
    ["no query", { query: undefined }],
    ["a non-boolean idle", { idle: "no" }],
    ["a non-boolean proposalSuppressed", { proposalSuppressed: 1 }],
    ["peersClear -1", { peersClear: -1 }],
    ["peersClear 1.5", { peersClear: 1.5 }],
    ["peersTouched not an array", { peersTouched: {} }],
    ["lastSeenDaysAgo -1", { peersTouched: [{ peerId: "p", who: "A", lastSeenDaysAgo: -1 }] }],
    ["lastSeenDaysAgo 1.5", { peersTouched: [{ peerId: "p", who: "A", lastSeenDaysAgo: 1.5 }] }],
    [
      "lastSeenDaysAgo a string",
      { peersTouched: [{ peerId: "p", who: "A", lastSeenDaysAgo: "3" }] },
    ],
    ["who a number", { peersTouched: [{ peerId: "p", who: 3, lastSeenDaysAgo: 1 }] }],
  ])("rejects %s", (_label, over) => {
    expect(janitorFindingsFrom({ ...validBrief(), ...over })).toBeUndefined();
  });
});
