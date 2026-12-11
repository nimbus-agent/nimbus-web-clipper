import { describe, expect, it } from "vitest";
import { oncallFindingsFrom } from "../../src/shared/findings-guards.ts";

const shift = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  userName: "Ada",
  scheduleName: "Primary",
  policyName: null,
  level: 1,
  endMs: 1_700_000_000_000,
  isMe: false,
  source: "pagerduty",
  ...over,
});

function validBrief(): Record<string, unknown> {
  return {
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
      shifts: [shift(), shift({ userName: "Bo", source: "jsm", endMs: null, isMe: true })],
      next: [],
      sources: [{ source: "pagerduty", oldestFetchedMs: 1, stale: false }],
      gaps: ["incomplete service map"],
    },
    binding: { nimbusServiceId: "svc-1", pagerdutyServiceId: "PS" },
    deployment: {
      id: "d",
      title: "deploy",
      url: "https://x/d",
      environment: "prod",
      startedAtMs: 10,
      conclusion: "success",
    },
    change: {
      id: "c",
      title: "PR",
      url: null,
      additions: 3,
      deletions: null,
      changedFiles: 2,
    },
    ciRun: { id: "r", title: "CI", url: null, conclusion: null },
    messages: Array.from({ length: 7 }, (_, i) => ({
      id: `m${i}`,
      title: `msg ${i}`,
      url: null,
    })),
    priorIncidents: Array.from({ length: 4 }, (_, i) => ({
      id: `p${i}`,
      title: `prior ${i}`,
      url: null,
      closed: true,
      resolvedAtMs: 7,
      resolvedByEmail: "a@b.c",
    })),
    counts: { messages: 7, priorIncidents: 4 },
    truncatedCount: 0,
  };
}

function allNullBrief(): Record<string, unknown> {
  return {
    ...validBrief(),
    onCallNow: null,
    deployment: null,
    change: null,
    ciRun: null,
    syncFreshness: { lastSyncMs: null, ageMs: null, reason: "never_synced" },
    binding: { nimbusServiceId: null, pagerdutyServiceId: null },
    messages: [],
    priorIncidents: [],
    counts: { messages: 0, priorIncidents: 0 },
  };
}

type Wire = Record<string, unknown>;
const o = (v: unknown): Wire => v as Wire;
const first = (v: unknown): Wire => (v as Wire[])[0] as Wire;

function mutate(fn: (b: Wire) => void): Wire {
  const b = validBrief();
  fn(b);
  return b;
}

