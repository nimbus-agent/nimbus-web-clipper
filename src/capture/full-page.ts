// src/capture/full-page.ts

/**
 * The most a full-page capture may carry. 200,000 characters is at most 800 KB
 * even at four UTF-8 bytes each, so the request stays under the gateway's 1 MiB
 * limit with room for metadata — and far beyond what the store keeps.
 */
export const MAX_FULL_PAGE_CHARS = 200_000;

/**
 * `innerText` made ready to send: line endings unified, runs of spaces/tabs
 * collapsed, spaces/tabs around a newline dropped, three or more newlines cut
 * to two, trimmed — in that order — then capped, with a trailing `…` when cut.
 */
export function normaliseFullPageText(raw: string): string {
  const text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > MAX_FULL_PAGE_CHARS ? `${cutAtCap(text)}…` : text;
}

/** The first `MAX_FULL_PAGE_CHARS` UTF-16 units, never ending on half a surrogate pair. */
function cutAtCap(text: string): string {
  const last = text.charCodeAt(MAX_FULL_PAGE_CHARS - 1);
  const splitsPair = last >= 0xd800 && last <= 0xdbff;
  return text.slice(0, splitsPair ? MAX_FULL_PAGE_CHARS - 1 : MAX_FULL_PAGE_CHARS);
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
