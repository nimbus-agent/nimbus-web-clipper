// The `GET /v1/preflight/deploy` wire shape, transcribed from
// packages/gateway/src/preflight/preflight.ts (upstream repo `Nimbus`).
//
// NOT `agents.preflight`. That agent is on EXTERNAL_EXCLUDED_AGENT_METHODS and
// is never exposed on any external surface; this is a side-effect-free read on
// the public read-only table. See docs/architecture/deploy-readiness.md.
//
// The optional advisory `risk` block (C11.1) is transcribed from
// packages/gateway/src/preflight/deploy-risk.ts, same repo.
//
// Duplicated here rather than imported: the gateway is a SEPARATE repository and
// this extension ships with no node_modules.

import { MAX_SERVICE_ID_LEN } from "./services.ts";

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

/**
 * The deploy-risk vocabulary (C11.1), single-sourced as arrays for the same
 * reason as `PREFLIGHT_GAPS`: the parser reads these rather than a second
 * literal list.
 */
export const RISK_LEVELS = ["low", "elevated", "high", "unknown"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/**
 * NEVER on the wire. `"unrecognised"` is a level STRING this version does not
 * know — a newer gateway, degraded visibly — the `UNRECOGNISED_GAP` pattern. A
 * level of the wrong TYPE is a broken shape instead, and rejects.
 */
export type ParsedRiskLevel = RiskLevel | "unrecognised";

export const RISK_FACTOR_IDS = [
  "system_state",
  "change_velocity",
  "oncall_coverage",
  "time_of_week",
] as const;
export type RiskFactorId = (typeof RISK_FACTOR_IDS)[number];

export type RiskFailAt = "elevated" | "high";

export interface DeployRiskFactor {
  /**
   * A tagged pair, not `RiskFactorId | string` — that union collapses to
   * `string` and loses the narrowing the view's label Record needs. An id this
   * version does not know is KEPT, never dropped: a silent gap in the factor
   * list would read as "nothing else to worry about".
   */
  readonly id:
    | { readonly known: true; readonly value: RiskFactorId }
    | { readonly known: false; readonly value: string };
  readonly level: ParsedRiskLevel;
  readonly evidence: string;
  /** The wire's `known`, renamed so it cannot be confused with `id.known`. */
  readonly evaluated: boolean;
}

/**
 * The advisory deploy-risk block. Advisory by construction upstream: it changes
 * the verdict only when the owner set `[preflight.risk] fail_at`, and then the
 * gateway says so in `verdictEscalated`. This client never re-derives a verdict
 * from it.
 */
export interface DeployRisk {
  readonly level: ParsedRiskLevel;
  readonly why: string;
  readonly factors: readonly DeployRiskFactor[];
  /** Factor entries dropped as unreadable or past the cap, so the view can say so. */
  readonly unreadableFactors: number;
  readonly failAt: RiskFailAt | null;
  readonly verdictEscalated: boolean;
}

/** Gateway prose is short; this bounds what a hostile local answer can put in the panel. */
export const RISK_TEXT_MAX = 500;
/** Upstream sends four. Only this many RAW entries are examined. */
export const RISK_FACTORS_MAX = 16;
/** An unfamiliar factor id is shown as a label; ids upstream are short snake_case. */
export const RISK_ID_MAX = 64;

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

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): v is string {
  return typeof v === "string";
}

function nullableUrl(v: unknown): v is string | null {
  return v === null || typeof v === "string";
}

/**
 * `typeof x === "number"` is true for NaN and Infinity, both of which render as
 * garbage and sort unpredictably. Every numeric field on this wire goes through
 * one of these two, matching `egress.ts` and `messages.ts`.
 */
