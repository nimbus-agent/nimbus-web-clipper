/** @vitest-environment jsdom */
// test/unit/incident-view.test.ts
import { describe, expect, test, vi } from "vitest";
import { INCIDENT_RESPONSE } from "../../scripts/screenshots/gateway-fixtures.ts";
import { INCIDENT_CSS } from "../../src/panel/incident/incident-css.ts";
import {
  INCIDENT_FAILURE_COPY,
  renderIncidentFailure,
  renderIncidentFrame,
  renderIncidentLoading,
  renderIncidentRecord,
} from "../../src/panel/incident/incident-view.ts";
import { type IncidentView, parseIncidentResponseBody } from "../../src/shared/incident.ts";
import type { IncidentResponse } from "../../src/shared/messages.ts";

type Failure = Extract<IncidentResponse, { ok: false }>;
type FailureBody = Failure extends infer F
  ? F extends Failure
    ? Omit<F, "kind" | "ok">
    : never
  : never;

type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

const BASE = parseIncidentResponseBody(INCIDENT_RESPONSE) as IncidentView;
/** One minute after the fixture was assembled; the trigger opened 10 min before that. */
const NOW = 1_760_000_600_000 + 60_000;
const HOUR = 60 * 60 * 1000;

function view(mutate: (v: Mutable<IncidentView>) => void = () => {}): IncidentView {
  const v = structuredClone(BASE) as unknown as Mutable<IncidentView>;
  mutate(v);
  return v as IncidentView;
}

const text = (el: Element | null): string => el?.textContent ?? "";
const render = (v: IncidentView = BASE): HTMLElement => renderIncidentRecord(document, v, NOW);
const part = (el: HTMLElement, cls: string): HTMLElement | null =>
  el.querySelector<HTMLElement>(`.nimbus-incident__${cls}`);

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

describe("open at the same time", () => {
  test("lists each concurrent record as plain text", () => {
    const el = part(render(), "concurrent") as HTMLElement;
    const t = text(el);
    expect(t).toContain("Open at the same time");
    expect(t).toContain("sentry");
    expect(t).toContain("checkout");
    expect(t).toContain("opened 6 min ago");
    expect(el.querySelector("a")).toBeNull();
  });

  test("severity is shown when present", () => {
    const t = text(
      part(
        render(
          view((v) => {
            const r = v.concurrent.records[0];
            if (r) r.severity = "P2";
          }),
        ),
        "concurrent",
      ),
    );
    expect(t).toContain("P2");
  });

  test("skipped: says why", () => {
    const t = text(
      part(
        render(
          view((v) => {
            v.concurrent = { skipped: "no_open_time", total: 0, records: [] };
          }),
        ),
        "concurrent",
      ),
    );
    expect(t).toContain("Not checked: the open time is unknown.");
  });

  test("total 0: the block is omitted", () => {
    const el = render(
      view((v) => {
        v.concurrent = { skipped: null, total: 0, records: [] };
      }),
    );
    expect(part(el, "concurrent")).toBeNull();
    expect(text(el)).not.toContain("Open at the same time");
  });
});

