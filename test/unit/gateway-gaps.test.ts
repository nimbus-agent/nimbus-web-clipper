// @vitest-environment jsdom
// The reasons the current gateway gives for missing data: each has a sentence of
// its own, and one that only covers part of a check never hides what it found.

import { describe, expect, test } from "vitest";
import { GAP_SENTENCE } from "../../src/dora/dora-format.ts";
import { GAP_NOTE, renderDeployBody, verdictLine } from "../../src/panel/deploy/deploy-view.ts";
import {
  type DeployPreflightResult,
  type PreflightGap,
  parseDeployPreflight,
  UNRECOGNISED_GAP,
} from "../../src/shared/deploy.ts";
import { parseGap } from "../../src/shared/dora.ts";
import { result } from "./deploy-view/result.ts";

const none = { count: 0, findings: [], gap: null } as const;
const gapped = (gap: PreflightGap) => ({ count: 0, findings: [], gap });

const withChecks = (
  verdict: "ok" | "warn",
  checks: Partial<DeployPreflightResult["checks"]>,
): DeployPreflightResult =>
  result({
    verdict,
    checks: { active_p1_incidents: none, failing_ci_runs: none, merge_conflicts: none, ...checks },
  });

const CONFLICT = {
  id: "github:pr:7",
  title: "Fix the login",
  number: 7,
  mergeable_state: "dirty",
  modified_at_ms: 1,
  url: "https://github.com/acme/web/pull/7",
};

const FAILED_RUN = {
  id: "github_actions:run:9",
  title: "build",
  conclusion: "failure",
  modified_at_ms: 1,
  branch: "main",
  head_sha: null,
  url: null,
} as const;

const boxOf = (el: HTMLElement, label: string): Element | undefined =>
  [...el.querySelectorAll(".nimbus-deploy__check")].find((b) => b.textContent?.startsWith(label));

const notesOf = (box: Element | undefined): (string | null)[] =>
  [...(box?.querySelectorAll(".nimbus-deploy__gap") ?? [])].map((n) => n.textContent);

describe("a gap beside real findings", () => {
  test("a conflict is shown although other pull requests have no known state", () => {
    const r = withChecks("warn", {
      merge_conflicts: { count: 1, findings: [CONFLICT], gap: "unknown_mergeable_state" },
    });
    const box = boxOf(renderDeployBody(document, r, "page"), "Merge conflicts");
    expect(box?.querySelector(".nimbus-deploy__check-head")?.textContent).toBe(
      "Merge conflicts: 1",
    );
    expect(box?.querySelector("a")?.textContent).toBe("Fix the login");
    expect(notesOf(box)).toEqual([GAP_NOTE.unknown_mergeable_state]);
  });

  test("a failing run is shown although another CI system can't be judged", () => {
    const r = withChecks("warn", {
      failing_ci_runs: { count: 1, findings: [FAILED_RUN], gap: "ci_not_evaluable" },
    });
    const box = boxOf(renderDeployBody(document, r, "default_branch"), "Failing CI runs");
    expect(box?.textContent).toContain("Failing CI runs: 1");
    expect(box?.querySelector("li")?.textContent).toBe("build");
    // The query did run, so the note about the branch it ran on still holds.
    expect(notesOf(box)).toEqual([
      GAP_NOTE.ci_not_evaluable,
      "CI was checked on main, because Nimbus doesn't know this page's own branch.",
    ]);
  });

  test("without findings the gap stands alone, with no zero", () => {
    const r = withChecks("ok", { merge_conflicts: gapped("unknown_mergeable_state") });
    const box = boxOf(renderDeployBody(document, r, "page"), "Merge conflicts");
    expect(box?.querySelector(".nimbus-deploy__check-head")?.textContent).toBe("Merge conflicts");
    expect(notesOf(box)).toEqual([GAP_NOTE.unknown_mergeable_state]);
  });
});

describe("a service the gateway could check nothing for", () => {
  // Only a Jenkins pipeline, and no PagerDuty mapping: nothing counted, so `ok`.
  const jenkinsOnly = withChecks("ok", {
    active_p1_incidents: gapped("no_pagerduty_mapping"),
    failing_ci_runs: gapped("ci_not_evaluable"),
    merge_conflicts: gapped("no_repos"),
  });

  test.each(["page", "default_branch", "none"] as const)(
    "an ok verdict is not called clear (%s)",
    (basis) => {
      expect(verdictLine(jenkinsOnly, basis)).toBe("Could not evaluate web — see below.");
      const verdict = renderDeployBody(document, jenkinsOnly, basis).querySelector(
        ".nimbus-deploy__verdict",
      );
      expect(verdict?.className).toContain("nimbus-deploy__verdict--warn");
    },
  );

  test("one check that ran is enough for the gateway's ok to stand", () => {
    const r = withChecks("ok", { active_p1_incidents: gapped("no_pagerduty_mapping") });
    expect(verdictLine(r, "page")).toBe("Clear to deploy web at main.");
  });
});

describe("the gateway's reasons", () => {
  test.each([
    "unknown_service",
    "no_pagerduty_mapping",
    "no_repos",
    "unknown_mergeable_state",
    "pagerduty_urgency_without_priority",
    "ci_not_evaluable",
  ])("deploy readiness knows %s", (gap) => {
    const parsed = parseDeployPreflight({
      ...withChecks("ok", {}),
      checks: {
        active_p1_incidents: none,
        failing_ci_runs: none,
        merge_conflicts: { ...none, gap },
      },
    });
    expect(parsed?.checks.merge_conflicts.gap).toBe(gap);
  });

  test.each([
    "unknown_service",
    "no_pagerduty_mapping",
    "no_repos",
    "no_deployment_data",
    "low_sample",
    "approximate_lead_time",
    "incomplete_merge_data",
    "incomplete_resolution_data",
    "pr_labels_unavailable",
    "mixed_source",
    "ci_not_evaluable",
    "incidents_missing_opened_at",
  ])("the delivery-metrics page knows %s", (gap) => {
    const parsed = parseGap(gap);
    expect(parsed).toBe(gap);
    expect(GAP_SENTENCE[parsed ?? UNRECOGNISED_GAP]).not.toBe(GAP_SENTENCE[UNRECOGNISED_GAP]);
  });
});
