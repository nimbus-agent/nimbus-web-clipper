import type { CanonicalRejection } from "./canonical.ts";
import type { GapNote, ItemUrlMap, LaneFindings, SynthesisProvenance } from "./findings.ts";

/**
 * The page's own account of itself, as sent in `POST /v1/clips`'s `source`
 * object. The shape is the GATEWAY's — `ClipSource` in
 * `packages/gateway/src/clips/clip-ingest.ts`, shipped in gateway 2.12.0 — and
 * the two must not drift. An older gateway accepts the clip and drops this
 * silently; there is no error to detect it by.
 *
 * `publishedAt` is epoch ms, normalised HERE rather than upstream: the page
 * hands over whatever string it put in `article:published_time`, and parsing
 * arbitrary date formats belongs where the messy input is, not on a locked
 * contract. See `parsePublishedAt`.
 */
export interface ClipSource {
  readonly author?: string;
  readonly publishedAt?: number;
  readonly siteName?: string;
  readonly lang?: string;
  /**
   * Absolutised and scheme-checked, never origin-checked — see `safeHttpUrl`.
   * The gateway stores it unvalidated on purpose, so any consumer that RENDERS
   * it owes it a scheme check of its own.
   */
  readonly leadImage?: string;
}

/**
 * What an `article` clip captures: `readable` is the Readability extraction,
 * `full` is the page's visible text, normalised and capped.
 */
export type CaptureShape = "readable" | "full";

export function isCaptureShape(v: unknown): v is CaptureShape {
  return v === "readable" || v === "full";
}

/** Where a transcript clip's text came from: YouTube's panel, or an HTML5 caption track. */
export type TranscriptSource = "youtube" | "track";

export function isTranscriptSource(v: unknown): v is TranscriptSource {
  return v === "youtube" || v === "track";
}

/**
 * The most a full-page capture may carry, in UTF-16 units. Each unit is at most
 * three UTF-8 bytes (a surrogate pair is two units for four bytes), so 200,000
 * is at most ~600 KB; `normaliseFullPageText` strips control characters and
 * replaces lone surrogates, so none costs a 6-byte JSON escape. The request stays under the gateway's 1 MiB limit
 * with room for metadata — and far beyond what the store keeps.
 */
export const MAX_FULL_PAGE_CHARS = 200_000;

export interface CaptureResult {
  readonly url: string;
  readonly canonicalUrl?: string;
  /**
   * Set INSTEAD of `canonicalUrl` when the page declared one and it was
   * refused — see `resolveCanonical`. Carried so the pre-send preview can say
   * that we overrode the page's own declaration, rather than doing it silently.
   * Never sent to the gateway; `ClipPayload` is the wire shape and does not
   * have this field.
   */
  readonly canonicalRejected?: CanonicalRejection;
  /**
   * PAGE-CONTROLLED and unbounded at this point — it comes back from a script
   * running in the page, and a hostile page can overwrite `__nimbusCapture`
   * and return anything. `buildClipPayload` rebuilds it from the five known
   * fields under the gateway's own caps before anything is sent, previewed or
   * queued; nothing may forward this object as it stands.
   */
  readonly source?: ClipSource;
  readonly title: string;
  readonly mode: "article" | "selection";
  readonly body: string;
  readonly readableFound: boolean;
  /**
   * The shape the worker REQUESTED for an `article` capture; absent on a
   * selection. Set by the worker, never by the page (a page cannot be trusted to
   * say what it was asked for), and never sent — `ClipPayload` is the wire shape
   * and does not have this field.
   */
  readonly shape?: CaptureShape;
  /**
   * Set by the page when the clip's body is a video transcript, so the preview
   * and result lines can say so; absent otherwise, and dropped from a
   * `selection` result by the worker. Never sent — `ClipPayload` is the wire
   * shape and does not have this field.
   */
  readonly transcript?: TranscriptSource;
  /**
   * Set by the page when a readable capture found no article and fell back to
   * the page's main section (`"main"`) or its whole visible text (`"page"`), so
   * the preview and result lines can say so; never together with `transcript`,
   * and dropped from a `selection` or full-shape result by the worker. Never
   * sent — `ClipPayload` is the wire shape and does not have this field.
   */
  readonly fallback?: CaptureFallback;
}

/** Where a readable capture's text came from when there was no article. */
export type CaptureFallback = "main" | "page";

export interface Connection {
  readonly origin: string;
  readonly token: string;
  readonly label: string;
  readonly pairedAt: number;
  /**
   * When a clip last succeeded against this gateway. OPTIONAL because pairings
   * made before this shipped do not have it — absent means "no clip yet", which
   * is also true of a fresh pairing, so no migration is needed.
   */
  readonly lastClipAt?: number;
  /**
   * The gateway has rejected this token (401). Surfaced as "needs re-pairing",
   * which is the one thing a user can act on and cannot guess: a revoked token
   * and a stopped gateway look identical from the outside.
   */
  readonly stale?: boolean;
}