describe("before on this service", () => {
  const prior = (v: IncidentView = BASE): HTMLElement => part(render(v), "prior") as HTMLElement;

  test("each prior incident: link, times, status, observed close, actions; then N more", () => {
    const el = prior();
    const t = text(el);
    expect(t).toContain("Before on this service");
    expect(t).toContain("checkout 5xx spike");
    expect(t).toMatch(/opened \d+ days ago/);
    expect(t).toContain("closed");
    expect(t).toMatch(/closed \d+ days ago \(as seen by sync\)/);
    expect(t).toContain("2 actions taken");
    expect(t).toContain("1 more not shown.");
    expect(el.querySelector("a")?.getAttribute("href")).toBe(
      "https://acme.pagerduty.com/incidents/Q0XYZ",
    );
  });

  test("null opened, unknown status, no close, no actions; url null is text", () => {
    const items = [...prior().querySelectorAll(".nimbus-incident__item")];
    const second = items[1] as HTMLElement;
    const t = text(second);
    expect(t).toContain("checkout timeouts");
    expect(t).toContain("open time unknown");
    expect(t).toContain("status unknown");
    expect(t).not.toContain("closed");
    expect(t).not.toContain("action");
    expect(second.querySelector("a")).toBeNull();
  });

  test("a provider-basis close is not marked as seen by sync", () => {
    const t = text(
      prior(
        view((v) => {
          const p = v.prior.incidents[0];
          if (p) p.closedBasis = "provider";
        }),
      ),
    );
    expect(t).not.toContain("as seen by sync");
  });

  test("one action reads singular", () => {
    const t = text(
      prior(
        view((v) => {
          const p = v.prior.incidents[0];
          if (p) p.actions = 1;
        }),
      ),
    );
    expect(t).toContain("1 action taken");
  });

  test("total equal to the list: no 'more' line", () => {
    const t = text(
      prior(
        view((v) => {
          v.prior.total = 2;
        }),
      ),
    );
    expect(t).not.toContain("more not shown");
  });

  test("total 0: no earlier incidents", () => {
    const t = text(
      prior(
        view((v) => {
          v.prior = { skipped: null, total: 0, incidents: [] };
        }),
      ),
    );
    expect(t).toContain("No earlier incidents on this service.");
  });

  test.each([
    ["unbound", "Not checked: it needs a bound service."],
    ["no_open_time", "Not checked: the open time is unknown."],
  ] as const)("skipped %s says why", (skipped, why) => {
    const t = text(
      prior(
        view((v) => {
          v.prior = { skipped, total: 0, incidents: [] };
        }),
      ),
    );
    expect(t).toContain(why);
    expect(t).not.toContain("No earlier incidents");
  });
});

describe("gaps", () => {
  test("rendered through renderGaps", () => {
    const el = render();
    expect(el.querySelector(".nimbus-findings__gaps")).not.toBeNull();
    expect(text(el)).toContain("No chat source is connected.");
  });

  test("no gaps: no gaps box", () => {
    const el = render(
      view((v) => {
        v.gaps = [];
      }),
    );
    expect(el.querySelector(".nimbus-findings__gaps")).toBeNull();
  });
});

describe("freshness", () => {
  test("not connected and never synced each get a line; a fresh row is omitted", () => {
    const el = part(render(), "freshness") as HTMLElement;
    const lines = [...el.querySelectorAll("p")].map((p) => text(p));
    expect(lines).toEqual(["github never synced", "slack not connected"]);
  });

  test("a sync older than 24 hours says when", () => {
    const el = part(
      render(
        view((v) => {
          v.freshness.rows = [
            { service: "pagerduty", connected: true, lastSyncMs: NOW - 25 * HOUR },
          ];
        }),
      ),
      "freshness",
    );
    expect(text(el)).toBe("pagerduty last synced 1 day ago");
  });

  test("all rows fresh: no freshness block", () => {
    const el = render(
      view((v) => {
        v.freshness.rows = [{ service: "pagerduty", connected: true, lastSyncMs: NOW - HOUR }];
      }),
    );
    expect(part(el, "freshness")).toBeNull();
  });
});

