// @vitest-environment jsdom
// The section frame, gap note, verdict line and risk.

import { describe, expect, test } from "vitest";
import {
  DEPLOY_SECTION_TITLE,
  GAP_NOTE,
  RISK_FACTOR_LABEL,
  RISK_LEVEL_LABEL,
  renderDeployBody,
  renderRisk,
  renderSectionFrame,
  verdictLine,
} from "../../../src/panel/deploy/deploy-view.ts";
import {
  type DeployPreflightResult,
  PREFLIGHT_GAPS,
  UNRECOGNISED_GAP,
} from "../../../src/shared/deploy.ts";
import { type DeployRisk, RISK_FACTOR_IDS, RISK_LEVELS } from "../../../src/shared/deploy-risk.ts";
import { result } from "./result.ts";

describe("GAP_NOTE", () => {
  // This is the test that proves the Record is exhaustive. Deleting an arm from
  // GAP_NOTE makes the build red; this makes a BLANK arm red too.
  test("every gap member has a non-empty sentence", () => {
    // The client-only member is in this loop too: a check the gateway gapped
    // for a reason we don't know still has to say something, or it renders as
    // a bare label under a zero — the "all clear" §4.4 forbids.
    for (const gap of [...PREFLIGHT_GAPS, UNRECOGNISED_GAP] as const) {
      expect(GAP_NOTE[gap], `gap ${gap}`).toBeTruthy();
    }
  });
});

describe("renderSectionFrame", () => {
  // The section is a sibling of the shell, so nothing above it labels it. The
  // spec's §2 naming rule is the UI string, and Options and the checklist (delivery.md) both
  // tell the user to look for it.
  test("names the section, and hands back a separate body to repaint", () => {
    const { title, body } = renderSectionFrame(document);
    expect(title.textContent).toBe(DEPLOY_SECTION_TITLE);
    expect(DEPLOY_SECTION_TITLE).toBe("Deploy readiness");
    expect(title.className).toBe("nimbus-deploy__title");
    // Separate elements: the controller replaces the body's children on every
    // state change and the heading must survive all of them.
    expect(body).not.toBe(title);
    expect(body.className).toBe("nimbus-deploy__body");
  });
});

describe("verdictLine", () => {
  test("a clean verdict reads as clear", () => {
    expect(verdictLine(result(), "page")).toMatch(/clear/i);
  });

  // The rule that matters: warn + count 0 + unknown_service is "could not
  // evaluate", NOT "all clear" and NOT "problems found".
  test("an unknown service says it could not evaluate, never all-clear", () => {
    const line = verdictLine(
      result({
        verdict: "warn",
        checks: {
          active_p1_incidents: { count: 0, findings: [], gap: "unknown_service" },
          failing_ci_runs: { count: 0, findings: [], gap: "unknown_service" },
          merge_conflicts: { count: 0, findings: [], gap: "unknown_service" },
        },
      }),
      "page",
    );
    expect(line).toMatch(/could not/i);
    expect(line).not.toMatch(/clear/i);
    expect(line).not.toMatch(/\b0 problem/i);
  });

  test("a real warning names the count", () => {
    const line = verdictLine(
      result({
        verdict: "warn",
        checks: {
          active_p1_incidents: { count: 0, findings: [], gap: null },
          failing_ci_runs: { count: 2, findings: [], gap: null },
          merge_conflicts: { count: 1, findings: [], gap: null },
        },
      }),
      "page",
    );
    expect(line).toMatch(/3/);
  });
});

const risk = (over: Partial<DeployRisk> = {}): DeployRisk => ({
  level: "high",
  why: "High risk, driven by change_velocity: 5 deploys in 24 hours.",
  factors: [
    {
      id: { known: true, value: "system_state" },
      level: "low",
      evidence: "clear",
      evaluated: true,
    },
    {
      id: { known: true, value: "change_velocity" },
      level: "high",
      evidence: "5 in 24h",
      evaluated: true,
    },
    {
      id: { known: true, value: "oncall_coverage" },
      level: "low",
      evidence: "covered",
      evaluated: true,
    },
    {
      id: { known: true, value: "time_of_week" },
      level: "low",
      evidence: "weekday",
      evaluated: true,
    },
  ],
  unreadableFactors: 0,
  failAt: "high",
  verdictEscalated: true,
  ...over,
});

const clean = {
  active_p1_incidents: { count: 0, findings: [], gap: null },
  failing_ci_runs: { count: 0, findings: [], gap: null },
  merge_conflicts: { count: 0, findings: [], gap: null },
} as const;