export type PairError = "pairing_failed" | "bad_origin" | "unreachable" | "server_error";
export type ClipError =
  | "not_paired"
  | "unauthorized"
  | "invalid_request"
  | "payload_too_large"
  | "rate_limited"
  | "unreachable"
  | "server_error";

/**
 * The result of a clip POST. Shared by the fetch seam, the clip handler and the
 * queue flush so the optional `retryAfterMs` cannot drift between three copies.
 * Only ever set alongside `reason: "rate_limited"`.
 */
export type ClipPostResult =
  | { readonly ok: true; readonly status: "created" | "updated" }
  | { readonly ok: false; readonly reason: ClipError; readonly retryAfterMs?: number };

export interface RelatedHit {
  readonly id: string;
  readonly title: string;
  readonly service: string;
  readonly snippet: string;
  readonly url: string | null;
  /**
   * The connector's item kind — `pr`, `issue`, `ci_run`, … OPTIONAL because a
   * gateway older than the projection sends none, and an extension updates on a
   * different schedule than the gateway it talks to. Absent renders no chip; it
   * is never a reason to reject the hit.
   *
   * An OPEN vocabulary: connectors add kinds freely, so nothing may switch
   * exhaustively over it. See `humaniseType` in `panel/related-groups.ts`.
   */
  readonly type?: string;
  /** Epoch ms, renamed from the wire's `modified_at` at the HTTP boundary
   *  (`gateway-client.ts`) so the wire shape stops at the parser — the same
   *  treatment `ResolvedItem.modifiedAt` already gets. Optional for the same
   *  reason as `type`. */
  readonly modifiedAt?: number;
}

export type RelatedError = "not_paired" | "unauthorized" | "unreachable" | "server_error";

/** The three feedback states a quick-clip toast can show. */
export type ToastVariant = "success" | "offline" | "error";

export interface ToastState {
  readonly variant: ToastVariant;
  readonly text: string;
}

/**
 * What the ambient cue says. Both fields come from the pure recogniser
 * (`Recognition.label` / `.ref`), never from page-controlled DOM — but they are
 * rendered with textContent regardless, because the ref is derived from a URL
 * the page's own history API can write.
 */
export interface CueState {
  readonly label: string;
  readonly ref: string;
}

/**
 * Every product whose pages the client can recognise, as data.
 *
 * The array is the source and `Product` is derived from it, not the other way
 * round: `origins.ts` needs the ids at RUNTIME to validate a stored entry, and a
 * hand-written second copy of a union is the drift this slice exists to delete.
 * Keep it `as const` — widening to `string[]` silently widens `Product` to
 * `string` and every `Record<Product, …>` exhaustiveness check with it.
 */
export const PRODUCT_IDS = [
  "bitbucket",
  "circleci",
  "confluence",
  "github",
  "gitlab",
  "jenkins",
  "jira",
  "linear",
  "montecarlo",
  "pagerduty",
  "sentry",
] as const;

/** A product whose pages the client can recognise. */
export type Product = (typeof PRODUCT_IDS)[number];

/**
 * What kind of item a recognised page is.
 *
 * `home` is the odd one out and deliberately so: it is a page the recogniser
 * knows and that has NO indexed item — a product's own dashboard. It exists
 * because the service-scoped agents (`catchup`/`decisions`/`ownership`) answer
 * about a whole connector, so they need a page whose scope matches that answer.
 * See LANE_RULES below.
 *
 * `doc` carries NO lane at all — `LANE_RULES` names it nowhere, so
 * `laneBelongsOnSurface` is false for every lane on it. That is the design, not an
 * omission: a Confluence page has no graph entity for an item lane to answer from
 * (upstream F8), so it gets the header, freshness, Related and the `glossary` term
 * lane and nothing else. An `incident` used to be in the same position and is not
 * any more: a PagerDuty incident is an indexed item with a graph entity, so it
 * carries the three item lanes — and `oncall`, the one lane that is incident-only.
 *
 * Keep this `as const` and keep `SurfaceKind` derived from it. A hand-written
 * second copy of the union is what let `lane-rules.test.ts` hold an incomplete
 * `ALL_KINDS` list that still typechecked — the same drift `PRODUCT_IDS` exists
 * to prevent one union over.
 */
export const SURFACE_KINDS = ["pr", "build", "issue", "home", "doc", "incident", "file"] as const;

export type SurfaceKind = (typeof SURFACE_KINDS)[number];

