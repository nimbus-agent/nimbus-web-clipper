// @vitest-environment jsdom
// The incident section's frame, header and what changed before it.

import { describe, expect, test } from "vitest";
import {
  renderIncidentFrame,
  renderIncidentLoading,
} from "../../../src/panel/incident/incident-view.ts";
import type { IncidentView } from "../../../src/shared/incident.ts";
import { BASE, part, render, text, view } from "./record.ts";

describe("fixture", () => {
  test("parses", () => {
    expect(BASE).not.toBeNull();
  });
});

describe("renderIncidentFrame / renderIncidentLoading", () => {
  test("the frame carries an 'Incident record' heading outside the body it returns", () => {
    const { section, body } = renderIncidentFrame(document);
    expect(section.contains(body)).toBe(true);
    expect(text(section)).toContain("Incident record");
    expect(text(body)).toBe("");
  });

  test("loading says it is asking", () => {
    expect(text(renderIncidentLoading(document))).toMatch(/incident record/i);
  });
});

describe("header", () => {
  test("status, severity, provider open time, bound service and the record version", () => {
    const head = text(part(render(), "head"));
    expect(head).toContain("checkout latency above SLO");
    expect(head).toContain("Open");
    expect(head).toContain("P1");
    expect(head).toContain("Opened 11 min ago");
    expect(head).not.toContain("as first seen by sync");
    expect(head).toContain("Service: checkout");
    expect(head).toContain("record v3, assembled 1 min ago");
  });

  test.each([
    ["closed", "Closed"],
    ["unknown", "Status unknown"],
  ] as const)("status %s reads %s", (status, word) => {
    const head = text(
      part(
        render(
          view((v) => {
            v.trigger.status = status;
          }),
        ),
        "head",
      ),
    );
    expect(head).toContain(word);
  });

  test("severity null: no severity shown", () => {
    const head = text(
      part(
        render(
          view((v) => {
            v.trigger.severity = null;
          }),
        ),
        "head",
      ),
    );
    expect(head).not.toContain("P1");
    expect(head).not.toContain("·  ·");
  });

  test("observed open time is marked as first seen by sync", () => {
    const head = text(
      part(
        render(
          view((v) => {
            v.trigger.opened = { ms: 1_760_000_000_000, basis: "observed" };
          }),
        ),
        "head",
      ),
    );
    expect(head).toContain("Opened 11 min ago, as first seen by sync");
  });

  test("basis none: open time unknown", () => {
    const head = text(
      part(
        render(
          view((v) => {
            v.trigger.opened = { ms: null, basis: "none" };
          }),
        ),
        "head",
      ),
    );
    expect(head).toContain("Open time unknown");
    expect(head).not.toContain("Opened");
  });

  test.each([
    ["excluded", "Excluded from incident binding."],
    ["unknown", "No service matched this incident."],
    ["metadata_unreadable", "The item's metadata couldn't be read, so no service is bound."],
    [null, "No service is bound."],
  ] as const)("unbound %s reads %s", (reason, wording) => {
    const head = text(
      part(
        render(
          view((v) => {
            v.binding = { bound: false, service: null, unboundReason: reason };
          }),
        ),
        "head",
      ),
    );
    expect(head).toContain(wording);
    expect(head).not.toContain("Service:");
  });

  test("the trigger title is a link when its url is https", () => {
    const a = part(render(), "head")?.querySelector("a");
    expect(a?.getAttribute("href")).toBe("https://acme.pagerduty.com/incidents/Q1ABC");
    expect(text(a ?? null)).toBe("checkout latency above SLO");
  });

  test("markup in a title stays text", () => {
    const el = render(
      view((v) => {
        v.trigger.title = "<img src=x onerror=1>";
        const p = v.prior.incidents[0];
        if (p) p.title = "<img src=x onerror=1>";
      }),
    );
    expect(el.querySelector("img")).toBeNull();
    expect(text(el)).toContain("<img src=x onerror=1>");
  });
});

describe("what changed before it", () => {
  const change = (v: IncidentView): string => text(part(render(v), "change"));

  test.each([
    ["unbound", "Not checked: it needs a bound service."],
    ["no_open_time", "Not checked: the open time is unknown."],
  ] as const)("skipped %s says why, never 'nothing found'", (skipped, why) => {
    const t = change(
      view((v) => {
        v.change = { skipped, deployment: null, graphCorrelated: null, pr: null, ci: null };
      }),
    );
    expect(t).toContain(why);
    expect(t).not.toContain("No deployment found");
  });

  test("deployment, PR and CI run, each with its facts", () => {
    const el = part(render(), "change") as HTMLElement;
    const t = text(el);
    expect(t).toContain("What changed before it");
    expect(t).toContain("Deploy checkout 1.4.2");
    expect(t).toContain("production, success, 15 min before it opened");
    expect(t).toContain("Timing only, not a proven cause.");
    expect(t).toContain("Cache cart totals");
    expect(t).toMatch(/merged \d+ (min|hours?) ago/);
    expect(t).toContain("+120/−30");
    expect(t).toContain("4 files");
    expect(t).toContain("build #7");
    expect(t).toContain("Corroborated by the change graph.");
    const hrefs = [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual([
      "https://github.com/acme/checkout/deployments/1",
      "https://github.com/acme/checkout/pull/12",
    ]);
  });

  test("a CI run with url: null is plain text, not a link", () => {
    const el = part(render(), "change") as HTMLElement;
    const links = [...el.querySelectorAll("a")].map((a) => text(a));
    expect(links).not.toContain("build #7");
    expect(text(el)).toContain("build #7");
  });

  test("a non-http(s) url never becomes a link", () => {
    const el = part(
      render(
        view((v) => {
          if (v.change.deployment) v.change.deployment.url = "javascript:alert(1)";
        }),
      ),
      "change",
    ) as HTMLElement;
    expect([...el.querySelectorAll("a")].map((a) => text(a))).not.toContain(
      "Deploy checkout 1.4.2",
    );
  });

  test("PR and CI are each optional", () => {
    const t = change(
      view((v) => {
        v.change.pr = null;
        v.change.ci = null;
      }),
    );
    expect(t).toContain("Deploy checkout 1.4.2");
    expect(t).not.toContain("Cache cart totals");
    expect(t).not.toContain("build #7");
  });

  test("PR facts that are null are left out", () => {
    const t = change(
      view((v) => {
        if (v.change.pr) {
          v.change.pr.mergedAtMs = null;
          v.change.pr.additions = null;
          v.change.pr.changedFiles = null;
        }
        if (v.change.ci) v.change.ci.conclusion = null;
      }),
    );
    expect(t).toContain("Cache cart totals");
    expect(t).not.toContain("merged");
    expect(t).not.toContain("+120");
    expect(t).not.toContain("files");
  });

  test("graphCorrelated false or null: no corroboration line", () => {
    for (const g of [false, null]) {
      const t = change(
        view((v) => {
          v.change.graphCorrelated = g;
        }),
      );
      expect(t).not.toContain("Corroborated");
    }
  });

  test("no deployment: says so", () => {
    const t = change(
      view((v) => {
        v.change = { skipped: null, deployment: null, graphCorrelated: null, pr: null, ci: null };
      }),
    );
    expect(t).toContain("No deployment found before it opened.");
  });
});
