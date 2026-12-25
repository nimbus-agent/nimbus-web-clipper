/** Placing the current page: recognise, lookup, resolve and fetch. */

import { parseTags } from "../../shared/clip.ts";
import type { ConnectorHealth } from "../../shared/connector-health.ts";
import type {
  ClipLookupRequest,
  ClipLookupResponse,
  FetchRequest,
  FetchResponse,
  RecogniseRequest,
  RecognitionResponse,
  ResolveRequest,
  ResolveResponse,
} from "../../shared/messages.ts";
import { recognise } from "../../shared/recognise/index.ts";
import { PRODUCT_SERVICE_ID } from "../../shared/recognise/registry.ts";
import { safeHttpUrl } from "../../shared/safe-url.ts";
import {
  type AgentLane,
  CLIP_SERVICE,
  type ConfiguredOrigin,
  type Connection,
  type FetchError,
  type FetchOutcome,
  type FileResolution,
  type ResolveCandidate,
  type ResolveError,
  type ResolveOutcome,
  type SurfaceKind,
} from "../../shared/types.ts";
import { type AgentRoster, offeredLanes, offeredOnAnyPage } from "../agents-capability.ts";
import { type RawScopeGap, withLabel } from "../http-json.ts";
import type { GetConnection, PairedConnection, RecognisedPage, ResolveItem } from "./seams.ts";

export interface RecogniseDeps {
  readonly getOrigins: () => Promise<readonly ConfiguredOrigin[]>;
}

/**
 * Classify a page URL. The whole handler — no connection read, no gateway call,
 * no token.
 *
 * It is `handleResolve`'s first line, exposed on its own so the panel's
 * navigation watcher can ask "is the tab still showing the item my header names?"
 * without asking the gateway anything. The panel cannot answer that itself: the
 * configured origins live in the worker, and shipping them into a content script
 * would expose the user's internal hostnames to save a message that costs no
 * network.
 */
export async function handleRecognise(
  deps: RecogniseDeps,
  req: RecogniseRequest,
): Promise<RecognitionResponse> {
  return {
    kind: "recognition",
    ok: true,
    recognition: recognise(req.pageUrl, await deps.getOrigins()),
  };
}

export interface ResolveDeps {
  readonly getOrigins: () => Promise<readonly ConfiguredOrigin[]>;
  readonly getConnection: GetConnection;
  readonly resolveItem: ResolveItem;
  /**
   * Resolve a `file` recognition's forge coordinate against the reader's local
   * checkout. Mirrors `resolveItem`'s shape — same three failure-vs-success arms —
   * but answers a different question: an item lookup never touches a filesystem.
   */
  readonly resolveFile: (
    origin: string,
    token: string,
    service: string,
    repo: string,
    refAndPath: string,
  ) => Promise<
    | { ok: true; resolution: FileResolution }
    | { ok: false; reason: ResolveError; scopeGap?: RawScopeGap }
  >;
  /**
   * Health for the gateway at `origin`, or null when it could not be read.
   *
   * NOTE the shape: the store (connector-health-store.ts) exports
   * `readConnectorHealth(deps, origin, nowMs)`, but the dep declared HERE takes the
   * origin alone. The store's own deps and the clock are bound once in
   * `service-worker/page-reads.ts`, the single place real implementations are wired, so a
   * handler test injects a one-argument fake and never has to know the store exists.
   */
  readonly readConnectorHealth: (
    origin: string,
  ) => Promise<ReadonlyMap<string, ConnectorHealth> | null>;
  /**
   * What the paired gateway publishes it can do. Bound in `service-worker/page-reads.ts`;
   * a handler test injects a fake and never learns the module exists — the same
   * shape `readConnectorHealth` above already takes.
   */
  readonly readAgentRoster: (origin: string, token: string) => Promise<AgentRoster>;
}

