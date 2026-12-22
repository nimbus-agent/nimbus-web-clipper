/** The deps every clip path shares: what a post's outcome does to the pairing, the pause and the queue. */

import { tabInfo } from "../../browser/tabs.ts";
import type { ClipResponse } from "../../shared/messages.ts";
import { removeSameItem } from "../../shared/queue.ts";
import { getQueue, updateQueue } from "../clip-queue-store.ts";
import { getConnection, markClipSuccess, markStale } from "../connection-store.ts";
import { postClip } from "../gateway-client.ts";
import { handleClip } from "../handlers.ts";
import { postClipPdf } from "../pdf-client.ts";
import type { PdfClipDeps } from "../pdf-clip.ts";
import { type FlushDeps, flushQueue } from "../queue-flush.ts";
import { getPauseUntil, setPauseUntil } from "../rate-limit-pause.ts";
import { singleFlight } from "../single-flight.ts";
import { recordTags } from "../tag-history-store.ts";
import { endPause, reconcileAfterClip, syncQueueState } from "./queue-sync.ts";

// The one place the rate-limit pause is written — and, for the same reason, the
// one place `stale` is set for EVERY clip path. Wrapping this seam — rather than
// threading a dependency through handleClip and flushQueue — keeps both of those
// pure and means a 429 or a 401 from ANY path (interactive clip, quick-clip, or
// the queue drain) is handled once. `clipDeps` and `flushDeps` both go through
// this single function, which is what makes it the right seam: the message
// router's `respond` wrap (below) catches only the routes it fronts — the panel
// lanes — and never sees quick-clip or the background drain at all. A storage
// failure here must never fail the clip itself.
const postClipPaced: FlushDeps["postClip"] = async (origin, token, payload) => {
  const r = await postClip(origin, token, payload);
  if (r.ok) {
    await endPause().catch(() => undefined);
  } else if (r.reason === "rate_limited") {
    await setPauseUntil(Date.now() + (r.retryAfterMs ?? 60_000)).catch(() => undefined);
  } else if (r.reason === "unauthorized") {
    // Only the pairing that sent the clip: a 401 landing after a re-pair is the
    // old token's, and must not flag the new one.
    await markStale({ origin, token }).catch(() => undefined);
  }
  return r;
};

export const flushDeps = {
  getConnection,
  getQueue,
  updateQueue,
  postClip: postClipPaced,
  pausedUntilMs: getPauseUntil,
  nowMs: () => Date.now(),
};

// Background drains (the periodic alarm and the cold-start drain) can fire together on
// a fresh wake; coalescing them through one in-flight guard stops the same clips being
// POSTed twice. The popup retry path stays direct — it is user-initiated and may carry
// a specific url / manual flag, and its writes are already serialized by updateQueue.
export const backgroundFlush = singleFlight(() => flushQueue(flushDeps).then(syncQueueState));

// One clip pipeline for both entry points: the popup's `clip` message and the
// quick-clip (context menu / hotkey) route go through the same handler deps.
export const clipDeps = {
  getConnection,
  postClip: postClipPaced,
  updateQueue,
  recordTags,
  nowMs: () => Date.now(),
};

/**
 * `postClipPdf`, noted the way `postClipPaced` notes `postClip`: a 401 marks the
 * pairing stale on EVERY path (the hotkey's included, which never passes through
 * `wrapRespond`) and a 200 records the success — each on the pairing the request
 * was sent with only, so a reply that lands after a re-pair marks nothing. A
 * storage failure never fails the clip; the PDF post has no rate-limit pause and
 * no queue to feed.
 */
const postClipPdfTracked: PdfClipDeps["postClipPdf"] = async (origin, token, body) => {
  const r = await postClipPdf(origin, token, body);
  if (r.ok) {
    await markClipSuccess(Date.now(), { origin, token }).catch(() => undefined);
    // A bookmark of this page still waiting in the queue would replay over the
    // text just saved (both key the same item): drop it, then repaint the badge.
    await updateQueue((q) => removeSameItem(q, body.url))
      .then(syncQueueState)
      .catch(() => undefined);
  } else if (r.reason === "unauthorized") {
    await markStale({ origin, token }).catch(() => undefined);
  }
  return r;
};

/**
 * The PDF clip's deps. Its `clip` is the bookmark fallback, and takes the same
 * steps `clipThenReply` does: note a success, then reconcile the badge and the
 * flush alarm (a bookmark that queued needs its wakeup) — in a `finally`, as the
 * reconcile never rejects and a rejected clip still syncs.
 */
export function pdfClipDeps(rememberTags: boolean): PdfClipDeps {
  return {
    getConnection,
    recordTags,
    tabInfo,
    postClipPdf: postClipPdfTracked,
    clip: async (req) => {
      let res: ClipResponse | undefined;
      try {
        // Pinned to one read of the pairing, so the success is noted on the
        // pairing the bookmark was sent with and never on one paired since.
        const conn = await getConnection();
        res = await handleClip({ ...clipDeps, getConnection: async () => conn }, req, rememberTags);
        if (res.ok && conn !== null) {
          markClipSuccess(Date.now(), conn).catch(() => undefined);
        }
        return res;
      } finally {
        await reconcileAfterClip(res);
      }
    },
    nowMs: () => Date.now(),
  };
}
