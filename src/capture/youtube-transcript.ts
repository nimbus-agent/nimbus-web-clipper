// src/capture/youtube-transcript.ts
// Reads a YouTube watch page's transcript from YouTube's own transcript panel.
// Nothing here fetches: it reads segments the page has rendered and, when
// allowed, presses the page's own "Show transcript" button and picks an entry
// in the panel's own language menu (and puts the menu, the panel and the
// description back the way it found them).

import { labelMatches, languageNames, normaliseLabel, pickBestEntry } from "./youtube-language.ts";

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
  /**
   * The transcript language menu, all four inside the panel. A guess from the
   * API's JSON names (`transcriptFooterRenderer` → `languageMenu` →
   * `sortFilterSubMenuRenderer`), dated 2026-12-20 and NOT live-verified;
   * development.md's manual step checks it. A wrong guess finds no menu, and
   * the clip is the default read.
   */
  languageMenu: "ytd-transcript-footer-renderer yt-sort-filter-sub-menu-renderer",
  /** Inside `languageMenu`. */
  languageTrigger: "tp-yt-paper-button, #label",
  /** Inside `languageMenu`: the selected entry's label, shown on the closed menu. */
  languageSelected: "#label-text",
  /** Inside `languageMenu`. */
  languageItem: "tp-yt-paper-listbox tp-yt-paper-item",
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
  return (
    print !== undefined &&
    pieces.length === print.count &&
    print.head.every((t, i) => pieces[i] === t)
  );
}

function matchesMemory(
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
  /**
   * The transcript languages wanted, most wanted first (default `[]`: as the
   * page shows). Used only when `interactive`.
   */
  wanted?: readonly string[];
}

/**
 * A read. `defaultPieces` is the panel in the language it was found in;
 * `pieces` is the clip's transcript — the wanted language's after a switch,
 * else `defaultPieces` itself. `lang` is set only when the transcript's
 * language is known to match a wanted one.
 */
