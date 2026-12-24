/** Turning a video transcript into the capture, from a page-declared track or after the wait. */

import type { CaptureResult, TranscriptSource } from "../../shared/types.ts";
import { chooseTrack, mainVideo, preferredTrack, readTrack, trackSeam } from "../html5-track.ts";
import { cleanCueText, joinTranscript } from "../transcript-text.ts";
import { hasMoved, type PageContext, pageTitle, readPageContext } from "./page-context.ts";
import { fallbackFor, pageOnly, sourcePart } from "./results.ts";

/** The most one transcript attempt may wait, in ms. */
export const TRANSCRIPT_WAIT_MS = 5_000;

/**
 * The result of a transcript attempt that waited. The page is read AGAIN: an
 * SPA navigation during the wait (YouTube moving to the next video) means the
 * pieces belong to a page that is no longer there, so the result is the NEW
 * page's bookmark — its address is what `captureTab`'s url-changed check needs
 * to see. A fragment-only change (a chapter or timestamp link) is not a move;
 * the result then keeps the start URL. Otherwise the joined pieces, or `null`
 * when there are none — the caller decides what a page with no transcript gets.
 */
export function afterTranscriptWait(
  start: PageContext,
  pieces: readonly string[],
  source: TranscriptSource,
  lang?: string,
): CaptureResult | null {
  if (hasMoved(start)) {
    return fallbackFor(readPageContext(), null);
  }
  const body = joinTranscript(pieces);
  if (body === "") {
    return null;
  }
  return {
    url: start.url,
    ...start.canonicalPart,
    ...sourcePart(pageOnly(lang === undefined ? start.pageMeta : { ...start.pageMeta, lang })),
    // The page's own title (YouTube's "<video> - YouTube"), as for every page: read now,
    // after the wait, and never empty.
    title: pageTitle(document, start.url),
    mode: "article",
    body,
    readableFound: true,
    transcript: source,
  };
}

/**
 * The page's main video's caption track, when neither an article nor a main
 * section was found (see `pick`). `null` when there is no track (a null
 * `trackSeam` — no `TextTrack` behind the element — is none) or it gave no
 * transcript and the page did not move: the chain then goes on to the main
 * section and the page text.
 */
export async function captureTrack(
  ctx: PageContext,
  interactive: boolean,
  wanted: readonly string[],
): Promise<CaptureResult | null> {
  const video = mainVideo(document);
  if (video === null) {
    return null;
  }
  const preferred = preferredTrack(video, wanted);
  if (preferred !== null) {
    const pieces = await readElementTrack(preferred, interactive);
    const lang = preferred.getAttribute("srclang")?.trim() || undefined;
    const result = pieces === null ? null : afterTranscriptWait(ctx, pieces, "track", lang);
    if (result !== null) {
      return result;
    }
  }
  const track = chooseTrack(video, document.documentElement.lang);
  if (track === null || track === preferred) {
    return null;
  }
  const pieces = await readElementTrack(track, interactive);
  return pieces === null ? null : afterTranscriptWait(ctx, pieces, "track");
}

/** The cleaned cue texts of one `<track>`; `null` when no `TextTrack` is behind it. */
async function readElementTrack(
  track: HTMLTrackElement,
  interactive: boolean,
): Promise<string[] | null> {
  const seam = trackSeam(track);
  if (seam === null) {
    return null;
  }
  return readTrack(seam, { interactive, timeoutMs: TRANSCRIPT_WAIT_MS, clean: cleanCueText });
}
