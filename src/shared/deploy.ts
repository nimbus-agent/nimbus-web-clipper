// The `GET /v1/preflight/deploy` wire shape, transcribed from
// packages/gateway/src/preflight/preflight.ts (upstream repo `Nimbus`).
//
// NOT `agents.preflight`. That agent is on EXTERNAL_EXCLUDED_AGENT_METHODS and
// is never exposed on any external surface; this is a side-effect-free read on
// the public read-only table. See docs/architecture/deploy-readiness.md.
//
// Its optional advisory `risk` block (C11.1) is `deploy-risk.ts`.
//
// Duplicated here rather than imported: the gateway is a SEPARATE repository and
// this extension ships with no node_modules.

import { type DeployRisk, parseDeployRisk } from "./deploy-risk.ts";
import { isCount, nullable, num, str } from "./guard-primitives.ts";
import { isPlainObject } from "./is-object.ts";

/** Two values. There is no "pass" and no third verdict. */
export type PreflightVerdict = "ok" | "warn";

/**
 * The gap strings THIS VERSION knows, single-sourced as an array so the parser
 * reads this rather than declaring its own literal list — the drift class
 * `RESOLVE_MATCH_KINDS` exists to prevent.
 *
 * It is an open set upstream: the union has already been split once (F24, which
 * separated `unknown_service` from `no_repos`), and grown since. See
 * `UNRECOGNISED_GAP` for what happens to a member this list does not have.
 *
 * A gap does not mean the check found nothing: `unknown_mergeable_state` and
 * `ci_not_evaluable` ride beside real findings when only part of it could run.
 */
export const PREFLIGHT_GAPS = [
  "unknown_service",
  "no_pagerduty_mapping",
  "no_repos",
  "unknown_mergeable_state",
  "pagerduty_urgency_without_priority",
  "ci_not_evaluable",
] as const;

/**
 * NEVER on the wire — a client-only member meaning "the gateway named a reason
 * this version of the extension does not know".
 *
 * The alternative was rejecting the whole envelope on an unknown gap string,
 * which is what an additive upstream release would then do to the two checks
 * that answered perfectly well: the user would lose the entire verdict because
 * one check cited a newer reason. This degrades exactly one check instead,
 * which is the graceful-degradation pattern the rest of this client uses.
 *
 * It stays DISTINCT from `null`: "could not evaluate, reason unknown here" is
 * not "no gap", and §4.4's rule turns on that difference. It is also distinct
 * from a gap of the wrong TYPE — a number, an object — which is a shape
 * violation rather than a newer vocabulary, and still rejects the check.
 */
export const UNRECOGNISED_GAP = "unrecognised_gap";

export type PreflightGap = (typeof PREFLIGHT_GAPS)[number] | typeof UNRECOGNISED_GAP | null;

export interface IncidentFinding {
  readonly id: string;
  readonly title: string;
  readonly status: "triggered" | "acknowledged";
  readonly severity: string;
  readonly opened_at_ms: number;
  readonly pagerduty_service_id: string;
  readonly url: string | null;
}

export interface CiFinding {
  readonly id: string;
  readonly title: string;
  readonly conclusion: "failure" | "cancelled" | "timed_out";
  readonly modified_at_ms: number;
  readonly branch: string;
  readonly head_sha: string | null;
  readonly url: string | null;
}

export interface PrFinding {
  readonly id: string;
  readonly title: string;
  readonly number: number;
  readonly mergeable_state: string;
  readonly modified_at_ms: number;
  readonly url: string | null;
}

export interface PreflightCheck<F> {
  readonly count: number;
  readonly findings: readonly F[];
  readonly gap: PreflightGap;
}

export interface DeployPreflightResult {
  readonly service: string;
  readonly target_ref: string;
  readonly computed_at: string;
  readonly verdict: PreflightVerdict;
  readonly checks: {
    readonly active_p1_incidents: PreflightCheck<IncidentFinding>;
    readonly failing_ci_runs: PreflightCheck<CiFinding>;
    readonly merge_conflicts: PreflightCheck<PrFinding>;
  };
  /** Absent when the gateway sent none, or sent one this version could not read. */
  readonly risk?: DeployRisk;
}

/**
 * Where a verdict's `target_ref` came from, which the gateway cannot report: it
 * only ever sees a string, and answers `count: 0` for a branch that exists and is
 * green and for one that does not exist alike.
 *
 * - `page`: this page's own branch.
 * - `default_branch`: the binding's `defaultBranch`, a real branch used because the
 *   page's own was unknown. It may or may not be the same branch.
 * - `none`: nothing named a branch, so the literal `HEAD` went out. It matches no
 *   branch, so the CI check's zero is not a measurement.
 */
export const REF_BASES = ["page", "default_branch", "none"] as const;
export type RefBasis = (typeof REF_BASES)[number];

export function isRefBasis(v: unknown): v is RefBasis {
  return (REF_BASES as readonly unknown[]).includes(v);
}

