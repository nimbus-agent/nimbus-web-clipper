// src/capture/full-page.ts
import { capBodyText, cleanText } from "../shared/body-cap.ts";
import { composedRawText, findJoints } from "./composed-text.ts";
import { newFrameBudget } from "./composed-tree.ts";
import {
  bodyOf,
  composedParent,
  innerTextOf,
  isOwnHost,
  isRendered,
  isSlot,
  styleOf,
} from "./dom-read.ts";

export { isRendered } from "./dom-read.ts";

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

/** The text cut at `MAX_FULL_PAGE_CHARS` with a trailing `…` when it was cut. */
export function capFullPageText(text: string): string {
  return capBodyText(text);
}

/** Fewer visible characters than this, whitespace collapsed, is "thin". */
export const THIN_CHARS = 200;

/** True when the text, runs of whitespace collapsed to one space and trimmed, is under `THIN_CHARS`. */
export function isThin(text: string): boolean {
  return text.replace(/\s+/g, " ").trim().length < THIN_CHARS;
}

/** Whether the element or a composed ancestor has computed `display: none`. */
function displayNone(el: Element): boolean {
  for (let node: Element | null = el; node !== null; node = composedParent(node)) {
    // Each ancestor is styled by its own window (past an <iframe>: the parent's).
    if (styleOf(node)?.display === "none") {
      return true;
    }
  }
  return false;
}

/**
 * Whether a joint is rendered. A slot or a `display: contents` element has no
 * box, so `checkVisibility()` is `false` while what it places renders: only
 * `display: none` on it or a composed ancestor hides it. Any other joint has a
 * box, and `isRendered` is the answer.
 */
function jointRendered(el: Element): boolean {
  const boxless = isSlot(el) || styleOf(el)?.display === "contents";
  return boxless ? !displayNone(el) : isRendered(el);
}

/**
 * An element's visible text, normalised and capped. `""` for one of the
 * extension's own hosts, and when it is not rendered or `innerText` is not a
 * string (jsdom has none) — the HTML standard makes `innerText` return
 * `textContent` for an unrendered element, scripts and styles included, which is
 * not "visible text" and must not leak.
 *
 * With no joint at the element (no shadow host, slot, own host or readable
 * same-origin frame in or under it: every page without web components or
 * frames) that is its `innerText`, as it always was. Otherwise the rendered
 * text is assembled through the open shadow roots and frames
 * (`composed-text.ts`), both passes sharing one frame budget.
 */
export function readVisibleText(el: HTMLElement): string {
  if (isOwnHost(el)) {
    return "";
  }
  const budget = newFrameBudget();
  const joints = findJoints(el, budget);
  if (joints.has(el)) {
    return jointRendered(el) ? normaliseFullPageText(composedRawText(el, joints, budget)) : "";
  }
  if (!isRendered(el)) {
    return "";
  }
  const raw = innerTextOf(el);
  return typeof raw === "string" ? normaliseFullPageText(raw) : "";
}

/**
 * The page's visible text. `""` when there is no body (XML, SVG). A frameset
 * page's body is its `<frameset>`: its readable frames' text, `""` with none.
 */
export function readFullPageText(doc: Document): string {
  const body = bodyOf(doc);
  return body === null ? "" : readVisibleText(body);
}
