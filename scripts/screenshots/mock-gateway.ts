// Loopback mock of the Nimbus gateway's locked endpoints, plus a sample
// article page to inject the related panel into. Dev/CI fixture only — never
// bundled into dist/. Run directly: `bun run mock-gateway`.
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GATEWAY_PATHS } from "../../src/shared/gateway.ts";
import { AGENT_LANES } from "../../src/shared/types.ts";
import {
  AGENT_INVOKE,
  AGENT_RUN_DONE,
  BRIEF_REPORT,
  CLIP_INGEST,
  DORA_METRICS_FIXTURE,
  EGRESS_HEAD,
  EGRESS_PROVE,
  EGRESS_VERIFY,
  EGRESS_WINDOW,
  FETCH_FIXTURE,
  type FedBriefCreate,
  type FedBriefSource,
  type FedClip,
  INDEX_BRIEF_REPORT,
  PAIR_CONFIRM,
  PREFLIGHT_OK,
  PREFLIGHT_UNKNOWN_SERVICE,
  RELATED,
  RESOLVE_FILE_FIXTURE,
  RESOLVE_FIXTURE,
  type Scenario,
  statsFixture,
} from "./gateway-fixtures.ts";

export const DEFAULT_PORT = 8765;

/**
 * `canonicalHref` is parametric so the "good" and "bad" sample pages below
 * cannot drift from each other in anything but the one line that matters.
 *
 * The default page's declaration is deliberately **relative** (`/sample`),
 * not an absolute `http://127.0.0.1/sample` pinned to port 80. The mock
 * listens on an ephemeral port, so a port-80 declaration is cross-origin to
 * whatever port the mock actually bound — after Task 1's `resolveCanonical`
 * that is a REJECTION, not the resolved value every e2e spec that touches
 * this page expects. A relative href instead resolves correctly against
 * whatever port the mock lands on, and it is what exercises the
 * absolutise-against-the-page-URL path — the exact bug this slice exists to
 * fix — on every run rather than a rejection nothing asserts on.
 *
 * The same reasoning governs `og:image` below: it is relative for the same
 * ephemeral-port reason, and it is what gives `test/e2e/metadata.e2e.ts` an
 * absolutise path to assert on in a real browser.
 *
 * Its paragraphs are long enough for `isProbablyReaderable` to call it an
 * article, so a readable clip of it is Readability's article — two short
 * paragraphs alone would not be, and would be clipped as the page's text (see
 * docs/architecture.md, "Hard pages").
 */