describe("render order", () => {
  test("header, change, concurrent, prior, gaps, freshness", () => {
    const el = render();
    const order = [
      ".nimbus-incident__head",
      ".nimbus-incident__change",
      ".nimbus-incident__concurrent",
      ".nimbus-incident__prior",
      ".nimbus-findings__gaps",
      ".nimbus-incident__freshness",
    ].map((sel) => el.querySelector(sel));
    for (const node of order) expect(node).not.toBeNull();
    for (let i = 1; i < order.length; i++) {
      const prev = order[i - 1] as Node;
      const cur = order[i] as Node;
      expect(prev.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe("renderIncidentFailure", () => {
  const fail = (f: FailureBody): Failure => ({ kind: "incident", ok: false, ...f }) as Failure;
  const noop = (): void => {};

  test.each(["unsupported", "not_an_incident_page"] as const)("%s renders nothing", (reason) => {
    expect(renderIncidentFailure(document, fail({ reason }), noop)).toBeNull();
  });

  test("a dismissed scope refusal renders nothing", () => {
    const res = fail({
      reason: "insufficient_scope",
      dismissed: true,
      scopeGap: { label: "laptop", required: "incidents", granted: ["clip"] },
    });
    expect(renderIncidentFailure(document, res, noop)).toBeNull();
  });

  test("a scope refusal: the incident lead, the incidents scope, a dismiss button", () => {
    const onDismiss = vi.fn();
    const el = renderIncidentFailure(
      document,
      fail({
        reason: "insufficient_scope",
        dismissed: false,
        scopeGap: { label: "laptop", required: "incidents", granted: ["clip", "resolve"] },
      }),
      onDismiss,
    ) as HTMLElement;
    expect(text(el)).toContain("The incident record needs a separate grant.");
    expect(text(el.querySelector("code"))).toBe(
      "nimbus clip scopes laptop --set clip,resolve,incidents",
    );
    const button = [...el.querySelectorAll("button")].find(
      (b) => b.textContent === "Don't show this again",
    );
    button?.click();
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  test("a scope refusal without a gap: generic guidance naming incidents", () => {
    const el = renderIncidentFailure(
      document,
      fail({ reason: "insufficient_scope", dismissed: false }),
      noop,
    ) as HTMLElement;
    expect(text(el)).toContain("nimbus clip scopes");
    expect(text(el)).toContain("incidents");
    expect(el.querySelector("code")).toBeNull();
  });

  test("not_assembled is exactly the neutral line", () => {
    const el = renderIncidentFailure(
      document,
      fail({ reason: "miss", miss: "not_assembled" }),
      noop,
    );
    expect(text(el)).toBe("No incident record is assembled for this alert.");
  });

  test.each([
    [{ reason: "miss", miss: "not_indexed" }, "nimbus connector sync"],
    [
      { reason: "miss", miss: "not_a_trigger" },
      "doesn't build incident records for this page's item",
    ],
    [{ reason: "miss", miss: "unresolvable_url" }, "couldn't ask about this page"],
    [{ reason: "ambiguous" }, "more than one indexed item"],
    [{ reason: "timeout" }, "took too long"],
    [{ reason: "rate_limited" }, "The gateway is busy — try again shortly."],
    [{ reason: "server_error" }, "The gateway couldn't"],
    [{ reason: "malformed" }, "couldn't read this record"],
    [{ reason: "unpaired" }, "Nimbus isn't paired with this browser. Pair in Options."],
    [{ reason: "unauthorized" }, "Nimbus rejected this pairing. Re-pair in Options."],
    [{ reason: "unreachable" }, "Couldn't connect to Nimbus."],
  ] as const)("%o → %s", (f, expected) => {
    const el = renderIncidentFailure(document, fail(f as FailureBody), noop);
    expect(text(el)).toContain(expected);
  });

  test("every non-silent copy entry is a non-empty line", () => {
    for (const [key, copy] of Object.entries(INCIDENT_FAILURE_COPY)) {
      if (key === "unsupported" || key === "not_an_incident_page") {
        expect(copy).toBeNull();
      } else {
        expect(copy?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });
});

describe("INCIDENT_CSS", () => {
  test("styles the section's own classes", () => {
    for (const cls of [
      "nimbus-incident-section",
      "nimbus-incident__title",
      "nimbus-incident__body",
    ]) {
      expect(INCIDENT_CSS).toContain(`.${cls}`);
    }
  });
});
