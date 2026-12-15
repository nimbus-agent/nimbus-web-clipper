// src/capture/full-page.ts
import { MAX_FULL_PAGE_CHARS } from "../shared/types.ts";
import { checkVisible, composedParent, innerTextOf } from "./dom-read.ts";

/**
 * `innerText` made ready to send: C0 control characters (bar tab, newline and
 * carriage return) and DEL stripped, lone surrogates replaced by U+FFFD (one
 * unit each, so the cap is unchanged), line endings unified, runs of spaces/tabs
 * collapsed, spaces/tabs around a newline dropped, three or more newlines cut
 * to two, trimmed — in that order — then capped, with a trailing `…` when cut.
 */
export function normaliseFullPageText(raw: string): string {
  const text = cleanText(raw)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return capFullPageText(text);
}

/**
 * C0 control characters (bar tab, newline and carriage return) and DEL stripped,
 * lone surrogates replaced by U+FFFD (one unit each, so the cap is unchanged).
 */
export function cleanText(raw: string): string {
  return (
    raw
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point: they are not visible text, and each C0 one would cost a 6-byte `\u00XX` escape in the JSON body.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      // With the `u` flag \p{Cs} matches only an UNPAIRED surrogate (a pair is one
      // code point): each would cost a 6-byte `\uXXXX` escape in the JSON body.
      .replace(/\p{Cs}/gu, "\uFFFD")
  );
}

/** The text cut at `MAX_FULL_PAGE_CHARS` with a trailing `…` when it was cut. */
export function capFullPageText(text: string): string {
  return text.length > MAX_FULL_PAGE_CHARS ? `${cutAtCap(text)}…` : text;
}

/**
 * The first `MAX_FULL_PAGE_CHARS` UTF-16 units — one more when the cut would split
 * a surrogate pair, which is kept whole. Never fewer: with the `…` a capped body
 * is always LONGER than the cap, and an uncapped one never is, so the preview can
 * tell them apart by length alone.
 */
function cutAtCap(text: string): string {
  const last = text.charCodeAt(MAX_FULL_PAGE_CHARS - 1);
  const splitsPair = last >= 0xd800 && last <= 0xdbff;
  return text.slice(0, splitsPair ? MAX_FULL_PAGE_CHARS + 1 : MAX_FULL_PAGE_CHARS);
}

/** Fewer visible characters than this, whitespace collapsed, is "thin". */
export const THIN_CHARS = 200;

/** True when the text, runs of whitespace collapsed to one space and trimmed, is under `THIN_CHARS`. */
export function isThin(text: string): boolean {
  return text.replace(/\s+/g, " ").trim().length < THIN_CHARS;
}

/**
 * A hidden element has no layout box, so innerText degrades to textContent.
 * `checkVisibility({ visibilityProperty: true })` when the browser has it; else
 * the element and each composed ancestor (across a shadow root to its host) up
 * to <html> must be neither `display: none` nor `visibility: hidden`. Every read
 * goes through the prototype (`dom-read.ts`): a page's <form> can replace
 * `parentElement` with one of its controls.
 */
export function isRendered(doc: Document, el: Element): boolean {
  const visible = checkVisible(el);
  if (visible !== undefined) {
    return visible;
  }
  const view = doc.defaultView;
  if (view === null) {
    return true;
  }
  for (let node: Element | null = el; node !== null; node = composedParent(node)) {
    const style = view.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
  }
  return true;
}

/**
 * An element's visible text, normalised and capped. `""` when it is not rendered
 * or `innerText` is not a string (jsdom has none) — the HTML standard makes
 * `innerText` return `textContent` for an unrendered element, scripts and styles
 * included, which is not "visible text" and must not leak.
 */
export function readVisibleText(el: HTMLElement, doc: Document): string {
  if (!isRendered(doc, el)) {
    return "";
  }
  const raw = innerTextOf(el);
  return typeof raw === "string" ? normaliseFullPageText(raw) : "";
}

/** The page's visible text. `""` when there is no body (XML, SVG, frameset). */
export function readFullPageText(doc: Document): string {
  const body = doc.body as HTMLElement | null;
  return body === null ? "" : readVisibleText(body, doc);
}
