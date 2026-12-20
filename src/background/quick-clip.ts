import { CLIP_ERROR_TEXT, QUEUED_TEXT, RATE_LIMITED_TEXT } from "../shared/clip-messages.ts";
import { FALLBACK_SAVED, FALLBACK_UPDATED } from "../shared/fallback-wording.ts";
import type { ClipPdfResponse, ClipRequest, ClipResponse } from "../shared/messages.ts";
import {
  classifyPdf,
  PDF_CLIP_ERRORS,
  PDF_LOCAL_TEXT,
  PDF_SCOPE_HOTKEY_TEXT,
  PDF_SELECTION_TEXT,
  type PdfDetection,
  pdfFailureLine,
  pdfSuccessLine,
  stripFragment,
} from "../shared/pdf.ts";
import { TRANSCRIPT_SAVED, TRANSCRIPT_UPDATED } from "../shared/transcript-wording.ts";
import type {
  CaptureFallback,
  CaptureResult,
  CaptureShape,
  ToastState,
  TranscriptSource,
} from "../shared/types.ts";
import { isRestrictedUrl } from "./capture-tab.ts";
import { detectPdf, strictPdf } from "./pdf-clip.ts";

function successToastText(
  res: Extract<ClipResponse, { ok: true }>,
  shape?: CaptureShape,
  transcript?: TranscriptSource,
  fallback?: CaptureFallback,
): string {
  const updated = res.status === "updated";
  if (res.bookmarked === true) {
    return "Saved as a bookmark.";
  }
  if (transcript !== undefined) {
    return updated ? TRANSCRIPT_UPDATED : TRANSCRIPT_SAVED;
  }
  if (fallback !== undefined) {
    return updated ? FALLBACK_UPDATED[fallback] : FALLBACK_SAVED[fallback];
  }
  const suffix = shape === "full" ? " (full page)" : "";
  return updated ? `Updated in Nimbus${suffix}.` : `Saved to Nimbus${suffix}.`;
}

/**
 * Map a clip response to the toast to show. A full-page save says so — the
 * shape is a remembered default the hotkey user cannot see — and every other
 * outcome reads the same whatever the shape.
 */
export function toToastState(
  res: ClipResponse,
  shape?: CaptureShape,
  transcript?: TranscriptSource,
  fallback?: CaptureFallback,
): ToastState {
  if (res.ok) {
    return { variant: "success", text: successToastText(res, shape, transcript, fallback) };
  }
  // Queued like the offline case, but the gateway is up — say so.
  if (res.reason === "rate_limited") {
    return { variant: "offline", text: RATE_LIMITED_TEXT };
  }
  if (res.queued === true) {
    return { variant: "offline", text: QUEUED_TEXT };
  }
  return { variant: "error", text: CLIP_ERROR_TEXT[res.reason] ?? "Couldn't save this page." };
}

/**
 * The toast for a PDF clip. The hotkey has no way to show a command to paste, so a
 * missing `pdf` scope reads as a pointer to the toolbar button when a bookmark was
 * saved; every other line is the shared one.
 */
export function toPdfToastState(res: ClipPdfResponse): ToastState {
  if (res.ok) {
    return { variant: "success", text: pdfSuccessLine(res.success) };
  }
  const bookmark = res.bookmark;
  const saved = bookmark?.ok === true;
  if (!PDF_CLIP_ERRORS[res.reason].bookmark) {
    const waiting = res.reason === "busy" || res.reason === "rate_limited";
    return {
      variant: waiting ? "offline" : "error",
      text: pdfFailureLine(res.reason, null),
    };
  }
  const text =
    res.reason === "insufficient_scope" && saved
      ? PDF_SCOPE_HOTKEY_TEXT
      : pdfFailureLine(res.reason, bookmark ?? null);
  if (saved) {
    return { variant: "success", text };
  }
  const queued =
    bookmark !== undefined &&
    !bookmark.ok &&
    (bookmark.reason === "rate_limited" || bookmark.queued === true);
  return { variant: queued ? "offline" : "error", text };
}

export interface QuickClipDeps {
  readonly activeTab: () => Promise<{ id: number; url: string; title: string }>;
  readonly runCapture: (
    tabId: number,
    mode: "article" | "selection",
    shape?: CaptureShape,
  ) => Promise<CaptureResult>;
  /** The remembered default; read for a page clip only, never a selection. */
  readonly captureShape: () => Promise<CaptureShape>;
  readonly clip: (req: ClipRequest) => Promise<ClipResponse>;
  /** The target tab's live URL and title; read only when PDFs are allowed. */
  readonly tabInfo: (tabId: number) => Promise<{ url: string; title: string } | null>;
  /** The page's own content type, or null when it cannot be read. */
  readonly probe: (tabId: number) => Promise<string | null>;
  /**
   * The PDF path for a tab — posts, falls back to a bookmark, never queues. It is
   * pinned to the fragment-free URL detection read, and answers `tab_changed`
   * when the tab has moved on since.
   */
  readonly clipPdf: (tabId: number, expectedUrl: string) => Promise<ClipPdfResponse>;
  /** Restricted = injection is known to be impossible → go straight to the badge. */
  readonly showFeedback: (tabId: number, state: ToastState, restricted?: boolean) => Promise<void>;
}

