/** Sending a clip or a PDF, and wording how it went. */

import { sendMessage } from "../../browser/runtime.ts";
import { CLIP_ERROR_TEXT, QUEUED_TEXT, RATE_LIMITED_TEXT } from "../../shared/clip-messages.ts";
import { FALLBACK_SAVED, FALLBACK_UPDATED } from "../../shared/fallback-wording.ts";
import { type ClipResponse, isClipPdfResponse, isClipResponse } from "../../shared/messages.ts";
import { PDF_DOWNLOADING_TEXT, pdfFailureLine, pdfSuccessLine } from "../../shared/pdf.ts";
import { TRANSCRIPT_SAVED, TRANSCRIPT_UPDATED } from "../../shared/transcript-wording.ts";
import type { CaptureResult, ScopeGap } from "../../shared/types.ts";
import { scopeGuidance } from "../pdf-view.ts";
import { refreshQueue } from "./queue-section.ts";
import { markClipped, setClipButtonsDisabled, setStatus } from "./status.ts";
import { noteTagsSaved, whileSending } from "./tag-box.ts";

function savedStatusMessage(
  res: Extract<ClipResponse, { ok: true }>,
  capture: CaptureResult,
): string {
  const updated = res.status === "updated";
  if (res.bookmarked) {
    return "Saved as a bookmark.";
  }
  if (capture.transcript !== undefined) {
    return updated ? TRANSCRIPT_UPDATED : TRANSCRIPT_SAVED;
  }
  if (capture.fallback !== undefined) {
    return updated ? FALLBACK_UPDATED[capture.fallback] : FALLBACK_SAVED[capture.fallback];
  }
  return updated ? "Updated in Nimbus." : "Saved to Nimbus.";
}

function failedStatusMessage(res: Extract<ClipResponse, { ok: false }>): string {
  // rate_limited is queued too, but it must not read as "Nimbus is down" — so it
  // is checked BEFORE the generic queued wording.
  if (res.reason === "rate_limited") {
    return RATE_LIMITED_TEXT;
  }
  if (res.queued === true) {
    return QUEUED_TEXT;
  }
  return CLIP_ERROR_TEXT[res.reason] ?? "Couldn't save this page.";
}

export function send(capture: CaptureResult, tags: readonly string[] | undefined): Promise<void> {
  return whileSending(() => sendCapture(capture, tags));
}

async function sendCapture(
  capture: CaptureResult,
  tags: readonly string[] | undefined,
): Promise<void> {
  const res = await sendMessage({
    kind: "clip",
    capture,
    ...(tags === undefined ? {} : { tags }),
  });
  if (!isClipResponse(res)) {
    setStatus("Unexpected response.");
    return;
  }
  if (res.ok) {
    setStatus(savedStatusMessage(res, capture));
    noteTagsSaved(capture.mode, tags);
    markClipped();
  } else {
    setStatus(failedStatusMessage(res));
    await refreshQueue();
  }
}

function showScopeGuidance(gap: ScopeGap | undefined): void {
  const box = document.getElementById("scope-guidance");
  if (box === null) {
    return;
  }
  box.replaceChildren(scopeGuidance(document, gap));
  box.hidden = false;
}

export function sendPdf(
  tabId: number,
  expectedUrl: string,
  tags: readonly string[] | undefined,
): Promise<void> {
  return whileSending(() => downloadPdf(tabId, expectedUrl, tags));
}

async function downloadPdf(
  tabId: number,
  expectedUrl: string,
  tags: readonly string[] | undefined,
): Promise<void> {
  setClipButtonsDisabled(true);
  setStatus(PDF_DOWNLOADING_TEXT);
  let res: unknown;
  try {
    res = await sendMessage({
      kind: "clip-pdf",
      tabId,
      expectedUrl,
      ...(tags === undefined ? {} : { tags }),
    });
  } catch {
    res = undefined;
  } finally {
    setClipButtonsDisabled(false);
  }
  if (!isClipPdfResponse(res)) {
    setStatus("Unexpected response.");
    return;
  }
  if (res.ok) {
    setStatus(pdfSuccessLine(res.success));
    noteTagsSaved("article", tags);
    markClipped();
    return;
  }
  const bookmark = res.bookmark ?? null;
  setStatus(pdfFailureLine(res.reason, bookmark));
  if (res.reason === "insufficient_scope") {
    showScopeGuidance(res.scopeGap);
  }
  const queued = bookmark?.ok === false && bookmark.queued === true;
  if (bookmark?.ok === true || queued) {
    markClipped();
  }
  if (queued) {
    await refreshQueue();
  }
}
