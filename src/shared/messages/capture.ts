/** Capturing a page and pairing: the panel's capture request, and the pairing form's. */

import { isCanonicalRejection } from "../canonical.ts";
import { isSourceShape } from "../clip.ts";
import { isObject } from "../is-object.ts";
import type { ClipPreview } from "../preview.ts";
import {
  type CaptureError,
  type CaptureResult,
  isCaptureError,
  isCaptureShape,
  isTranscriptSource,
  type PairError,
} from "../types.ts";

export interface CaptureRequest {
  readonly kind: "capture";
  /** The panel's PINNED page. Untrusted — it arrives from a content script — so
   *  it is guarded here and re-checked against the live tab in capture-tab.ts. */
  readonly pageUrl: string;
}

/**
 * `preview: null` means the user switched the 1.3 preview off, so the panel
 * sends the clip without a confirm step. The WORKER decides this, because the
 * pref lives in `chrome.storage` (background/preview-pref.ts) and the panel is a
 * content script — and because keeping preview construction in one place is what
 * stops a second code path from building a payload preview differently.
 */
export type CaptureResponse =
  | {
      readonly kind: "capture";
      readonly ok: true;
      readonly capture: CaptureResult;
      readonly preview: ClipPreview | null;
    }
  | {
      readonly kind: "capture";
      readonly ok: true;
      readonly pdf: { readonly url: string };
      readonly preview: boolean;
    }
  | { readonly kind: "capture"; readonly ok: false; readonly reason: CaptureError };

export interface PairRequest {
  readonly kind: "pair";
  readonly origin: string;
  readonly code: string;
}

export type PairResponse =
  | { readonly kind: "pair"; readonly ok: true; readonly label: string }
  | { readonly kind: "pair"; readonly ok: false; readonly reason: PairError };

function isPreviewField(v: unknown): v is { readonly label: string; readonly value: string } {
  return isObject(v) && typeof v["label"] === "string" && typeof v["value"] === "string";
}

function isClipPreview(v: unknown): v is ClipPreview {
  return (
    isObject(v) &&
    Array.isArray(v["fields"]) &&
    v["fields"].every(isPreviewField) &&
    typeof v["excerpt"] === "string" &&
    typeof v["bodyLength"] === "number" &&
    typeof v["truncated"] === "boolean" &&
    (v["notices"] === undefined ||
      (Array.isArray(v["notices"]) && v["notices"].every((n) => typeof n === "string"))) &&
    (v["keepsChars"] === undefined ||
      (typeof v["keepsChars"] === "number" &&
        Number.isInteger(v["keepsChars"]) &&
        v["keepsChars"] > 0))
  );
}

export function isCaptureRequest(v: unknown): v is CaptureRequest {
  return isObject(v) && v["kind"] === "capture" && typeof v["pageUrl"] === "string";
}

/** An `ok: true` capture reply: exactly one of `capture` (with its preview) or `pdf`. */
function isCaptureOk(v: Record<string, unknown>): boolean {
  const hasCapture = v["capture"] !== undefined;
  const hasPdf = v["pdf"] !== undefined;
  if (hasCapture === hasPdf) {
    return false;
  }
  if (hasPdf) {
    const pdf = v["pdf"];
    return isObject(pdf) && typeof pdf["url"] === "string" && typeof v["preview"] === "boolean";
  }
  return isCaptureResult(v["capture"]) && (v["preview"] === null || isClipPreview(v["preview"]));
}

export function isCaptureResponse(v: unknown): v is CaptureResponse {
  if (!isObject(v) || v["kind"] !== "capture") {
    return false;
  }
  if (v["ok"] === true) {
    return isCaptureOk(v);
  }
  return v["ok"] === false && isCaptureError(v["reason"]);
}

export function isPairRequest(v: unknown): v is PairRequest {
  return (
    isObject(v) &&
    v["kind"] === "pair" &&
    typeof v["origin"] === "string" &&
    typeof v["code"] === "string"
  );
}

/**
 * The ONE guard for a CaptureResult — the messaging boundary uses it, and so
 * does `browser/scripting.ts` for the value a page's `__nimbusCapture` returned.
 */
export function isCaptureResult(v: unknown): v is CaptureResult {
  return (
    isObject(v) &&
    typeof v["url"] === "string" &&
    (v["canonicalUrl"] === undefined || typeof v["canonicalUrl"] === "string") &&
    (v["canonicalRejected"] === undefined || isCanonicalRejection(v["canonicalRejected"])) &&
    // Deliberately shallow. This value comes from a script running IN THE
    // PAGE, and `buildClipSource` rebuilds it from the five known fields
    // before anything is sent — so a malformed member is dropped there rather
    // than costing the user the whole capture here, which is the same trade
    // the gateway's own validator makes. What this rung IS for is refusing a
    // `source` that is not an object at all: that is caller error rather than
    // a page being creative.
    (v["source"] === undefined || isSourceShape(v["source"])) &&
    typeof v["title"] === "string" &&
    (v["mode"] === "article" || v["mode"] === "selection") &&
    typeof v["body"] === "string" &&
    typeof v["readableFound"] === "boolean" &&
    (v["shape"] === undefined || isCaptureShape(v["shape"])) &&
    (v["transcript"] === undefined || isTranscriptSource(v["transcript"])) &&
    (v["fallback"] === undefined || v["fallback"] === "main" || v["fallback"] === "page") &&
    // A body is a transcript or a fallback's text, never both.
    (v["fallback"] === undefined || v["transcript"] === undefined)
  );
}
