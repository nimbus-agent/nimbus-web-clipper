/** The pairing, and what the gateway's clip and related routes answer. */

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