/**
 * An origin whose pages may be recognised, declared by the user (or built in for
 * the SaaS hosts). `origin` is scheme + host [+ port] plus an OPTIONAL path
 * prefix — "https://bitbucket.org" or "https://corp.example/jenkins" — because
 * self-hosted instances commonly sit behind a reverse proxy on a sub-path.
 *
 * NOTE: this is a PAGE origin, unrelated to the loopback gateway origin validated
 * by shared/gateway.ts. The two must never share a validator.
 */
export interface ConfiguredOrigin {
  readonly origin: string;
  readonly product: Product;
}

/**
 * What a targeted fetch is ABOUT — the three facts a user needs before agreeing
 * to have the gateway reach out on their behalf. Assembled by the panel from the
 * recognition it already holds; no new gateway read.
 */
export interface FetchTarget {
  readonly product: Product;
  readonly surface: SurfaceKind;
  readonly url: string;
}

/** The result of classifying a page URL. Resolution is at most one item. */
export type Recognition =
  | {
      readonly ok: true;
      readonly product: Product;
      readonly kind: SurfaceKind;
      /** Human header text, e.g. "Bitbucket PR". */
      readonly label: string;
      /** Short identity for the header, e.g. "acme/web #482". */
      readonly ref: string;
      /**
       * The URL sent to the gateway as the resolution key: the address-bar URL with
       * identity normalisation only. The gateway owns canonicalisation — see
       * shared/recognise/index.ts.
       */
      readonly resolveUrl: string;
      /**
       * The forge coordinate, on a `file` recognition only — carried through from
       * `Match.forgeFile` rather than re-derived, because the three forges spell the
       * same coordinate differently and deriving it twice is the drift the registry
       * exists to prevent.
       *
       * `refAndPath` is ref and path STILL JOINED. A branch name may contain slashes,
       * so splitting it here would need the repository's branch list — a forge API call
       * this client must never make. The gateway holds the file list and splits there.
       */
      readonly forgeFile?: { readonly repo: string; readonly refAndPath: string };
      /** The repo-level service-binding key (C10), on `pr`/`build` only — see `Match.scope`. */
      readonly scope?: string;
      /**
       * The matched `ConfiguredOrigin.origin` — scheme + host [+ port] plus any
       * path prefix, e.g. `https://corp.example/jenkins`. ALWAYS set by
       * `recognise()`: it is what disambiguates two self-hosted instances of one
       * product (two Jenkins, two Bitbucket Servers) that `upsertOrigin` dedupes
       * by origin, not by product, so both are a supported configuration at once.
       * Without this, a binding keyed on `(product, scope)` alone would answer a
       * page on ONE instance with a verdict computed for the OTHER.
       *
       * Typed optional only so the many `Recognition` literals across the unit
       * tests need not carry an origin irrelevant to what they assert — the same
       * treatment `scope` and `forgeFile` already get above. Never derive this
       * from `resolveUrl` instead: `new URL(x).origin` drops the path prefix, and
       * two products can share a host with different prefixes (Jira and
       * Confluence do exactly this).
       */
      readonly origin?: string;
    }
  | { readonly ok: false; readonly reason: "unknown-host" | "unrecognised-path" };

/**
 * How confidently the gateway matched our URL — its match ladder, in order:
 * exact key, then the key with all query params dropped, then up to three
 * trimmed trailing path segments (packages/gateway/src/index/resolve-by-url.ts).
 *
 * `path_trimmed` is a WEAKER claim than the other two and must never be rendered
 * with equal confidence: the ladder reached it by discarding part of the URL.
 *
 * Single-sourced here: both wire validators (gateway-client.ts's parser,
 * messages.ts's SW→panel guard) read `RESOLVE_MATCH_KINDS` rather than each
 * declaring their own literal list, so the type and its two validators cannot
 * drift apart — adding a match kind here adds it to both validators for free,
 * instead of typechecking green while both silently rejected the new arm.
 */
export const RESOLVE_MATCH_KINDS = ["exact", "query_stripped", "path_trimmed"] as const;
export type ResolveMatchKind = (typeof RESOLVE_MATCH_KINDS)[number];

/** One indexed item, metadata only. Resolve is a resolver — reading is a separate route. */
export interface ResolveCandidate {
  readonly id: string;
  readonly service: string;
  readonly type: string;
  readonly title: string;
  readonly url: string | null;
}

/**
 * A resolved item. `modifiedAt` is epoch ms, renamed from the wire's `modified_at`
 * at the HTTP boundary (gateway-client.ts) so the wire shape stops at the parser.
 *
 * A CANDIDATE has no `modifiedAt` — the gateway does not send one for candidates.
 * That asymmetry is deliberate and load-bearing: it is why choosing a candidate
 * cannot render as `resolved` (see HeaderState's `chosen` arm).
 */
