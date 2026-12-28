// Pairing and clipping: capture, the clip itself, the PDF paths and the tag history.
import type { MessageSender } from "../../browser/runtime.ts";
import { probeContentType, runCapture } from "../../browser/scripting.ts";
import { tabInfo, tabUrl } from "../../browser/tabs.ts";
import {
  type ClipPdfPageRequest,
  type ClipPdfRequest,
  type ClipPdfResponse,
  type ClipRequest,
  isCaptureRequest,
  isClipPdfPageRequest,
  isClipPdfRequest,
  isClipRequest,
  isPairRequest,
  isTagHistoryClearRequest,
  rebuildClipPdfPageRequest,
  type TagHistoryClearResponse,
} from "../../shared/messages.ts";
import { getCaptureShape } from "../capture-shape-pref.ts";
import { captureTab } from "../capture-tab.ts";
import { markClipSuccess, setConnection } from "../connection-store.ts";
import { confirmPair } from "../gateway-client.ts";
import { handleCapture, handleClip, handlePair } from "../handlers.ts";
import { clipPdf, contentScriptPdfAllowed, isTopFrameContentScript } from "../pdf-clip.ts";
import { isPreviewEnabled } from "../preview-pref.ts";
import { clearTagHistory } from "../tag-history-store.ts";
import { clipDeps, pdfClipDeps } from "./clip-deps.ts";
import { clearRunsAndBumpGeneration } from "./polling.ts";
import { reconcileAfterClip } from "./queue-sync.ts";
import { answers, on, type Respond, type RoutesFor } from "./routing.ts";

export const captureRoutes: RoutesFor<
  "capture" | "pair" | "clip" | "tag-history-clear" | "clip-pdf" | "clip-pdf-page"
> = {
  capture: on(isCaptureRequest, (message, respond, sender) => {
    const tabId = sender.tabId;
    if (tabId === undefined) {
      // No tab means no page to capture. Fail closed with the same vocabulary the
      // panel already renders rather than inventing a branch for "impossible".
      respond({ kind: "capture", ok: false, reason: "injection-failed" });
      return true;
    }
    handleCapture(
      {
        captureTab: (id, expected, shape) =>
          captureTab({ tabUrl, runCapture }, id, "article", expected, shape),
        captureShape: getCaptureShape,
        previewEnabled: isPreviewEnabled,
        now: () => Date.now(),
        tabInfo,
        probe: probeContentType,
      },
      message,
      { ...sender, tabId },
    )
      .then(respond)
      .catch(() => {
        respond({ kind: "capture", ok: false, reason: "injection-failed" });
      });
    return true;
  }),
  pair: answers(
    isPairRequest,
    (message) =>
      handlePair(
        {
          confirmPair,
          setConnection,
          clearRuns: clearRunsAndBumpGeneration,
          nowMs: () => Date.now(),
        },
        message,
      ),
    () => ({ kind: "pair", ok: false, reason: "server_error" }),
  ),
  clip: on(isClipRequest, (message, respond, sender) => {
    // Only the extension's own pages (the popup) add to the tag history; a
    // content script's `clip` is posted but its tags are never remembered.
    clipThenReply(message, respond, sender.isExtensionPage).catch(() => {
      respond({ kind: "clip", ok: false, reason: "server_error" });
    });
    return true;
  }),
  "tag-history-clear": on(isTagHistoryClearRequest, (_message, respond, sender) => {
    clearTagHistoryThenReply(respond, sender);
    return true;
  }),
  "clip-pdf": on(isClipPdfRequest, clipPdfThenReply),
  "clip-pdf-page": on(isClipPdfPageRequest, (message, respond, sender) =>
    clipPdfPageThenReply(rebuildClipPdfPageRequest(message), respond, sender),
  ),
};

/**
 * The `clip-pdf-page` route: the in-page panel saving the PDF its own tab shows
 * (docs/architecture/pdf-capture.md § PDF capture, the sender gate's one exception). Anything but
 * a top-frame content script gets no reply and causes no work (`false`, before
 * any await). Otherwise it always answers a `ClipPdfResponse`: a document the
 * re-probe does not find to be exactly `application/pdf` is `tab_changed` with no
 * gateway call and no bookmark; else the PDF path runs for the SENDER's tab — its
 * URL is the tab's, `expectedUrl` is only compared — with no tags remembered.
 */
function clipPdfPageThenReply(
  message: ClipPdfPageRequest,
  respond: Respond,
  sender: MessageSender,
): boolean {
  if (!isTopFrameContentScript(sender)) {
    return false;
  }
  const { tabId } = sender;
  probeContentType(tabId)
    .then((probe): Promise<ClipPdfResponse> | ClipPdfResponse =>
      contentScriptPdfAllowed(sender, probe)
        ? clipPdf(pdfClipDeps(false), tabId, undefined, false, message.expectedUrl)
        : { kind: "clip-pdf", ok: false, reason: "tab_changed" },
    )
    .then(respond)
    .catch(() => {
      respond({ kind: "clip-pdf", ok: false, reason: "server_error" });
    });
  return true;
}

/**
 * The `clip-pdf` route, for the extension's own pages only: a content script's
 * request gets no reply and causes no work (`false`). Otherwise the PDF path runs
 * with the popup's tags remembered, and a rejection answers `server_error`.
 */
function clipPdfThenReply(
  message: ClipPdfRequest,
  respond: Respond,
  sender: MessageSender,
): boolean {
  if (!sender.isExtensionPage) {
    return false;
  }
  clipPdf(pdfClipDeps(true), message.tabId, message.tags, true, message.expectedUrl)
    .then(respond)
    .catch(() => {
      respond({ kind: "clip-pdf", ok: false, reason: "server_error" });
    });
  return true;
}

/**
 * Forget the tag history — Options' button. Refused unless the sender is one of
 * the extension's own pages, so a web page cannot wipe it. Answers `{ ok }`.
 */
function clearTagHistoryThenReply(respond: Respond, sender: MessageSender): void {
  const reply = (ok: boolean): void => {
    respond({ kind: "tag-history-clear", ok } satisfies TagHistoryClearResponse);
  };
  if (!sender.isExtensionPage) {
    reply(false);
    return;
  }
  clearTagHistory().then(
    () => reply(true),
    () => reply(false),
  );
}

/**
 * The `clip` route, as one flat sequence: clip, note a success, reconcile the
 * toolbar badge and the flush alarm, then answer with the clip's own outcome. Its
 * caller answers `server_error` only when the clip itself rejects — the reconcile
 * never does, see `reconcileAfterClip`.
 *
 * Noting the success is fire-and-forget, as `wrapRespond`'s `markStale` is: the
 * answer must not wait on that storage write, and its `.catch` is what keeps a
 * failed write from surfacing as an unhandled rejection.
 */
async function clipThenReply(
  message: ClipRequest,
  respond: Respond,
  rememberTags: boolean,
): Promise<void> {
  const res = await handleClip(clipDeps, message, rememberTags);
  if (res.ok) {
    markClipSuccess(Date.now()).catch(() => undefined);
  }
  await reconcileAfterClip(res);
  respond(res);
}