/**
 * One connector's health, from a read that may have failed.
 *
 * The two arms are NOT the same answer, and conflating them cost this gate its most
 * common case:
 *
 * - `null` — the read itself failed (404 from a gateway too old to serve the route,
 *   unreachable, timed out, malformed body). We could not ask, so we do not gate:
 *   `unknown` renders exactly the panel a client without this gate renders.
 * - a map that omits this connector — the read SUCCEEDED and the gateway has nothing
 *   recorded for it. That is `not_configured`, and it is the ordinary state of a
 *   connector nobody has set up. Upstream's own single-connector accessor
 *   (`getConnectorHealth`) answers `not_configured` for exactly this missing row, and
 *   `engine/connector-health-caveat.ts` consumes it that way; `getAllConnectorHealth`
 *   selects `FROM sync_state`, whose only production insert is inside
 *   `transitionHealth`, so a connector the scheduler never touched has no row to list.
 *
 * The residual risk is `PRODUCT_SERVICE_ID` drifting from upstream's connector ids: a
 * wrong id would read as "never synced" rather than as three lanes. That is not worse
 * — with a wrong id those lanes answer nothing either way — and it surfaces the drift
 * instead of hiding it.
 */
function connectorStateFor(
  health: ReadonlyMap<string, ConnectorHealth> | null,
  serviceId: string,
): ConnectorHealth {
  if (health === null) {
    return { state: "unknown" };
  }
  return health.get(serviceId) ?? { state: "not_configured" };
}

/**
 * The lanes this gateway can serve here, as the ok-arm field — or nothing at all.
 *
 * Spread into the response (`...offeredFor(...)`) rather than returned as a
 * possibly-`undefined` property, because `exactOptionalPropertyTypes` is on: an
 * explicit `offeredLanes: undefined` is a different type from an absent key, and
 * the wire wants the key absent.
 */
async function offeredFor(
  deps: Pick<ResolveDeps, "readAgentRoster">,
  origin: string,
  token: string,
  kind: SurfaceKind,
): Promise<{ offeredLanes?: readonly AgentLane[] }> {
  const offered = offeredLanes(await deps.readAgentRoster(origin, token), kind);
  return offered === null ? {} : { offeredLanes: offered };
}

/**
 * The `file` arm of {@link handleResolve}: a source file on a forge. Extracted to bring
 * `handleResolve` under the cognitive-complexity gate (Sonar `S3776`); the behaviour
 * and the response shapes are unchanged.
 *
 * Takes the pairing `handleResolve` has already null-checked rather than reading one
 * itself, so neither read below can run unpaired: both carry the bearer token.
 */
async function resolveFileSurface(
  deps: ResolveDeps,
  conn: PairedConnection,
  recognition: RecognisedPage,
): Promise<ResolveResponse> {
  // No resolve call, and none is possible: a source file is not a connector item.
  // The gateway maps the coordinate to the reader's own checkout instead — see
  // `resolveForAgent`'s own `file` branch for the fuller version of this reasoning
  // (a different function answering a different question: what a LANE is about,
  // not what the PANEL shows).
  //
  // CONCURRENT with the roster read for the same reason as `handleResolve`'s home
  // branch: `offeredFor` reads nothing the probe produces, and serialising them would
  // put the roster's 10s bound behind the probe's 8s one before a header can render.
  const coordinate = recognition.forgeFile;
  const [probe, offered] = await Promise.all([
    coordinate === undefined
      ? // A `file` recognition without its coordinate is a recogniser bug, not a
        // page condition — nothing to probe and nothing to claim. Guarding on
        // `forgeFile !== undefined` at `handleResolve`'s `recognition.kind` check
        // instead would let this case fall through to its `deps.resolveItem` call,
        // sending a forge blob URL to the item resolver — the exact trap Task 3 closed.
        Promise.resolve({ ok: true as const, resolution: { kind: "unsupported" as const } })
      : deps.resolveFile(
          conn.origin,
          conn.token,
          PRODUCT_SERVICE_ID[recognition.product],
          coordinate.repo,
          coordinate.refAndPath,
        ),
    offeredFor(deps, conn.origin, conn.token, recognition.kind),
  ]);
  // A refused SCOPE travels the same path `resolveItem`'s 403 already does at the end
  // of `handleResolve` — that is what reaches the panel's `needs-scope` header and the
  // `nimbus clip scopes` command it prints. The label comes from the connection, which
  // only this layer holds.
  if (!probe.ok && probe.reason === "insufficient_scope") {
    const scopeGap = withLabel(conn.label, probe.scopeGap);
    return scopeGap === undefined
      ? { kind: "resolve", ok: false, recognition, reason: probe.reason }
      : { kind: "resolve", ok: false, recognition, reason: probe.reason, scopeGap };
  }
  // Every OTHER refusal is silent: the page is still recognised, the header still
  // renders, and we claim nothing about a file we could not ask about.
  return {
    kind: "resolve",
    ok: true,
    recognition,
    outcome: { kind: "not-indexed", fetchable: false },
    file: probe.ok ? probe.resolution : { kind: "unsupported" },
    ...offered,
  };
}