/**
 * `undefined` means "not a gap at all" and rejects the check. A STRING this
 * version does not know is a different thing — an additive upstream release,
 * not a malformed body — and becomes `UNRECOGNISED_GAP` on that one check.
 */
function parseGap(v: unknown): PreflightGap | undefined {
  if (v === null) return null;
  if (!str(v)) return undefined;
  return (PREFLIGHT_GAPS as readonly string[]).includes(v) ? (v as PreflightGap) : UNRECOGNISED_GAP;
}

function parseIncident(v: unknown): IncidentFinding | null {
  if (!isPlainObject(v)) return null;
  const status = v["status"];
  if (status !== "triggered" && status !== "acknowledged") return null;
  if (!str(v["id"]) || !str(v["title"]) || !str(v["severity"])) return null;
  if (!num(v["opened_at_ms"])) return null;
  if (!str(v["pagerduty_service_id"]) || !nullable(v["url"], str)) return null;
  return {
    id: v["id"],
    title: v["title"],
    status,
    severity: v["severity"],
    opened_at_ms: v["opened_at_ms"],
    pagerduty_service_id: v["pagerduty_service_id"],
    url: v["url"],
  };
}

function parseCi(v: unknown): CiFinding | null {
  if (!isPlainObject(v)) return null;
  const c = v["conclusion"];
  if (c !== "failure" && c !== "cancelled" && c !== "timed_out") return null;
  if (!str(v["id"]) || !str(v["title"]) || !str(v["branch"])) return null;
  if (!num(v["modified_at_ms"])) return null;
  if (!nullable(v["head_sha"], str) || !nullable(v["url"], str)) return null;
  return {
    id: v["id"],
    title: v["title"],
    conclusion: c,
    modified_at_ms: v["modified_at_ms"],
    branch: v["branch"],
    head_sha: v["head_sha"],
    url: v["url"],
  };
}

function parsePr(v: unknown): PrFinding | null {
  if (!isPlainObject(v)) return null;
  if (!str(v["id"]) || !str(v["title"]) || !str(v["mergeable_state"])) return null;
  if (!isCount(v["number"]) || !num(v["modified_at_ms"])) return null;
  if (!nullable(v["url"], str)) return null;
  return {
    id: v["id"],
    title: v["title"],
    number: v["number"],
    mergeable_state: v["mergeable_state"],
    modified_at_ms: v["modified_at_ms"],
    url: v["url"],
  };
}

/**
 * A malformed FINDING is dropped; a malformed CHECK rejects the envelope.
 *
 * `count` is kept as the gateway sent it, never recomputed from what parsed:
 * the count is the gateway's claim about the world, and the findings list is a
 * capped sample of it (`max_findings`). Recomputing would silently turn "12
 * failing runs, here are 10" into "10".
 */
function parseCheck<F>(v: unknown, one: (x: unknown) => F | null): PreflightCheck<F> | null {
  if (!isPlainObject(v) || !isCount(v["count"]) || !Array.isArray(v["findings"])) return null;
  const gap = parseGap(v["gap"]);
  if (gap === undefined) return null;
  const findings: F[] = [];
  for (const raw of v["findings"]) {
    const parsed = one(raw);
    if (parsed !== null) findings.push(parsed);
  }
  return { count: v["count"], findings, gap };
}

export function parseDeployPreflight(v: unknown): DeployPreflightResult | null {
  if (!isPlainObject(v)) return null;
  const verdict = v["verdict"];
  if (verdict !== "ok" && verdict !== "warn") return null;
  if (!str(v["service"]) || !str(v["target_ref"]) || !str(v["computed_at"])) return null;
  const checks = v["checks"];
  if (!isPlainObject(checks)) return null;
  const incidents = parseCheck(checks["active_p1_incidents"], parseIncident);
  const ci = parseCheck(checks["failing_ci_runs"], parseCi);
  const conflicts = parseCheck(checks["merge_conflicts"], parsePr);
  if (incidents === null || ci === null || conflicts === null) return null;
  const risk = parseDeployRisk(v["risk"]);
  return {
    service: v["service"],
    target_ref: v["target_ref"],
    computed_at: v["computed_at"],
    verdict,
    checks: {
      active_p1_incidents: incidents,
      failing_ci_runs: ci,
      merge_conflicts: conflicts,
    },
    ...(risk === null ? {} : { risk }),
  };
}

/**
 * Did a gateway older than v11.23.2 say it has never heard of this service?
 * (A newer one refuses with a 400, which the client reports before parsing.)
 *
 * EVERY check must report it. Upstream separated `unknown_service` from
 * `no_repos` deliberately (F24): a service that exists with no repos bound is a
 * different, more fixable problem, and only the former means "that id is wrong".
 */
export function isUnknownService(r: DeployPreflightResult): boolean {
  const { active_p1_incidents, failing_ci_runs, merge_conflicts } = r.checks;
  return (
    active_p1_incidents.gap === "unknown_service" &&
    failing_ci_runs.gap === "unknown_service" &&
    merge_conflicts.gap === "unknown_service"
  );
}
