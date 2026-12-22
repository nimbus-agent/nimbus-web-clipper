/** What this document last read, so one video's transcript is never taken for another's. */

/**
 * What a document remembers of its last successful transcript read: the video
 * and a fingerprint of the segment texts (the first few, and how many). Our own
 * restore closes the panel, and YouTube keeps the closed panel's segment
 * elements, so a re-clip of the same video reopens a panel holding only
 * elements that were there before the click. This lets the reader tell "this
 * video's transcript, read before" from "the previous video's". After a
 * language switch, `alt` fingerprints the chosen language's read too, so the
 * memory holds whichever of the two the panel is left showing (a restore that
 * raced or failed leaves the chosen one).
 */
export interface TranscriptMemory {
  readonly videoId: string;
  readonly head: readonly string[];
  readonly count: number;
  readonly alt?: Fingerprint;
}

interface Fingerprint {
  readonly head: readonly string[];
  readonly count: number;
}

const FINGERPRINT_HEAD = 3;

function fingerprint(pieces: readonly string[]): Fingerprint {
  return { head: pieces.slice(0, FINGERPRINT_HEAD), count: pieces.length };
}

export function rememberTranscript(
  videoId: string | null,
  pieces: readonly string[],
  alt?: readonly string[],
): TranscriptMemory | undefined {
  if (videoId === null || pieces.length === 0) return undefined;
  const altPart = alt === undefined || alt.length === 0 ? {} : { alt: fingerprint(alt) };
  return { videoId, ...fingerprint(pieces), ...altPart };
}

function fits(print: Fingerprint | undefined, pieces: readonly string[]): boolean {
  return pieces.length === print?.count && print.head.every((t, i) => pieces[i] === t);
}

export function matchesMemory(
  memory: TranscriptMemory | undefined,
  videoId: string | null | undefined,
  pieces: readonly string[],
): boolean {
  return (
    memory !== undefined &&
    videoId === memory.videoId &&
    (fits(memory, pieces) || fits(memory.alt, pieces))
  );
}

/** Two reads with the same texts, in the same order. */
export function sameTexts(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((t, i) => b[i] === t);
}

/** `pieces` are what this document last read for a video other than the current one. */
export function isOtherVideos(
  opts: { videoId?: string | null | undefined; last?: TranscriptMemory | undefined },
  pieces: readonly string[],
): boolean {
  const last = opts.last;
  return (
    last !== undefined && last.videoId !== opts.videoId && matchesMemory(last, last.videoId, pieces)
  );
}