function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function count(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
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
  if (!isObj(v)) return null;
  const status = v["status"];
  if (status !== "triggered" && status !== "acknowledged") return null;
  if (!str(v["id"]) || !str(v["title"]) || !str(v["severity"])) return null;
  if (!finite(v["opened_at_ms"])) return null;
  if (!str(v["pagerduty_service_id"]) || !nullableUrl(v["url"])) return null;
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
  if (!isObj(v)) return null;
  const c = v["conclusion"];
  if (c !== "failure" && c !== "cancelled" && c !== "timed_out") return null;
  if (!str(v["id"]) || !str(v["title"]) || !str(v["branch"])) return null;
  if (!finite(v["modified_at_ms"])) return null;
  if (!nullableUrl(v["head_sha"]) || !nullableUrl(v["url"])) return null;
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
  if (!isObj(v)) return null;
  if (!str(v["id"]) || !str(v["title"]) || !str(v["mergeable_state"])) return null;
  if (!count(v["number"]) || !finite(v["modified_at_ms"])) return null;
  if (!nullableUrl(v["url"])) return null;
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
  if (!isObj(v) || !count(v["count"]) || !Array.isArray(v["findings"])) return null;
  const gap = parseGap(v["gap"]);
  if (gap === undefined) return null;
  const findings: F[] = [];
  for (const raw of v["findings"]) {
    const parsed = one(raw);
    if (parsed !== null) findings.push(parsed);
  }
  return { count: v["count"], findings, gap };
}

function capText(v: string, max: number = RISK_TEXT_MAX): string {
  return v.length > max ? `${v.slice(0, max - 1)}…` : v;
}

function parseRiskLevel(v: string): ParsedRiskLevel {
  return (RISK_LEVELS as readonly string[]).includes(v) ? (v as RiskLevel) : "unrecognised";
}

function parseRiskFactor(v: unknown): DeployRiskFactor | null {
  if (!isObj(v)) return null;
  const { id, level, evidence, known } = v;
  if (!str(id) || !str(level) || !str(evidence) || typeof known !== "boolean") return null;
  return {
    id: (RISK_FACTOR_IDS as readonly string[]).includes(id)
      ? { known: true, value: id as RiskFactorId }
      : { known: false, value: capText(id, RISK_ID_MAX) },
    // Never trust the pair to agree: an unevaluated factor has no level.
    level: known ? parseRiskLevel(level) : "unknown",
    evidence: capText(evidence),
    evaluated: known,
  };
}

/**
 * The advisory block, or `null` when it is unusable — which the caller turns
 * into an ABSENT member, never a rejected envelope. A bad advisory never costs
 * the verdict.
 *
 * The rule, on the `parseGap` precedent: a value of the wrong TYPE is a broken
 * shape and rejects (the block, or that one factor); an unfamiliar STRING is a
 * newer vocabulary and degrades visibly.
 */
export function parseDeployRisk(v: unknown): DeployRisk | null {
  if (!isObj(v)) return null;
  const { level, why, factors, fail_at: failAt, verdict_escalated: escalated } = v;
  if (!str(level) || !str(why) || !Array.isArray(factors) || typeof escalated !== "boolean") {
    return null;
  }
  const parsed: DeployRiskFactor[] = [];
  for (const raw of factors.slice(0, RISK_FACTORS_MAX)) {
    const f = parseRiskFactor(raw);
    if (f !== null) parsed.push(f);
  }
  return {
    level: parseRiskLevel(level),
    why: capText(why),
    factors: parsed,
    unreadableFactors: factors.length - parsed.length,
    failAt: failAt === "elevated" || failAt === "high" ? failAt : null,
    verdictEscalated: escalated,
  };
}

const PARSED_RISK_LEVELS: ReadonlySet<unknown> = new Set<unknown>([...RISK_LEVELS, "unrecognised"]);

function isDeployRiskFactor(v: unknown): v is DeployRiskFactor {
  if (!isObj(v) || !isObj(v["id"])) return false;
  const { known, value } = v["id"];
  const idOk =
    known === true
      ? (RISK_FACTOR_IDS as readonly unknown[]).includes(value)
      : known === false && str(value) && value.length <= RISK_ID_MAX;
  const { level, evidence, evaluated } = v;
  // The parser's invariant, enforced here too: an unevaluated factor has no
  // level. Accepting the pair the parser can never produce is how a guard ends
  // up narrower in type than at runtime.
  const levelOk =
    evaluated === true ? PARSED_RISK_LEVELS.has(level) : evaluated === false && level === "unknown";
  return idOk && levelOk && str(evidence);
}

/**
 * The PARSED risk shape, for the message boundary.
 *
 * Not `parseDeployRisk`: the worker hands the panel its already-parsed result
 * (camelCase, tagged ids), which the wire parser would reject as a matter of
 * course — and since a rejected block only drops the member, re-running it at
 * the boundary would wave ANY `risk` through to the renderer unchecked.
 */
