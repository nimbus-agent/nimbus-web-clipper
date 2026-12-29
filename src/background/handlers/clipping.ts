/** Pairing, clipping and related items. */

import { buildClipPayload } from "../../shared/clip.ts";
import { isLoopbackOrigin } from "../../shared/gateway.ts";
import type {
  ClipRequest,
  ClipResponse,
  PairRequest,
  PairResponse,
  RelatedRequest,
  RelatedResponse,
} from "../../shared/messages.ts";
import { enqueue, type QueuedClip } from "../../shared/queue.ts";
import { buildRelatedQuery, type RelatedQuery } from "../../shared/related.ts";
import type {
  ClipPostResult,
  Connection,
  PairError,
  RelatedError,
  RelatedHit,
} from "../../shared/types.ts";

export interface PairDeps {
  readonly confirmPair: (
    origin: string,
    code: string,
  ) => Promise<{ ok: true; token: string; label: string } | { ok: false; reason: PairError }>;
  readonly setConnection: (c: Connection) => Promise<void>;
  /** Cached briefs belong to the gateway that produced them — see clearRuns. */
  readonly clearRuns: () => Promise<void>;
  readonly nowMs: () => number;
}

export interface ClipDeps {
  readonly getConnection: () => Promise<Connection | null>;
  readonly postClip: (
    origin: string,
    token: string,
    payload: ReturnType<typeof buildClipPayload>,
  ) => Promise<ClipPostResult>;
  readonly updateQueue: (mutator: (q: QueuedClip[]) => QueuedClip[]) => Promise<QueuedClip[]>;
  /** Remember the tags a clip sent, for the popup to offer back. May reject. */
  readonly recordTags: (tags: readonly string[]) => Promise<void>;
  readonly nowMs: () => number;
}

export async function handlePair(deps: PairDeps, req: PairRequest): Promise<PairResponse> {
  if (!isLoopbackOrigin(req.origin)) {
    return { kind: "pair", ok: false, reason: "bad_origin" };
  }
  const r = await deps.confirmPair(req.origin, req.code);
  if (!r.ok) {
    // Intentional: a failed re-pair (e.g. wrong code) leaves any existing working
    // connection untouched — we overwrite it only on a confirmed new token.
    return { kind: "pair", ok: false, reason: r.reason };
  }
  await deps.setConnection({
    origin: req.origin,
    token: r.token,
    label: r.label,
    pairedAt: deps.nowMs(),
  });
  // A confirmed new token may be a different gateway than the one that produced
  // any cached briefs — a cached brief belongs to the gateway that produced it,
  // the same reason unpair clears (see handleUnpair). But the pairing itself is
  // the user-visible outcome here, already durably stored above — a stale cache
  // is a lesser problem than telling the user pairing failed when it worked, so
  // a `clearRuns` rejection must not fail this call. `setConnection`'s own
  // errors are NOT swallowed; only this best-effort cleanup is.
  await deps.clearRuns().catch(() => undefined);
  return { kind: "pair", ok: true, label: r.label };
}

/**
 * Remember a clip's tags once it has truly been accepted or queued. Awaited, so
 * the MV3 worker cannot suspend before the write lands; swallowed, because a
 * failed history write must never fail the clip it follows.
 */
async function maybeRecordTags(
  deps: ClipDeps,
  tags: readonly string[] | undefined,
  rememberTags: boolean,
): Promise<void> {
  if (!rememberTags || tags === undefined || tags.length === 0) {
    return;
  }
  await deps.recordTags(tags).catch(() => undefined);
}

/**
 * `rememberTags` is the CALLER's word that the sender is one of the extension's
 * own pages (the popup) — never a content script, which could otherwise plant
 * suggestions in the popup by sending its own `clip`.
 */
export async function handleClip(
  deps: ClipDeps,
  req: ClipRequest,
  rememberTags: boolean,
): Promise<ClipResponse> {
  const conn = await deps.getConnection();
  if (conn === null) {
    return { kind: "clip", ok: false, reason: "not_paired" };
  }
  const payload = buildClipPayload(req.capture, req.tags, deps.nowMs());
  const r = await deps.postClip(conn.origin, conn.token, payload);
  if (r.ok) {
    await maybeRecordTags(deps, req.tags, rememberTags);
    return { kind: "clip", ok: true, status: r.status, bookmarked: !req.capture.readableFound };
  }
  // Transient failures are queued and retried; 400/413 are terminal and are not.
  if (r.reason === "unreachable" || r.reason === "server_error" || r.reason === "rate_limited") {
    // Count after URL replacement. The store can trim more from the front
    // for storage quota, so compare with this write's result, never a later read.
    let total = 0;
    let oldestTitle = "";
    const stored = await deps.updateQueue((q) => {
      const { queue, dropped } = enqueue(q, { payload, queuedAt: deps.nowMs(), attempts: 0 });
      total = dropped.length + queue.length;
      oldestTitle = (dropped[0] ?? queue[0])?.payload.title ?? "";
      return queue;
    });
    const count = total - stored.length;
    await maybeRecordTags(deps, req.tags, rememberTags);
    return {
      kind: "clip",
      ok: false,
      reason: r.reason,
      queued: true,
      ...(count > 0 ? { dropped: { count, title: oldestTitle } } : {}),
    };
  }
  return { kind: "clip", ok: false, reason: r.reason };
}

export interface RelatedDeps {
  readonly getConnection: () => Promise<Connection | null>;
  readonly postRelated: (
    origin: string,
    token: string,
    query: RelatedQuery,
  ) => Promise<{ ok: true; items: RelatedHit[] } | { ok: false; reason: RelatedError }>;
}

export async function handleRelated(
  deps: RelatedDeps,
  req: RelatedRequest,
): Promise<RelatedResponse> {
  const conn = await deps.getConnection();
  if (conn === null) {
    return { kind: "related", ok: false, reason: "not_paired" };
  }
  const r = await deps.postRelated(conn.origin, conn.token, buildRelatedQuery(req));
  if (!r.ok) {
    return { kind: "related", ok: false, reason: r.reason };
  }
  return { kind: "related", ok: true, items: r.items };
}
