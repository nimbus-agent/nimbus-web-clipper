// The oncall lane through laneFindingsFrom, and re-guarding its own output.

import { describe, expect, test } from "vitest";
import { laneFindingsFrom } from "../../../src/shared/findings-guards.ts";
import {
  validCatchup,
  validDecisions,
  validExpert,
  validGlossary,
  validImpact,
  validOwnership,
  validWhy,
} from "./findings-fixtures.ts";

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
