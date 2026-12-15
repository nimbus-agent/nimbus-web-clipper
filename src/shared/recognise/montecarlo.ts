import type { Match, ProductRule } from "./rule.ts";

/**
 * A Monte Carlo alert id: a UUID, the shape Monte Carlo documents (a webhook's
 * `alert_id` / `incident_id`) and the ONLY shape the gateway stores a page for —
 * this is the pattern `monte-carlo-dq-mapping.ts` upstream checks before it
 * builds `https://getmontecarlo.com/alerts/<uuid>`, so the client admits exactly
 * the ids a stored page can carry. Case-insensitive here; normalised below.
 */
const ALERT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A Monte Carlo alert page, `/alerts/<uuid>` — the page Monte Carlo's webhook
 * payloads link (`?utm_source=webhook`) and its data exports name `ALERT_URL`,
 * and the one the gateway stores since v12.9.0 (Nimbus#2436).
 *
 * `ref` and `path` carry the LOWER-CASED id: the gateway stores it lower-case and
 * the resolve ladder is case-sensitive, so an upper-case address-bar id would
 * miss the exact and query-stripped rungs and the trimming rung would cut it away.
 * Jira's rule in reverse (Jira upper-cases its key). `matchedPath` keeps the
 * address bar's case, or `recognise()`'s prefix test would fail on it.
 *
 * The match CONSUMES any sub-path, as Sentry's does: Monte Carlo documents none,
 * nothing under an alert identifies anything the gateway stores, and the alert
 * root plus the original query string is what `recognise()` then sends.
 */
function match(s: readonly string[]): Match | null {
  const [section, id] = s;
  if (section !== "alerts" || id === undefined || !ALERT_ID.test(id)) {
    return null;
  }
  const ref = id.toLowerCase();
  return { kind: "issue", ref, path: `/alerts/${ref}`, matchedPath: `/${s.join("/")}` };
}

export const montecarloRule: ProductRule = {
  product: "montecarlo",
  serviceId: "montecarlo",
  name: "Monte Carlo",
  hosts: [
    // One documented UI host, the apex: every link Monte Carlo publishes —
    // webhook payloads, data exports, its settings pages — is on
    // `https://getmontecarlo.com`, with no tenant subdomain and no regional host.
    // An exact origin, so `matchOrigin` refuses every subdomain and lookalike.
    { kind: "origin", origin: "https://getmontecarlo.com" },
  ],
  corpus: "Monte Carlo alerts",
  // SaaS only — there is no Monte Carlo edition a user could point Nimbus at.
  selfHostable: false,
  // An alert is one of the gateway's incident-record trigger types
  // (`montecarlo` / `data_quality_test`, upstream `incident/trigger-sources.ts`).
  // Recognised as an `issue`, not an `incident`, for Sentry's reason: the
  // `oncall` lane needs a PagerDuty incident. `labelFor` names it an alert.
  incidentRecordKind: "issue",
  match,
};