export function isDeployRisk(v: unknown): v is DeployRisk {
  if (!isObj(v)) return false;
  const { level, why, factors, unreadableFactors, failAt, verdictEscalated } = v;
  return (
    PARSED_RISK_LEVELS.has(level) &&
    str(why) &&
    Array.isArray(factors) &&
    factors.every(isDeployRiskFactor) &&
    count(unreadableFactors) &&
    (failAt === null || failAt === "elevated" || failAt === "high") &&
    typeof verdictEscalated === "boolean"
  );
}

export function parseDeployPreflight(v: unknown): DeployPreflightResult | null {
  if (!isObj(v)) return null;
  const verdict = v["verdict"];
  if (verdict !== "ok" && verdict !== "warn") return null;
  if (!str(v["service"]) || !str(v["target_ref"]) || !str(v["computed_at"])) return null;
  const checks = v["checks"];
  if (!isObj(checks)) return null;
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

/**
 * `GET /v1/services/resolve`'s body. A TOTAL key set upstream: `ambiguous` and
 * `candidates` are present on every answer, including the null one, so a client
 * cannot mistake "this gateway does not disclose ambiguity" for "this binding
 * is uncontested".
 */
export interface ServiceResolution {
  readonly service: string | null;
  readonly ambiguous: boolean;
  readonly candidates: readonly string[];
}

/**
 * An id short enough that it could be sent back to the gateway.
 *
 * Exported so the message-boundary guards in `messages.ts` enforce the SAME
 * bound as this wire parser rather than spelling `64` a third time. The two
 * validate one shape at two boundaries — a resolution parsed off the wire here,
 * and the same data crossing `chrome.runtime` there — and a guard that accepts
 * a bare `string` where this one demands a bounded id is how the panel ends up
 * rendering an id it can never send back.
 */
export function sendableId(v: unknown): v is string {
  return typeof v === "string" && v.length >= 1 && v.length <= MAX_SERVICE_ID_LEN;
}

/**
 * The resolution, or `null` for anything this client does not fully understand.
 *
 * REJECTS THE WHOLE BODY on a bad member rather than filtering it out —
 * `parseScopeGap` is the precedent, and the reasoning transfers: a partially
 * accepted body silently changes what the client believes the gateway said.
 * A rejection surfaces as `server_error`, which the panel renders as the silent
 * row: the guess, and no false sentence.
 *
 * Bounds every id by `MAX_SERVICE_ID_LEN`, `service` and candidates alike. An
 * id longer than the gateway's own bound can never be sent back to it, so it
 * must not be readable back as though it could — the rule `isServiceBinding`
 * already applies to stored bindings.
 *
 * Asserts the two invariants rather than trusting either field alone
 * (`docs/architecture/deploy-readiness.md`, "`services/resolve` seeds the bind form from the
 * worker, never the panel", read off upstream's `resolveServicesByRepoUrn`,
 * which returns `serviceId: claimants[0] ?? null` beside
 * `candidateServiceIds: claimants`):
 *   - `ambiguous` is exactly `candidates.length > 1`;
 *   - `service` is null exactly when `candidates` is empty.
 * A body where those disagree is a gateway this client does not understand, and
 * guessing which field to believe is how a dead branch gets written.
 */
export function parseServiceResolution(v: unknown): ServiceResolution | null {
  if (!isObj(v)) return null;
  const service = v["service"];
  const ambiguous = v["ambiguous"];
  const candidates = v["candidates"];
  if (typeof ambiguous !== "boolean" || !Array.isArray(candidates)) return null;
  if (service !== null && !sendableId(service)) return null;
  for (const c of candidates) {
    if (!sendableId(c)) return null;
  }
  if (ambiguous !== candidates.length > 1) return null;
  if ((service === null) !== (candidates.length === 0)) return null;
  // The nominated service must be one of the disclosed candidates. Upstream
  // guarantees it by construction — `serviceId` IS `claimants[0]` and
  // `candidateServiceIds` IS `claimants` — so a body where it does not hold is
  // not a gateway this client understands. Checked rather than assumed for the
  // same reason as the two invariants above: the seed is taken from `service`,
  // so a `service` outside `candidates` would seed an id the picker cannot
  // reach and the user cannot re-select after a failed bind.
  if (service !== null && !candidates.includes(service)) return null;
  return { service, ambiguous, candidates: [...candidates] };
}
