// Saving a copy of this page: capture it, confirm it when the preview is on, and
// send the clip.

import { sendMessage } from "../../browser/runtime.ts";
import { fallbackSavedInPanel } from "../../shared/fallback-wording.ts";
import { type ClipResponse, isCaptureResponse } from "../../shared/messages.ts";
import { PDF_LOCAL_TEXT } from "../../shared/pdf.ts";
import type { ClipPreview } from "../../shared/preview.ts";
import { transcriptSavedInPanel } from "../../shared/transcript-wording.ts";
import type { CaptureError, CaptureResult } from "../../shared/types.ts";
import type { CaptureSlot } from "./capture-slot.ts";
import type { HeaderBoard } from "./header-board.ts";
import type { PagePin } from "./page-pin.ts";
import { createPdfClipFlow } from "./pdf-clip-flow.ts";

/**
 * The five ways `capture` can refuse, each answered honestly rather than with
 * one generic failure — same pattern as `RESOLVE_MESSAGES` (header-state.ts)/`FETCH_MESSAGES`
 * below, but total over `CaptureError`'s five members rather than falling
 * back for an open-ended reason set: there is nowhere else for a sixth
 * capture reason to come from.
 */
const CAPTURE_MESSAGES: Record<CaptureError, string> = {
  restricted: "Nimbus can't capture browser system pages.",
  "url-changed": "You've moved on — this panel is still about the page you opened it on.",
  "injection-failed": "Couldn't read this page.",
  empty: "There's nothing readable on this page to save.",
  "local-pdf": PDF_LOCAL_TEXT,
};

/**
 * Narrows the worker's `clip` response for the capture flow, without
 * importing popup.ts's own private copy of the same check (that module keeps
 * its own for the same reason: neither owns the other). A kind check alone is
 * enough here — this file only ever reads `.ok`/`.reason` off the result,
 * never a field `messages.ts`'s exported guards would need to validate.
 */
function isClipResponse(v: unknown): v is ClipResponse {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "clip";
}

/** The Save line: a transcript or a fallback names what was saved; else "a copy". */
function savedInPanel(capture: CaptureResult): string {
  if (capture.transcript !== undefined) {
    return transcriptSavedInPanel(capture.title);
  }
  if (capture.fallback !== undefined) {
    return fallbackSavedInPanel(capture.fallback, capture.title);
  }
  return `Saved a copy of “${capture.title}” to Nimbus.`;
}

/**
 * The line a QUEUED clip gets — busy versus offline.
 *
 * Split out of the caller's condition rather than nested inside it: a queued
 * outcome is not a failure (the clip was not dropped), so the two readings of
 * "queued" deserve to be named where they are decided.
 */
function queuedClipMessage(reason: string): string {
  return reason === "rate_limited"
    ? "Nimbus is busy — queued, will retry shortly."
    : "Saved offline — will sync when Nimbus is back.";
}