describe("oncallFindingsFrom", () => {
  it("accepts a full brief and projects it", () => {
    const f = oncallFindingsFrom(validBrief());
    expect(f?.kind).toBe("oncall");
    expect(f?.binding).toEqual({ nimbusServiceId: "svc-1", pagerdutyServiceId: "PS" });
    expect(f?.syncFreshness).toEqual({ lastSyncMs: 5, reason: null });
    expect(f?.incident).toEqual({ openedAtMs: 1_699_999_000_000 });
    expect(f?.counts).toEqual({ messages: 7, priorIncidents: 4 });
    expect(f?.onCallNow?.shifts.length).toBe(2);
    expect(f).not.toHaveProperty("selection");
    expect(f).not.toHaveProperty("truncatedCount");
  });

  it("accepts onCallNow: null, null lanes and an unmapped binding", () => {
    const f = oncallFindingsFrom(allNullBrief());
    expect(f?.onCallNow).toBeNull();
    expect(f?.deployment).toBeNull();
    expect(f?.change).toBeNull();
    expect(f?.ciRun).toBeNull();
    expect(f?.binding).toEqual({ nimbusServiceId: null, pagerdutyServiceId: null });
    expect(f?.syncFreshness).toEqual({ lastSyncMs: null, reason: "never_synced" });
  });

  it.each([
    [
      "onCallNow.status busy",
      (b: Wire) => {
        o(b["onCallNow"])["status"] = "busy";
      },
    ],
    [
      "syncFreshness.reason stale",
      (b: Wire) => {
        o(b["syncFreshness"])["reason"] = "stale";
      },
    ],
    [
      "shift source opsgenie",
      (b: Wire) => {
        first(o(b["onCallNow"])["shifts"])["source"] = "opsgenie";
      },
    ],
    [
      "counts missing",
      (b: Wire) => {
        delete b["counts"];
      },
    ],
    [
      "counts.messages -1",
      (b: Wire) => {
        o(b["counts"])["messages"] = -1;
      },
    ],
    [
      "counts.messages 1.5",
      (b: Wire) => {
        o(b["counts"])["messages"] = 1.5;
      },
    ],
    [
      "messages title 3",
      (b: Wire) => {
        b["messages"] = [{ title: 3 }];
      },
    ],
    [
      "incident missing",
      (b: Wire) => {
        delete b["incident"];
      },
    ],
    [
      "incident.openedAtMs x",
      (b: Wire) => {
        o(b["incident"])["openedAtMs"] = "x";
      },
    ],
    [
      "deployment.startedAtMs null",
      (b: Wire) => {
        o(b["deployment"])["startedAtMs"] = null;
      },
    ],
    [
      "priorIncidents[0].closed yes",
      (b: Wire) => {
        first(b["priorIncidents"])["closed"] = "yes";
      },
    ],
    [
      "sources[0].stale yes",
      (b: Wire) => {
        first(o(b["onCallNow"])["sources"])["stale"] = "yes";
      },
    ],
    [
      "sources[0].source opsgenie",
      (b: Wire) => {
        first(o(b["onCallNow"])["sources"])["source"] = "opsgenie";
      },
    ],
    [
      "onCallNow.gaps [1]",
      (b: Wire) => {
        o(b["onCallNow"])["gaps"] = [1];
      },
    ],
    [
      "binding.pagerdutyServiceId 3",
      (b: Wire) => {
        o(b["binding"])["pagerdutyServiceId"] = 3;
      },
    ],
    [
      "binding.pagerdutyServiceId missing",
      (b: Wire) => {
        delete o(b["binding"])["pagerdutyServiceId"];
      },
    ],
    [
      "syncFreshness.lastSyncMs x",
      (b: Wire) => {
        o(b["syncFreshness"])["lastSyncMs"] = "x";
      },
    ],
  ])("rejects %s", (_name, fn) => {
    expect(oncallFindingsFrom(mutate(fn))).toBeUndefined();
  });

  // [name, holder of the member, member, bad value]; the holder is looked up from the brief.
  it.each<[string, "root" | "onCallNow" | "change" | "ciRun", string, unknown]>([
    ["shifts is not an array", "onCallNow", "shifts", "x"],
    ["a shift is malformed", "onCallNow", "shifts", [{}]],
    ["sources is not an array", "onCallNow", "sources", {}],
    ["messages is not an array", "root", "messages", {}],
    ["a message is malformed", "root", "messages", [{ id: 1 }]],
    ["priorIncidents is not an array", "root", "priorIncidents", "x"],
    ["a prior incident is malformed", "root", "priorIncidents", [{}]],
    ["change is not an object", "root", "change", 5],
    ["change counts are not numbers", "change", "additions", "3"],
    ["ciRun is not an object", "root", "ciRun", "x"],
    ["ciRun conclusion is not a string", "ciRun", "conclusion", 1],
  ])("rejects a malformed lane member: %s", (_name, holder, member, bad) => {
    const brief = mutate((b) => {
      const target = holder === "root" ? b : o(b[holder]);
      target[member] = bad;
    });
    expect(oncallFindingsFrom(brief)).toBeUndefined();
  });

  it.each([
    ["full", validBrief],
    ["all-null", allNullBrief],
  ])("round-trips through its own projection (%s)", (_n, make) => {
    const projection = oncallFindingsFrom(make());
    expect(projection).toBeDefined();
    expect(oncallFindingsFrom(projection as unknown as Record<string, unknown>)).toEqual(
      projection,
    );
  });

  it("ignores unknown extra members", () => {
    const b = validBrief();
    const f = oncallFindingsFrom({
      ...b,
      future: 1,
      incident: { ...(b["incident"] as object), extra: true },
    });
    expect(f).toBeDefined();
    expect(f?.incident).toEqual({ openedAtMs: 1_699_999_000_000 });
  });
});
