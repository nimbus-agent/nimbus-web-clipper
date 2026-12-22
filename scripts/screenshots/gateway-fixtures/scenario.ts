// What a test can ask of the mock, and what the mock records of what it was sent.

import type { FedBriefSource } from "./briefs.ts";
import type { ResolveIdsRowWire } from "./clips.ts";

export interface Scenario {
  /** Keyed by the exact `url` query param `GET /v1/items/resolve` receives. */
  readonly resolve?: Readonly<Record<string, unknown>>;
  /** Answer for any url absent from `resolve`. Defaults to RESOLVE_FIXTURE. */
  readonly resolveDefault?: unknown;
  /**
   * Keyed by `service:repo:refAndPath`, joined in that order from the three
   * query params `GET /v1/items/resolve-file` receives — the same
   * keyed-by-exact-request shape as `resolve` above, so a scenario can put a
   * miss (either reason) on one coordinate while every other coordinate keeps
   * getting the default hit.
   */
  readonly resolveFile?: Readonly<Record<string, unknown>>;
  /** Answer for any coordinate absent from `resolveFile`. Defaults to RESOLVE_FILE_FIXTURE. */
  readonly resolveFileDefault?: unknown;
  /**
   * Rows `GET /v1/items/resolve-ids` answers with, filtered by the mock to
   * only the ids the request actually asked for — mirroring the real route,
   * where an id absent from the response is an id that was never resolved,
   * not evidence about ids nobody asked about. Defaults to `[]`: an ordinary
   * 200 with nothing resolved, genuinely different from an older gateway
   * (use `scenario.status` with a 404 on `GATEWAY_PATHS.resolveIds` for that
   * — the capability-signal path, pinned at the unit level already).
   */
  readonly resolveIds?: readonly ResolveIdsRowWire[];
  readonly related?: unknown;
  readonly ingest?: unknown;
  readonly itemsFetch?: unknown;
  readonly agentRun?: unknown;
  /** Called with every `POST /v1/agents/{agent}` — the agent name and the body
   *  as it arrived (`undefined` for an empty one): what a lane actually sent,
   *  which no unit test of the client can say. */
  readonly onAgentInvoke?: (agent: string, body: unknown) => void;
  /**
   * `GET /v1/agents` — the roster (`{ agents, version? }`) C6 reads to decide
   * which lanes to offer. UNSET keeps the route answering exactly what it did
   * before this field existed, so the client reads the roster as `unavailable`
   * — what every pre-existing suite was written against. Only a suite that
   * opts in sees a roster at all.
   */
  readonly agentRoster?: unknown;
  readonly egress?: unknown;
  readonly egressHead?: unknown;
  readonly egressVerify?: unknown;
  readonly egressProve?: unknown;
  /**
   * Keyed by the exact `service` query param `GET /v1/preflight/deploy`
   * receives — the same keyed-by-exact-request shape as `resolve` above. A
   * `service=unknown` request is hardcoded to {@link PREFLIGHT_UNKNOWN_SERVICE}
   * regardless of this map, mirroring the real gateway's `unconfiguredEnvelope`
   * for any id it does not know; key a DIFFERENT service to unknown-service
   * behaviour by putting {@link PREFLIGHT_UNKNOWN_SERVICE} in this map instead.
   */
  readonly preflight?: Readonly<Record<string, unknown>>;
  /** Answer for any service absent from `preflight`. Defaults to PREFLIGHT_OK. */
  readonly preflightDefault?: unknown;
  /** `GET /v1/metrics/stats` (C10.2), keyed by metric id. Absent → `statsFixture`. */
  readonly stats?: Readonly<Record<string, unknown>>;
  /** `GET /v1/metrics/dora` (C10). Defaults to DORA_METRICS_FIXTURE. */
  readonly doraMetrics?: unknown;
  /**
   * `POST /v1/prereview` (N8.1) — the status AND the JSON body to answer with.
   * Its own field rather than `status` because the 403 scope gap and the
   * `unresolved` misses are statuses that carry a body, and the generic
   * `status` override answers a null one. UNSET answers a plain 404 with no
   * body, like a gateway older than the route — which the client reads as
   * `unsupported` and the panel renders as nothing — so every existing suite is
   * unaffected.
   */
  readonly prereview?: { readonly status: number; readonly body: unknown };
  /**
   * `GET /v1/incidents` (N8.2) — the status AND the JSON body to answer with,
   * for the same reason as `prereview`: the `incidents` scope gap and the
   * `data` gap of a gateway older than the scope are statuses that carry a
   * body. UNSET answers a plain 404 with no body — an older gateway without the
   * route — so every existing PagerDuty suite sees nothing, not a 405.
   */
  readonly incident?: { readonly status: number; readonly body: unknown };
  /** Path → HTTP status, applied before the body is chosen. */
  readonly status?: Readonly<Record<string, number>>;
  /**
   * Path → milliseconds to hold the response open before it is written.
   * Optional and defaulted OFF (no existing caller, including the screenshot
   * script, is affected by omitting it).
   *
   * Exists because a loopback round trip can settle in well under a
   * millisecond — too fast for an e2e suite to ever observe a genuinely
   * in-flight UI state (a "Saving to Nimbus…" status line, say) without
   * either an arbitrary sleep in the TEST or a real reason the response is
   * slow. This gives the second one: the mock deliberately takes its time on
   * one route, and the suite asserts the in-flight state with an ordinary
   * auto-retrying `expect(locator)` — no sleep in the test itself. Reused by
   * later phases that need a slow (rate-limit pause) or hanging (offline
   * queue) gateway, not just this one.
   */
  readonly delayMs?: Readonly<Record<string, number>>;
  /**
   * Called with every request's pathname, before routing. Exists for the same
   * reason `delayMs` does — some claims this harness needs to make ("no second
   * run started", "the cached brief replayed instead of invoking again") are
   * about a request NOT happening, and the project's own no-arbitrary-sleep
   * rule (a claim about the future is proven by waiting, which this repo
   * treats as undeterminable, not as "wait long enough") rules out proving a
   * negative by timing a response instead. A plain counter the calling TEST
   * owns is a value to assert on, same as a locator — never a mutable control
   * endpoint the server exposes to itself, which is what would make one test's
   * meaning depend on another's.
   *
   * `search` (the raw query string, `?` included, or `""`) is for the claims
   * about WHAT was asked rather than whether — the deploy verdict's
   * `target_ref`, say. A pathname-only caller simply ignores it.
   */
  readonly onRequest?: (pathname: string, search: string) => void;
  /** Called with every `POST /v1/briefs/{id}/sources` body — the assertion no
   *  unit test can make: what a feed actually put on the wire. */
  readonly onBriefSource?: (source: FedBriefSource) => void;
  /** Called with every `POST /v1/briefs` (create) body — the assertion no unit
   *  test can make: whether `useIndex` actually left the browser, rather than
   *  the client's own idea of what it sent. */
  readonly onBriefCreate?: (body: FedBriefCreate) => void;
  /** How many polls of each brief run answer `running` before it reports
   *  `done`. Absent (0): done on the first poll, as before. */
  readonly briefRunningPolls?: number;
  /** Called with every `POST /v1/clips` body — the assertion no unit test and
   *  no preview check can make: whether `canonicalUrl` actually left the
   *  browser. A regression could hide the preview's Canonical URL row while
   *  still putting the refused address on the wire, where it decides identity. */
  readonly onClipIngest?: (body: FedClip) => void;
}

/** One `POST /v1/clips` body received, as it arrived. Only the field whose
 *  presence is the whole point is named; the rest of the clip is not this
 *  fixture's business. */
export interface FedClip {
  readonly url?: unknown;
  readonly canonicalUrl?: unknown;
  readonly source?: unknown;
  readonly mode?: unknown;
  readonly body?: unknown;
  readonly shape?: unknown;
}

/** One create body `POST /v1/briefs` received — the wire shape, unknown
 *  `sources` entries included, since this fixture cares only about `useIndex`
 *  actually arriving, not about re-validating the source declarations. */
export interface FedBriefCreate {
  readonly brief?: unknown;
  readonly sources?: unknown;
  readonly useIndex?: unknown;
}