/** What the gateway shows an agent in place of a customer's e-mail, phone or name. */
const STAND_IN = /<customer-[a-z]+-\d+>/i;

/**
 * The tags of the saved page clip, for the popup's tag box. Left out when the box could not send
 * them back as they are: a tag holding a comma, or one the gateway masked.
 */
function savedTagsOf(outcome: ResolveOutcome): { savedTags?: readonly string[] } {
  let rows: readonly ResolveCandidate[] = [];
  if (outcome.kind === "found") rows = [outcome.item];
  if (outcome.kind === "ambiguous") rows = outcome.candidates;
  const tags = rows.find((row) => row.clip?.mode === "article")?.clip?.tags ?? [];
  const again = parseTags(tags.join(","));
  const holds = again.length === tags.length && again.every((tag, i) => tag === tags[i]);
  return tags.length > 0 && holds && !tags.some((tag) => STAND_IN.test(tag))
    ? { savedTags: tags }
    : {};
}

/**
 * Never-clip-twice (architecture.md, "never-clip-twice"): is this page already in Nimbus?
 *
 * ONE read — `resolveItem` on the page's own URL — for any http(s) page,
 * recognised or not: a blog post is the case that matters and `handleResolve`
 * declines it before asking. The gateway matches on its canonical resolve key,
 * which clips carry like every other row.
 *
 * Only the popup may ask. It is an extension page, so its messages carry no
 * tab; a message from a tab came from one of our content scripts, which run
 * inside web pages and have no reason to probe the index for arbitrary URLs.
 * Rejecting those keeps "is this URL in your index?" answerable only from the
 * toolbar, where the user asked.
 *
 * Never throws. Unpaired, a token without the `resolve` scope, an older
 * gateway, an unreachable one, a miss and an ambiguous match are all `none`:
 * the popup line is a hint, and a hint that cannot be given is simply not
 * shown. A refused token is the exception, `unauthorized`: the popup says the
 * pairing is gone when it opens, not after the clip was previewed and sent.
 *
 * That answer also marks the pairing as needing re-pairing, HERE and pinned to the
 * pairing the request was sent with: `wrapRespond`'s own mark is unpinned, so a 401
 * that lands after a re-pair would flag the new token. The popup is where a revoked
 * browser is sent to Options, which makes "re-paired while this was in flight" a
 * likelier order for this request than for any other.
 */
export async function handleClipLookup(
  deps: {
    readonly getConnection: GetConnection;
    readonly resolveItem: ResolveItem;
    /** Marks the pairing that sent a refused request; never the one stored by then. */
    readonly noteUnauthorized?: (sentWith: {
      readonly origin: string;
      readonly token: string;
    }) => Promise<void>;
  },
  req: ClipLookupRequest,
  sender: { readonly tabId?: number } = {},
): Promise<ClipLookupResponse> {
  const none: ClipLookupResponse = { kind: "clip-lookup", state: "none" };
  // Deliberately also excludes Options (it has a tab id too): this only withholds a
  // hint, and Options never sends clip-lookup. Unlike the tag-history checks, which
  // use `isExtensionPage`, nothing here depends on telling the two apart.
  if (sender.tabId !== undefined) return none;
  const pageUrl = safeHttpUrl(req.pageUrl);
  if (pageUrl === null) return none;
  const conn = await deps.getConnection();
  if (conn === null) return none;
  const res = await deps
    .resolveItem(conn.origin, conn.token, pageUrl)
    .catch((): { ok: false; reason: ResolveError } => ({ ok: false, reason: "unreachable" }));
  if (!res.ok) {
    if (res.reason !== "unauthorized") return none;
    // A failed write only means the flag is set by the next 401; the answer does not wait on it.
    await deps
      .noteUnauthorized?.({ origin: conn.origin, token: conn.token })
      .catch(() => undefined);
    return { kind: "clip-lookup", state: "unauthorized" };
  }
  const saved = savedTagsOf(res.outcome);
  if (res.outcome.kind !== "found") return { ...none, ...saved };
  const { service, modifiedAt } = res.outcome.item;
  return service === CLIP_SERVICE
    ? { kind: "clip-lookup", state: "clipped", modifiedAt, ...saved }
    : { kind: "clip-lookup", state: "indexed", service, modifiedAt, ...saved };
}