const escalated = (over: Partial<DeployRisk> = {}) =>
  result({ verdict: "warn", checks: clean, risk: risk(over) });

describe("verdictLine — risk escalation (C11.1)", () => {
  const lines: string[] = [];
  const line = (r: DeployPreflightResult, basis: "page" | "default_branch" | "none") => {
    const out = verdictLine(r, basis);
    lines.push(out);
    return out;
  };

  test.each(["page", "default_branch"] as const)("escalated with basis %s names risk", (basis) => {
    expect(line(escalated(), basis)).toBe(
      "No blockers found for web, but deploy risk is high right now — your gateway is set to warn at high.",
    );
  });

  test("escalated with basis none still says CI was not checked", () => {
    expect(line(escalated(), "none")).toBe(
      "No blockers found for web, but CI was not checked, and deploy risk is high right now — your gateway is set to warn at high.",
    );
  });

  test("escalated with no failAt says it warns on risk, never a blank", () => {
    expect(line(escalated({ failAt: null }), "page")).toMatch(
      /— your gateway is set to warn on risk\.$/,
    );
  });

  test.each(["unknown", "unrecognised"] as const)(
    "escalated at level %s says risk could not be read",
    (level) => {
      expect(line(escalated({ level }), "page")).toContain("deploy risk could not be read");
    },
  );

  test("counted problems win over escalation", () => {
    const r = result({
      verdict: "warn",
      checks: { ...clean, failing_ci_runs: { count: 2, findings: [], gap: null } },
      risk: risk(),
    });
    expect(line(r, "page")).toBe("2 things to look at before deploying web.");
  });

  test("every check gapped wins over escalation", () => {
    const gapped = { count: 0, findings: [], gap: "no_repos" } as const;
    const r = result({
      verdict: "warn",
      checks: { active_p1_incidents: gapped, failing_ci_runs: gapped, merge_conflicts: gapped },
      risk: risk(),
    });
    expect(line(r, "page")).toBe("Could not evaluate web — see below.");
  });

  // A readable gap on SOME checks is a reason, shown right below — the
  // no-readable-reason line would contradict it.
  test("a partial gap with nothing counted says it could not fully evaluate", () => {
    const r = result({
      verdict: "warn",
      checks: {
        ...clean,
        active_p1_incidents: { count: 0, findings: [], gap: "no_pagerduty_mapping" },
      },
    });
    expect(line(r, "page")).toBe("Could not fully evaluate web — see below.");
  });

  test("escalation still wins over a partial gap", () => {
    const r = result({
      verdict: "warn",
      checks: {
        ...clean,
        active_p1_incidents: { count: 0, findings: [], gap: "no_pagerduty_mapping" },
      },
      risk: risk(),
    });
    expect(line(r, "page")).toMatch(/^No blockers found for web, but deploy risk is high/);
  });

  test("a warn with nothing counted and no risk says no readable reason", () => {
    expect(line(result({ verdict: "warn", checks: clean }), "page")).toBe(
      "Nimbus says to wait before deploying web, but sent no reason this version can read.",
    );
  });

  test("a warn with nothing counted and an unescalated risk says the same", () => {
    expect(line(escalated({ verdictEscalated: false }), "page")).toBe(
      "Nimbus says to wait before deploying web, but sent no reason this version can read.",
    );
  });

  test("no arm ever says 0 things", () => {
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).not.toMatch(/^0 things/);
  });
});

