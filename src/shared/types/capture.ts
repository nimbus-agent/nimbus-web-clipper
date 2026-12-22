/** What a page capture is: its shape, its sources and why one can fail. */

import type { CanonicalRejection } from "../canonical.ts";

/**
 * The page's own account of itself, as sent in `POST /v1/clips`'s `source`
 * object. The shape is the GATEWAY's — `ClipSource` in
 * `packages/gateway/src/clips/clip-ingest.ts`, shipped in gateway 2.12.0 — and
 * the two must not drift. An older gateway accepts the clip and drops this
 * silently; there is no error to detect it by.
 *
 * `publishedAt` is epoch ms, normalised HERE rather than upstream: the page
 * hands over whatever string it put in `article:published_time`, and parsing
 * arbitrary date formats belongs where the messy input is, not on a locked
 * contract. See `parsePublishedAt`.
 */
export interface ClipSource {
  readonly author?: string;
  readonly publishedAt?: number;
  readonly siteName?: string;
  readonly lang?: string;
  /**
   * Absolutised and scheme-checked, never origin-checked — see `safeHttpUrl`.
   * The gateway stores it unvalidated on purpose, so any consumer that RENDERS
   * it owes it a scheme check of its own.
   */
  readonly leadImage?: string;
}

/**
 * What an `article` clip captures: `readable` is the Readability extraction,
 * `full` is the page's visible text, normalised and capped.
 */
export type CaptureShape = "readable" | "full";

export function isCaptureShape(v: unknown): v is CaptureShape {
  return v === "readable" || v === "full";
}

/** Where a transcript clip's text came from: YouTube's panel, or an HTML5 caption track. */
export type TranscriptSource = "youtube" | "track";

export function isTranscriptSource(v: unknown): v is TranscriptSource {
  return v === "youtube" || v === "track";
}

/**
 * The most a full-page capture may carry, in UTF-16 units. Each unit is at most
 * three UTF-8 bytes (a surrogate pair is two units for four bytes), so 200,000
 * is at most ~600 KB; `normaliseFullPageText` strips control characters and
 * replaces lone surrogates, so none costs a 6-byte JSON escape. The request stays under the gateway's 1 MiB limit
 * with room for metadata — and far beyond what the store keeps.
 */
export const MAX_FULL_PAGE_CHARS = 200_000;

export interface CaptureResult {
  readonly url: string;
  readonly canonicalUrl?: string;
  /**
   * Set INSTEAD of `canonicalUrl` when the page declared one and it was
   * refused — see `resolveCanonical`. Carried so the pre-send preview can say
   * that we overrode the page's own declaration, rather than doing it silently.
   * Never sent to the gateway; `ClipPayload` is the wire shape and does not
   * have this field.
   */
  readonly canonicalRejected?: CanonicalRejection;
  /**
   * PAGE-CONTROLLED and unbounded at this point — it comes back from a script
   * running in the page, and a hostile page can overwrite `__nimbusCapture`
   * and return anything. `buildClipPayload` rebuilds it from the five known
   * fields under the gateway's own caps before anything is sent, previewed or
   * queued; nothing may forward this object as it stands.
   */
  readonly source?: ClipSource;
  readonly title: string;
  readonly mode: "article" | "selection";
  readonly body: string;
  readonly readableFound: boolean;
  /**
   * The shape the worker REQUESTED for an `article` capture; absent on a
   * selection. Set by the worker, never by the page (a page cannot be trusted to
   * say what it was asked for), and never sent — `ClipPayload` is the wire shape
   * and does not have this field.
   */
  readonly shape?: CaptureShape;
  /**
   * Set by the page when the clip's body is a video transcript, so the preview
   * and result lines can say so; absent otherwise, and dropped from a
   * `selection` result by the worker. Never sent — `ClipPayload` is the wire
   * shape and does not have this field.
   */
  readonly transcript?: TranscriptSource;
  /**
   * Set by the page when a readable capture found no article and fell back to
   * the page's main section (`"main"`) or its whole visible text (`"page"`), so
   * the preview and result lines can say so; never together with `transcript`,
   * and dropped from a `selection` or full-shape result by the worker. Never
   * sent — `ClipPayload` is the wire shape and does not have this field.
   */
  readonly fallback?: CaptureFallback;
}

/** Where a readable capture's text came from when there was no article. */
export type CaptureFallback = "main" | "page";

/** Why a capture could not be produced. Each maps to its own panel line. */
export const CAPTURE_ERRORS = [
  "restricted",
  "url-changed",
  "injection-failed",
  "empty",
  "local-pdf",
] as const;
export type CaptureError = (typeof CAPTURE_ERRORS)[number];

export function isCaptureError(v: unknown): v is CaptureError {
  return typeof v === "string" && (CAPTURE_ERRORS as readonly string[]).includes(v);
}