function samplePage(canonicalHref: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Designing local-first software</title>
  <link rel="canonical" href="${canonicalHref}" />
  <meta name="author" content="Ada Lovelace" />
  <meta property="og:site_name" content="Example Journal" />
  <meta property="article:published_time" content="2024-03-11T09:30:00Z" />
  <meta property="og:image" content="/img/hero.jpg" />
</head>
<body style="max-width:680px;margin:40px auto;font:16px/1.6 system-ui,sans-serif">
  <h1>Designing local-first software</h1>
  <p>Local-first software keeps your data on your own machine while still
  supporting collaboration and sync. This sample page exists so the related
  panel has a real article context to render against.</p>
  <p>The extension reads the page title and canonical URL, asks the local Nimbus
  gateway for related items, and shows them in an on-demand side panel.</p>
  <p>Because the primary copy lives on the device, the network becomes an
  optimisation rather than a dependency: reading, searching and editing all keep
  working on a train or in a basement, and a sync engine reconciles the copies
  later, merging the rare edits that collide by rules the user can understand.</p>
</body>
</html>
`;
}

const SAMPLE_PAGE = samplePage("/sample");

/**
 * Same body, a canonical declared for a different origin entirely —
 * `resolveCanonical` refuses this as `cross-origin`. Exists so
 * `test/e2e/canonical.e2e.ts` can assert the refusal path against a real
 * page in a real browser, the one thing the unit tests (which drive
 * `capture-in-page.ts`/`panel-in-page.ts` through jsdom, not a live DOM) do
 * not cover.
 */
const SAMPLE_PAGE_BAD_CANONICAL = samplePage("https://elsewhere.example/stolen");

/**
 * A page whose readable article and whole-page text differ, for
 * `test/e2e/capture-shape.e2e.ts`: a long `<article>` Readability keeps, a
 * short sidebar it drops (the full-page shape keeps it), a `<script>` and a
 * `display:none` block neither shape may send.
 */
const SHAPE_PARAGRAPH =
  "Local-first software keeps your data on your own machine while still supporting collaboration and sync, so the work stays yours even when the network is gone, the vendor retires the service, or the account is closed.";
const SHAPE_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Shape fixture</title>
</head>
<body style="max-width:680px;margin:40px auto;font:16px/1.6 system-ui,sans-serif">
  <article>
    <h1>Shape fixture</h1>
${Array.from({ length: 8 }, () => `    <p>${SHAPE_PARAGRAPH}</p>`).join("\n")}
  </article>
  <aside class="sidebar"><ul><li>SIDEBAR-MARK</li></ul></aside>
  <div style="display:none">HIDDEN-MARK</div>
  <script>var scriptMark = "SCRIPT-MARK";</script>
</body>
</html>
`;

/**
 * A video page with no article text and a same-origin captions track, for
 * `test/e2e/video-transcript.e2e.ts`. The `<video>` has no `src` (a track
 * loads without one) and an explicit size, because the capture only reads a
 * video with a rendered area. The `.vtt` has three cues, one with a `<v>`
 * voice tag the capture must strip.
 */
const VIDEO_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Video fixture</title>
</head>
<body>
  <video width="640" height="360">
    <track kind="captions" srclang="en" src="/sample-video.vtt" />
  </video>
</body>
</html>
`;
const VIDEO_VTT = `WEBVTT

00:00.000 --> 00:02.000
CUE-ONE local-first software keeps your data.

00:02.000 --> 00:04.000
<v Speaker>CUE-TWO the network can go away.</v>

00:04.000 --> 00:06.000
CUE-THREE and the work stays yours.
`;

/**
 * A video page with two same-origin caption tracks, English (the page's
 * default) and Hebrew, for the transcript-language e2e. The Hebrew `.vtt` is
 * served as UTF-8.
 */
const VIDEO_MULTILANG_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Two-language video fixture</title>
</head>
<body>
  <video width="640" height="360">
    <track kind="captions" srclang="en" src="/sample-video-multilang.en.vtt" default />
    <track kind="captions" srclang="he" src="/sample-video-multilang.he.vtt" />
  </video>
</body>
</html>
`;
const VIDEO_MULTILANG_EN_VTT = `WEBVTT

00:00.000 --> 00:02.000
EN-ONE local-first software keeps your data.

00:02.000 --> 00:04.000
EN-TWO the network can go away.
`;
const VIDEO_MULTILANG_HE_VTT = `WEBVTT

00:00.000 --> 00:02.000
HE-ONE תוכנה מקומית קודם שומרת על הנתונים שלך.

00:02.000 --> 00:04.000
HE-TWO הרשת יכולה להיעלם.
`;

const HTML_TYPE = "text/html; charset=utf-8";
const VTT_TYPE = "text/vtt; charset=utf-8";
/** Static video fixtures, path -> content type and body. */
const VIDEO_FIXTURES: Readonly<Record<string, { type: string; body: string }>> = {
  "/sample-video": { type: HTML_TYPE, body: VIDEO_PAGE },
  "/sample-video.vtt": { type: VTT_TYPE, body: VIDEO_VTT },
  "/sample-video-multilang": { type: HTML_TYPE, body: VIDEO_MULTILANG_PAGE },
  "/sample-video-multilang.en.vtt": { type: VTT_TYPE, body: VIDEO_MULTILANG_EN_VTT },
  "/sample-video-multilang.he.vtt": { type: VTT_TYPE, body: VIDEO_MULTILANG_HE_VTT },
};

/**
 * The hard-pages corpus (`test/e2e/hard-pages.e2e.ts`), served at
 * `GET /hard/<slug>`; the suite runs every slug listed here. Only these slugs
 * and `HARD_PAGE_PARTS`', matched whole, are ever read: anything else — `../`, an unknown name — is a
 * 404, so the route cannot be walked out of the fixture directory. The directory is resolved from this module's own
 * location, never the cwd, so the route works from any working directory.
 */
export const HARD_PAGES: readonly string[] = [
  "article",
  "article-in-main",
  "app-shell",
  "stray-footer",
  "dashboard",
  "late-render",
  "chrome-first",
  "thin-main",
  "empty-shell",
  "hidden-main",
  "shadow-console",
  "shadow-app",
  "closed-shadow",
  "frameset-console",
  "iframe-app",
  "cross-origin-frame",
];
/**
 * The pages a corpus fixture loads into its frames (`frameset-console`'s two
 * frames, `cross-origin-frame`'s foreign document). Served at `/hard/<slug>`
 * under the same whole-slug match, but not run by the suite: each is a part of
 * a fixture, not a page with an outcome of its own.
 */
export const HARD_PAGE_PARTS: readonly string[] = [
  "frameset-nav",
  "frameset-content",
  "foreign-frame",
];
const HARD_PAGES_DIR = fileURLToPath(
  new URL("../../test/e2e/fixtures/hard-pages/", import.meta.url),
);
const HARD_PAGE_PATH = /^\/hard\/([a-z0-9-]+)$/;

async function hardPage(pathname: string): Promise<Response> {
  const slug = HARD_PAGE_PATH.exec(pathname)?.[1];
  if (slug === undefined || !(HARD_PAGES.includes(slug) || HARD_PAGE_PARTS.includes(slug))) {
    return new Response(null, { status: 404 });
  }
  return new Response(await readFile(join(HARD_PAGES_DIR, `${slug}.html`), "utf8"), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** Local, deliberately — see the module comment on `newBriefRuns` for why this
 *  does not import `isObject` from `src/`. */
function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/**
 * One mock server's live brief runs, keyed by the id it issued. Created per
 * `startMockGateway` call and closed over by that server alone — NOT module
 * scope, so two harnesses (or two suites' servers) alive in one process
 * cannot see each other's counts, the same isolation every other per-test
 * fixture in this file gets from being constructed fresh.
 *
 * `nextId` is a monotonic counter held alongside the map, not `byId.size` —
 * this file never deletes a run, so today the two agree, but sizing off the
 * map would silently start reissuing ids the moment something did.
 */
export interface BriefRuns {
  readonly byId: Map<
    string,
    { expected: number; received: number; useIndex: boolean; polls: number }
  >;
  nextId(): string;
}

export function newBriefRuns(): BriefRuns {
  const byId = new Map<
    string,
    { expected: number; received: number; useIndex: boolean; polls: number }
  >();
  let counter = 0;
  return {
    byId,
    nextId: () => {
      counter += 1;
      return `brief-${counter}`;
    },
  };
}

/**
 * Pure request→response routing, over the Fetch API's `Request`/`Response`
 * so it is unit-testable without a real socket. `startMockGateway` is the
 * only caller that adapts this to a Node `http.Server`.
 */
/** Resolves after `ms` — the one legitimate use of a timer in this file: a
 *  scenario-requested, deliberate delay, never an arbitrary wait a caller
 *  didn't ask for. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function handleRequest(
  req: Request,
  scenario: Scenario = {},
  runs: BriefRuns = newBriefRuns(),
): Promise<Response> {
  const url = new URL(req.url);
  scenario.onRequest?.(url.pathname, url.search);
  const delayMs = scenario.delayMs?.[url.pathname];
  if (delayMs !== undefined && delayMs > 0) {
    await wait(delayMs);
  }
  const override = scenario.status?.[url.pathname];
  if (override !== undefined && override !== 200) {
    return new Response(null, { status: override });
  }
  if (req.method === "GET" && url.pathname === "/sample") {
    return new Response(SAMPLE_PAGE, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  if (req.method === "GET" && url.pathname === "/sample-shape") {
    return new Response(SHAPE_PAGE, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  const fixture = req.method === "GET" ? VIDEO_FIXTURES[url.pathname] : undefined;
  if (fixture) {
    return new Response(fixture.body, { status: 200, headers: { "content-type": fixture.type } });
  }
  if (req.method === "GET" && url.pathname.startsWith("/hard/")) {
    return hardPage(url.pathname);
  }
  if (req.method === "GET" && url.pathname === "/sample-bad-canonical") {
    return new Response(SAMPLE_PAGE_BAD_CANONICAL, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  // `GET /v1/health` — the unauthenticated liveness route zero-config discovery
  // probes. Mirrors the real gateway's body exactly (`status: "ok"`), because
  // `probeHealth` shape-checks it: something else listening on the port can
  // return 200, so a bare 200 must NOT read as "Nimbus is here".
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.health) {
    return jsonResponse({ status: "ok", gateway: "read_only_http" });
  }
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.resolve) {
    const target = url.searchParams.get("url") ?? "";
    const keyed = scenario.resolve?.[target];
    return jsonResponse(keyed ?? scenario.resolveDefault ?? RESOLVE_FIXTURE);
  }
  // `GET /v1/items/resolve-file` — C7's proposed forge-file probe, not shipped
  // upstream yet (see GATEWAY_PATHS.resolveFile's own doc comment). Same
  // keyed-by-exact-request shape as `resolve` just above: the default answers
  // a hit for any coordinate, and a scenario keys a specific coordinate to
  // either miss fixture so both are reachable. No separate auth/scope check —
  // it falls under the same generic `scenario.status` override every other
  // path already gets, checked once above before routing.
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.resolveFile) {
    const service = url.searchParams.get("service") ?? "";
    const repo = url.searchParams.get("repo") ?? "";
    const refAndPath = url.searchParams.get("refAndPath") ?? "";
    const target = `${service}:${repo}:${refAndPath}`;
    const keyed = scenario.resolveFile?.[target];
    return jsonResponse(keyed ?? scenario.resolveFileDefault ?? RESOLVE_FILE_FIXTURE);
  }
  // `GET /v1/items/resolve-ids?id=…&id=…` — C9's reverse resolver: item id ->
  // URL. Filtered to the ids actually requested, not returned wholesale, so a
  // scenario fixture sized for one test cannot leak an id into a request that
  // never asked for it — exactly the "absent id = not resolved" distinction
  // the client itself relies on (spec §4). No separate auth/scope check, same
  // as `resolve`/`resolve-file` above: it falls under the generic
  // `scenario.status` override already checked before routing.
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.resolveIds) {
    const ids = new Set(url.searchParams.getAll("id"));
    const items = (scenario.resolveIds ?? []).filter((row) => ids.has(row.id));
    return jsonResponse({ items });
  }
  // `GET /v1/services/resolve?repo=<provider:id>` — which Nimbus service
  // claims a repo (C10.3). A BEARER read under the `resolve` scope, unlike
  // `preflightDeploy`/`metricsDora` below — the first path in this file to
  // check an `authorization` header at all, because this is the first route
  // whose panel-visible behaviour (the 403 arm, and the pasteable
  // `nimbus clip scopes` command it feeds) depends on there being a real gap
  // to report rather than a mocked-away one. Keyed by the exact `repo` param,
  // same shape as `resolve`/`preflightDeploy` above; everything not listed
  // 404s as `services_disabled` — the gate the panel must survive silently,
  // whether it means no clips surface mounted or a gateway older than the
  // route.
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.servicesResolve) {
    const auth = req.headers.get("authorization") ?? "";
    if (auth === "Bearer no-resolve-scope") {
      // A real gap body, so the pasteable `nimbus clip scopes` command is
      // exercised end to end rather than mocked away.
      return new Response(JSON.stringify({ required: "resolve", granted: ["clip", "briefs"] }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    }
    const repo = url.searchParams.get("repo");
    if (repo === "github:acme/payments-service") {
      return jsonResponse({ service: "payments", ambiguous: false, candidates: ["payments"] });
    }
    if (repo === "github:acme/monorepo") {
      return jsonResponse({
        service: "checkout",
        ambiguous: true,
        candidates: ["checkout", "cart"],
      });
    }
    if (repo === "github:acme/unconfigured") {
      return jsonResponse({ service: null, ambiguous: false, candidates: [] });
    }
    // Everything else: the gate that means "no clips surface mounted, or a
    // gateway older than the route" — the case the panel must survive silently.
    return new Response(JSON.stringify({ error: "services_disabled" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }
  // `GET /v1/preflight/deploy?service=&target_ref=[&max_findings=]` — the
  // deploy verdict (C10). On the gateway's PUBLIC read-only table, same as
  // `health` above: no bearer, no scope, no separate auth check here. Keyed
  // by the exact `service` param, same shape as `resolve` above — except
  // `service=unknown` is hardcoded to the all-unknown_service envelope,
  // mirroring the real gateway's `unconfiguredEnvelope` for any id it has
  // never heard of, so the bind flow's validate-by-asking has something
  // deterministic to refuse.
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.preflightDeploy) {
    const service = url.searchParams.get("service") ?? "";
    if (service === "unknown") {
      return jsonResponse(PREFLIGHT_UNKNOWN_SERVICE);
    }
    const keyed = scenario.preflight?.[service];
    return jsonResponse(keyed ?? scenario.preflightDefault ?? PREFLIGHT_OK);
  }
  // `GET /v1/metrics/dora?service=&since=` — the DORA envelope (C10). Same
  // public table as `preflightDeploy` above. The DORA page (C10.2) reads it,
  // and its parser rejects a body for any other service, so echo the request.
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.metricsDora) {
    const service = url.searchParams.get("service") ?? "";
    const body = scenario.doraMetrics ?? DORA_METRICS_FIXTURE;
    return jsonResponse(isObject(body) ? { ...body, service } : body);
  }
  // `GET /v1/metrics/stats` (C10.2). Public, like the two above. A scenario
  // removes it with `status: { [GATEWAY_PATHS.metricsStats]: 404 }`, which the
  // generic override already honours — that is the old-gateway case.
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.metricsStats) {
    const service = url.searchParams.get("service") ?? "";
    const metric = url.searchParams.get("metric") ?? "";
    const windowMs = Number(url.searchParams.get("window_ms"));
    const bucketMs = Number(url.searchParams.get("bucket_ms"));
    return jsonResponse(
      scenario.stats?.[metric] ?? statsFixture(service, metric, windowMs, bucketMs),
    );
  }
  // `GET /v1/incidents?url=` (N8.2). A GET, so it must be matched here, ahead
  // of the POST-only gate that would answer it 405. Unset is a bare 404 — an
  // older gateway without the route — so existing PagerDuty suites are
  // unaffected.
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.incidents) {
    return scenario.incident === undefined
      ? new Response(null, { status: 404 })
      : new Response(JSON.stringify(scenario.incident.body), {
          status: scenario.incident.status,
          headers: { "content-type": "application/json" },
        });
  }
  // The four egress-ledger reads. GETs, checked before the POST-only gate below.
  // `egress` is matched before its three children because none of them is a
  // prefix of another — an exact match each, same as the real route table.
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.egress) {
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
  }
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.egressHead) {
    return jsonResponse(scenario.egressHead ?? EGRESS_HEAD);
  }
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.egressVerify) {
    return jsonResponse(scenario.egressVerify ?? EGRESS_VERIFY);
  }
  if (req.method === "GET" && url.pathname === GATEWAY_PATHS.egressProve) {
    return jsonResponse(scenario.egressProve ?? EGRESS_PROVE);
  }
  // `GET /v1/agents` — the roster (C6). EXACT path, and only when a scenario
  // opts in: with `agentRoster` unset this falls through to whatever the route
  // answered before it existed (the POST-only gate's 405 below), which the
  // client reads as an unavailable roster — so every pre-existing suite is
  // unchanged.
  if (
    req.method === "GET" &&
    url.pathname === GATEWAY_PATHS.agents &&
    scenario.agentRoster !== undefined
  ) {
    return jsonResponse(scenario.agentRoster);
  }
  // `GET /v1/agents/runs/{id}` — the poll route. Checked ahead of the
  // POST-only gate below because it is the one GET route under `/v1/agents`;
  // every run reports `done` immediately (see AGENT_RUN_DONE's doc comment).
  if (req.method === "GET" && url.pathname.startsWith(`${GATEWAY_PATHS.agentRuns}/`)) {
    return jsonResponse(scenario.agentRun ?? AGENT_RUN_DONE);
  }
  // The five research-brief routes. `expected` is echoed from what create
  // declared, so the page's received/expected counter is real rather than fixed.
  // Checked ahead of the POST-only gate below because `GET /v1/briefs/{id}` (the
  // poll route) is not POST — create is the bare base, the other four append
  // `/{id}` and an action.
  if (url.pathname === GATEWAY_PATHS.briefs && req.method === "POST") {
    const body: unknown = await req.json();
    const sources = isObject(body) && Array.isArray(body["sources"]) ? body["sources"] : [];
    const useIndex = isObject(body) && body["useIndex"] === true;
    scenario.onBriefCreate?.((isObject(body) ? body : {}) as FedBriefCreate);
    const id = runs.nextId();
    runs.byId.set(id, { expected: sources.length, received: 0, useIndex, polls: 0 });
    return jsonResponse({ id, status: "collecting", expected: sources.length });
  }
  const brief = /^\/v1\/briefs\/([^/]+)(?:\/(sources|run|save))?$/.exec(url.pathname);
  if (brief !== null) {
    const id = brief[1] ?? "";
    const run = runs.byId.get(id);
    if (run === undefined) {
      // An id this server never issued. 404 rather than a cheerful default: a
      // fixture that answers for a run it does not have hides a client bug.
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    }
    // Every action below is method-checked, not just `sources`: a GET to
    // `.../sources`, or a GET/PUT to `.../run` or `.../save`, is a client bug
    // exactly as an unknown run id is — the cheerful 200 default two lines
    // above exists for the base poll route (`GET`, no action), not for these.
    const action = brief[2];
    if (action === "sources") {
      if (req.method !== "POST") {
        return new Response(null, { status: 405 });
      }
      scenario.onBriefSource?.((await req.json()) as FedBriefSource);
      run.received += 1;
      return jsonResponse({ accepted: true, received: run.received, expected: run.expected });
    }
    if (action === "run") {
      if (req.method !== "POST") {
        return new Response(null, { status: 405 });
      }
      return jsonResponse({ status: "running" });
    }
    if (action === "save") {
      if (req.method !== "POST") {
        return new Response(null, { status: 405 });
      }
      return jsonResponse({ itemId: "item-1" });
    }
    if (req.method !== "GET") {
      return new Response(null, { status: 405 });
    }
    // `briefRunningPolls` answers that many polls of each run with `running`
    // first, so a client's own poll loop is exercised rather than skipped.
    run.polls += 1;
    if (run.polls <= (scenario.briefRunningPolls ?? 0)) {
      return jsonResponse({ status: "running" });
    }
    // Only a run that asked to search the index ever gets clip citations back
    // — a run that did not must see none at all, the same as the real gateway.
    return jsonResponse({
      status: "done",
      report: run.useIndex ? INDEX_BRIEF_REPORT : BRIEF_REPORT,
    });
  }
  if (req.method !== "POST") {
    return new Response(null, { status: 405 });
  }
  // `POST /v1/agents/{agent}` — the invoke route. Carries a path parameter
  // (the agent name), which the exact-match switch below cannot express, so
  // it is checked ahead of it. 404s on any agent this phase does not ship —
  // mirroring the real gateway's "unknown agent" 404 — rather than accepting
  // an arbitrary lane name.
  if (url.pathname.startsWith(`${GATEWAY_PATHS.agents}/`)) {
    const agent = url.pathname.slice(GATEWAY_PATHS.agents.length + 1);
    if (scenario.onAgentInvoke !== undefined) {
      const text = await req.text();
      scenario.onAgentInvoke(agent, text === "" ? undefined : (JSON.parse(text) as unknown));
    }
    return (AGENT_LANES as readonly string[]).includes(agent)
      ? new Response(JSON.stringify(AGENT_INVOKE), {
          status: 202,
          headers: { "content-type": "application/json" },
        })
      : new Response(null, { status: 404 });
  }
  switch (url.pathname) {
    case GATEWAY_PATHS.pairConfirm:
      return jsonResponse(PAIR_CONFIRM);
    case GATEWAY_PATHS.ingest: {
      if (scenario.onClipIngest !== undefined) {
        const body: unknown = await req.json();
        scenario.onClipIngest((isObject(body) ? body : {}) as FedClip);
      }
      return jsonResponse(scenario.ingest ?? CLIP_INGEST);
    }
    case GATEWAY_PATHS.related:
      return jsonResponse(scenario.related ?? RELATED);
    case GATEWAY_PATHS.itemsFetch:
      return jsonResponse(scenario.itemsFetch ?? FETCH_FIXTURE);
    // `POST /v1/prereview` (N8.1). Only a scenario that opts in gets an
    // answer: unset, it is the bare 404 below — an older gateway without the
    // route, the capability signal the client reads as `unsupported`.
    case GATEWAY_PATHS.prereview:
      return scenario.prereview === undefined
        ? new Response(null, { status: 404 })
        : new Response(JSON.stringify(scenario.prereview.body), {
            status: scenario.prereview.status,
            headers: { "content-type": "application/json" },
          });
    default:
      return new Response(null, { status: 404 });
  }
}

function toFetchHeaders(incoming: IncomingMessage["headers"]): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(incoming)) {
    if (typeof value === "string") {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    }
  }
  return headers;
}

/** Buffer the whole request body. Node's `IncomingMessage` is a readable
 *  stream, and the brief routes are the first ones in this file that need the
 *  POST body at all (every earlier route ignores it) — so buffering it here,
 *  once, is simpler than teaching `Request` to stream a Node stream, and a
 *  loopback dev fixture has no reason to handle a body large enough for that
 *  to matter. */
async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function serve(
  req: IncomingMessage,
  res: ServerResponse,
  port: number,
  scenario: Scenario,
  runs: BriefRuns,
): Promise<void> {
  const method = req.method ?? "GET";
  // Fetch's `Request` refuses a body on GET/HEAD, so only buffer — and only
  // attach — one for a method that can carry one.
  const bodyBuf = method === "GET" || method === "HEAD" ? null : await readBody(req);
  const request = new Request(`http://127.0.0.1:${port}${req.url ?? "/"}`, {
    method,
    headers: toFetchHeaders(req.headers),
    ...(bodyBuf !== null && bodyBuf.length > 0 ? { body: new Uint8Array(bodyBuf) } : {}),
  });
  const response = await handleRequest(request, scenario, runs);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(response.body === null ? undefined : await response.text());
}

export function startMockGateway(scenario: Scenario = {}, port: number = DEFAULT_PORT): Server {
  // One run map per server, closed over here — see `newBriefRuns`'s own
  // comment for why this must not live at module scope.
  const runs = newBriefRuns();
  const server = createServer((req, res) => {
    serve(req, res, port, scenario, runs).catch(() => {
      res.writeHead(500).end();
    });
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`mock gateway listening on http://127.0.0.1:${port}`);
  });
  return server;
}

// Start only when run directly (not when imported by the capture driver).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startMockGateway();
}
