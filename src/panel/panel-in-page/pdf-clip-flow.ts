// Saving a PDF tab's text: the confirm, the one `clip-pdf-page` message, and where
// each outcome lands.

import { sendMessage } from "../../browser/runtime.ts";
import {
  type ClipPdfResponse,
  type ClipResponse,
  isClipPdfResponse,
} from "../../shared/messages.ts";
import { PDF_DOWNLOADING_TEXT, pdfFailureLine, pdfSuccessLine } from "../../shared/pdf.ts";
import type { CaptureSlot } from "./capture-slot.ts";
import type { HeaderBoard } from "./header-board.ts";
import type { PagePin } from "./page-pin.ts";

/**
 * Whether a PDF clip's bookmark fallback kept the page — saved, or queued
 * (offline or rate-limit-paused), the same "not dropped" rule
 * `sendCapturedClip` applies to a clip. A kept bookmark's line stays on
 * `captureState`; anything else is a refusal, so Save stays reachable.
 */
function bookmarkKept(bookmark: ClipResponse | null): boolean {
  if (bookmark === null) {
    return false;
  }
  return bookmark.ok || bookmark.reason === "rate_limited" || bookmark.queued === true;
}

export function createPdfClipFlow(deps: {
  page: PagePin;
  board: HeaderBoard;
  slot: CaptureSlot;
  paint: () => void;
  loadHeader: () => Promise<void>;
}) {
  const { page, board, slot, paint, loadHeader } = deps;
  /**
   * The PDF tab's URL, for the "Nimbus will download this PDF" confirm — set
   * when `capture` answers with its `pdf` arm and the 1.3 preview on, shown
   * INSTEAD of the header like `capturePreview`, cleared on Send, Cancel and
   * `reread()`. Display only: what `clip-pdf-page` carries is `page.url`, as
   * `expectedUrl`, and the worker reads the URL it sends from the tab.
   */
  let pendingPdf: string | null = null;
  /**
   * `capture` answered a PDF tab (its `pdf` arm): with the 1.3 preview on,
   * show the PDF confirm and wait for the user's Send; with it off, send at
   * once. `capturing` stays held either way — released by Cancel, `reread()`
   * or the clip's own outcome.
   */
  async function offerPdf(url: string, preview: boolean): Promise<void> {
    board.captureState = null;
    if (!preview) {
      await sendPdfClip();
      return;
    }
    pendingPdf = url;
    paint();
  }
  /**
   * Asks the worker to save this PDF's text (`clip-pdf-page`) — the gateway
   * downloads the tab's URL; this panel's pinned URL travels only as
   * `expectedUrl`, which the worker compares with the live tab. The ONLY
   * sender of `clip-pdf-page`, reached from `offerPdf` (preview off) or the
   * PDF confirm's Send (`confirmPdf`). Each outcome lands where a retry stays
   * reachable: success and a kept bookmark on `board.captureState` (only success
   * re-resolves — a bookmark's line says why the text was not saved, and must
   * stay readable), anything else on `captureRefusal` beneath a live header.
   */
  async function sendPdfClip(): Promise<void> {
    const gen = page.generation;
    const surface = slot.surface();
    pendingPdf = null;
    slot.line(surface, PDF_DOWNLOADING_TEXT);
    paint();
    let res: unknown;
    try {
      res = await sendMessage({ kind: "clip-pdf-page", expectedUrl: page.url });
    } catch {
      res = undefined;
    }
    if (page.closed || gen !== page.generation) {
      return;
    }
    slot.release();
    if (!isClipPdfResponse(res)) {
      slot.refuse(
        res === undefined ? "Couldn't connect to Nimbus." : "Couldn't read Nimbus's answer.",
      );
      paint();
      return;
    }
    if (res.ok) {
      slot.line(surface, pdfSuccessLine(res.success));
      paint();
      await loadHeader();
      return;
    }
    placePdfFailure(res, surface);
    paint();
  }
  /** `sendPdfClip`'s failure placement: see its doc comment. */
  function placePdfFailure(
    res: Extract<ClipPdfResponse, { ok: false }>,
    surface: string | null,
  ): void {
    const bookmark = res.bookmark ?? null;
    const message = pdfFailureLine(res.reason, bookmark);
    // The gap means something only beside the scope refusal it explains.
    const gap = res.reason === "insufficient_scope" ? res.scopeGap : undefined;
    if (bookmarkKept(bookmark)) {
      slot.line(surface, message, gap);
      return;
    }
    slot.refuse(message, gap);
  }
  /** The PDF confirm's Send. A stale Send (after Cancel or a send) does nothing. */
  function confirmPdf(): void {
    if (pendingPdf === null) {
      return;
    }
    sendPdfClip().catch(() => undefined);
  }
  /** The PDF confirm's Cancel: as `cancelCapturePreview`, the offer stays usable. */
  function cancelPdfConfirm(): void {
    pendingPdf = null;
    slot.release();
    paint();
  }

  return {
    offer: offerPdf,
    /** The PDF confirm to show, while it is open. */
    confirm: () =>
      pendingPdf === null
        ? undefined
        : { url: pendingPdf, onSend: confirmPdf, onCancel: cancelPdfConfirm },
    reset(): void {
      pendingPdf = null;
    },
  };
}
