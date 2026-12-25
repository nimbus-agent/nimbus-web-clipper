/** What resolving a page or a file answers, and what fetching one does. */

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

/** What the gateway says of a saved clip of this page. */
export interface SavedClip {
  readonly mode: "article" | "selection";
  readonly tags: readonly string[];
}

/** One indexed item, metadata only. Resolve is a resolver — reading is a separate route. */
export interface ResolveCandidate {
  readonly id: string;
  readonly service: string;
  readonly type: string;
  readonly title: string;
  readonly url: string | null;
  /** Set when the row is a clip of exactly the page asked about; an older gateway never sends it. */
  readonly clip?: SavedClip;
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
  // field — see `fetchOutcomeHeader`'s doc comment in fetch-flow.ts).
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
