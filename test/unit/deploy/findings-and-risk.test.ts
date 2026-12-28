// The finding parsers and the preflight's risk block.

import { describe, expect, test } from "vitest";
import { parseDeployPreflight } from "../../../src/shared/deploy.ts";
import {
  RISK_FACTOR_IDS,
  RISK_FACTORS_MAX,
  RISK_ID_MAX,
  RISK_LEVELS,
  RISK_TEXT_MAX,
} from "../../../src/shared/deploy-risk.ts";
import { check, envelope } from "./envelope-fixtures.ts";

// Each finding parser is exercised the same way: a well-formed finding sits
// beside ONE broken sibling, so a parser that dropped too much (or kept the
// broken one) changes the parsed list — a lone malformed finding would pass
// whether or not the specific clause under test fired.
describe("finding parsers", () => {
  const incident = {
    id: "pd1",
    title: "checkout 5xx",
    status: "acknowledged",
    severity: "P1",
    opened_at_ms: 1_000,
    pagerduty_service_id: "PSVC1",
    url: "https://pd.example/incidents/pd1",
  };
  const ci = {
    id: "c1",
    title: "build #9",
    conclusion: "cancelled",
    modified_at_ms: 2_000,
    branch: "main",
    head_sha: "abc123",
    url: null,
  };
  const pr = {
    id: "pr1",
    title: "Fix checkout",
    number: 482,
    mergeable_state: "dirty",
    modified_at_ms: 3_000,
    url: "https://github.com/acme/web/pull/482",
  };

  const withFindings = (key: string, findings: unknown[]) =>
    parseDeployPreflight(
      envelope({
        verdict: "warn",
        checks: {
          active_p1_incidents: check(),
          failing_ci_runs: check(),
          merge_conflicts: check(),
          [key]: check({ count: findings.length, findings }),
        },
      }),
    );

  test("an incident keeps every field, triggered and acknowledged alike", () => {
    const r = withFindings("active_p1_incidents", [incident, { ...incident, status: "triggered" }]);
    expect(r?.checks.active_p1_incidents.findings).toEqual([
      incident,
      { ...incident, status: "triggered" },
    ]);
  });

  test.each([
    ["a non-object", "nope"],
    ["a resolved status", { ...incident, status: "resolved" }],
    ["a missing id", { ...incident, id: undefined }],
    ["a non-string title", { ...incident, title: 7 }],
    ["a missing severity", { ...incident, severity: undefined }],
    ["a NaN opened_at_ms", { ...incident, opened_at_ms: Number.NaN }],
    ["a non-string service id", { ...incident, pagerduty_service_id: 9 }],
    ["a non-string url", { ...incident, url: 9 }],
  ])("drops an incident with %s and keeps its sibling", (_why, broken) => {
    const r = withFindings("active_p1_incidents", [broken, incident]);
    expect(r?.checks.active_p1_incidents.findings).toEqual([incident]);
    expect(r?.checks.active_p1_incidents.count).toBe(2);
  });

  test("a CI run keeps every field for each of the three failing conclusions", () => {
    const runs = [{ ...ci, conclusion: "failure" }, ci, { ...ci, conclusion: "timed_out" }];
    expect(withFindings("failing_ci_runs", runs)?.checks.failing_ci_runs.findings).toEqual(runs);
  });

  test.each([
    ["a non-object", null],
    ["a success conclusion", { ...ci, conclusion: "success" }],
    ["a missing branch", { ...ci, branch: undefined }],
    ["a non-string head_sha", { ...ci, head_sha: 1 }],
    ["a non-string url", { ...ci, url: {} }],
  ])("drops a CI run with %s and keeps its sibling", (_why, broken) => {
    const r = withFindings("failing_ci_runs", [broken, ci]);
    expect(r?.checks.failing_ci_runs.findings).toEqual([ci]);
  });

  test("a merge conflict keeps every field, with or without a url", () => {
    const prs = [pr, { ...pr, id: "pr2", url: null }];
    expect(withFindings("merge_conflicts", prs)?.checks.merge_conflicts.findings).toEqual(prs);
  });

  test.each([
    ["a non-object", 42],
    ["a missing id", { ...pr, id: undefined }],
    ["a non-string title", { ...pr, title: false }],
    ["a missing mergeable_state", { ...pr, mergeable_state: undefined }],
    ["a negative number", { ...pr, number: -1 }],
    ["a fractional number", { ...pr, number: 4.5 }],
    ["an Infinity modified_at_ms", { ...pr, modified_at_ms: Number.POSITIVE_INFINITY }],
    ["a non-string url", { ...pr, url: 3 }],
  ])("drops a merge conflict with %s and keeps its sibling", (_why, broken) => {
    const r = withFindings("merge_conflicts", [broken, pr]);
    expect(r?.checks.merge_conflicts.findings).toEqual([pr]);
  });
});