/**
 * Recognise the page, then resolve it to at most one indexed item.
 *
 * The recognition rides on BOTH arms of the response on purpose: a gateway
 * failure must not erase the fact that we know what page this is, or the panel
 * would drop back to "unrecognised" the moment the gateway hiccups.
 */
export async function handleResolve(
  deps: ResolveDeps,
  req: ResolveRequest,
): Promise<ResolveResponse> {
  const recognition = recognise(req.pageUrl, await deps.getOrigins());
  if (!recognition.ok) {
    // Nothing to RESOLVE — no item, no resolve request. `fetchable:false` because an
    // unrecognised page is not a fetch candidate either. Paired, the roster is still
    // read: a summoned lane (`huddle`, `excellence`) is offered on any page, and fails closed
    // without it. Unpaired, no request at all. The ambient cue never reaches here —
    // `decideAmbient` stops at an unrecognised page first — so only the user
    // opening the panel or palette costs this one read.
    const unrecognised = await deps.getConnection();
    const offered =
      unrecognised === null
        ? {}
        : {
            offeredLanes: offeredOnAnyPage(
              await deps.readAgentRoster(unrecognised.origin, unrecognised.token),
            ),
          };
    return {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: false },
      ...offered,
    };
  }
  // Read BEFORE the home branch, on purpose: this is a `chrome.storage` read,
  // not a gateway call, so it does not break the "a dashboard never triggers a
  // resolve request" rule below — it only decides which no-gateway answer an
  // unpaired user gets. Without this ordering, an unpaired dashboard would
  // report a home page's normal `service` header instead of the `not_paired`
  // guidance every other recognised surface shows unpaired (see
  // `resolveForAgent`, which checks this first for the same reason). Do not
  // "optimise" this back below the home branch.
  const conn = await deps.getConnection();
  if (conn === null) {
    return { kind: "resolve", ok: false, recognition, reason: "not_paired" };
  }
  if (recognition.kind === "home") {
    // A dashboard has no indexed item, so there is still no resolve call — but there
    // IS now exactly one gateway read: the connector's health, which decides whether
    // the service lanes can answer at all. Absent that, three lanes run against a
    // connector nobody configured and return nothing, which reads as "you have no
    // work" rather than "Nimbus is not connected to this". The outcome below is
    // otherwise INERT: `headerFrom` (header-state.ts) branches on `recognition.kind`
    // before it reads an outcome, so a home page never renders as a miss. It is
    // filled in only because `ResolveResponse`'s ok arm requires one — the same
    // synthetic the unrecognised branch above already uses. `fetchable:false` keeps
    // the C3.1 button away from a page that is not a fetch candidate.
    // CONCURRENT, on purpose. The connector's health and the agent roster are two
    // independent gateway reads — neither one's request depends on the other's
    // answer — and awaiting them in sequence would add the roster's 10s bound on
    // top of the health read before the panel gets a header. `decideAmbient`
    // (ambient.ts) calls this on every recognised navigation and discards the
    // roster entirely, so that latency lands on the ambient cue too, where it
    // makes the cue likelier to be suppressed as "navigated" on a slow gateway.
    // What must NOT move: both reads carry the bearer token, so both stay below
    // the `getConnection()` null check above. Unpaired means no request at all.
    const [health, offered] = await Promise.all([
      deps.readConnectorHealth(conn.origin),
      offeredFor(deps, conn.origin, conn.token, recognition.kind),
    ]);
    const connector = connectorStateFor(health, PRODUCT_SERVICE_ID[recognition.product]);
    return {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: false },
      connector,
      ...offered,
    };
  }
  if (recognition.kind === "file") {
    return await resolveFileSurface(deps, conn, recognition);
  }
  // Concurrent for the same reason as the home branch above: `offeredFor` reads
  // nothing the resolve produces, and serialising them would put the roster's 10s
  // bound behind the resolve's 8s one before a header can render. The cost is one
  // extra local GET on a resolve that fails — a loopback request the panel would
  // have made a moment later anyway — and that is the right trade against doubling
  // the worst-case wait on every recognised page. Neither read may move above the
  // `getConnection()` check: both carry the bearer token.
  const [r, offered] = await Promise.all([
    deps.resolveItem(conn.origin, conn.token, recognition.resolveUrl),
    offeredFor(deps, conn.origin, conn.token, recognition.kind),
  ]);
  if (!r.ok) {
    const scopeGap = withLabel(conn.label, r.scopeGap);
    return scopeGap === undefined
      ? { kind: "resolve", ok: false, recognition, reason: r.reason }
      : { kind: "resolve", ok: false, recognition, reason: r.reason, scopeGap };
  }
  return {
    kind: "resolve",
    ok: true,
    recognition,
    outcome: r.outcome,
    ...offered,
  };
}