export interface ResolvedItem extends ResolveCandidate {
  readonly modifiedAt: number;
  /**
   * The row's `metadata.branch` (gateway v10.13.0+), when it has one and it is
   * sendable (`isSendableBranch`). The deploy verdict's `target_ref`. Absent on
   * an older gateway, and on an item with no branch.
   */
  readonly branch?: string;
}

/**
 * What the gateway writes for a clip it ingested, from
 * `packages/gateway/src/clips/clip-ingest.ts:7-8` (upstream repo `Nimbus`).
 *
 * Duplicated here rather than imported: the gateway is a SEPARATE repository, and
 * this extension ships with no `node_modules` ("bundled, no runtime deps"), so
 * there is nothing to import from and a vendored package would drift the same way
 * a literal does. The SDK gateway client (ROADMAP.md, Ecosystem) is where a genuinely shared
 * constant can live. If upstream renames either value, the captured-copy header
 * silently degrades to the ordinary resolved arm — it does not break, it stops
 * being honest. That is the failure mode to know about.
 */
export const CLIP_SERVICE = "nimbus";
export const CLIP_TYPE = "web_clip";

/** Why a capture could not be produced. Each maps to its own panel line. */
export const CAPTURE_ERRORS = [
  "restricted",
  "url-changed",
  "injection-failed",
  "empty",
  "local-pdf",
] as const;
export type CaptureError = (typeof CAPTURE_ERRORS)[number];

export function isCaptureError(v: unknown): v is CaptureError {
  return typeof v === "string" && (CAPTURE_ERRORS as readonly string[]).includes(v);
}

/**
 * A successful call to the resolve route. All four arms are HTTP 200 — a miss is
 * an answer, not a failure.
 *
 * `not-indexed` carries no service: upstream always sends `service: null` on that
 * arm (resolve-by-url.ts:169), so modelling one would invite the header to promise
 * a name we do not have. `ambiguous` no longer carries one either: the panel names
 * the service from `Recognition`, which it already has, and a second source for the
 * same fact is only a chance for the two to disagree.
 */
export type ResolveOutcome =
  | { readonly kind: "found"; readonly item: ResolvedItem; readonly matchKind: ResolveMatchKind }
  | { readonly kind: "not-indexed"; readonly fetchable: boolean }
  | { readonly kind: "unresolvable"; readonly fetchable: boolean }
  | {
      readonly kind: "ambiguous";
      readonly fetchable: boolean;
      /** EMPTY whenever `truncated` — upstream sends no list rather than a sliced one. */
      readonly candidates: readonly ResolveCandidate[];
      readonly truncated: boolean;
    };

/**
 * `unsupported` is a 404 — this gateway has no resolve route (or the clips seam
 * is off). `insufficient_scope` is a 403 and is the state EVERY browser paired
 * before token scopes hits first: LEGACY_SCOPES is ["clip","briefs"], so an
 * existing token carries no `resolve`. It is separate from `unauthorized`
 * because the fix is different — the owner re-grants the scope, the user does
 * not re-authenticate.
 */
export type ResolveError =
  | "not_paired"
  | "unauthorized"
  | "insufficient_scope"
  | "unsupported"
  | "unreachable"
  | "server_error";

/**
 * Why the gateway could not place a file. A CLOSED union, and the client branches on
 * the value — upstream also flattens these into a -32602 message prefix on the agent
 * route, and matching that prose is what this route exists to avoid.
 */
export type FileMissReason = "remote_not_tracked" | "file_not_indexed";

/**
 * Every `FileMissReason`, for the two guards that check a raw string against the
 * closed set: the gateway wire parser in `gateway-client.ts` and the message guard in
 * `messages.ts`. Built from `FileMissReason` literals, so a misspelt reason is a
 * compile error; typed `ReadonlySet<string>` so `has` accepts the raw string.
 */
export const FILE_MISS_REASONS: ReadonlySet<string> = new Set<FileMissReason>([
  "remote_not_tracked",
  "file_not_indexed",
]);

/**
 * What the file probe learned. `miss` has a sentence, `unsupported` is a gateway older
 * than the route and says nothing, and `found` is the only arm that offers lanes.
 *
 * There is deliberately NO scope arm. A 403 travels the resolve response's existing
 * `ok: false` + `scopeGap` path, which already reaches the panel's `needs-scope`
 * header and the `nimbus clip scopes` command it prints — a second route to that
 * screen could not carry the connection label `scopeCommand` needs.
 */
export type FileResolution =
  | { readonly kind: "found"; readonly path: string }
  | { readonly kind: "miss"; readonly reason: FileMissReason; readonly repo: string }
  | { readonly kind: "unsupported" };

