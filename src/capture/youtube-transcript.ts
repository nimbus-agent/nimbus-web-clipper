// src/capture/youtube-transcript.ts
// Reads a YouTube watch page's transcript from YouTube's own transcript panel.
// Nothing here fetches: it reads segments the page has rendered and, when
// allowed, presses the page's own "Show transcript" button (and puts the panel
// and the description back the way it found them).

/**
 * YouTube's markup, not a contract — checked 2026-12-15. A YouTube change is an
 * edit here. The newer-layout half of `segmentText`
 * (`transcript-segment-view-model …`) is NOT live-verified; the manual
 * checklist step confirms it.
 */
export const YT_SELECTORS = {
  panel:
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]',
  expandedAttr: { name: "visibility", value: "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED" },
  showButton: "ytd-video-description-transcript-section-renderer button",
  expand: "#description #expand",
  collapse: "#description #collapse",
  /** Inside the panel. */
  close: "#visibility-button button",
  segmentText:
    "ytd-transcript-segment-renderer .segment-text, transcript-segment-view-model .yt-core-attributed-string",
} as const;

export function isWatchPage(loc: { hostname: string; pathname: string }): boolean {
  return loc.hostname === "www.youtube.com" && loc.pathname === "/watch";
}

/** A watch URL's video id (its `v` search parameter), or `null`. */
export function videoIdOf(href: string, base?: string): string | null {
  try {
    return new URL(href, base).searchParams.get("v");
  } catch {
    return null;
  }
}

/**
 * What a document remembers of its last successful transcript read: the video
 * and a fingerprint of the segment texts (the first few, and how many). Our own
 * restore closes the panel, and YouTube keeps the closed panel's segment
 * elements, so a re-clip of the same video reopens a panel holding only
 * elements that were there before the click. This lets the reader tell "this
 * video's transcript, read before" from "the previous video's".
 */
export interface TranscriptMemory {
  readonly videoId: string;
  readonly head: readonly string[];
  readonly count: number;
}

const FINGERPRINT_HEAD = 3;

export function rememberTranscript(
  videoId: string | null,
  pieces: readonly string[],
): TranscriptMemory | undefined {
  if (videoId === null || pieces.length === 0) return undefined;
  return { videoId, head: pieces.slice(0, FINGERPRINT_HEAD), count: pieces.length };
}

function matchesMemory(
  memory: TranscriptMemory | undefined,
  videoId: string | null | undefined,
  pieces: readonly string[],
): boolean {
  return (
    memory !== undefined &&
    videoId === memory.videoId &&
    pieces.length === memory.count &&
    memory.head.every((t, i) => pieces[i] === t)
  );
}

/** `pieces` are what this document last read for a video other than the current one. */
function isOtherVideos(
  opts: { videoId?: string | null | undefined; last?: TranscriptMemory | undefined },
  pieces: readonly string[],
): boolean {
  const last = opts.last;
  return (
    last !== undefined && last.videoId !== opts.videoId && matchesMemory(last, last.videoId, pieces)
  );
}

export interface ReadYoutubeOptions {
  interactive: boolean;
  timeoutMs: number;
  settleMs: number;
  /** The current page's video id (`videoIdOf(location.href)`). */
  videoId?: string | null | undefined;
  /** This document's last successful read; see `TranscriptMemory`. */
  last?: TranscriptMemory | undefined;
}

function findPanel(doc: Document): Element | null {
  return doc.querySelector(YT_SELECTORS.panel);
}

/** A closed panel stays in the DOM with the previous video's segments: only EXPANDED is open. */
function isOpen(panel: Element | null): panel is Element {
  const { name, value } = YT_SELECTORS.expandedAttr;
  return panel !== null && panel.getAttribute(name) === value;
}

function segments(panel: Element | null): Element[] {
  return panel === null ? [] : Array.from(panel.querySelectorAll(YT_SELECTORS.segmentText));
}

function fresh(panel: Element | null, stale: ReadonlySet<Element>): Element[] {
  return segments(panel).filter((el) => !stale.has(el));
}

function texts(els: Element[]): string[] {
  const out: string[] = [];
  for (const el of els) {
    const t = (el.textContent ?? "").trim();
    if (t !== "") out.push(t);
  }
  return out;
}

function clickable(el: Element | null): HTMLElement | null {
  return el instanceof HTMLElement ? el : null;
}

