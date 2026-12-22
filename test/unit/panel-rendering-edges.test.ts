/** @vitest-environment jsdom */
// The less travelled arms of the panel's pure renderers: absent optional facts,
// cut text, and answers a guard should never have let through.
import { describe, expect, test } from "vitest";
import { INCIDENT_RESPONSE, PREREVIEW_BRIEF } from "../../scripts/screenshots/gateway-fixtures.ts";
import { renderExcellenceFindings } from "../../src/panel/findings/excellence-view.ts";
import { renderOncallFindings } from "../../src/panel/findings/oncall-view.ts";
import { renderIncidentRecord } from "../../src/panel/incident/incident-view.ts";
import { termRefusal, termStateFrom } from "../../src/panel/lane-input.ts";
import { renderLaneBody } from "../../src/panel/panel-view.ts";
import {
  PREREVIEW_NOTE_MAX,
  renderPrereviewBrief,
} from "../../src/panel/prereview/prereview-view.ts";
import type { ExcellenceFindings } from "../../src/shared/excellence.ts";
import type { OncallFindings } from "../../src/shared/findings.ts";
import { type IncidentView, parseIncidentResponseBody } from "../../src/shared/incident.ts";
import type { PrereviewBrief } from "../../src/shared/prereview.ts";
import type { LaneState } from "../../src/shared/types.ts";

const NOW = 1_800_000_000_000;

type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

function oncall(over: Partial<OncallFindings> = {}): OncallFindings {
  return {
    kind: "oncall",
    incident: { openedAtMs: NOW },
    syncFreshness: { lastSyncMs: NOW, reason: null },
    onCallNow: {
      status: "ok",
      shifts: [
        {
          userName: "Responder",
          scheduleName: null,
          policyName: null,
          level: null,
          endMs: null,
          isMe: false,
          source: "pagerduty",
        },
      ],
      next: [],
      sources: [{ source: "pagerduty", stale: false }],
      gaps: [],
    },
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

describe("a failed lane", () => {
  test("a reason with no sentence of its own draws nothing, never the raw code", () => {
    const state = { kind: "failed", reason: "not_a_reason" } as unknown as LaneState;

    const body = renderLaneBody(document, state, NOW);

    expect(body.childElementCount).toBe(0);
    expect(body.textContent).toBe("");
  });
});

describe("the on-call answer", () => {
  test("reaches its renderer through the lane body", () => {
    const state: LaneState = { kind: "done", brief: "prose", findings: oncall() };

    const body = renderLaneBody(document, state, NOW);

    expect(body.textContent).toContain("Responder");
    expect(body.querySelector(".nimbus-related__brief")).toBeNull();
  });

  test("a shift with no schedule, policy or level is just the name", () => {
    const rendered = renderOncallFindings(document, oncall(), NOW);

    expect(rendered.querySelector(".nimbus-findings__item")?.textContent).toBe("Responder");
  });
});

describe("an excellence change row", () => {
  const findings = (gap: string | null): ExcellenceFindings => ({
    kind: "excellence",
    generatedAt: NOW,
    query: { windowDays: 30 },
    services: [{ id: "svc-a", declared: true, owners: [] }],
    change: {
      ok: true,
      value: {
        rows: [
          {
            kind: "active",
            id: "svc-a",
            prs: null,
            prGap: gap,
            deploys: 2,
            deployGap: gap,
            total: 2,
          },
        ],
        top: [],
      },
    },
    dora: { ok: true, value: [] },
    flags: { ok: true, value: { kind: "unbound" } },
    incidents: { ok: true, value: [] },
    omitted: { services: 0, changeRows: 0, incidents: 0, staleKeys: 0, flagLines: 0 },
  });
  const text = (f: ExcellenceFindings): string =>
    renderExcellenceFindings(document, f, NOW).textContent ?? "";

  test("an unmeasured half without a reason says there is no data", () => {
    expect(text(findings(null))).toContain("merged PRs not measured (no data), 2 deploys");
  });

  test("a half with a reason carries it, measured or not", () => {
    expect(text(findings("forge not synced"))).toContain(
      "merged PRs not measured (forge not synced), 2 deploys (forge not synced)",
    );
  });
});

describe("an incident record", () => {
  const BASE = parseIncidentResponseBody(INCIDENT_RESPONSE) as IncidentView;
  const render = (mutate: (v: Mutable<IncidentView>) => void): HTMLElement => {
    const v = structuredClone(BASE) as unknown as Mutable<IncidentView>;
    mutate(v);
    return renderIncidentRecord(document, v as IncidentView, NOW);
  };

  test("a change with no deployment still lists the pull request", () => {
    const el = render((v) => {
      v.change.deployment = null;
      v.change.skipped = null;
    });

    expect(el.textContent).toContain("No deployment found before it opened.");
    expect(el.textContent).toContain(BASE.change.pr?.title ?? "missing fixture pr");
  });

  test("a concurrent record with no severity or service shows only what it has", () => {
    const el = render((v) => {
      v.concurrent.skipped = null;
      v.concurrent.total = 3;
      v.concurrent.records = [
        { source: "sentry", severity: null, service: null, openedAtMs: NOW - 60_000 },
      ] as Mutable<IncidentView>["concurrent"]["records"];
    });

    const row = el.querySelector(".nimbus-incident__item:not(:has(a))");
    expect(el.textContent).toContain("2 more not shown.");
    expect(el.textContent).toMatch(/sentry · opened /);
    expect(row).not.toBeNull();
  });
});

describe("a pre-review brief", () => {
  const render = (mutate: (b: Mutable<PrereviewBrief>) => void): HTMLElement => {
    const b = structuredClone(PREREVIEW_BRIEF) as unknown as Mutable<PrereviewBrief>;
    mutate(b);
    return renderPrereviewBrief(document, b as PrereviewBrief);
  };

  test("several examples of a missing companion are comma separated", () => {
    const el = render((b) => {
      const missing = b.coChanges[0];
      if (missing !== undefined) {
        const example = { itemId: "item-1", url: null, mergedAtMs: NOW };
        missing.examples = [
          { ...example, title: "First example" },
          { ...example, title: "Second example" },
        ];
      }
    });

    expect(el.textContent).toContain("First example, Second example");
  });

  test("a long review note is never cut through a surrogate pair", () => {
    const el = render((b) => {
      const note = b.reviewNotes?.[0];
      if (note !== undefined) {
        note.body = `${"a".repeat(PREREVIEW_NOTE_MAX - 1)}\u{1F600} and more`;
      }
    });

    expect(el.textContent).toContain(`${"a".repeat(PREREVIEW_NOTE_MAX - 1)}…`);
    expect(el.textContent).not.toContain("\uD83D");
  });
});

describe("termRefusal", () => {
  test("a term that was not refused reads as no term", () => {
    expect(termRefusal(termStateFrom("retry budget"))).toBe(termRefusal({ kind: "none" }));
  });
});