export interface FetchDeps {
  readonly getOrigins: () => Promise<readonly ConfiguredOrigin[]>;
  readonly getConnection: () => Promise<Connection | null>;
  readonly fetchItem: (
    origin: string,
    token: string,
    pageUrl: string,
  ) => Promise<
    { ok: true; outcome: FetchOutcome } | { ok: false; reason: FetchError; scopeGap?: RawScopeGap }
  >;
}

/**
 * A targeted fetch causes an OUTBOUND request to a provider under the user's
 * stored credential. The recogniser is therefore a hard gate here, exactly as it
 * is for resolve — and for a stronger reason: resolve reads the local index,
 * this one leaves the machine. No gateway call happens on this branch either
 * way; unlike `handleResolve`, an unrecognised page has no `not-indexed`
 * outcome to report a `fetchable` flag on, so it settles as `unfetchable` —
 * a client-side "can't fetch this", not a gateway error.
 */
export async function handleFetch(deps: FetchDeps, req: FetchRequest): Promise<FetchResponse> {
  const recognition = recognise(req.pageUrl, await deps.getOrigins());
  if (!recognition.ok) {
    return { kind: "fetch", ok: true, recognition, outcome: { kind: "unfetchable" } };
  }
  if (recognition.kind === "home") {
    // Defence in depth on an OUTBOUND path: the fetch button never renders for
    // a dashboard (it only appears on the `not-indexed` header arm, which
    // `handleResolve` never reaches for a home page), so this is unreachable
    // through the UI today. It is guarded anyway, for the same reason
    // `handleResolve` refuses a home page before touching the gateway — a
    // dashboard is not a fetch candidate, and this is the one path where
    // getting that wrong costs an outbound request under the user's stored
    // credential, not just a wasted local read.
    return { kind: "fetch", ok: true, recognition, outcome: { kind: "unfetchable" } };
  }
  const conn = await deps.getConnection();
  if (conn === null) {
    return { kind: "fetch", ok: false, recognition, reason: "not_paired" };
  }
  const r = await deps.fetchItem(conn.origin, conn.token, recognition.resolveUrl);
  if (!r.ok) {
    const scopeGap = withLabel(conn.label, r.scopeGap);
    return scopeGap === undefined
      ? { kind: "fetch", ok: false, recognition, reason: r.reason }
      : { kind: "fetch", ok: false, recognition, reason: r.reason, scopeGap };
  }
  return { kind: "fetch", ok: true, recognition, outcome: r.outcome };
}
