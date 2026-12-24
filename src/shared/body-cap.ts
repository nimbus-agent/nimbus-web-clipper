/** The one cap on a clip's body, and the cleaning that makes the cap a bound in bytes. */

import { MAX_FULL_PAGE_CHARS } from "./types/capture.ts";

/**
 * The text cut at `MAX_FULL_PAGE_CHARS` with a trailing `…` when it was cut.
 * Cutting what was already cut changes nothing, so a body may pass through here
 * twice (in the page, then when the request is built).
 */
export function capBodyText(text: string): string {
  return text.length > MAX_FULL_PAGE_CHARS ? `${cutAtCap(text)}…` : text;
}

/**
 * The first `MAX_FULL_PAGE_CHARS` UTF-16 units — one more when the cut would split
 * a surrogate pair, which is kept whole. Never fewer: with the `…` a capped body
 * is always LONGER than the cap, and an uncapped one never is, so the preview can
 * tell them apart by length alone.
 */
function cutAtCap(text: string): string {
  const last = text.codePointAt(MAX_FULL_PAGE_CHARS - 1);
  const splitsPair = last !== undefined && (last > 0xffff || (last >= 0xd800 && last <= 0xdbff));
  return text.slice(0, splitsPair ? MAX_FULL_PAGE_CHARS + 1 : MAX_FULL_PAGE_CHARS);
}

/**
 * C0 control characters (bar tab, newline and carriage return) and DEL stripped,
 * lone surrogates replaced by U+FFFD (one unit each, so the cap is unchanged).
 * With them gone, a capped body is a bound in bytes too: at most three UTF-8
 * bytes a unit, and no unit that costs a six-byte JSON escape.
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

/** Whether `body` is a capped one: longer than the cap and ending in the `…` the cut adds. */
export function isCappedBody(body: string): boolean {
  return body.length > MAX_FULL_PAGE_CHARS && body.endsWith("…");
}
