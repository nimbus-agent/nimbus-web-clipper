// src/capture/composed-tree.ts
// The page's composed (rendered) tree: open shadow roots, slots, and same-origin
// frames. A readable frame's composed child is its frame document's body, so
// every composed walk reads a frame's text where the frame sits. Cross-origin
// frames are never reached: their `contentDocument` is `null` in Chromium, and
// where an extension's principal can reach one anyway (Firefox, on a host it
// holds permission for) the origin check refuses it; see docs/architecture/hard-pages.md
// § Hard pages.
import {
  assignedNodesOf,
  bodyOf,
  boxOf,
  childNodesOf,
  contentDocumentOf,
  defaultViewOf,
  documentElementOf,
  frameElementOf,
  isElementNode,
  isHTMLElement,
  isRendered,
  isSlot,
  localNameOf,
  openShadowRoot,
  originOf,
  ownerDocumentOf,
  windowOf,
} from "./dom-read.ts";

/** At most this many frame documents are entered per walk, in composed order. */
export const MAX_FRAMES = 20;

/**
 * The frame documents a walk has entered. A text read's joint and text passes
 * share one; the landmark walk and the settle wait each have their own.
 */
export interface FrameBudget {
  readonly entered: Set<Document>;
}

export function newFrameBudget(): FrameBudget {
  return { entered: new Set() };
}

/** An `<iframe>` or a `<frame>` in the HTML namespace. */
export function isFrameElement(el: Element): boolean {
  if (!isHTMLElement(el)) {
    return false;
  }
  const name = localNameOf(el);
  return name === "iframe" || name === "frame";
}

/** Whether `doc` is the element's own document or one it is (transitively) framed in. */
function isOwnOrAncestorDocument(el: Element, doc: Document): boolean {
  const seen = new Set<Document>();
  for (let at = ownerDocumentOf(el); at !== null && !seen.has(at); ) {
    if (at === doc) {
      return true;
    }
    seen.add(at);
    const frame = frameElementOf(at);
    at = frame === null ? null : ownerDocumentOf(frame);
  }
  return false;
}

/**
 * The frame's document has the same origin as the frame element's own window,
 * and that origin is not opaque (`"null"`: a sandboxed frame). about:blank and
 * srcdoc frames inherit their parent's origin and pass. Any unreadable origin
 * fails closed.
 */
function isSameOrigin(el: Element, doc: Document): boolean {
  const outer = windowOf(el);
  const inner = defaultViewOf(doc);
  if (outer === null || inner === null) {
    return false;
  }
  const origin = originOf(inner);
  return origin !== null && origin !== "null" && origin === originOf(outer);
}

/** A frame element, rendered, with a box, showing a same-origin HTML document with a body: that body. */
function readableContent(el: Element): { doc: Document; body: HTMLElement } | null {
  if (!isFrameElement(el) || !isRendered(el)) {
    return null;
  }
  const box = boxOf(el);
  if (box.width === 0 || box.height === 0) {
    return null;
  }
  const doc = contentDocumentOf(el);
  if (doc === null || isOwnOrAncestorDocument(el, doc) || !isSameOrigin(el, doc)) {
    return null;
  }
  if (!isHTMLElement(documentElementOf(doc))) {
    return null;
  }
  const body = bodyOf(doc);
  return body === null ? null : { doc, body };
}

/**
 * The frame content (its document's `<body>` or `<frameset>`) of a readable
 * frame, else `null`. A document already in the budget is returned again, so
 * passes sharing one budget see the same frames; a new one is entered only
 * while fewer than `MAX_FRAMES` are. A skipped frame never spends budget.
 */
export function frameContentOf(el: Element, budget: FrameBudget): Element | null {
  const content = readableContent(el);
  if (content === null) {
    return null;
  }
  if (budget.entered.has(content.doc)) {
    return content.body;
  }
  if (budget.entered.size >= MAX_FRAMES) {
    return null;
  }
  budget.entered.add(content.doc);
  return content.body;
}

/**
 * The node's children in rendered (flat-tree) order: a readable frame's frame
 * content, a host's open root's children (its light children render only where
 * a slot places them), a slot's placed nodes, else its DOM children.
 */
export function composedChildrenOf(
  node: Node,
  budget: FrameBudget = newFrameBudget(),
): readonly Node[] {
  if (isElementNode(node)) {
    const content = frameContentOf(node, budget);
    if (content !== null) {
      return [content];
    }
    const root = openShadowRoot(node);
    if (root !== null) {
      return childNodesOf(root);
    }
    if (isSlot(node)) {
      return assignedNodesOf(node);
    }
  }
  return childNodesOf(node);
}
