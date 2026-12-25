/** The confirm step before anything is sent: a clip preview, or the PDF question. */

import { buildClipPayload } from "../../shared/clip.ts";
import { pdfConfirm } from "../../shared/pdf-view.ts";
import { buildClipPreview } from "../../shared/preview.ts";
import { renderPreview } from "../../shared/preview-view.ts";
import type { CaptureResult } from "../../shared/types.ts";
import { send, sendPdf } from "./send.ts";
import { setStatus } from "./status.ts";

/**
 * What was captured and shown, waiting on the user's yes.
 *
 * Holds the CAPTURE AND TAGS, not just the built payload — `send` transmits
 * `{ kind: "clip", capture, tags }`, so it must use exactly the values the
 * preview was built from. Re-reading the tags input at send time would let a
 * user edit tags after the preview and send something the preview never showed:
 * the preview would be a lie about the one field the user most likely changed.
 */
type PendingConfirm =
  | { kind: "capture"; capture: CaptureResult; tags: readonly string[] | undefined }
  | { kind: "pdf"; tabId: number; expectedUrl: string; tags: readonly string[] | undefined };

let pending: PendingConfirm | null = null;

export function pendingConfirm(): PendingConfirm | null {
  return pending;
}

/** The controls that must not be reachable while a decision is pending. */
function setComposerEnabled(on: boolean): void {
  const actions = document.querySelector(".popup__actions");
  const tags = document.getElementById("tags");
  const shape = document.getElementById("capture-shape");
  const suggestions = document.getElementById("tag-suggestions");
  if (suggestions instanceof HTMLFieldSetElement) {
    // Also covers chips rendered late, after a preview opened.
    suggestions.disabled = !on;
  }
  if (actions instanceof HTMLElement) {
    actions.hidden = !on;
  }
  if (shape instanceof HTMLFieldSetElement) {
    // Disabled with the rest of the composer, so the shape cannot disagree with
    // the clip the preview is showing.
    shape.disabled = !on;
  }
  if (tags instanceof HTMLInputElement) {
    // Disabled, not hidden: the tags stay READABLE so the user can check them
    // against the preview, but cannot be edited into disagreeing with it.
    tags.disabled = !on;
  }
}

export function hidePreview(): void {
  const section = document.getElementById("preview");
  if (section instanceof HTMLElement) {
    section.hidden = true;
  }
  pending = null;
  setComposerEnabled(true);
}

export function showPreview(capture: CaptureResult, tags: readonly string[] | undefined): void {
  const section = document.getElementById("preview");
  const body = document.getElementById("preview-body");
  if (!(section instanceof HTMLElement) || body === null) {
    // No preview UI in the DOM — send rather than silently dropping the clip.
    void send(capture, tags);
    return;
  }
  pending = { kind: "capture", capture, tags };
  body.replaceChildren(
    renderPreview(
      document,
      buildClipPreview(
        buildClipPayload(capture, tags, Date.now()),
        capture.canonicalRejected,
        capture.shape,
        capture.transcript,
        capture.fallback,
      ),
    ),
  );
  section.hidden = false;
  setComposerEnabled(false);
  // Clears any leftover "Cancelled — nothing was sent." from a previous round,
  // so the status line never describes the last decision while asking for a new one.
  setStatus("");
}

/** The PDF twin of `showPreview`: a short confirm instead of a clip preview. */
export function showPdfConfirm(
  tabId: number,
  expectedUrl: string,
  tags: readonly string[] | undefined,
): void {
  const section = document.getElementById("preview");
  const body = document.getElementById("preview-body");
  if (!(section instanceof HTMLElement) || body === null) {
    void sendPdf(tabId, expectedUrl, tags);
    return;
  }
  pending = { kind: "pdf", tabId, expectedUrl, tags };
  body.replaceChildren(pdfConfirm(document, expectedUrl));
  section.hidden = false;
  setComposerEnabled(false);
  setStatus("");
}