/** A clickable element that is laid out (non-zero size); `null` otherwise. */
function rendered(el: Element | null): HTMLElement | null {
  const target = clickable(el);
  if (target === null) return null;
  const rect = target.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? target : null;
}

function visibleShowButton(doc: Document): HTMLElement | null {
  for (const el of doc.querySelectorAll(YT_SELECTORS.showButton)) {
    const button = rendered(el);
    if (button !== null) return button;
  }
  return null;
}

const OBSERVE: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: [YT_SELECTORS.expandedAttr.name],
};

/**
 * Resolves once the panel is open and holds a segment outside `stale` whose
 * count then stays unchanged for `settleMs`, or when `timeoutMs` runs out
 * (the settle runs inside that budget) — or at once when the open panel holds
 * only stale segments that `reusable` accepts. Watches with a
 * MutationObserver, not a timer poll: a background tab's timers are throttled.
 */
function waitForSegments(
  doc: Document,
  stale: ReadonlySet<Element>,
  reusable: (panel: Element) => boolean,
  timing: { timeoutMs: number; settleMs: number },
): Promise<void> {
  return new Promise<void>((resolve) => {
    let target: Node | null = null;
    let lastCount = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      observer.disconnect();
      clearTimeout(settle);
      clearTimeout(deadline);
      resolve();
    };
    // A panel that closes, or whose segments go, mid-wait starts the settle
    // over: a later batch must hold for the full settle of its own.
    const disarm = (): void => {
      clearTimeout(settle);
      settle = undefined;
      lastCount = 0;
    };
    const check = (): void => {
      const panel = findPanel(doc);
      // Watch the body only until the panel exists, then the panel.
      const want: Node = panel ?? doc.body;
      if (want !== target) {
        observer.disconnect();
        observer.observe(want, OBSERVE);
        // A panel YouTube swaps for a new element leaves the watched one
        // detached; its parent sees the swap, and the next check retargets.
        if (panel?.parentNode) observer.observe(panel.parentNode, { childList: true });
        target = want;
      }
      if (!isOpen(panel)) {
        disarm();
        return;
      }
      const count = fresh(panel, stale).length;
      if (count === 0 && reusable(panel)) {
        finish();
        return;
      }
      if (count === 0) {
        disarm();
        return;
      }
      if (count === lastCount) return;
      lastCount = count;
      clearTimeout(settle);
      settle = setTimeout(finish, timing.settleMs);
    };
    const observer = new MutationObserver(check);
    deadline = setTimeout(finish, timing.timeoutMs);
    check();
  });
}

function restore(doc: Document, closePanel: boolean, collapse: boolean): void {
  if (closePanel) {
    const panel = findPanel(doc);
    if (isOpen(panel)) clickable(panel.querySelector(YT_SELECTORS.close))?.click();
  }
  if (collapse) clickable(doc.querySelector(YT_SELECTORS.collapse))?.click();
}

export async function readYoutubeTranscript(
  doc: Document,
  opts: ReadYoutubeOptions,
): Promise<string[]> {
  const before = findPanel(doc);
  const wasOpen = isOpen(before);
  if (wasOpen) {
    const open = texts(segments(before));
    // An open panel still holding what this document last read for ANOTHER
    // video is that video's transcript, not this one's: not usable as it is.
    if (open.length > 0 && !isOtherVideos(opts, open)) return open;
  }
  if (!opts.interactive) return [];

  let expanded = false;
  let clicked = false;
  try {
    let button = visibleShowButton(doc);
    if (button === null) {
      // A hidden expander means the description is already open (or absent):
      // clicking it would record an expansion and collapse the user's own view.
      const expander = rendered(doc.querySelector(YT_SELECTORS.expand));
      if (expander !== null) {
        expander.click();
        expanded = true;
        button = visibleShowButton(doc);
      }
    }
    if (button === null) return [];
    const stale = new Set(segments(findPanel(doc)));
    // Stale segments are this video's when they are what this document last
    // read for this same `v`: accept them rather than wait for new ones.
    const reusable = (panel: Element): boolean =>
      matchesMemory(opts.last, opts.videoId, texts(segments(panel)));
    clicked = true;
    button.click();
    await waitForSegments(doc, stale, reusable, opts);
    const panel = findPanel(doc);
    if (!isOpen(panel)) return [];
    const read = texts(fresh(panel, stale));
    return read.length === 0 && reusable(panel) ? texts(segments(panel)) : read;
  } catch {
    return [];
  } finally {
    restore(doc, clicked && !wasOpen, expanded);
  }
}
