// The GET routes, matched ahead of the POST-only gate.
import { GATEWAY_PATHS } from "../../../src/shared/gateway.ts";
import {
  AGENT_RUN_DONE,
  DORA_METRICS_FIXTURE,
  EGRESS_HEAD,
  EGRESS_PROVE,
  EGRESS_VERIFY,
  EGRESS_WINDOW,
  PREFLIGHT_OK,
  PREFLIGHT_UNKNOWN_SERVICE,
  RESOLVE_FILE_FIXTURE,
  RESOLVE_FIXTURE,
  type Scenario,
  statsFixture,
} from "../gateway-fixtures.ts";
import { isObject, jsonResponse, statusResponse } from "./replies.ts";

/** `null` leaves the request to the POST-only gate, which answers a GET 405. */
type ReadRoute = (url: URL, scenario: Scenario, req: Request) => Response | null;

/**
 * `GET /v1/health` — the unauthenticated liveness route zero-config discovery
 * probes. Mirrors the real gateway's body exactly (`status: "ok"`), because
 * `probeHealth` shape-checks it: something else listening on the port can
 * return 200, so a bare 200 must NOT read as "Nimbus is here".
 */
const health: ReadRoute = () => jsonResponse({ status: "ok", gateway: "read_only_http" });

const resolve: ReadRoute = (url, scenario) => {
  const target = url.searchParams.get("url") ?? "";
  const keyed = scenario.resolve?.[target];
  return jsonResponse(keyed ?? scenario.resolveDefault ?? RESOLVE_FIXTURE);
};

/**
 * `GET /v1/items/resolve-file` — C7's proposed forge-file probe, not shipped
 * upstream yet (see GATEWAY_PATHS.resolveFile's own doc comment). Same
 * keyed-by-exact-request shape as `resolve`: the default answers a hit for any
 * coordinate, and a scenario keys a specific coordinate to either miss fixture
 * so both are reachable. No separate auth/scope check — it falls under the same
 * generic `scenario.status` override every other path already gets, checked
 * once before routing.
 */
const resolveFile: ReadRoute = (url, scenario) => {
  const service = url.searchParams.get("service") ?? "";
  const repo = url.searchParams.get("repo") ?? "";
  const refAndPath = url.searchParams.get("refAndPath") ?? "";
  const target = `${service}:${repo}:${refAndPath}`;
  const keyed = scenario.resolveFile?.[target];
  return jsonResponse(keyed ?? scenario.resolveFileDefault ?? RESOLVE_FILE_FIXTURE);
};

/**
 * `GET /v1/items/resolve-ids?id=…&id=…` — C9's reverse resolver: item id ->
 * URL. Filtered to the ids actually requested, not returned wholesale, so a
 * scenario fixture sized for one test cannot leak an id into a request that
 * never asked for it — exactly the "absent id = not resolved" distinction the
 * client itself relies on (spec §4). No separate auth/scope check, same as
 * `resolve`/`resolve-file`: it falls under the generic `scenario.status`
 * override already checked before routing.
 */
const resolveIds: ReadRoute = (url, scenario) => {
  const ids = new Set(url.searchParams.getAll("id"));
  const items = (scenario.resolveIds ?? []).filter((row) => ids.has(row.id));
  return jsonResponse({ items });
};

const REPO_SERVICES: ReadonlyMap<string, unknown> = new Map([
  [
    "github:acme/payments-service",
    { service: "payments", ambiguous: false, candidates: ["payments"] },
  ],
  [
    "github:acme/monorepo",
    { service: "checkout", ambiguous: true, candidates: ["checkout", "cart"] },
  ],
  ["github:acme/unconfigured", { service: null, ambiguous: false, candidates: [] }],
]);

/**
 * `GET /v1/services/resolve?repo=<provider:id>` — which Nimbus service claims a
 * repo (C10.3). A BEARER read under the `resolve` scope, unlike
 * `preflightDeploy`/`metricsDora` — the one route here to check an
 * `authorization` header at all, because its panel-visible behaviour (the 403
 * arm, and the pasteable `nimbus clip scopes` command it feeds) depends on
 * there being a real gap to report rather than a mocked-away one. Keyed by the
 * exact `repo` param; everything not listed 404s as `services_disabled` — the
 * gate the panel must survive silently, whether it means no clips surface
 * mounted or a gateway older than the route.
 */
const servicesResolve: ReadRoute = (url, _scenario, req) => {
  const auth = req.headers.get("authorization") ?? "";
  if (auth === "Bearer no-resolve-scope") {
    // A real gap body, so the pasteable `nimbus clip scopes` command is
    // exercised end to end rather than mocked away.
    return statusResponse(403, { required: "resolve", granted: ["clip", "briefs"] });
  }
  const known = REPO_SERVICES.get(url.searchParams.get("repo") ?? "");
  return known === undefined
    ? statusResponse(404, { error: "services_disabled" })
    : jsonResponse(known);
};

/**
 * `GET /v1/preflight/deploy?service=&target_ref=[&max_findings=]` — the deploy
 * verdict (C10). On the gateway's PUBLIC read-only table, same as `health`: no
 * bearer, no scope, no separate auth check here. Keyed by the exact `service`
 * param, same shape as `resolve` — except `service=unknown` is hardcoded to the
 * all-unknown_service envelope, which a gateway older than v11.23.2 sends for
 * an id it has never heard of (a newer one answers 400, which this mock does
 * not model), so the bind flow's validate-by-asking has something
 * deterministic to refuse.
 */
