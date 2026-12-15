// src/capture/full-page.ts
import { MAX_FULL_PAGE_CHARS } from "../shared/types.ts";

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

/** A hidden body or <html> has no layout box, so innerText degrades to textContent. */
function isRendered(doc: Document, body: HTMLElement): boolean {
  if (typeof body.checkVisibility === "function" && !body.checkVisibility()) {
    return false;
  }
  const view = doc.defaultView;
  return (
    view?.getComputedStyle(body).display !== "none" &&
    view?.getComputedStyle(doc.documentElement).display !== "none"
  );
}

/**
 * The page's visible text, normalised and capped. `""` when there is no body
 * (XML, SVG, frameset) or the body is not rendered — the HTML standard makes
 * `innerText` return `textContent` there, scripts and styles included, which is
 * not "visible text" and must not leak.
 */
export function readFullPageText(doc: Document): string {
  const body = doc.body as HTMLElement | null;
  if (body === null) {
    return "";
  }
  if (!isRendered(doc, body)) {
    return "";
  }
  // biome-ignore lint/performance/useDomNodeTextContent: innerText is the point — it is layout-aware (skips hidden nodes, scripts, styles; keeps block line breaks), which textContent is not.
  return normaliseFullPageText(body.innerText);
}