export function createCaptureFlow(deps: {
  page: PagePin;
  board: HeaderBoard;
  slot: CaptureSlot;
  paint: () => void;
  loadHeader: () => Promise<void>;
}) {
  const { page, board, slot, paint, loadHeader } = deps;
  const pdf = createPdfClipFlow({ page, board, slot, paint, loadHeader });
  /** The captured page, held between the preview and Send — and the exact
   *  payload `sendCapturedClip` POSTs. */
  let pendingCapture: CaptureResult | null = null;
  /** The 1.3 confirm preview for `pendingCapture`, shown INSTEAD of the header
   *  — same precedence as `fetchPreview` — for as long as it is non-null. */
  let capturePreview: ClipPreview | null = null;
  /**
   * Sends a capture for this panel's pinned page — the last resort offered
   * once `offersCapture` says the gateway has nothing better to try — and,
   * once it has one, hands the result to `sendCapturedClip`. Mirrors
   * `sendFetch` exactly: one latch (`capturing`), a `board.captureState` override
   * that wins in `shownHeader(board)`, a `generation` re-check after every
   * `await`, and one `paint()` per transition — so every in-flight step has a
   * visible status line, which matters most with the 1.3 preview switched
   * OFF, where there is no confirm step in between.
   *
   * The ONLY sender of `capture` — reached from BOTH the initial "Save a copy
   * to Nimbus" offer and the captured header's "Update this copy" button
   * (`runCapture` below passes this same function to both). Ingest upserts on
   * the canonicalised URL (`POST /v1/clips`), so a re-capture through this
   * one function refreshes the one item rather than creating a second — there
   * is no second flow for "Update this copy" to run.
   */
  async function sendCapture(): Promise<void> {
    if (slot.busy()) {
      return;
    }
    const gen = page.generation;
    const surface = slot.surface();
    slot.begin();
    slot.line(surface, "Capturing this page…");
    paint();
    let res: unknown;
    try {
      res = await sendMessage({ kind: "capture", pageUrl: page.url });
    } catch {
      if (page.closed || gen !== page.generation) {
        // A re-read moved this panel on while the capture was in flight —
        // this page's capture is no longer what the panel describes.
        return;
      }
      slot.refuse("Couldn't connect to Nimbus.");
      paint();
      return;
    }
    // `closed` too: with the preview off, a PDF answer goes straight on to
    // `clip-pdf-page`, and a panel closed meanwhile must not start a download.
    if (page.closed || gen !== page.generation) {
      return;
    }
    if (!isCaptureResponse(res)) {
      slot.refuse("Couldn't read Nimbus's answer.");
      paint();
      return;
    }
    if (!res.ok) {
      slot.refuse(CAPTURE_MESSAGES[res.reason]);
      paint();
      return;
    }
    if ("pdf" in res) {
      await pdf.offer(res.pdf.url, res.preview);
      return;
    }
    pendingCapture = res.capture;
    if (res.preview === null) {
      // The user switched the 1.3 confirm off — send the clip immediately,
      // with no confirm step in between.
      board.captureState = null;
      await sendCapturedClip();
      return;
    }
    // Awaiting the user's own Send/Cancel — not yet an attempt, so
    // `board.captureState` clears back to null exactly like `board.fetchState` staying
    // null while `fetchPreview` is up: the status lines above describe
    // genuine network activity, and there is none while this box is on
    // screen.
    board.captureState = null;
    capturePreview = res.preview;
    paint();
  }
  /**
   * Sends the clip for `pendingCapture` — reached either directly from
   * `sendCapture` (preview off) or from the confirm preview's Send control
   * (preview on, via `confirmCapture` below). On success, clears every
   * capture field and re-resolves: the RE-RESOLVE, not this response, is what
   * turns the header into the `captured` arm (`headerFrom` reads
   * `isCapturedCopy` off a resolve outcome, and a clip response carries no
   * item at all to build one from).
   */
  async function sendCapturedClip(): Promise<void> {
    if (pendingCapture === null) {
      return;
    }
    const gen = page.generation;
    const surface = slot.surface();
    const capture = pendingCapture;
    slot.line(surface, "Saving to Nimbus…");
    paint();
    let res: unknown;
    try {
      res = await sendMessage({ kind: "clip", capture, tags: [] });
    } catch {
      if (gen !== page.generation) {
        return;
      }
      slot.refuse("Couldn't connect to Nimbus.");
      paint();
      return;
    }
    if (gen !== page.generation) {
      return;
    }
    if (!isClipResponse(res)) {
      slot.refuse("Couldn't read Nimbus's answer.");
      paint();
      return;
    }
    if (!res.ok) {
      // Mirrors popup.ts's own wording for the identical `ClipResponse` shape
      // (see its `send()`): `rate_limited` is checked BEFORE the generic
      // `queued` case so it never reads as "Nimbus is down", and `queued`
      // itself must not read as a failure — the clip was NOT dropped, it is
      // sitting in the offline queue and will be retried.
      //
      // A queued outcome stays on `board.captureState`, same as the terminal
      // success line below — the clip was not dropped, so there is nothing to
      // retry and no reason to hide the header behind it. Only a genuine,
      // NON-queued failure is the refusal Finding 1 is about: it goes to
      // `captureRefusal` instead, so the header — and its capture offer —
      // stays reachable for a retry rather than stranding the panel.
      const queued = res.reason === "rate_limited" || res.queued === true;
      const message = queued ? queuedClipMessage(res.reason) : "Couldn't save this copy to Nimbus.";
      if (queued) {
        slot.line(surface, message);
        slot.release();
      } else {
        slot.refuse(message);
      }
      paint();
      return;
    }
    // A save produces its own visible confirmation, independent of the
    // re-resolve below. On the primary target for this feature — a page with
    // no configured connector at all — `handleResolve` never calls the
    // gateway for a URL it cannot recognise (its own `!recognition.ok`
    // short-circuit), so the richer `captured` header this panel would
    // otherwise wait for is UNREACHABLE there: without this line, the
    // `await loadHeader()` below would settle back to the exact pre-click
    // "Save a copy" offer, and a successful save would look like nothing
    // happened. This says only that a copy was saved — never that it is
    // indexed or connector-backed, which on this path it is not.
    slot.line(surface, savedInPanel(capture));
    pendingCapture = null;
    capturePreview = null;
    slot.release();
    paint();
    await loadHeader();
  }
  /**
   * The capture confirm preview's Send control. Clears `capturePreview`, then
   * runs the ordinary `sendCapturedClip` — UNCHANGED — the one and only path
   * that actually posts the clip; opening the preview never does. Mirrors
   * `confirmFetch` exactly.
   */
  function confirmCapture(): void {
    capturePreview = null;
    sendCapturedClip().catch(() => undefined);
  }
  /**
   * The capture confirm preview's Cancel control. Mirrors `cancelFetchPreview`:
   * declining must leave the offer exactly as usable as before it was ever
   * clicked, so this clears every capture field — INCLUDING `capturing` —
   * rather than latching "no thanks" into "never again" for this panel.
   */
  function cancelCapturePreview(): void {
    pendingCapture = null;
    capturePreview = null;
    slot.release();
    paint();
  }
  /** `renderShell`'s `onCapture`/`onRecapture` callback — the SAME function
   *  passed for both controls (see `sendCapture`'s own doc comment for why a
   *  re-capture is not a second flow). */
  function runCapture(): void {
    sendCapture().catch(() => undefined);
  }

  return {
    run: runCapture,
    /** The confirm boxes to show, while either is open. */
    preview: () =>
      capturePreview === null || pendingCapture === null
        ? undefined
        : { preview: capturePreview, onSend: confirmCapture, onCancel: cancelCapturePreview },
    pdfConfirm: pdf.confirm,
    /** For a re-read: a capture of the old page is no longer what the panel describes. */
    reset(): void {
      slot.reset();
      pendingCapture = null;
      capturePreview = null;
      pdf.reset();
    },
  };
}
