// src/capture/html5-track.ts
// Reads a page-declared HTML5 caption track. Nothing here fetches: it only
// picks the track the page already declares and, when allowed, switches its
// `mode` so the browser loads it (and puts the mode back afterwards).

import { primarySubtag } from "../shared/transcript-lang.ts";
import { composedChildrenOf, newFrameBudget } from "./composed-tree.ts";
import {
  documentElementOf,
  isElementNode,
  isHTMLElement,
  isOwnHost,
  localNameOf,
} from "./dom-read.ts";

const READY_LOADED = 2;
/**
 * A track in ERROR stays there: re-hiding it starts no new load, so neither
 * `load` nor `error` fires again. It is settled, with nothing to read.
 */
const READY_ERROR = 3;

/** A thin view over a `<track>` element and its `TextTrack`, so tests can fake loading. */
export interface TrackSeam {
  mode: TextTrackMode;
  readonly readyState: number;
  readonly cues: ArrayLike<unknown> | null;
  /** Calls `cb` on the element's `load` or `error`; returns the detach function. */
  onSettled(cb: () => void): () => void;
}

export function trackSeam(el: HTMLTrackElement): TrackSeam | null {
  const track: TextTrack | null | undefined = el.track;
  if (track === null || track === undefined) return null;
  return {
    get mode() {
      return track.mode;
    },
    set mode(m: TextTrackMode) {
      track.mode = m;
    },
    get readyState() {
      return el.readyState;
    },
    get cues() {
      return track.cues;
    },
    onSettled(cb) {
      el.addEventListener("load", cb);
      el.addEventListener("error", cb);
      return () => {
        el.removeEventListener("load", cb);
        el.removeEventListener("error", cb);
      };
    },
  };
}

export function isUsableTrack(el: HTMLTrackElement): boolean {
  const src = el.getAttribute("src");
  if (src === null || src === "") return false;
  const kind = el.getAttribute("kind");
  if (kind === null) return true;
  const k = kind.toLowerCase();
  return k === "subtitles" || k === "captions";
}

function usableTracks(video: HTMLVideoElement): HTMLTrackElement[] {
  return Array.from(video.querySelectorAll("track")).filter(isUsableTrack);
}

/** Every `<video>` the page shows, in rendered order: open shadow roots and same-origin frames too. */
function* videosOf(doc: Document): Generator<HTMLVideoElement> {
  const budget = newFrameBudget();
  const root = documentElementOf(doc);
  const stack: Node[] = root === null ? [] : [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (!isElementNode(node) || isOwnHost(node)) continue;
    if (isHTMLElement(node) && localNameOf(node) === "video") {
      yield node as HTMLVideoElement;
      continue;
    }
    // Last child first, so the first is popped next. Not a spread: a list can hold 100,000 rows.
    const children = composedChildrenOf(node, budget);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i] as Node);
  }
}

/** The largest laid-out video that has a usable track; rendered order breaks ties. */
export function mainVideo(doc: Document): HTMLVideoElement | null {
  let best: HTMLVideoElement | null = null;
  let bestArea = 0;
  for (const video of videosOf(doc)) {
    const rect = video.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area <= 0 || usableTracks(video).length === 0) continue;
    if (area > bestArea) {
      best = video;
      bestArea = area;
    }
  }
  return best;
}

/** `<html lang>` match on the primary subtag, else `default`, else the first usable track. */
export function chooseTrack(video: HTMLVideoElement, htmlLang: string): HTMLTrackElement | null {
  const tracks = usableTracks(video);
  const want = primarySubtag(htmlLang.trim());
  if (want !== "") {
    const match = tracks.find((t) => {
      const have = primarySubtag((t.getAttribute("srclang") ?? "").trim());
      return have !== "" && have === want;
    });
    if (match !== undefined) return match;
  }
  return tracks.find((t) => t.hasAttribute("default")) ?? tracks[0] ?? null;
}

/**
 * The first usable track in a wanted language, trying the wanted languages in
 * order (`he` before `en` however the page lists them). `null` when none match.
 */
export function preferredTrack(
  video: HTMLVideoElement,
  wanted: readonly string[],
): HTMLTrackElement | null {
  const tracks = usableTracks(video);
  for (const lang of wanted) {
    const match = tracks.find((t) => primarySubtag(t.getAttribute("srclang") ?? "") === lang);
    if (match !== undefined) return match;
  }
  return null;
}

export interface ReadTrackOptions {
  interactive: boolean;
  timeoutMs: number;
  clean: (raw: string) => string;
}

function isLoaded(seam: TrackSeam): boolean {
  return seam.readyState === READY_LOADED && seam.cues !== null;
}

function isSettled(seam: TrackSeam): boolean {
  return isLoaded(seam) || seam.readyState === READY_ERROR;
}

function cueTexts(cues: ArrayLike<unknown> | null, clean: (raw: string) => string): string[] {
  const out: string[] = [];
  if (cues === null) return out;
  for (const cue of Array.from(cues)) {
    if (typeof cue !== "object" || cue === null) continue;
    if ("text" in cue && typeof cue.text === "string") out.push(clean(cue.text));
  }
  return out;
}

function waitForSettle(seam: TrackSeam, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let detach: () => void = () => undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      detach();
      if (timer !== undefined) clearTimeout(timer);
      resolve();
    };
    detach = seam.onSettled(done);
    // The state may have changed while the listeners were being attached.
    if (isSettled(seam)) {
      done();
      return;
    }
    timer = setTimeout(done, timeoutMs);
  });
}

export async function readTrack(seam: TrackSeam, opts: ReadTrackOptions): Promise<string[]> {
  if (!opts.interactive) {
    // Only a fully LOADED track: one still loading holds only the cues parsed
    // so far, and a partial transcript must not pass for the whole one.
    const visible = seam.mode === "showing" || seam.mode === "hidden";
    return visible && isLoaded(seam) ? cueTexts(seam.cues, opts.clean) : [];
  }
  const remembered = seam.mode;
  const switched = remembered === "disabled";
  try {
    if (switched) seam.mode = "hidden";
    if (!isSettled(seam)) await waitForSettle(seam, opts.timeoutMs);
    return isLoaded(seam) ? cueTexts(seam.cues, opts.clean) : [];
  } catch {
    return [];
  } finally {
    // Put back only what this capture changed, and only if nobody changed it
    // since: captions the user picks during the wait are theirs to keep.
    if (switched && seam.mode === "hidden") seam.mode = remembered;
  }
}
