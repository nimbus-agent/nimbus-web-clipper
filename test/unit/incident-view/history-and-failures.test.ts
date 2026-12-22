// @vitest-environment jsdom
// Open and earlier incidents, gaps, freshness, order and failures.

import { describe, expect, test, vi } from "vitest";
import { INCIDENT_CSS } from "../../../src/panel/incident/incident-css.ts";
import {
  INCIDENT_FAILURE_COPY,
  renderIncidentFailure,
} from "../../../src/panel/incident/incident-view.ts";
import type { IncidentView } from "../../../src/shared/incident.ts";
import type { IncidentResponse } from "../../../src/shared/messages.ts";
import { BASE, NOW, part, render, text, view } from "./record.ts";

type Failure = Extract<IncidentResponse, { ok: false }>;
type FailureBody = Failure extends infer F
  ? F extends Failure
    ? Omit<F, "kind" | "ok">
    : never
  : never;
const HOUR = 60 * 60 * 1000;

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
