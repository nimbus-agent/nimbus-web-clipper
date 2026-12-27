// Canned deploy preflights and DORA metrics.

import { ONE_WEEK_MS } from "./agent-runs.ts";

/**
 * `GET /v1/preflight/deploy` (C10). The wire shape here is `DeployPreflightResult`
 * (src/shared/deploy.ts) itself, not a re-spelling of it: that file's own header
 * notes the type IS the wire shape, transcribed verbatim from the gateway —
 * unlike `RelatedHitWire` and friends above, which stand in for a client
 * projection that renames fields at the HTTP boundary. Hand-declared here rather
 * than imported anyway, same reasoning as `AgentRunDoneResponse`: this file
 * drives the mock's raw HTTP body and ships with no dependency on `src/`.
 *
 * A clean verdict: every check evaluated, nothing to look at.
 */
export const PREFLIGHT_OK = {
  service: "web-app",
  target_ref: "main",
  computed_at: "2026-09-10T09:30:00.000Z",
  verdict: "ok",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: null },
    failing_ci_runs: { count: 0, findings: [], gap: null },
    merge_conflicts: { count: 0, findings: [], gap: null },
  },
} as const;

/**
 * A `warn` verdict carrying one real problem: a failing CI run with a `url`, so
 * the section's link-rendering path (design spec §4.5) has something to click.
 * The other two checks report clean (`count: 0`, `gap: null`) — this fixture is
 * "some checks clean, one carrying a finding", deliberately distinct from
 * {@link PREFLIGHT_UNKNOWN_SERVICE} below, which is `count: 0` **with a gap
 * everywhere** — the "could not evaluate" case §4.4 exists to keep the section
 * from rendering as "all clear".
 */
export const PREFLIGHT_WARN_CI = {
  service: "web-app",
  target_ref: "main",
  computed_at: "2026-09-10T09:30:00.000Z",
  verdict: "warn",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: null },
    failing_ci_runs: {
      count: 1,
      findings: [
        {
          id: "ci-1",
          title: "build",
          conclusion: "failure",
          modified_at_ms: 1_700_000_000_000,
          branch: "main",
          head_sha: "deadbeef",
          url: "https://github.com/acme/web/actions/runs/1",
        },
      ],
      gap: null,
    },
    merge_conflicts: { count: 0, findings: [], gap: null },
  },
} as const;

/**
 * A clean verdict carrying the advisory `risk` block (C11.1), wire-shaped as
 * `packages/gateway/src/preflight/deploy-risk.ts` builds it: four factors in
 * the gateway's order, one of them NOT evaluated (`known: false`) so the
 * section's "not enough data" wording has something to show, and one
 * evidence string carrying a URL, which must render as text, never a link. `fail_at: null`,
 * so the risk cannot change the verdict and the verdict still reads clear.
 */
export const PREFLIGHT_OK_RISK = {
  ...PREFLIGHT_OK,
  // The id the e2e binds, so the verdict names the service the test asked about.
  service: "web-risk",
  risk: {
    level: "elevated",
    why: "Elevated risk, driven by oncall_coverage: nobody is on call now. Not evaluated: time_of_week.",
    factors: [
      {
        id: "system_state",
        level: "low",
        evidence: "PagerDuty and JSM are fresh; nothing is open",
        known: true,
      },
      {
        id: "change_velocity",
        level: "low",
        evidence: "1 deploy in 24 hours, within the usual pattern",
        known: true,
      },
      {
        id: "oncall_coverage",
        level: "elevated",
        evidence: "nobody is on call now; see https://status.example/oncall",
        known: true,
      },
      { id: "time_of_week", level: "unknown", evidence: "no time zone configured", known: false },
    ],
    advisory: true,
    fail_at: null,
    verdict_escalated: false,
  },
} as const;

/**
 * The escalation case: every check clean, but the owner set `[preflight.risk]
 * fail_at = "high"` and the risk reached it, so the gateway turned `ok` into
 * `warn` (`preflight.ts`). The verdict line must name risk as the reason — the
 * pre-C11.1 client rendered this as "0 things to look at".
 */