const preflightDeploy: ReadRoute = (url, scenario) => {
  const service = url.searchParams.get("service") ?? "";
  if (service === "unknown") {
    return jsonResponse(PREFLIGHT_UNKNOWN_SERVICE);
  }
  const keyed = scenario.preflight?.[service];
  return jsonResponse(keyed ?? scenario.preflightDefault ?? PREFLIGHT_OK);
};

/**
 * `GET /v1/metrics/dora?service=&since=` — the DORA envelope (C10). Same public
 * table as `preflightDeploy`. The DORA page (C10.2) reads it, and its parser
 * rejects a body for any other service, so echo the request.
 */
const metricsDora: ReadRoute = (url, scenario) => {
  const service = url.searchParams.get("service") ?? "";
  const body = scenario.doraMetrics ?? DORA_METRICS_FIXTURE;
  return jsonResponse(isObject(body) ? { ...body, service } : body);
};

/**
 * `GET /v1/metrics/stats` (C10.2). Public, like the two above. A scenario
 * removes it with `status: { [GATEWAY_PATHS.metricsStats]: 404 }`, which the
 * generic override already honours — that is the old-gateway case.
 */
const metricsStats: ReadRoute = (url, scenario) => {
  const service = url.searchParams.get("service") ?? "";
  const metric = url.searchParams.get("metric") ?? "";
  const windowMs = Number(url.searchParams.get("window_ms"));
  const bucketMs = Number(url.searchParams.get("bucket_ms"));
  return jsonResponse(
    scenario.stats?.[metric] ?? statsFixture(service, metric, windowMs, bucketMs),
  );
};

/**
 * `GET /v1/incidents?url=` (N8.2). Unset is a bare 404 — an older gateway
 * without the route — so existing PagerDuty suites are unaffected.
 */
const incidents: ReadRoute = (_url, scenario) =>
  scenario.incident === undefined
    ? new Response(null, { status: 404 })
    : statusResponse(scenario.incident.status, scenario.incident.body);

const egress: ReadRoute = (url, scenario) => {
  if (scenario.egress !== undefined) {
    return jsonResponse(scenario.egress);
  }
  // Honour `before` and `limit` against the default fixture. A mock that
  // ignored the cursor would answer every page with the same four rows, so a
  // paging test could pass against a client that never sent one.
  const before = Number.parseInt(url.searchParams.get("before") ?? "", 10);
  const limit = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
  let rows = [...EGRESS_WINDOW.rows];
  if (Number.isSafeInteger(before)) {
    rows = rows.filter((r) => r.id < before);
  }
  if (Number.isSafeInteger(limit) && limit > 0) {
    rows = rows.slice(0, limit);
  }
  return jsonResponse({
    rows,
    // Counted over the WHOLE window, never the page — the property the real
    // route exists to provide.
    rowsTotal: EGRESS_WINDOW.rowsTotal,
    rowsTruncated: rows.length < EGRESS_WINDOW.rowsTotal,
  });
};

/**
 * `GET /v1/agents` — the roster (C6). Only when a scenario opts in: with
 * `agentRoster` unset this falls through to the POST-only gate's 405, which the
 * client reads as an unavailable roster.
 */
const agentRoster: ReadRoute = (_url, scenario) =>
  scenario.agentRoster === undefined ? null : jsonResponse(scenario.agentRoster);

/** Exact paths: none of the egress reads answers for another. */
const READ_ROUTES: ReadonlyMap<string, ReadRoute> = new Map([
  [GATEWAY_PATHS.health, health],
  [GATEWAY_PATHS.resolve, resolve],
  [GATEWAY_PATHS.resolveFile, resolveFile],
  [GATEWAY_PATHS.resolveIds, resolveIds],
  [GATEWAY_PATHS.servicesResolve, servicesResolve],
  [GATEWAY_PATHS.preflightDeploy, preflightDeploy],
  [GATEWAY_PATHS.metricsDora, metricsDora],
  [GATEWAY_PATHS.metricsStats, metricsStats],
  [GATEWAY_PATHS.incidents, incidents],
  [GATEWAY_PATHS.egress, egress],
  [GATEWAY_PATHS.egressHead, (_url, s) => jsonResponse(s.egressHead ?? EGRESS_HEAD)],
  [GATEWAY_PATHS.egressVerify, (_url, s) => jsonResponse(s.egressVerify ?? EGRESS_VERIFY)],
  [GATEWAY_PATHS.egressProve, (_url, s) => jsonResponse(s.egressProve ?? EGRESS_PROVE)],
  [GATEWAY_PATHS.agents, agentRoster],
]);

/** The reply for a GET route; `null` when none answers this request. */
export function readResponse(req: Request, url: URL, scenario: Scenario): Response | null {
  if (req.method !== "GET") {
    return null;
  }
  const route = READ_ROUTES.get(url.pathname);
  if (route !== undefined) {
    return route(url, scenario, req);
  }
  // `GET /v1/agents/runs/{id}` — the poll route. Every run reports `done`
  // immediately (see AGENT_RUN_DONE's doc comment).
  return url.pathname.startsWith(`${GATEWAY_PATHS.agentRuns}/`)
    ? jsonResponse(scenario.agentRun ?? AGENT_RUN_DONE)
    : null;
}