export interface YoutubeRead {
  readonly pieces: string[];
  readonly lang?: string;
  readonly defaultPieces: string[];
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

/** The text waits watch the segments' own text nodes too: YouTube may rewrite them in place. */
const OBSERVE_TEXT: MutationObserverInit = { ...OBSERVE, characterData: true };

/**
 * Points `observer` at the panel, or at the body until the panel exists, and
 * returns what it now watches. A panel YouTube swaps for a new element leaves
 * the watched one detached; its parent sees the swap, and the next check
 * retargets.
 */
function follow(
  observer: MutationObserver,
  doc: Document,
  panel: Element | null,
  watched: Node | null,
  init: MutationObserverInit,
): Node {
  const want: Node = panel ?? doc.body;
  if (want === watched) return want;
  observer.disconnect();
  observer.observe(want, init);
  if (panel?.parentNode) observer.observe(panel.parentNode, { childList: true });
  return want;
}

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
      target = follow(observer, doc, panel, target, OBSERVE);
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

/**
 * Resolves with the open panel's segment texts once `done` has held over them
 * with no change for `settleMs`, or with `null` when `timeoutMs` runs out
 * first. The test is on text, not on elements: YouTube may rewrite the same
 * segment elements in place, and one by one, so any change of the whole list
 * while `done` holds starts the settle over — a rewrite is never read halfway.
 */
function waitForTexts(
  doc: Document,
  done: (texts: string[]) => boolean,
  timing: { timeoutMs: number; settleMs: number },
): Promise<string[] | null> {
  return new Promise<string[] | null>((resolve) => {
    let target: Node | null = null;
    let snapshot: string | undefined;
    let held: string[] = [];
    let settle: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: string[] | null): void => {
      observer.disconnect();
      clearTimeout(settle);
      clearTimeout(deadline);
      resolve(result);
    };
    const disarm = (): void => {
      clearTimeout(settle);
      settle = undefined;
      snapshot = undefined;
    };
    const check = (): void => {
      const panel = findPanel(doc);
      target = follow(observer, doc, panel, target, OBSERVE_TEXT);
      const now = isOpen(panel) ? texts(segments(panel)) : [];
      if (!isOpen(panel) || !done(now)) {
        disarm();
        return;
      }
      const next = now.join("\0");
      if (next === snapshot) return;
      snapshot = next;
      held = now;
      clearTimeout(settle);
      settle = setTimeout(() => finish(held), timing.settleMs);
    };
    const observer = new MutationObserver(check);
    deadline = setTimeout(() => finish(null), timing.timeoutMs);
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

/** What phase 1 did to the page, for the restore. */
interface PageState {
  wasOpen: boolean;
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
  page.wasOpen = isOpen(before);
  if (page.wasOpen) {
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
    const stale = new Set(segments(findPanel(doc)));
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

/** What phase 2 did to the language menu, for the restore. */
interface LanguageState {
  /** This capture opened the menu (it closes it again if it is still open). */
  menuOpened: boolean;
  /** Whether the menu was open when phase 2 found it: it is left that way. */
  wasMenuOpen?: boolean;
  /** The selected entry's raw label before the switch click; set once a click is attempted. */
  saved?: string;
  /** The whole panel's texts just before the switch click: what the restore waits to see again. */
  preClick?: string[];
}

function menuOf(doc: Document): Element | null {
  return findPanel(doc)?.querySelector(YT_SELECTORS.languageMenu) ?? null;
}

function trigger(menu: Element): HTMLElement | null {
  return clickable(menu.querySelector(YT_SELECTORS.languageTrigger));
}

/**
 * A label as compared, saved and re-queried: whitespace collapsed and trimmed.
 * An item may wrap its label in nested nodes with their own whitespace, which
 * the closed menu's selected label does not have.
 */
function canonicalLabel(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/gu, " ").trim();
}

/** The selected entry's label, read from the closed menu; `""` when unreadable. */
function selectedLabel(menu: Element): string {
  return canonicalLabel(menu.querySelector(YT_SELECTORS.languageSelected)?.textContent);
}

function menuItems(menu: Element): HTMLElement[] {
  return Array.from(menu.querySelectorAll(YT_SELECTORS.languageItem)).flatMap((el) => {
    const item = clickable(el);
    return item === null ? [] : [item];
  });
}

function rawLabel(item: Element): string {
  return canonicalLabel(item.textContent);
}

/** Open when its items are laid out, or when the trigger says so. */
function isMenuOpen(menu: Element): boolean {
  return (
    menuItems(menu).some((item) => rendered(item) !== null) ||
    trigger(menu)?.getAttribute("aria-expanded") === "true"
  );
}

function openMenu(menu: Element, lang: LanguageState): void {
  if (isMenuOpen(menu)) return;
  const button = trigger(menu);
  if (button === null) return;
  button.click();
  lang.menuOpened = true;
}

function panelTexts(doc: Document): string[] {
  return texts(segments(findPanel(doc)));
}

/**
 * The best entry's raw label for `wanted`, and its language; `null` when no
 * entry matches. Opens the menu only when its items are not listed until then.
 */
function pickEntry(
  menu: Element,
  wanted: readonly string[],
  uiLang: string,
  lang: LanguageState,
): { raw: string; lang: string } | null {
  let labels = menuItems(menu).map(rawLabel);
  if (labels.length === 0) {
    openMenu(menu, lang);
    labels = menuItems(menu).map(rawLabel);
  }
  const pick = pickBestEntry(labels, wanted, uiLang);
  const raw = pick === null ? undefined : labels[pick.index];
  return pick === null || raw === undefined ? null : { raw, lang: pick.lang };
}

/** The first wanted language, when the selected entry is a non-auto entry in it. */
function selectedWanted(
  selectedRaw: string,
  wanted: readonly string[],
  uiLang: string,
): string | undefined {
  const first = wanted[0];
  if (first === undefined) return undefined;
  const label = normaliseLabel(selectedRaw);
  return !label.auto && labelMatches(label, languageNames(first, uiLang)) ? first : undefined;
}

/**
 * Phase 2: choose the best entry for `wanted` in the panel's language menu and
 * read the panel once its texts have changed and settled. The default read
 * (`base`) is the result whenever that cannot be done: no menu, an unreadable
 * selected label, no matching entry, or texts that never change. A throw
 * propagates to the caller, which also gives the default read.
 */
async function switchLanguage(
  doc: Document,
  base: string[],
  opts: ReadYoutubeOptions & { wanted: readonly string[] },
  lang: LanguageState,
): Promise<YoutubeRead> {
  const fallback: YoutubeRead = { pieces: base, defaultPieces: base };
  const menu = menuOf(doc);
  const selectedRaw = menu === null ? "" : selectedLabel(menu);
  if (menu === null || selectedRaw === "") return fallback;
  lang.wasMenuOpen = isMenuOpen(menu);
  const uiLang = doc.documentElement.lang;
  const already = selectedWanted(selectedRaw, opts.wanted, uiLang);
  if (already !== undefined) return { ...fallback, lang: already };

  const pick = pickEntry(menu, opts.wanted, uiLang, lang);
  if (pick === null) return fallback;
  if (pick.raw === selectedRaw) return { ...fallback, lang: pick.lang };

  openMenu(menu, lang);
  // Opening the menu may re-render its items: click one queried now, by label.
  const item = menuItems(menu).find((el) => rawLabel(el) === pick.raw);
  if (item === undefined) return fallback;
  // The panel may hold more than `base` (stale segments, or a list read while
  // still growing): the switch is a change from the whole panel as it is now.
  const before = panelTexts(doc);
  lang.saved = selectedRaw;
  lang.preClick = before;
  item.click();
  const read = await waitForTexts(doc, (t) => t.length > 0 && !sameTexts(t, before), opts);
  return read === null ? fallback : { pieces: read, defaultPieces: base, lang: pick.lang };
}

/**
 * Leaves the menu open exactly when it was open as phase 2 found it — except
 * that after a navigation (`sameVideo` false) a menu is never re-opened on the
 * next video's panel; one this capture opened is still closed.
 */
function settleMenu(menu: Element, lang: LanguageState, sameVideo: boolean): void {
  const open = isMenuOpen(menu);
  const reopen = sameVideo && lang.wasMenuOpen === true && !open;
  const close = lang.wasMenuOpen !== true && lang.menuOpened && open;
  if (reopen || close) trigger(menu)?.click();
}

/**
 * Puts the language menu back: re-selects the original entry when the
 * selection changed (or cannot be read) after a switch click — re-queried by
 * its saved label, never a saved element — and waits for the panel's
 * pre-click texts (or the default read alone) again; then leaves the menu
 * open or closed as it was found. When
 * the address bar's `v` changed meanwhile (`v` differs from the capture's start), the panel
 * belongs to another video: its selection is not touched, but a menu this
 * capture opened is still closed.
 */
async function restoreLanguage(
  doc: Document,
  base: readonly string[],
  timing: { timeoutMs: number; settleMs: number },
  lang: LanguageState,
  startV: string | null,
): Promise<void> {
  const menu = menuOf(doc);
  if (menu === null) return;
  const saved = lang.saved;
  if (currentVideo(doc) === startV && saved !== undefined && selectedLabel(menu) !== saved) {
    openMenu(menu, lang);
    const original = menuItems(menu).find((item) => rawLabel(item) === saved);
    if (original !== undefined) {
      const preClick = lang.preClick ?? base;
      original.click();
      await waitForTexts(doc, (t) => sameTexts(t, preClick) || sameTexts(t, base), timing);
    }
  }
  const after = menuOf(doc);
  // Re-checked: the video may have changed while the original entry's text loaded.
  if (after !== null) settleMenu(after, lang, currentVideo(doc) === startV);
}

async function readInLanguage(
  doc: Document,
  base: string[],
  opts: ReadYoutubeOptions,
  lang: LanguageState,
): Promise<YoutubeRead> {
  const wanted = opts.wanted ?? [];
  if (!opts.interactive || wanted.length === 0 || base.length === 0) {
    return { pieces: base, defaultPieces: base };
  }
  try {
    return await switchLanguage(doc, base, { ...opts, wanted }, lang);
  } catch {
    return { pieces: base, defaultPieces: base };
  }
}

function currentVideo(doc: Document): string | null {
  return videoIdOf(doc.location?.href ?? "");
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
  const page: PageState = { wasOpen: false, clicked: false, expanded: false };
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
    restore(doc, page.clicked && !page.wasOpen, page.expanded);
  }
}
