// The gateway's locked HTTP contract (shipped on the Nimbus monorepo in PR #718).
// The gateway binds 127.0.0.1 only (invariant I6); the extension only ever talks
// to loopback. The port is configurable because the owner can run the gateway on
// a non-default port — the pairing step is where the chosen origin is confirmed.

/**
 * Every path this extension calls, all of them contracted and shipped upstream.
 *
 * `ingest` / `pairConfirm` / `related` shipped in the Nimbus monorepo PR #718.
 * `resolve` shipped later, under its own `resolve` token scope — see
 * packages/gateway/src/ipc/http-server.ts#handleItemsResolve. It was briefly
 * modelled here as PROPOSED while this client was built against a guessed shape;
 * that split is gone because the guess is gone.
 *
 * `itemsFetch` is the targeted-fetch route under the `fetch` token scope — an
 * explicit I13 WRITE, not a read with side effects, because it causes an
 * outbound request to a configured provider under the user's stored credential.
 */
export const GATEWAY_PATHS = {
  ingest: "/v1/clips",
  pairConfirm: "/v1/clips/pair/confirm",
  related: "/v1/clips/related",
  resolve: "/v1/items/resolve",
  /**
   * `GET /v1/items/resolve-file?service=&repo=&refAndPath=` — a bearer read under the
   * `resolve` scope, NOT `agents`: it resolves and runs nothing, so a browser paired
   * without `agents` still gets an honest answer instead of a 403.
   *
   * Its PRESENCE is also C7's capability signal. It ships strictly after the release
   * that added the forge arm, so a 200 from here proves the arm exists — which is why
   * the file lanes need no version floor. A 404 means a gateway older than the route:
   * withhold, say nothing.
   */
  resolveFile: "/v1/items/resolve-file",
  /**
   * `GET /v1/items/resolve-ids?id=…&id=…` — a bearer read under the `resolve`
   * scope, the same one `resolve` and `resolve-file` already use. It maps item
   * ids to the URLs the index holds for them — the reverse of `resolve`, which
   * maps a URL to an item.
   *
   * Its PRESENCE is the capability signal, exactly as it is for `resolveFile`:
   * a 404 `resolve_disabled` means a gateway older than the route, or one whose
   * clips surface is unmounted. Withhold, say nothing — no version floor.
   */
  resolveIds: "/v1/items/resolve-ids",
  itemsFetch: "/v1/items/fetch",
  /**
   * Unauthenticated liveness, probed during discovery before any connection
   * exists. No bearer token: like `connectors` and `preflightDeploy` below, it
   * sits on the gateway's public read-only table (and `pairConfirm`,
   * which mints the token, cannot carry one). Served by the same server as the
   * clip routes (packages/gateway/src/ipc/http-server.ts,
   * dispatchReadOnlyDataGet), so an answer here means the gateway that ingests
   * clips is up, not merely that something is listening on the port.
   */
  health: "/v1/health",
  /**
   * BASES, not complete paths: both agent routes carry a path parameter
   * (`/v1/agents/{agent}`, `/v1/agents/runs/{id}`) which this static map cannot
   * express. Callers append the segment. Kept here anyway so every contracted
   * path still has exactly one home — a second map is what Task 1 of the resolve
   * slice existed to delete.
   */
  agents: "/v1/agents",
  agentRuns: "/v1/agents/runs",
  /**
   * BASE, not a complete path: create is `POST /v1/briefs`, and the other four
   * routes append `/{id}` and an action (`/sources`, `/run`, `/save`) which this
   * static map cannot express.
   *
   * Bearer-authed under the `briefs` scope — which is a LEGACY scope
   * (`clips/api-scopes.ts`'s `LEGACY_SCOPES = ["clip", "briefs"]`), so unlike
   * `resolve` / `fetch` / `agents` every token already in the wild carries it. A
   * token minted after scopes existed can still lack it if the owner narrowed
   * `--scopes`, so the 403 path stays; it is just not the common case.
   *
   * Returns 404 `briefs_disabled` when the gateway's briefs seam is not wired.
   */
  briefs: "/v1/briefs",
  /**
   * The egress-ledger reads (C4.1), under the `egress` token scope.
   *
   * Four separate paths rather than one with a mode parameter, mirroring the
   * four separate verbs they sit over upstream. `egress` is NOT a legacy scope
   * and is not granted by any existing pairing, so a 403 here is the FIRST
   * thing every already-paired browser hits — the owner grants it in place with
   * `nimbus clip scopes`, without re-pairing.
   *
   * A gateway that predates the surface 404s; the client says so rather than
   * rendering an empty list.
   */
  egress: "/v1/egress",
  egressHead: "/v1/egress/head",
  egressVerify: "/v1/egress/verify",
  egressProve: "/v1/egress/prove",
  /**
   * Per-connector health — `{ kind: "public" }` upstream (`ipc/http-route-auth.ts`),
   * so, like `health`, this client calls it without a bearer token.
   */
  connectors: "/v1/connectors",
  /**
   * `GET /v1/preflight/deploy?service=&target_ref=[&max_findings=]` — the deploy
   * verdict (C10). On the gateway's PUBLIC read-only table
   * (`dispatchReadOnlyDataGet`), like `/v1/connectors`: no bearer, no scope.
   *
   * NOT `agents.preflight`, which is on EXTERNAL_EXCLUDED_AGENT_METHODS and is
   * never exposed externally. The names collide; the things do not.
   */
  preflightDeploy: "/v1/preflight/deploy",
  /** `GET /v1/metrics/dora?service=&since=` — the DORA envelope (C10). Same
   *  public table. Takes NO `until`, which is why the page renders nested
   *  windows rather than a series. */
  metricsDora: "/v1/metrics/dora",
  /** `GET /v1/metrics/stats?service=&metric=&window_ms=&bucket_ms=` — one
   *  metric as a bucketed time series (C10.2, gateway v7.19.0+). Public, like
   *  `metricsDora`; a 404 is the capability signal, never a version floor. */
  metricsStats: "/v1/metrics/stats",
  /**
   * `GET /v1/services/resolve?repo=<provider:id>` — which Nimbus service claims
   * a repo. A BEARER read under the `resolve` scope, the same one `resolve`,
   * `resolveFile` and `resolveIds` already use, so a browser those work for
   * needs no re-pairing. `resolve` is NOT in upstream's
   * `LEGACY_SCOPES = ["clip", "briefs"]`, so a browser paired before scopes
   * existed gets a 403, cleared with `nimbus clip scopes`.
   *
   * NOT on the public read-only table, unlike `preflightDeploy` beside it:
   * upstream mounts it scoped because it CLAIMS narrowness (one repo
   * the caller named) and a public mount would let N cheap calls rebuild the
   * whole service-to-repo grouping it exists not to expose.
   *
   * Its 404 `services_disabled` names a GATE, not the route: it tests that the
   * clips surface is mounted, so a gateway too old to carry the route and a new
   * one with no paired-client surface answer identically. A client cannot tell
   * them apart — which is why the panel says nothing on 404 and falls back to
   * the guess. No version floor.
   */
  servicesResolve: "/v1/services/resolve",
  /**
   * BASE, not a complete path: callers append `/${encodeURIComponent(id)}`.
   * Same treatment as `agents` / `agentRuns` above — a static map cannot express
   * a path parameter, and a second map is what the resolve slice existed to
   * delete.
   *
   * Returns the FULL row including `body`. Only the caller in the background
   * worker may read it, and only `metadata.branch` may cross into a page.
   *
   * Public until gateway v10.0.0, which put it behind the `data` scope. This
   * client still sends no token, so only an older gateway answers it; a newer
   * one's 401 lands on the `target_ref` ladder's next rung, and the verdict says
   * so (`RefBasis`).
   */
  items: "/v1/items",
  /**
   * `POST /v1/prereview` body `{ url }` — the pre-review brief for a PR the
   * index holds. Its own `prereview` scope, NOT `agents`: the brief quotes the
   * owner's own review text. Route presence is the capability signal (a 404
   * without the `unresolved` body is an old gateway); no version floor.
   */
  prereview: "/v1/prereview",
} as const;

export type GatewayEndpoint = keyof typeof GATEWAY_PATHS;

/** Join a gateway origin with an endpoint path, tolerating a trailing slash. */
export function endpointUrl(origin: string, endpoint: GatewayEndpoint): string {
  const trimmed = origin.endsWith("/") ? origin.slice(0, -1) : origin;
  return `${trimmed}${GATEWAY_PATHS[endpoint]}`;
}

const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/**
 * True only for an http loopback origin. Uses the URL parser (never a substring
 * check) so lookalikes like 127.0.0.1.attacker.com are rejected. HTTPS is excluded
 * by design — the shipped gateway serves plain http on 127.0.0.1.
 */
export function isLoopbackOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:") {
    return false;
  }
  // WHATWG URL serializes an IPv6 host WITH brackets, so url.hostname is "[::1]"
  // (never bare "::1"), consistently across Chrome/Firefox/Node.
  const host = url.hostname;
  return host === "localhost" || host === "[::1]" || LOOPBACK_V4.test(host);
}