/**
 * What a 403 tells us about a scope the paired token lacks, plus the label needed
 * to name the device in the fix command.
 *
 * `granted` comes from the gateway's own 403 body (`insufficientScopeBody` in
 * ipc/http-route-auth.ts), NOT from a client guess — `--set` replaces the set, so
 * guessing it would strip scopes the token already holds.
 */
export interface ScopeGap {
  readonly label: string;
  readonly required: string;
  readonly granted: readonly string[];
}

/**
 * A successful call to the targeted-fetch route. Every arm is HTTP 200 — upstream
 * is explicit that "a miss is a legitimate answer to a well-formed request, not a
 * client error" (ipc/http-write-routes.ts).
 *
 * The three wire arms `not_found`, `unsupported_url` and `no_targeted_fetch`
 * collapse into `unfetchable`: they differ in WHY the gateway declined but are
 * identical in what the user can do about it, which is nothing. `not_configured`
 * stays separate because C3.1's done-when requires it — an unconfigured connector
 * must "say so plainly instead of retrying".
 *
 * `not-configured` carries no service name because the WIRE carries none (only
 * `no_targeted_fetch` does). The panel names the connector from `Recognition`.
 */
export type FetchOutcome =
  // `itemId` is parsed, guarded and carried through but never read by the
  // panel (the caller re-resolves on `indexed` rather than rendering this
  // field — see `fetchOutcomeHeader`'s doc comment in panel-in-page.ts).
  // Deliberate: requiring it is what makes `{status:"indexed"}` WITHOUT an id
  // fail the parse in gateway-client.ts, rather than silently accepting a
  // malformed 200 as a valid `indexed` outcome.
  | { readonly kind: "indexed"; readonly itemId: string }
  | { readonly kind: "unfetchable" }
  | { readonly kind: "not-configured" }
  | { readonly kind: "rate-limited" };

/**
 * `timeout` is NOT a failure and must never be collapsed into `unreachable`.
 *
 * It means our 30s timer fired: the gateway may still be completing the fetch.
 * Reporting it as a failure would assert something we have not established, and
 * would invite a retry that fires a second outbound provider request for work
 * already done. `unreachable` means the connection itself failed — nothing was
 * sent, and a retry is safe.
 */
export type FetchError =
  | "not_paired"
  | "unauthorized"
  | "insufficient_scope"
  /** 404 — this gateway has no fetch route, or the seam is disabled. */
  | "unsupported"
  | "timeout"
  | "unreachable"
  | "server_error";

/**
 * The lanes this client ships, and the agent each maps to. A member IS the wire
 * agent name — `invokeAgent` passes it straight through as `{agent}` in
 * `POST /v1/agents/{agent}` — so these must be spelled exactly as upstream's
 * handler keys. Order here is render order, and `catchup` is declared first
 * AMONG THE HOME LANES — not first overall — because it is the question a
 * dashboard exists to answer. `why` is declared LAST among the pull-request
 * lanes — appended after `impact` and `expert` rather than leading them,
 * because reordering the two shipped lanes would change what every existing
 * user sees, which this lane's addition has no mandate to do.
 *
 * `preflight`, `premortem`, `whyPeek` and `negotiate` are absent because
 * upstream excludes them from the HTTP surface entirely
 * (HTTP_EXCLUDED_AGENT_METHODS in packages/gateway/src/ipc/agents-rpc.ts).
 * `ghost` and `conflicts` are absent, and the forge arm did NOT change that. Both
 * build their entire result from `input.namespaces` upstream, and the forge shape
 * refuses namespaces outright ("that shape answers locally only") — so under the one
 * shape a browser can send, each returns an empty array on every gateway, forever.
 * Offering them would put a header promising an answer over a permanent blank, which
 * is the same reason a Confluence page gets no item lanes. This is a bound, not a
 * deferral: see the C7 design spec §4.7.
 *
 * `glossary` is declared FIRST because order here is render order and it is the
 * only lane the user summons by name: it exists in a panel because they just
 * selected a word and asked what it means, so it leads the answer rather than
 * sitting under two lanes they did not ask for. See `LANE_RULES` below for why
 * it is also the only lane with no surface list.
 *
 * `oncall` is declared SECOND, directly after `glossary`. It answers on one surface
 * only (an incident), and there it is the question the page is open for — who is
 * holding this, and what just changed — so with no term selected it is the first
 * lane an incident renders. Being incident-only, its position moves nothing on any
 * other surface.
 *
 * `huddle` is THIRD: it is summoned (see `LaneRule`), so it renders only when the
 * user asked for it by name — and then it is the answer they asked for, ahead of
 * whatever the page offers. `excellence` follows it directly: the two whole-scope
 * summoned questions are grouped, and `huddle` stays the palette's first (default)
 * row. `janitor` follows them for the same reason: it renders only
 * when the user asked "is this resource still used?" about a selection.
 */
