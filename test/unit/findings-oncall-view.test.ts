/** @vitest-environment jsdom */
import { describe, expect, test } from "vitest";
import { renderOncallFindings } from "../../src/panel/findings/oncall-view.ts";
import type { OncallFindings, OncallShiftView } from "../../src/shared/findings.ts";

const NOW = 1_800_000_000_000;

function shift(over: Partial<OncallShiftView> = {}): OncallShiftView {
  return {
    userName: "Ada Lovelace",
    scheduleName: "Primary",
    policyName: null,
    level: 1,
    endMs: null,
    isMe: false,
    source: "pagerduty",
    ...over,
  };
}

function onCall(over: Partial<NonNullable<OncallFindings["onCallNow"]>> = {}) {
  return {
    status: "ok" as const,
    shifts: [shift()],
    next: [],
    sources: [{ source: "pagerduty" as const, stale: false }],
    gaps: [],
    ...over,
  };
}

function findings(over: Partial<OncallFindings> = {}): OncallFindings {
  return {
    kind: "oncall",
    incident: { openedAtMs: NOW },
    syncFreshness: { lastSyncMs: NOW - 4 * 60_000, reason: null },
    onCallNow: onCall(),
    binding: { nimbusServiceId: "svc-1", pagerdutyServiceId: "PSVC1" },
    deployment: null,
    change: null,
    ciRun: null,
    messages: [],
    priorIncidents: [],
    counts: { messages: 0, priorIncidents: 0 },
    ...over,
  };
}

function text(f: OncallFindings): string {
  return renderOncallFindings(document, f, NOW).textContent ?? "";
}

const link = (n: number) => ({ title: `Item ${n}`, url: `https://example.com/${n}` });

