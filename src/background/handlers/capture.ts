/** Capturing the pinned page for the panel. */

import type { MessageSender } from "../../browser/runtime.ts";
import { buildClipPayload } from "../../shared/clip.ts";
import type { CaptureRequest, CaptureResponse } from "../../shared/messages.ts";
import { stripFragment } from "../../shared/pdf.ts";
import { buildClipPreview } from "../../shared/preview.ts";
import type { CaptureShape } from "../../shared/types.ts";
import { type CaptureOutcome, isRestrictedUrl } from "../capture-tab.ts";
import { isTopFrameContentScript, strictPdf } from "../pdf-clip.ts";

export interface CaptureDeps {
  readonly captureTab: (
    tabId: number,
    expectedUrl: string,
    shape: CaptureShape,
  ) => Promise<CaptureOutcome>;
  /** The remembered default — the panel's save clips in the shape the popup shows. */
  readonly captureShape: () => Promise<CaptureShape>;
  readonly previewEnabled: () => Promise<boolean>;
  readonly now: () => number;
  /** The tab's live URL — the PDF answer's URL is this, never the request's. */
  readonly tabInfo: (tabId: number) => Promise<{ url: string; title: string } | null>;
  /** The document's own content type, or null when it cannot be read. */
  readonly probe: (tabId: number) => Promise<string | null>;
}

/** The 1.3 confirm preference; one that cannot be read keeps the confirm on. */
function readPreviewEnabled(deps: CaptureDeps): Promise<boolean> {
  return deps.previewEnabled().catch(() => true);
}

function schemeOf(url: string): string | null {
  try {
    return new URL(url).protocol;
  } catch {
    return null;
  }
}

/**
 * The top-frame half of the panel's save (architecture.md § PDF capture, the
 * sender gate's exception): when the tab's own document is exactly
 * `application/pdf`, answer the `pdf` arm — or `local-pdf` for a `file:` PDF —
 * instead of running capture.js. `null` means "not a PDF the gateway can fetch":
 * the caller runs today's capture.
 */
async function capturePdfTab(
  deps: CaptureDeps,
  req: CaptureRequest,
  tabId: number,
): Promise<CaptureResponse | null> {
  const tab = await deps.tabInfo(tabId);
  if (tab === null || isRestrictedUrl(tab.url)) {
    return { kind: "capture", ok: false, reason: "restricted" };
  }
  const url = stripFragment(tab.url);
  // The viewer writes `#page=N` as the user scrolls: a fragment is not a move.
  if (url !== stripFragment(req.pageUrl)) {
    return { kind: "capture", ok: false, reason: "url-changed" };
  }
  if (!strictPdf(await deps.probe(tabId))) {
    return null;
  }
  const scheme = schemeOf(url);
  if (scheme === "file:") {
    return { kind: "capture", ok: false, reason: "local-pdf" };
  }
  if (scheme !== "http:" && scheme !== "https:") {
    // A web app's in-page PDF (`blob:`, `data:`): the gateway cannot download it.
    return null;
  }
  return { kind: "capture", ok: true, pdf: { url }, preview: await readPreviewEnabled(deps) };
}

/**
 * Capture the panel's pinned page and, if the user still wants the 1.3 confirm,
 * build the preview for it. Ingest is NOT done here: the panel sends the existing
 * `clip` request on Send, so there stays exactly one path that turns a
 * CaptureResult into an outbound clip.
 *
 * A top-frame content script on a tab whose document is a web PDF gets the
 * `pdf` arm instead, and the panel sends `clip-pdf-page`; every other sender —
 * a sub-frame above all — gets today's capture with no probe.
 */
export async function handleCapture(
  deps: CaptureDeps,
  req: CaptureRequest,
  sender: MessageSender & { readonly tabId: number },
): Promise<CaptureResponse> {
  const { tabId } = sender;
  if (isTopFrameContentScript(sender)) {
    const pdf = await capturePdfTab(deps, req, tabId);
    if (pdf !== null) {
      return pdf;
    }
  }
  // A pref that cannot be read falls back to readable, as quickClip does: a
  // storage hiccup must not refuse the panel's save.
  const shape = await deps.captureShape().catch(() => "readable" as const);
  const out = await deps.captureTab(tabId, req.pageUrl, shape);
  if (!out.ok) {
    return { kind: "capture", ok: false, reason: out.reason };
  }
  const enabled = await readPreviewEnabled(deps);
  if (!enabled) {
    return { kind: "capture", ok: true, capture: out.capture, preview: null };
  }
  const preview = buildClipPreview(
    buildClipPayload(out.capture, [], deps.now()),
    out.capture.canonicalRejected,
    shape,
    out.capture.transcript,
    out.capture.fallback,
  );
  return { kind: "capture", ok: true, capture: out.capture, preview };
}