export const AGENT_LANES = [
  "glossary",
  "oncall",
  "huddle",
  "excellence",
  "janitor",
  "impact",
  "expert",
  "why",
  "catchup",
  "decisions",
  "ownership",
] as const;
export type AgentLane = (typeof AGENT_LANES)[number];

/**
 * What a lane needs before it can be asked anything.
 *
 * A discriminated union rather than parallel tables, because the arms are
 * genuinely exclusive and each carries a field the others must not have:
 *
 * - `page` — the lane's whole input is derived from the page, so it must declare
 *   which recognised `SurfaceKind`s it belongs on. Every lane through C2.3.
 * - `term` — the lane's input is supplied by the user (a selection), so a
 *   surface list would be meaningless: there is no page property that makes a
 *   term more or less answerable. Declaring `surfaces` on this arm is a type
 *   error, which is the point — it stops a future editor from "fixing" the
 *   asymmetry by pinning glossary to the surfaces that happen to exist today.
 * - `summoned` — the lane takes no input at all and appears only when the user
 *   asks for it by name (from the palette). No surface list, for the term arm's
 *   reason; and unlike both other arms it FAILS CLOSED on an unknown roster — see
 *   `lanesFor`.
 *
 * Keyed by `AgentLane`, so adding a lane without declaring its rule stays a type
 * error rather than a lane that silently appears everywhere — the property C2.3
 * established, now covering both questions instead of one.
 */
/**
 * Where a page lane's input comes from, on one surface.
 *
 * `item` needs a resolved indexed item; `service` needs only the connector id; `file`
 * needs the forge coordinate the recogniser already holds and makes NO resolve call at
 * all, because a source file is not a connector item and never resolves to one.
 */
export type LaneScope = "item" | "service" | "file";

/**
 * A page lane's surfaces, and what supplies its input on each.
 *
 * ONE map, not a surface list plus a separate scope table. That split is what allowed the
 * hole this generalisation closes: a lane could name a surface in one place and have no
 * param shape in the other, and both halves compiled. Here a lane claims a surface only by
 * writing its scope, so a claimed-but-unshaped pair cannot be expressed.
 *
 * `Partial` is load-bearing and safe: it says a lane need not claim every surface, which is
 * the normal case. It does NOT make a claimed surface's scope optional — the VALUE type is
 * a bare `LaneScope`, and `exactOptionalPropertyTypes` is on, so `{ pr: undefined }` does
 * not typecheck either.
 */
export type LaneSurfaceMap = Readonly<Partial<Record<SurfaceKind, LaneScope>>>;

export type LaneRule =
  | { readonly input: "page"; readonly surfaces: LaneSurfaceMap }
  | { readonly input: "term" }
  | { readonly input: "summoned" }
  | { readonly input: "resource" };

/**
 * Which lane belongs where, and on what input.
 *
 * Before this table, lanes were gated on "the page resolved to an item" alone,
 * so a resolved Jira issue offered *What breaks if it lands* and handed the
 * issue URL to `agents.impact` as its `fileOrPrUrl` — a question that does not
 * apply, answered from an input the agent was not built for. The surface gate is
 * on the RECOGNISER's kind — a closed union this repo owns — not on
 * `ResolvedItem.type`, which is a free-form string from the wire.
 *
 * Renamed from `LANE_SURFACES`: the value is no longer a surface list, and a
 * name that says otherwise is exactly the drift the table exists to prevent.
 */