const wireFactor = (over: Record<string, unknown> = {}) => ({
  id: "system_state",
  level: "low",
  evidence: "PagerDuty and JSM fresh, nothing open",
  known: true,
  ...over,
});

const wireRisk = (over: Record<string, unknown> = {}) => ({
  level: "elevated",
  why: "Elevated risk, driven by oncall_coverage: nobody is on call now.",
  factors: [
    wireFactor(),
    wireFactor({ id: "change_velocity" }),
    wireFactor({ id: "oncall_coverage", level: "elevated", evidence: "nobody is on call now" }),
    wireFactor({ id: "time_of_week" }),
  ],
  advisory: true,
  fail_at: "high",
  verdict_escalated: false,
  ...over,
});

const withRisk = (risk: unknown) => parseDeployPreflight(envelope({ risk }));

describe("parseDeployPreflight — risk", () => {
  test("an envelope without risk has no risk key", () => {
    const r = parseDeployPreflight(envelope());
    expect(r).not.toBeNull();
    expect(r !== null && "risk" in r).toBe(false);
  });

  test("a well-formed block is parsed", () => {
    const risk = withRisk(wireRisk())?.risk;
    expect(risk?.level).toBe("elevated");
    expect(risk?.why).toBe("Elevated risk, driven by oncall_coverage: nobody is on call now.");
    expect(risk?.factors.map((f) => f.id)).toEqual([
      { known: true, value: "system_state" },
      { known: true, value: "change_velocity" },
      { known: true, value: "oncall_coverage" },
      { known: true, value: "time_of_week" },
    ]);
    expect(risk?.factors[2]).toEqual({
      id: { known: true, value: "oncall_coverage" },
      level: "elevated",
      evidence: "nobody is on call now",
      evaluated: true,
    });
    expect(risk?.failAt).toBe("high");
    expect(risk?.verdictEscalated).toBe(false);
    expect(risk?.unreadableFactors).toBe(0);
  });

  // A bad advisory never costs the verdict: the block goes, the envelope stays.
  test.each([
    ["not an object", "x"],
    ["an array", []],
    ["a numeric level", wireRisk({ level: 3 })],
    ["a numeric why", wireRisk({ why: 1 })],
    ["factors not an array", wireRisk({ factors: {} })],
    ["a string verdict_escalated", wireRisk({ verdict_escalated: "yes" })],
  ])("%s omits risk but keeps the verdict", (_label, risk) => {
    const r = withRisk(risk);
    expect(r?.verdict).toBe("ok");
    expect(r !== null && "risk" in r).toBe(false);
  });

  test("an unfamiliar level string degrades to unrecognised, overall and per factor", () => {
    const risk = withRisk(
      wireRisk({ level: "catastrophic", factors: [wireFactor({ level: "dire" })] }),
    )?.risk;
    expect(risk?.level).toBe("unrecognised");
    expect(risk?.factors[0]?.level).toBe("unrecognised");
  });

  test("known:false forces unknown whatever level the factor claims", () => {
    const risk = withRisk(
      wireRisk({ factors: [wireFactor({ known: false, level: "low" })] }),
    )?.risk;
    expect(risk?.factors[0]?.level).toBe("unknown");
    expect(risk?.factors[0]?.evaluated).toBe(false);
  });

  test("an unfamiliar factor id is kept, in order", () => {
    const risk = withRisk(
      wireRisk({ factors: [wireFactor(), wireFactor({ id: "moon_phase" })] }),
    )?.risk;
    expect(risk?.factors[1]?.id).toEqual({ known: false, value: "moon_phase" });
  });

  test("an over-long unfamiliar factor id is capped visibly to RISK_ID_MAX", () => {
    const risk = withRisk(wireRisk({ factors: [wireFactor({ id: "z".repeat(5000) })] }))?.risk;
    const id = risk?.factors[0]?.id;
    expect(id?.known).toBe(false);
    expect(id?.value).toHaveLength(RISK_ID_MAX);
    expect(id?.value.endsWith("…")).toBe(true);
  });

  test("an ordinary unfamiliar factor id is kept whole", () => {
    const id = "deploy_freeze_window";
    expect(withRisk(wireRisk({ factors: [wireFactor({ id })] }))?.risk?.factors[0]?.id.value).toBe(
      id,
    );
  });

  test("malformed factor entries are dropped and counted", () => {
    const risk = withRisk(
      wireRisk({
        factors: [
          null,
          wireFactor({ id: 1 }),
          wireFactor({ level: 2 }),
          wireFactor({ evidence: null }),
          wireFactor({ known: "no" }),
          wireFactor(),
        ],
      }),
    )?.risk;
    expect(risk?.factors).toHaveLength(1);
    expect(risk?.unreadableFactors).toBe(5);
  });

  test.each([["low"], [7], [null], [undefined]])("fail_at %s parses as null", (failAt) => {
    expect(withRisk(wireRisk({ fail_at: failAt }))?.risk?.failAt).toBeNull();
  });

  test("fail_at elevated is kept", () => {
    expect(withRisk(wireRisk({ fail_at: "elevated" }))?.risk?.failAt).toBe("elevated");
  });

  test("advisory is not required", () => {
    const { advisory: _gone, ...rest } = wireRisk();
    expect(withRisk(rest)?.risk?.level).toBe("elevated");
  });

  test("over-long why and evidence are truncated visibly to RISK_TEXT_MAX", () => {
    const long = "x".repeat(600);
    const risk = withRisk(wireRisk({ why: long, factors: [wireFactor({ evidence: long })] }))?.risk;
    expect(risk?.why).toHaveLength(RISK_TEXT_MAX);
    expect(risk?.why.endsWith("…")).toBe(true);
    expect(risk?.factors[0]?.evidence).toHaveLength(RISK_TEXT_MAX);
    expect(risk?.factors[0]?.evidence.endsWith("…")).toBe(true);
  });

  test("a text exactly at the cap is left alone", () => {
    const exact = "y".repeat(RISK_TEXT_MAX);
    expect(withRisk(wireRisk({ why: exact }))?.risk?.why).toBe(exact);
  });

  test("only the first RISK_FACTORS_MAX raw entries are read; the rest are counted", () => {
    const many = Array.from({ length: 20 }, () => wireFactor());
    const risk = withRisk(wireRisk({ factors: many }))?.risk;
    expect(risk?.factors).toHaveLength(RISK_FACTORS_MAX);
    expect(risk?.unreadableFactors).toBe(20 - RISK_FACTORS_MAX);
  });

  test("the caps are the spec's numbers", () => {
    expect(RISK_TEXT_MAX).toBe(500);
    expect(RISK_FACTORS_MAX).toBe(16);
    expect(RISK_ID_MAX).toBe(64);
  });

  test("the vocabularies are the gateway's", () => {
    expect(RISK_LEVELS).toEqual(["low", "elevated", "high", "unknown"]);
    expect(RISK_FACTOR_IDS).toEqual([
      "system_state",
      "change_velocity",
      "oncall_coverage",
      "time_of_week",
    ]);
  });
});