const CANT_CLIP: ToastState = {
  variant: "error",
  text: "Nimbus can't clip browser system or store pages.",
};

/** A selection passes no shape at all; a page clip passes the one it read. */
function captureFor(
  deps: QuickClipDeps,
  tabId: number,
  mode: "article" | "selection",
  shape: CaptureShape | undefined,
): Promise<CaptureResult> {
  return shape === undefined ? deps.runCapture(tabId, mode) : deps.runCapture(tabId, mode, shape);
}

/**
 * Detection for the PDF branch. `strict` (a content-script sender) trusts only a
 * probe that says exactly `application/pdf`; anything else, an unreadable probe on a
 * `.pdf` path included, is not a PDF. Otherwise the shared table, URL fallback and all.
 */
async function detectFor(
  deps: QuickClipDeps,
  tabId: number,
  url: string,
  strict: boolean,
): Promise<PdfDetection> {
  if (!strict) {
    return detectPdf(deps, tabId, url);
  }
  const probe = await deps.probe(tabId);
  return strictPdf(probe) ? classifyPdf(url, probe) : "not-pdf";
}

/**
 * The PDF branch of a quick clip. `true` when it handled the tab (a toast was
 * shown); `false` when the tab is not a PDF and the ordinary capture should run.
 */
async function quickClipPdf(
  deps: QuickClipDeps,
  mode: "article" | "selection",
  tabId: number,
  url: string,
  strict: boolean,
): Promise<boolean> {
  const detection = await detectFor(deps, tabId, url, strict);
  if (detection === "local-pdf") {
    await deps.showFeedback(tabId, { variant: "error", text: PDF_LOCAL_TEXT });
    return true;
  }
  if (detection !== "pdf") {
    return false;
  }
  if (mode === "selection") {
    await deps.showFeedback(tabId, { variant: "error", text: PDF_SELECTION_TEXT });
    return true;
  }
  // A rejection still shows a toast: the hotkey has no other channel.
  const res = await deps
    .clipPdf(tabId, stripFragment(url))
    .catch((): ClipPdfResponse => ({ kind: "clip-pdf", ok: false, reason: "server_error" }));
  await deps.showFeedback(tabId, toPdfToastState(res));
  return true;
}

/**
 * Clip a tab without the popup. `clickedTabId`, when given (a context-menu click),
 * wins over the active tab: a right-click in a non-focused window targets a
 * different tab than `tabs.query({active, currentWindow})`, and the `activeTab`
 * grant belongs to the CLICKED tab, so injecting anywhere else would fail.
 *
 * `allowPdf` lets the tab reach the PDF path: the hotkey and menu always, the palette's
 * route only for a top-frame content script. `strict` is that route's: the probe must
 * say exactly `application/pdf`, with no fallback to the URL's `.pdf` path.
 */
export async function quickClip(
  deps: QuickClipDeps,
  mode: "article" | "selection",
  clickedTabId?: number,
  allowPdf = false,
  strict = false,
): Promise<void> {
  let active: { id: number; url: string; title: string } | null = null;
  try {
    active = await deps.activeTab();
  } catch {
    active = null; // no active tab (e.g. no focused window)
  }
  const tabId = clickedTabId ?? active?.id;
  if (tabId === undefined) {
    return; // nothing to clip
  }
  // The URL is only known for the tab `activeTab()` reported. For a click on some
  // other tab we skip the pre-check and let capture fail into the badge path —
  // unless PDFs are allowed, where the tab's own live URL is read first.
  let url = active !== null && active.id === tabId ? active.url : null;
  // `clipPdf` re-reads the tab through `tabInfo` and answers `tab_changed` when it
  // cannot, so a tab `tabInfo` cannot read is never sent down the PDF path.
  let pdfDetectable = false;
  if (allowPdf) {
    const info = await deps.tabInfo(tabId).catch(() => null);
    pdfDetectable = info !== null;
    url = info?.url ?? url;
  }
  if (url !== null && isRestrictedUrl(url)) {
    await deps.showFeedback(tabId, CANT_CLIP, true);
    return;
  }
  if (pdfDetectable && url !== null && (await quickClipPdf(deps, mode, tabId, url, strict))) {
    return;
  }
  // A pref that cannot be read falls back to readable rather than costing the
  // hotkey its clip — the hotkey has no other channel to say what went wrong.
  const shape =
    mode === "article"
      ? await deps.captureShape().catch((): CaptureShape => "readable")
      : undefined;
  let capture: CaptureResult;
  try {
    capture = await captureFor(deps, tabId, mode, shape);
  } catch {
    await deps.showFeedback(tabId, CANT_CLIP, true);
    return;
  }
  if (mode === "selection" && capture.body === "") {
    await deps.showFeedback(tabId, { variant: "error", text: "Select some text first." });
    return;
  }
  // Fail closed with a visible outcome: a rejecting clip (a storage failure in the
  // SW's wrapper, say) must still produce a toast — the hotkey has no other channel.
  let res: ClipResponse;
  try {
    res = await deps.clip({ kind: "clip", capture, tags: [] });
  } catch {
    res = { kind: "clip", ok: false, reason: "server_error" };
  }
  await deps.showFeedback(tabId, toToastState(res, shape, capture.transcript, capture.fallback));
}
