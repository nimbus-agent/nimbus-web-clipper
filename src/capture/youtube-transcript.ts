// src/capture/youtube-transcript.ts
// Reads a YouTube watch page's transcript from YouTube's own transcript panel.
// Nothing here fetches: it reads segments the page has rendered and, when
// allowed, presses the page's own "Show transcript" button and picks an entry
// in the panel's own language menu (and puts the menu, the panel and the
// description back the way it found them).

import {
  currentVideo,
  type LanguageState,
  type ReadYoutubeOptions,
  readInLanguage,
  restoreLanguage,
  type YoutubeRead,
} from "./youtube-transcript/language-menu.ts";
import { isOtherVideos, matchesMemory } from "./youtube-transcript/memory.ts";
import {
  everySegment,
  findPanel,
  fresh,
  isOpen,
  openPanels,
  rendered,
  restore,
  segments,
  texts,
  visibleShowButton,
  YT_SELECTORS,
} from "./youtube-transcript/panel.ts";
import { waitForSegments } from "./youtube-transcript/wait.ts";

export {
  isWatchPage,
  type ReadYoutubeOptions,
  videoIdOf,
  type YoutubeRead,
} from "./youtube-transcript/language-menu.ts";
export {
  rememberTranscript,
  sameTexts,
  type TranscriptMemory,
} from "./youtube-transcript/memory.ts";
export { YT_SELECTORS } from "./youtube-transcript/panel.ts";

/** What phase 1 did to the page, for the restore. */
interface PageState {
  /** The engagement panels open before the capture touched the page, whatever they showed. */
  openBefore: Element[];
  clicked: boolean;
  expanded: boolean;
}

/**
 * Phase 1, the default read: an open panel's segments when usable, else
 * (interactive only) press "Show transcript" and wait for new segments.
 * Any failure reads nothing. The page is put back by the caller.
 */
async function readDefaultTranscript(
  doc: Document,
  opts: ReadYoutubeOptions,
  page: PageState,
): Promise<string[]> {
  const before = findPanel(doc);
  page.openBefore = openPanels(doc);
  if (isOpen(before)) {
    const open = texts(segments(before));
    // An open panel still holding what this document last read for ANOTHER
    // video is that video's transcript, not this one's: not usable as it is.
    if (open.length > 0 && !isOtherVideos(opts, open)) return open;
  }
  if (!opts.interactive) return [];

  try {
    let button = visibleShowButton(doc);
    if (button === null) {
      // A hidden expander means the description is already open (or absent):
      // clicking it would record an expansion and collapse the user's own view.
      const expander = rendered(doc.querySelector(YT_SELECTORS.expand));
      if (expander !== null) {
        expander.click();
        page.expanded = true;
        button = visibleShowButton(doc);
      }
    }
    if (button === null) return [];
    const stale = new Set(everySegment(doc));
    // Stale segments are this video's when they are what this document last
    // read for this same `v`: accept them rather than wait for new ones.
    const reusable = (panel: Element): boolean =>
      matchesMemory(opts.last, opts.videoId, texts(segments(panel)));
    page.clicked = true;
    button.click();
    await waitForSegments(doc, stale, reusable, opts);
    const panel = findPanel(doc);
    if (!isOpen(panel)) return [];
    const read = texts(fresh(panel, stale));
    return read.length === 0 && reusable(panel) ? texts(segments(panel)) : read;
  } catch {
    return [];
  }
}

/**
 * Whether the panel the transcript is in now was opened by this capture's
 * click: only then is it closed again. A panel open before the capture stays
 * open, whatever it held then — the user may have opened it a moment ago,
 * with its segments still loading, and it is not the transcript's panel by
 * anything but what it comes to hold. Known by the element, or by its
 * `target-id` (none included) when YouTube swapped the element meanwhile.
 */
function openedByCapture(doc: Document, page: PageState): boolean {
  if (!page.clicked) return false;
  const panel = findPanel(doc);
  if (panel === null) return false;
  const id = panel.getAttribute("target-id");
  return !page.openBefore.some((open) => open === panel || open.getAttribute("target-id") === id);
}

/**
 * The panel's transcript, in the first wanted language it offers when the
 * capture is interactive. Phase 1 reads the panel as found; phase 2 switches
 * its language menu. Every exit puts the page back — the menu's language and
 * open state, then the panel and the description, as before the switch
 * existed. Only the language re-selection is skipped when the address bar's
 * `v` changed meanwhile: the panel's language then belongs to another video.
 */
export async function readYoutubeTranscript(
  doc: Document,
  opts: ReadYoutubeOptions,
): Promise<YoutubeRead> {
  const startV = currentVideo(doc);
  const page: PageState = { openBefore: [], clicked: false, expanded: false };
  const lang: LanguageState = { menuOpened: false };
  let base: string[] = [];
  try {
    base = await readDefaultTranscript(doc, opts, page);
    return await readInLanguage(doc, base, opts, lang);
  } finally {
    try {
      await restoreLanguage(doc, base, opts, lang, startV);
    } catch {
      // A language restore that throws leaves the panel's restore to run.
    }
    restore(doc, openedByCapture(doc, page), page.expanded);
  }
}
