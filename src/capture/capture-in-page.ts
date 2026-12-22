// src/capture/capture-in-page.ts
import { wantedLanguages } from "../shared/transcript-lang.ts";
import type { CaptureResult } from "../shared/types.ts";
import { captureFullPage, captureReadable } from "./capture-in-page/modes.ts";
import { readPageContext } from "./capture-in-page/page-context.ts";
import { fallbackFor, pageOnly, sourcePart } from "./capture-in-page/results.ts";
import { afterTranscriptWait, TRANSCRIPT_WAIT_MS } from "./capture-in-page/transcripts.ts";
import {
  isWatchPage,
  readYoutubeTranscript,
  rememberTranscript,
  sameTexts,
  type TranscriptMemory,
  videoIdOf,
} from "./youtube-transcript.ts";

/**
 * How long YouTube's transcript panel must hold still before it is read, in
 * ms: its segment count on the default read, its segment texts on a language
 * switch and its restore.
 */
const YOUTUBE_SETTLE_MS = 300;

/**
 * `opts` comes from the worker (`runCapture`); anything but an explicit
 * `interactive: false` is interactive, the default.
 */
function isInteractive(opts: unknown): boolean {
  return !(
    typeof opts === "object" &&
    opts !== null &&
    "interactive" in opts &&
    opts.interactive === false
  );
}

/** The page's `transcriptLang` setting as the worker sent it, untouched. */
function transcriptLangOf(opts: unknown): unknown {
  return typeof opts === "object" && opts !== null && "transcriptLang" in opts
    ? opts.transcriptLang
    : undefined;
}

async function capture(mode: string, shape?: string, opts?: unknown): Promise<CaptureResult> {
  const ctx = readPageContext();
  const { url, title, canonicalPart, pageMeta } = ctx;

  if (mode === "selection") {
    const body = (window.getSelection()?.toString() ?? "").trim();
    // No Readability parse on this path — it returns before one happens — so
    // the page's own tags are all there is to go on.
    return {
      url,
      ...canonicalPart,
      ...sourcePart(pageOnly(pageMeta)),
      title,
      mode: "selection",
      body,
      readableFound: body !== "",
    };
  }

  const interactive = isInteractive(opts);
  const wanted = interactive ? wantedLanguages(transcriptLangOf(opts), navigator.languages) : [];

  // A watch page's own text (comments, recommendations) is never what the user
  // means, in either shape: the transcript, or the bookmark.
  if (isWatchPage(location)) {
    const videoId = videoIdOf(url);
    const read = await readYoutubeTranscript(document, {
      interactive,
      timeoutMs: TRANSCRIPT_WAIT_MS,
      settleMs: YOUTUBE_SETTLE_MS,
      videoId,
      last: captureGlobal.__nimbusYoutubeLast,
      wanted,
    });
    const result =
      afterTranscriptWait(ctx, read.pieces, "youtube", read.lang) ?? fallbackFor(ctx, null);
    if (result.transcript === "youtube") {
      // After a switch, both reads: the panel may be left holding either.
      const switched = sameTexts(read.pieces, read.defaultPieces) ? undefined : read.pieces;
      captureGlobal.__nimbusYoutubeLast = rememberTranscript(videoId, read.defaultPieces, switched);
    }
    return result;
  }

  return shape === "full"
    ? captureFullPage(ctx, interactive)
    : captureReadable(ctx, interactive, wanted);
}

/**
 * The isolated world's global, which outlives each re-injection of capture.js
 * (a module-level variable would not: every injection re-runs this file).
 */
interface CaptureGlobal {
  __nimbusCapture: (mode: string, shape?: string, opts?: unknown) => Promise<CaptureResult>;
  /** In-flight interactive article runs, keyed `readable` / `full` / `watch`. */
  __nimbusCaptureInFlight: Map<string, Promise<CaptureResult>> | undefined;
  /** This document's last successful YouTube transcript read (`TranscriptMemory`). */
  __nimbusYoutubeLast: TranscriptMemory | undefined;
}

const captureGlobal = globalThis as unknown as CaptureGlobal;

/**
 * One identical article capture at a time per page: an interactive article call
 * that arrives while one of the same shape is running gets that one's result
 * rather than starting a second, which would find the first one's opened panel
 * or switched track and "restore" the wrong state. Off a watch page the slot is
 * keyed by shape (`readable` / `full`, an absent shape counting as readable), so
 * a call never gets a result made in the other shape. On a watch page both
 * shapes take the same transcript path, open and restore the same panel, and so
 * share one slot (`watch`) whatever the shape. A selection never waits and
 * touches nothing, so it neither uses nor sets a slot — it must never be handed
 * an article result. Nor does a non-interactive capture (a research brief): it
 * only reads, so it cannot disturb a run, and joining one could make it wait out
 * that run's click. A slot is cleared, by the run that owns it only, when that
 * run settles, either way, so a rejection cannot wedge the captures after it.
 */
captureGlobal.__nimbusCapture = (mode, shape, opts) => {
  const interactive = isInteractive(opts);
  if (mode !== "article" || !interactive) {
    return capture(mode, shape, opts);
  }
  // A previous build's value (a lone promise) is not a slot map: start afresh.
  if (!(captureGlobal.__nimbusCaptureInFlight instanceof Map)) {
    captureGlobal.__nimbusCaptureInFlight = new Map();
  }
  const inFlight = captureGlobal.__nimbusCaptureInFlight;
  const shapeKey = shape === "full" ? "full" : "readable";
  const key = isWatchPage(location) ? "watch" : shapeKey;
  const pending = inFlight.get(key);
  if (pending !== undefined) {
    return pending;
  }
  const run = capture(mode, shape, opts).finally(() => {
    if (inFlight.get(key) === run) inFlight.delete(key);
  });
  inFlight.set(key, run);
  return run;
};
