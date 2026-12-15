// src/capture/composed-text.ts
// A page's visible text as it is RENDERED: open shadow roots included, light
// children placed where their slots put them, and nothing a slot does not
// render. `innerText` follows DOM children, so below a shadow host it misses the
// shadow content and reads unassigned light children; this reads those parts
// piece by piece and leaves every other subtree to `innerText`. See
// docs/architecture.md § Hard pages.
import {
  composedChildrenOf,
  innerTextOf,
  isOwnHost,
  isRendered,
  isSlot,
  localNameOf,
  openShadowRoot,
  textContentOf,
} from "./dom-read.ts";

/** Never visible text, whatever they hold. */
const SKIPPED = new Set(["script", "style", "template", "noscript"]);

/** Displays that do not start a line: their piece is joined as is. */
const INLINE_LEVEL = new Set([
  "inline",
  "inline-block",
  "inline-flex",
  "inline-grid",
  "inline-table",
  "contents",
  "ruby",
]);

/** `white-space` values that keep a text node's newlines and runs of spaces. */
const PRE_LIKE = new Set(["pre", "pre-wrap", "pre-line", "break-spaces"]);

function isSkipped(el: Element): boolean {
  return SKIPPED.has(localNameOf(el));
}

/**
 * The joints under (and including) `start`: a shadow host, a slot, an own host,
 * or an element with a joint among its composed children — where `innerText`
 * stops being the rendered text. Found in one bottom-up pass (pre-order, then
 * read backwards, so every element's composed children are decided before it);
 * an own host is a joint and is not descended, nor is a skipped element.
 */
export function findJoints(start: Element): ReadonlySet<Element> {
  const order: Element[] = [];
  const children: (readonly Element[])[] = [];
  const stack: Element[] = [start];
  for (let el = stack.pop(); el !== undefined; el = stack.pop()) {
    const kids =
      isOwnHost(el) || isSkipped(el)
        ? []
        : composedChildrenOf(el).filter((n): n is Element => n instanceof Element);
    order.push(el);
    children.push(kids);
    for (let i = kids.length - 1; i >= 0; i--) {
      const kid = kids[i];
      if (kid !== undefined) stack.push(kid);
    }
  }
  const joints = new Set<Element>();
  for (let i = order.length - 1; i >= 0; i--) {
    const el = order[i];
    if (el === undefined) continue;
    const isJoint =
      isOwnHost(el) ||
      openShadowRoot(el) !== null ||
      isSlot(el) ||
      (children[i] ?? []).some((kid) => joints.has(kid));
    if (isJoint) joints.add(el);
  }
  return joints;
}

/** The element's computed style, or `null` with no `defaultView`. */
function styleOf(el: Element, doc: Document): CSSStyleDeclaration | null {
  return doc.defaultView?.getComputedStyle(el) ?? null;
}

/** A text node's data, each run of ASCII whitespace one space unless its joint keeps it. */
function textPiece(text: Text, keepSpace: boolean): string {
  return keepSpace ? text.data : text.data.replace(/[\t\n\f\r ]+/g, " ");
}

/** The text an element contributes, before its own separators. */
function bareText(el: Element, joints: ReadonlySet<Element>, doc: Document): string {
  if (isOwnHost(el) || isSkipped(el)) {
    return "";
  }
  if (joints.has(el)) {
    const style = styleOf(el, doc);
    if (style?.display === "none") {
      return "";
    }
    const keepSpace = style !== null && PRE_LIKE.has(style.whiteSpace);
    let out = "";
    for (const child of composedChildrenOf(el)) {
      if (child instanceof Element) {
        out += piece(child, joints, doc);
      } else if (child instanceof Text) {
        out += textPiece(child, keepSpace);
      }
    }
    return out;
  }
  if (!isRendered(doc, el)) {
    return "";
  }
  if (el instanceof HTMLElement) {
    const text = innerTextOf(el);
    return typeof text === "string" ? text : "";
  }
  return textContentOf(el).replace(/\s+/g, " ");
}

/** An element's piece: its text, set off by a newline before and after unless inline-level. */
function piece(el: Element, joints: ReadonlySet<Element>, doc: Document): string {
  const text = bareText(el, joints, doc);
  if (text === "") {
    return "";
  }
  const display = styleOf(el, doc)?.display;
  return display !== undefined && INLINE_LEVEL.has(display) ? text : `\n${text}\n`;
}

/**
 * The rendered text under `start`, a joint, assembled piece by piece: raw, not
 * yet normalised or capped. The caller decides whether `start` is rendered.
 */
export function composedRawText(
  start: Element,
  joints: ReadonlySet<Element>,
  doc: Document,
): string {
  return piece(start, joints, doc);
}