describe("renderOncallFindings", () => {
  test.each([
    [
      onCall({ status: "none_on_call", shifts: [] }),
      "Nobody is on call for this service right now.",
    ],
    [
      onCall({ status: "no_match", shifts: [] }),
      "Shift data is indexed, but none covers this service.",
    ],
    [onCall({ status: "no_data", shifts: [] }), "No on-call shifts are indexed."],
    [null, "This incident names no PagerDuty service, so on-call could not be looked up."],
  ])("shows each on-call status in words (%#)", (onCallNow, sentence) => {
    const t = text(findings({ onCallNow }));
    expect(t).toContain(sentence);
    if (onCallNow !== null && onCallNow.status !== "none_on_call") {
      expect(t).not.toContain("Nobody");
    }
  });

  test("shows an ok shift and Next rows for none_on_call", () => {
    expect(text(findings())).toContain("Ada Lovelace");
    const t = text(
      findings({
        onCallNow: onCall({
          status: "none_on_call",
          shifts: [],
          next: [shift({ userName: "Bob" })],
        }),
      }),
    );
    expect(t).toContain("Next:");
    expect(t).toContain("Bob");
  });

  test("marks the reader's own shift (you)", () => {
    expect(text(findings({ onCallNow: onCall({ shifts: [shift({ isMe: true })] }) }))).toContain(
      "(you)",
    );
    expect(text(findings())).not.toContain("(you)");
  });

  test("omits until when endMs is null, shows it when set", () => {
    expect(text(findings())).not.toContain("until");
    expect(text(findings({ onCallNow: onCall({ shifts: [shift({ endMs: NOW })] }) }))).toContain(
      "until",
    );
  });

  test("a shift ending on another day says which day, not just the hour", () => {
    const until = (endMs: number): string => {
      const t = text(findings({ onCallNow: onCall({ shifts: [shift({ endMs })] }) }));
      const at = t.indexOf("until");
      expect(at).toBeGreaterThanOrEqual(0);
      return t.slice(at);
    };
    expect(until(NOW + 5 * 24 * 3_600_000)).not.toBe(until(NOW));
  });

  test("names a stale source", () => {
    const t = text(
      findings({
        onCallNow: onCall({
          sources: [
            { source: "pagerduty", stale: true },
            { source: "jsm", stale: true },
          ],
        }),
      }),
    );
    expect(t).toContain("(PagerDuty shift data is stale)");
    expect(t).toContain("(Jira Service Management shift data is stale)");
  });

  test("lists onCallNow.gaps verbatim", () => {
    expect(text(findings({ onCallNow: onCall({ gaps: ["Service map incomplete"] }) }))).toContain(
      "Service map incomplete",
    );
  });

  test.each([
    [{ lastSyncMs: NOW - 4 * 60_000, reason: null }, "PagerDuty synced 4 min ago"],
    [
      { lastSyncMs: null, reason: "no_sync_record" as const },
      "PagerDuty has never been set up to sync, so this may not be current.",
    ],
    [
      { lastSyncMs: null, reason: "never_synced" as const },
      "PagerDuty has not finished a sync yet, so this may not be current.",
    ],
    [{ lastSyncMs: null, reason: null }, "When PagerDuty last synced is unknown."],
  ])("sync freshness %#", (syncFreshness, sentence) => {
    expect(text(findings({ syncFreshness }))).toContain(sentence);
  });

  const deployment = {
    ...link(1),
    environment: "prod",
    startedAtMs: NOW - 5 * 60_000,
    conclusion: "success",
  };

  test("says the deploy is timing, not a cause", () => {
    expect(text(findings({ deployment }))).toContain("timing, not a cause");
  });

  test("unmapped binding replaces deploy, change and CI with one sentence", () => {
    const t = text(
      findings({
        binding: { nimbusServiceId: null, pagerdutyServiceId: "PSVC1" },
        deployment,
        change: { ...link(2), additions: 1, deletions: 1, changedFiles: 1 },
        ciRun: { ...link(3), conclusion: "success" },
      }),
    );
    expect(t).toContain(
      "This PagerDuty service is not mapped to a Nimbus service, so deploys, changes and CI were not looked up.",
    );
    expect(t).not.toContain("CI:");
    expect(t).not.toContain("Item 1");
    expect(t).not.toContain("prod ·");
    expect(t).not.toContain("Item 2");
    expect(t).not.toContain("No deploy before");
  });

  test("an unmapped binding says chat was not searched, and claims no count", () => {
    const t = text(findings({ binding: { nimbusServiceId: null, pagerdutyServiceId: "PSVC1" } }));
    expect(t).toContain(
      "This PagerDuty service is not mapped to a Nimbus service, so chat was not searched.",
    );
    expect(t).not.toContain("0 messages");
    expect(t).not.toContain("No chat mentioning");
  });

  test("no PagerDuty service: deploys and earlier incidents were not looked up", () => {
    const t = text(
      findings({
        onCallNow: null,
        binding: { nimbusServiceId: null, pagerdutyServiceId: null },
        deployment,
      }),
    );
    expect(t).toContain(
      "This incident names no PagerDuty service, so deploys, changes and CI were not looked up.",
    );
    expect(t).toContain(
      "This incident names no PagerDuty service, so earlier incidents were not looked up.",
    );
    expect(t).not.toContain("not mapped to a Nimbus service, so deploys");
    expect(t).not.toContain("prod ·");
    expect(t).not.toContain("No earlier incidents");
    expect(t).not.toContain("on this service · 0");
  });

  test("no open time: nothing could be placed before the incident", () => {
    const t = text(findings({ incident: { openedAtMs: null }, deployment }));
    expect(t).toContain(
      "This incident has no recorded open time, so no deploy could be placed before it.",
    );
    expect(t).toContain(
      "This incident has no recorded open time, so earlier incidents could not be placed before it.",
    );
    expect(t).not.toContain("NaN");
    expect(t).not.toContain("prod ·");
    expect(t).not.toContain("No deploy before");
    expect(t).not.toContain("No earlier incidents");
    expect(t).not.toContain("on this service · 0");
  });

  test("mapped but no deploy says so", () => {
    expect(text(findings())).toContain("No deploy before the alert is indexed for this service.");
  });

  test("deploy row measures time before the alert", () => {
    expect(text(findings({ deployment }))).toContain("prod · 5m before the alert · success");
  });

  test("a deploy after the alert falls back to the deploy's own time", () => {
    const t = text(findings({ incident: { openedAtMs: NOW - 10 * 60_000 }, deployment }));
    expect(t).toContain("started 5 min ago");
  });

  test("no matching change says so", () => {
    expect(text(findings({ deployment }))).toContain("No pull request matched this deploy.");
  });

  test("omits null diff counts rather than printing zero", () => {
    const t = text(
      findings({
        deployment,
        change: { ...link(2), additions: 12, deletions: null, changedFiles: null },
      }),
    );
    expect(t).toContain("+12");
    expect(t).not.toContain("−");
    expect(t).not.toContain("null");
    expect(t).not.toContain("0 files");
  });

  test("a pull request with no added-line count still shows the other counts", () => {
    const t = text(
      findings({
        deployment,
        change: { ...link(2), additions: null, deletions: 3, changedFiles: 4 },
      }),
    );
    expect(t).toContain("−3 4 files");
    expect(t).not.toContain("+");
  });

  test("a pull request with no diff counts at all gets no count line", () => {
    const rowOf = (additions: number | null) =>
      renderOncallFindings(
        document,
        findings({
          deployment,
          change: { ...link(2), additions, deletions: null, changedFiles: null },
        }),
        NOW,
      ).querySelector('a[href="https://example.com/2"]')?.parentElement;

    // With one count the row has a second part; with none it is the link alone.
    expect(rowOf(12)?.childElementCount).toBe(2);
    expect(rowOf(null)?.childElementCount).toBe(1);
  });

  test("prints all diff counts when present", () => {
    const t = text(
      findings({
        deployment,
        change: { ...link(2), additions: 12, deletions: 3, changedFiles: 4 },
      }),
    );
    expect(t).toContain("+12");
    expect(t).toContain("−3");
    expect(t).toContain("4 files");
  });

  test("CI with no conclusion says no result yet", () => {
    expect(text(findings({ deployment, ciRun: { ...link(3), conclusion: null } }))).toContain(
      "CI: no result yet",
    );
    expect(text(findings({ deployment, ciRun: { ...link(3), conclusion: "failure" } }))).toContain(
      "CI: failure",
    );
  });

  test("caps lists at three and shows the gateway's total", () => {
    const el = renderOncallFindings(
      document,
      findings({
        messages: [1, 2, 3, 4, 5, 6, 7].map(link),
        counts: { messages: 7, priorIncidents: 0 },
      }),
      NOW,
    );
    expect(el.textContent).toContain("Chat (24 h) · 7 messages");
    expect(el.textContent).toContain("(+4 more)");
    expect(el.textContent).toContain("Item 3");
    expect(el.textContent).not.toContain("Item 4");
    expect(el.querySelectorAll("a")).toHaveLength(3);
  });

  test("one message is singular", () => {
    const t = text(findings({ messages: [link(1)], counts: { messages: 1, priorIncidents: 0 } }));
    expect(t).toContain("Chat (24 h) · 1 message");
    expect(t).not.toContain("1 messages");
  });

  const priors = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      ...link(i + 1),
      closed: true,
      resolvedAtMs: null,
      resolvedByEmail: null,
    }));

  test("a saturated prior count says at least, and or more", () => {
    const t = text(
      findings({ priorIncidents: priors(10), counts: { messages: 0, priorIncidents: 11 } }),
    );
    expect(t).toContain("Earlier incidents on this service · at least 11");
    expect(t).toContain("(+8 or more)");
  });

  test("an exact prior count stays exact", () => {
    const t = text(
      findings({ priorIncidents: priors(5), counts: { messages: 0, priorIncidents: 5 } }),
    );
    expect(t).toContain("Earlier incidents on this service · 5");
    expect(t).not.toContain("at least");
    expect(t).toContain("(+2 more)");
    expect(t).not.toContain("or more");
  });

  test("zero counts render their empty sentences", () => {
    const t = text(findings());
    expect(t).toContain("No earlier incidents on this service.");
    expect(t).toContain("No chat mentioning this service in the last 24 hours.");
    expect(t).not.toContain("more)");
  });

  test("prior incident statuses", () => {
    const t = text(
      findings({
        priorIncidents: [
          {
            ...link(1),
            closed: true,
            resolvedAtMs: NOW - 2 * 3_600_000,
            resolvedByEmail: "a@x.io",
          },
          { ...link(2), closed: true, resolvedAtMs: null, resolvedByEmail: "b@x.io" },
          { ...link(3), closed: true, resolvedAtMs: null, resolvedByEmail: null },
        ],
        counts: { messages: 0, priorIncidents: 3 },
      }),
    );
    expect(t).toContain("Earlier incidents on this service · 3");
    expect(t).toContain("closed 2 hours ago by a@x.io");
    expect(t).toContain("closed by b@x.io");
    expect(t).toMatch(/Item 3closed(?! by)/);
  });

  test("an open prior incident says still open", () => {
    const t = text(
      findings({
        priorIncidents: [{ ...link(1), closed: false, resolvedAtMs: null, resolvedByEmail: null }],
        counts: { messages: 0, priorIncidents: 1 },
      }),
    );
    expect(t).toContain("still open");
  });

  test("an unsafe url renders as plain text", () => {
    const el = renderOncallFindings(
      document,
      findings({
        messages: [{ title: "Evil", url: "javascript:alert(1)" }],
        counts: { messages: 1, priorIncidents: 0 },
      }),
      NOW,
    );
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("Evil");
  });
});
