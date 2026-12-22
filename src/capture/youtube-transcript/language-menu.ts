/** Reading a transcript in another language through the panel's menu, and putting the language back. */

import { labelMatches, languageNames, normaliseLabel, pickBestEntry } from "../youtube-language.ts";
import { sameTexts, type TranscriptMemory } from "./memory.ts";
import { clickable, findPanel, rendered, segments, texts, YT_SELECTORS } from "./panel.ts";
import { waitForTexts } from "./wait.ts";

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

/** What phase 2 did to the language menu, for the restore. */
export interface LanguageState {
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
export async function restoreLanguage(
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

export async function readInLanguage(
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

export function currentVideo(doc: Document): string | null {
  return videoIdOf(doc.location?.href ?? "");
}