export const LANE_RULES: Record<AgentLane, LaneRule> = {
  // No surfaces, and not an omission. `POST /v1/agents/glossary` takes
  // `{ term, limit }` — no URL, no item — so this lane answers on any page the
  // panel opens on, including one the recogniser rejects. The recogniser gate
  // exists to stop page URLs reaching the gateway; this lane sends none, so the
  // reason for the gate does not apply to it. The term you most need defined is
  // usually on the unfamiliar internal wiki that has no connector at all.
  glossary: { input: "term" },
  // Incident-only, and not by choice: `POST /v1/agents/oncall` over HTTP requires a
  // named incident (`requireOncallParams` upstream), and an incident page is the one
  // surface that names one. Item scope — the resolved incident's id is the input.
  oncall: { input: "page", surfaces: { incident: "item" } },
  // "What has my team been doing?" — `POST /v1/agents/huddle` with `{}`: the gateway
  // fans out to the owner's paired teammates. Nothing from the page is sent, so it
  // belongs on no surface; the user summons it from the palette.
  huddle: { input: "summoned" },
  // "How are my services doing?" — `POST /v1/agents/excellence` with `{}`: a local read
  // of every declared service. Nothing from the page is sent and nothing leaves the
  // machine, so it belongs on no surface; the user summons it from the palette.
  excellence: { input: "summoned" },
  // "Is this resource still used?" — `POST /v1/agents/janitor` with `{ resourceRef }`:
  // the gateway asks every paired teammate's gateway whether it has mentioned that id
  // lately. The input is a selection, set only by an explicit gesture; no surface.
  janitor: { input: "resource" },
  impact: { input: "page", surfaces: { pr: "item", file: "file" } },
  expert: {
    input: "page",
    surfaces: { pr: "item", issue: "item", incident: "item", file: "file" },
  },
  // The third review question — and no longer only a review question. `agents.why`
  // has an `itemUrl` arm as well as its `prUrl` one, so "how did we get here" is
  // answerable about any indexed item with a graph entity: a Jira or Linear issue,
  // a PagerDuty incident. NOT a Confluence page — upstream F8: a page indexes as
  // type "page", which has no graph entity, so the lane would answer nothing
  // permanently, for a reason no user could act on.
  why: { input: "page", surfaces: { pr: "item", issue: "item", incident: "item" } },
  // Service-scoped: these answer about a whole connector, so they belong on the
  // one page whose scope is the connector. On an item page they would repeat
  // the same answer for every item on that host.
  catchup: { input: "page", surfaces: { home: "service" } },
  decisions: { input: "page", surfaces: { home: "service" } },
  // Two scopes, and the lane that forced this table's shape: the connector on a
  // dashboard, one indexed item on an issue or an incident. See `LaneSurfaceMap`.
  ownership: {
    input: "page",
    surfaces: { home: "service", issue: "item", incident: "item", file: "file" },
  },
};

/**
 * Is this a lane that appears only when the gateway's roster NAMES it?
 *
 * Page and term lanes rendered before the roster existed, so a roster we could not
 * read must leave them as they were ("filter nothing"). A summoned lane (`huddle`,
 * `excellence`) and a resource lane (`janitor`) never did, so not knowing is no
 * reason to offer them — and `huddle` and `janitor` send something off this
 * machine to teammates' gateways. One
 * predicate for `lanesFor`, `offeredLanes` and `offeredOnAnyPage`, so the three
 * cannot disagree.
 */
export function failsClosed(lane: AgentLane): boolean {
  const { input } = LANE_RULES[lane];
  return input === "summoned" || input === "resource";
}

/**
 * Does this page-derived lane belong on this surface?
 *
 * Always false for a term lane — not because a term lane is unwelcome on the
 * surface, but because the question is the wrong one to ask about it. Callers
 * deciding what to render must branch on `LANE_RULES[lane].input` first; this
 * helper is the answer for the `page` arm alone, and answering `false` rather
 * than throwing keeps the two call sites (the panel's render gate and the
 * handler's forged-message check) from each inventing their own default.
 */

export function laneBelongsOnSurface(lane: AgentLane, kind: SurfaceKind): boolean {
  return scopeForLane(lane, kind) !== null;
}

/**
 * Which scope supplies this lane's input on this surface, or null when the lane is not
 * offered there at all.
 *
 * The single source both the render gate and `agentParams` read, so "is this lane offered
 * here" and "what does it send here" can never answer from different tables. `Object.hasOwn`
 * rather than a bare index: `kind` reaches this from a recogniser, and `in` would resolve
 * `"constructor"` against Object.prototype.
 */
export function scopeForLane(lane: AgentLane, kind: SurfaceKind): LaneScope | null {
  const rule = LANE_RULES[lane];
  if (rule.input !== "page") return null;
  const surfaces: Readonly<Record<string, LaneScope>> = rule.surfaces;
  return Object.hasOwn(surfaces, kind) ? (surfaces[kind] ?? null) : null;
}