export const PREFLIGHT_ESCALATED = {
  ...PREFLIGHT_OK,
  service: "web-escalated",
  verdict: "warn",
  risk: {
    level: "high",
    why: "High risk, driven by change_velocity: 6 deploys in 24 hours against a baseline of 1.0 a day.",
    factors: [
      {
        id: "system_state",
        level: "low",
        evidence: "PagerDuty and JSM are fresh; nothing is open",
        known: true,
      },
      {
        id: "change_velocity",
        level: "high",
        evidence: "6 deploys in 24 hours against a baseline of 1.0 a day",
        known: true,
      },
      { id: "oncall_coverage", level: "low", evidence: "2 people on call now", known: true },
      {
        id: "time_of_week",
        level: "low",
        evidence: "Tuesday 10:00, outside every quiet window",
        known: true,
      },
    ],
    advisory: true,
    fail_at: "high",
    verdict_escalated: true,
  },
} as const;

/**
 * The shape a gateway older than v11.23.2 sends for a service id it has never
 * heard of (a newer one answers 400 instead): `verdict: "warn"`, `count: 0` on every check,
 * `gap: "unknown_service"` on all three — what `isUnknownService`
 * (src/shared/deploy.ts) detects, and what the bind flow's validate-by-asking
 * (design spec §3.2) refuses to save.
 */
export const PREFLIGHT_UNKNOWN_SERVICE = {
  service: "unknown",
  target_ref: "HEAD",
  computed_at: "2026-09-10T09:30:00.000Z",
  verdict: "warn",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: "unknown_service" },
    failing_ci_runs: { count: 0, findings: [], gap: "unknown_service" },
    merge_conflicts: { count: 0, findings: [], gap: "unknown_service" },
  },
} as const;

/**
 * `GET /v1/metrics/dora` (C10). The DORA page (C10.2) reads it. Units are the
 * ones the gateway really sends; `mttr` carries a gap so the page's "—" and
 * its reason are exercised.
 */
export const DORA_METRICS_FIXTURE = {
  service: "web-app",
  since_ms: 1_700_000_000_000 - ONE_WEEK_MS,
  computed_at: "2026-09-10T09:30:00.000Z",
  metrics: {
    deployment_frequency: { value: 1.4, unit: "deploys_per_day", sample: 42, gap: null },
    lead_time_for_changes: { value: 15_120, unit: "seconds_median", sample: 38, gap: null },
    change_failure_rate: { value: 0.095, unit: "ratio", sample: 42, gap: null },
    mttr: { value: null, unit: "seconds_median", sample: 0, gap: "no_pagerduty_mapping" },
  },
} as const;

const STATS_UNIT: Record<string, string> = {
  "deployment-frequency": "deploys_per_day",
  "lead-time": "seconds_median",
  "change-failure-rate": "ratio",
  mttr: "seconds_median",
  "pr-merges": "merges",
  "incidents-opened": "incidents",
};

/**
 * `GET /v1/metrics/stats` (C10.2): a deterministic series for any metric,
 * echoing the requested service and bucket shape so the client's parser —
 * which rejects a body for any other service or metric — accepts it.
 * `mttr` and `incidents-opened` come back all-`no_pagerduty_mapping`, every
 * fourth `pr-merges` bucket is `low_sample`, matching the headline fixture.
 */
export function statsFixture(
  service: string,
  metric: string,
  windowMs: number,
  bucketMs: number,
): unknown {
  const until = 1_760_000_000_000;
  const n = Math.max(1, Math.floor(windowMs / bucketMs));
  const unit = STATS_UNIT[metric] ?? "count";
  const noMapping = metric === "mttr" || metric === "incidents-opened";
  const points = Array.from({ length: n }, (_, i) => {
    const start = until - (n - i) * bucketMs;
    if (noMapping) {
      return {
        start_ms: start,
        end_ms: start + bucketMs,
        value: null,
        unit,
        sample: 0,
        gap: "no_pagerduty_mapping",
      };
    }
    if (metric === "pr-merges" && i % 4 === 3) {
      return {
        start_ms: start,
        end_ms: start + bucketMs,
        value: null,
        unit,
        sample: 0,
        gap: "low_sample",
      };
    }
    const value =
      unit === "ratio"
        ? 0.05 + (i % 3) * 0.02
        : unit === "seconds_median"
          ? 10_800 + i * 600
          : 1 + (i % 4);
    return { start_ms: start, end_ms: start + bucketMs, value, unit, sample: 5, gap: null };
  });
  return {
    metric,
    service,
    window: { since_ms: until - windowMs, until_ms: until },
    bucket_ms: bucketMs,
    points,
  };
}