describe("renderRisk (C11.1)", () => {
  const head = (el: HTMLElement) => el.querySelector(".nimbus-deploy__risk-head");
  const items = (el: HTMLElement) => [...el.querySelectorAll("li.nimbus-deploy__risk-factor")];

  test("every level and every factor id has a non-empty label", () => {
    for (const level of [...RISK_LEVELS, "unrecognised"] as const) {
      expect(RISK_LEVEL_LABEL[level], `level ${level}`).toBeTruthy();
    }
    for (const id of RISK_FACTOR_IDS) expect(RISK_FACTOR_LABEL[id], `id ${id}`).toBeTruthy();
  });

  test.each([
    ["low", "Risk right now: low"],
    ["elevated", "Risk right now: elevated"],
    ["high", "Risk right now: high"],
    ["unknown", "Risk right now: not enough data"],
    ["unrecognised", "Risk right now: couldn't be read by this version"],
  ] as const)("the head line for %s", (level, text) => {
    expect(head(renderRisk(document, risk({ level })))?.textContent).toBe(text);
  });

  test("nothing in the block ever carries the ok accent, at any level", () => {
    for (const level of [...RISK_LEVELS, "unrecognised"] as const) {
      const el = renderRisk(document, risk({ level }));
      // The markup, so the block's own element counts and not only what is inside it.
      expect(el.outerHTML).not.toMatch(/--ok/);
    }
  });

  test("tones: unknown head and an unevaluated factor are muted, a low factor is plain", () => {
    const el = renderRisk(
      document,
      risk({
        level: "unknown",
        factors: [
          {
            id: { known: true, value: "system_state" },
            level: "low",
            evidence: "e",
            evaluated: true,
          },
          {
            id: { known: true, value: "time_of_week" },
            level: "unknown",
            evidence: "e",
            evaluated: false,
          },
          {
            id: { known: true, value: "change_velocity" },
            level: "high",
            evidence: "e",
            evaluated: true,
          },
        ],
      }),
    );
    expect(head(el)?.classList.contains("nimbus-deploy__risk--muted")).toBe(true);
    const [low, unevaluated, high] = items(el);
    expect(low?.classList.contains("nimbus-deploy__risk--plain")).toBe(true);
    expect(unevaluated?.classList.contains("nimbus-deploy__risk--muted")).toBe(true);
    expect(high?.classList.contains("nimbus-deploy__risk--warn")).toBe(true);
  });

  test("an unevaluated factor reads not enough data, whatever level it carries", () => {
    const el = renderRisk(
      document,
      risk({
        factors: [
          {
            id: { known: true, value: "oncall_coverage" },
            level: "low",
            evidence: "no shift data",
            evaluated: false,
          },
        ],
      }),
    );
    expect(items(el)[0]?.textContent).toBe("On-call coverage: not enough data — no shift data");
  });

  test("a factor line is label, level and evidence, in the gateway's order", () => {
    const el = renderRisk(document, risk());
    expect(items(el).map((li) => li.textContent)).toEqual([
      "System state: low — clear",
      "Change velocity: high — 5 in 24h",
      "On-call coverage: low — covered",
      "Time of week: low — weekday",
    ]);
  });

  test("why and evidence are inert text, even when they look like links", () => {
    const el = renderRisk(
      document,
      risk({
        why: "see https://evil.example/why",
        factors: [
          {
            id: { known: true, value: "system_state" },
            level: "high",
            evidence: "see https://evil.example",
            evaluated: true,
          },
        ],
      }),
    );
    expect(el.querySelectorAll("a")).toHaveLength(0);
    expect(el.querySelector(".nimbus-deploy__risk-why")?.textContent).toBe(
      "see https://evil.example/why",
    );
    expect(items(el)[0]?.textContent).toContain("see https://evil.example");
  });

  test("an unfamiliar factor id is named as another factor, never dropped", () => {
    const el = renderRisk(
      document,
      risk({
        factors: [
          {
            id: { known: false, value: "moon_phase" },
            level: "low",
            evidence: "full",
            evaluated: true,
          },
        ],
      }),
    );
    expect(items(el)[0]?.textContent?.startsWith("Other factor (`moon_phase`)")).toBe(true);
  });

  test.each([
    [0, null],
    [1, "1 factor could not be read."],
    [3, "3 factors could not be read."],
  ] as const)("%i unreadable factors", (n, text) => {
    const el = renderRisk(document, risk({ unreadableFactors: n }));
    expect(el.querySelector(".nimbus-deploy__risk-unreadable")?.textContent ?? null).toBe(text);
  });

  // Every factor unreadable: the head, the why and the count still say
  // something, and no empty list is left behind.
  test("no readable factors renders no list, but still the count", () => {
    const el = renderRisk(document, risk({ factors: [], unreadableFactors: 4 }));
    expect(el.querySelector(".nimbus-deploy__risk-factors")).toBeNull();
    expect(head(el)?.textContent).toBe("Risk right now: high");
    expect(el.querySelector(".nimbus-deploy__risk-unreadable")?.textContent).toBe(
      "4 factors could not be read.",
    );
  });

  test("renderDeployBody without risk renders no risk block", () => {
    const body = renderDeployBody(document, result(), "page");
    expect(body.querySelector(".nimbus-deploy__risk")).toBeNull();
  });

  test("renderDeployBody with risk puts the block last, after the three checks", () => {
    const body = renderDeployBody(
      document,
      result({ risk: risk({ verdictEscalated: false }) }),
      "page",
    );
    expect(body.lastElementChild?.classList.contains("nimbus-deploy__risk")).toBe(true);
    expect(body.querySelectorAll(".nimbus-deploy__check")).toHaveLength(3);
  });
});