/**
 * What one lane is doing. `collapsed` is also the state of a lane never opened.
 *
 * The run route's `findings` is modelled as of Phase C8, on the terms the
 * previous version of this comment set: "add `findings` back only alongside a
 * concrete renderer for it, never as a passthrough `unknown`." Both hold.
 * Upstream still types it `unknown` because the shape is per-agent — but each
 * agent's shape is published and stable in `@nimbus-dev/sdk`, so `LaneFindings`
 * is a real union rather than a catch-all, and narrowing happens in
 * `terminalLaneState` where the lane is known. Nothing `unknown` crosses the
 * SW→panel boundary.
 *
 * `gaps` and `synthesis` are SIBLINGS of `findings`, not fields inside it. Both
 * are universal — `gaps` rides `AgentBriefBase` on every agent, `synthesis` is a
 * top-level field of the response — so nesting them would tie them to the one
 * thing most likely to be missing: a guard rejection, the storage byte bound, or
 * a lane whose `LaneFindings` arm has not shipped yet. They must survive all
 * three, because a lane that fell back to prose can still say why it is empty
 * and whether a model wrote it.
 *
 * `itemUrls` is ALSO a sibling of `findings`, for the same shape of reason —
 * see `ItemUrlMap`'s own comment (findings.ts) and `docs/architecture.md`,
 * "What can be linked, and what cannot". The phase's design spec was pruned
 * once C9 shipped and lives on in git history.
 * Unlike `gaps`/`synthesis` it is not universal: it is populated only for
 * `expert` and `catchup` (the two lanes `itemIdsOf`, item-urls.ts, resolves ids
 * for), written once when the run lands, and — like `findings` — absent
 * entirely on a run this client's gateway could not resolve, or one stored
 * before this phase shipped.
 */
export type LaneState =
  | { readonly kind: "collapsed" }
  | { readonly kind: "running"; readonly runId: string }
  | {
      readonly kind: "done";
      readonly brief: string;
      readonly gaps?: readonly GapNote[];
      readonly findings?: LaneFindings;
      readonly synthesis?: SynthesisProvenance;
      readonly itemUrls?: ItemUrlMap;
    }
  | {
      readonly kind: "failed";
      readonly reason: AgentError;
      /**
       * Present only on `insufficient_scope`, and only when the gateway's 403
       * carried the detail. `panel-view.ts` builds the exact
       * `nimbus clip scopes … --set …` command from it via `scopeCommand`;
       * absent, it falls back to generic guidance rather than inventing one.
       */
      readonly scopeGap?: ScopeGap;
      /**
       * The gateway's own explanation, present only on `agent_failed` and only
       * when the run carried one. Free text from the gateway — Task 7 renders it
       * with `textContent`, never parsed, exactly as it does the brief.
       */
      readonly detail?: string;
    };

/**
 * `stale` collapses the poll's 404 and 410. Upstream distinguishes them —
 * unknown-or-lost-to-restart vs known-and-expired — but states the client response
 * to both is to re-issue, never to keep waiting. One state, one "Re-run".
 *
 * There is no `busy`: a 429 is handled inside the client by backing off for
 * `Retry-After` and retrying. Upstream sized that header at one second precisely
 * because a slot frees when a run finishes, in seconds. Surfacing it would report
 * a normal condition as a failure.
 *
 * Single-sourced here, same shape as `RESOLVE_MATCH_KINDS` and `AGENT_LANES`:
 * `agent-run-store.ts`'s storage guard reads `AGENT_ERRORS` rather than
 * declaring its own literal list, so the type and its guard cannot drift apart —
 * `satisfies readonly AgentError[]` on a hand-duplicated list does NOT check
 * exhaustiveness, so adding a member there but not here would typecheck green
 * while silently dropping any stored run carrying the new reason on read.
 */
export const AGENT_ERRORS = [
  "not_paired",
  "unauthorized",
  "insufficient_scope",
  // 404 — unknown agent, or this gateway has no agents surface.
  "unsupported",
  // There is no single indexed item for this page to ask an agent about — the
  // page is unrecognised, or it resolved to a miss/ambiguous answer. A
  // condition of the PAGE, never of the gateway: reporting it as `unsupported`
  // would say "this gateway can't run agents yet" about a gateway that runs
  // them fine.
  "not_resolved",
  /**
   * A lane whose `LANE_RULES` entry is `{input:"term"}` was asked to run with no
   * term. Unreachable from the shipped UI — the panel materialises a term lane
   * only once a term exists — so this exists for the same reason the handler's
   * surface check does: `agent-run` arrives from a content script, and a forged
   * or stale one deserves an honest answer rather than a borrowed
   * `not_resolved`, which would blame the page for a missing input the page was
   * never the source of.
   */
  "no_term",
  /**
   * A `{input:"resource"}` lane was asked to run with no resource ref — the
   * resource lane's `no_term`, for the same reason: a forged or stale message
   * deserves an answer that names what is missing.
   */
  "no_resource",
  "stale",
  "unreachable",
  "server_error",
  /**
   * The run reached a terminal `failed` status: the transport worked and the
   * gateway is healthy, but the agent could not produce an answer. Distinct from
   * `server_error`, which means the CALL failed. Upstream separates these
   * deliberately — see the `failureReason`, NOT `error` comment on the run route
   * in the gateway's http-server.ts — so that a normal outcome is not misread as
   * a transport error. Carries `detail` when the gateway explained why.
   */
  "agent_failed",
] as const;
export type AgentError = (typeof AGENT_ERRORS)[number];
