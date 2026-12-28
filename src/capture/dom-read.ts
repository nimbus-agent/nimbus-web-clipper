// src/capture/dom-read.ts
// Every DOM read the capture chain makes on a page element, through the
// prototype rather than the instance. The page's DOM is not ours to trust: on a
// <form>, a control named `id`, `parentElement`, `shadowRoot`, `childNodes` or
// `innerText` replaces that property ([LegacyOverrideBuiltIns]), so
// `form.parentElement` can be an <input> and a walk up from it loops forever.
//
// Nothing is looked up at module scope: this file is imported by modules whose
// pure parts are tested under node, where there is no DOM, and a browser (or a
// test) may add `innerText` / `checkVisibility` after the module loads. The five
// getters every node of a walk reads (`nodeType`, `childNodes`, `parentNode`,
// `namespaceURI`, `localName`) are looked up once, on first use (`hot()`); every
// other read looks its getter up each time.
//
import { OWN_HOST_IDS } from "../shared/panel-host.ts";

// Open shadow roots only. A closed root is never looked up — see
// docs/architecture/hard-pages.md § Hard pages.

/** The prototype's getter for `name`, called on `target`; `undefined` when there is none. */
function viaGetter(proto: object, name: string, target: object): unknown {
  const get = Object.getOwnPropertyDescriptor(proto, name)?.get;
  return get === undefined ? undefined : get.call(target);
}

type Getter = (this: unknown) => unknown;

/** The per-node getters, looked up lazily: never at module scope, where there may be no DOM. */
interface HotGetters {
  readonly nodeType: Getter | undefined;
  readonly childNodes: Getter | undefined;
  readonly parentNode: Getter | undefined;
  readonly namespaceURI: Getter | undefined;
  readonly localName: Getter | undefined;
}

let hotGetters: HotGetters | undefined;

function getterOf(proto: object, name: string): Getter | undefined {
  return Object.getOwnPropertyDescriptor(proto, name)?.get;
}

function hot(): HotGetters {
  hotGetters ??= {
    nodeType: getterOf(Node.prototype, "nodeType"),
    childNodes: getterOf(Node.prototype, "childNodes"),
    parentNode: getterOf(Node.prototype, "parentNode"),
    namespaceURI: getterOf(Element.prototype, "namespaceURI"),
    localName: getterOf(Element.prototype, "localName"),
  };
  return hotGetters;
}

/** A cached getter called on `target`; `undefined` when there is none. */
function viaHot(get: Getter | undefined, target: object): unknown {
  return get === undefined ? undefined : get.call(target);
}

const HTML_NS = "http://www.w3.org/1999/xhtml";

/** `nodeType` through the `Node.prototype` getter; `undefined` for anything that is not a node. */
function nodeTypeOf(v: unknown): number | undefined {
  if (typeof v !== "object" || v === null) {
    return undefined;
  }
  try {
    const type = viaHot(hot().nodeType, v);
    return typeof type === "number" ? type : undefined;
  } catch {
    return undefined;
  }
}

// Realm-independent node tests. A node of a same-origin frame is another
// realm's: `instanceof Element` is false for it, so every test reads `nodeType`
// (and `namespaceURI` / `localName`) through the prototype getters instead. Every
// predicate takes `unknown` and starts with `isNode`, because `viaGetter` returns
// `unknown`.

/** A non-null object on which the `Node.prototype` `nodeType` getter does not throw. */
export function isNode(v: unknown): v is Node {
  return nodeTypeOf(v) !== undefined;
}

export function isDocumentNode(v: unknown): v is Document {
  return nodeTypeOf(v) === 9;
}

export function isElementNode(node: unknown): node is Element {
  return nodeTypeOf(node) === 1;
}

export function isTextNode(node: unknown): node is Text {
  return nodeTypeOf(node) === 3;
}

/** A shadow root, not a plain fragment: the `ShadowRoot.prototype` `host` getter throws on the latter. */
export function isShadowRootNode(node: unknown): node is ShadowRoot {
  if (nodeTypeOf(node) !== 11 || typeof node !== "object" || node === null) {
    return false;
  }
  try {
    return isElementNode(viaGetter(ShadowRoot.prototype, "host", node));
  } catch {
    return false;
  }
}

/** A shadow root's host element, through the `ShadowRoot.prototype` getter. */
export function hostOf(root: ShadowRoot): Element | null {
  const host = viaGetter(ShadowRoot.prototype, "host", root);
  return isElementNode(host) ? host : null;
}

/** An element in the HTML namespace (an SVG `<a>` is not one). */
export function isHTMLElement(node: unknown): node is HTMLElement {
  return isElementNode(node) && viaHot(hot().namespaceURI, node) === HTML_NS;
}

/** The element's open shadow root, or `null` (none, or a closed one). */
export function openShadowRoot(el: Element): ShadowRoot | null {
  const root = viaGetter(Element.prototype, "shadowRoot", el);
  return isShadowRootNode(root) ? root : null;
}

/** A list of nodes of any realm: an object with a numeric `length`. */
function isNodeList(v: unknown): v is ArrayLike<Node> {
  return typeof v === "object" && v !== null && typeof Reflect.get(v, "length") === "number";
}

/** The node's DOM children, copied out of the live list. */
export function childNodesOf(node: Node): readonly Node[] {
  const list = viaHot(hot().childNodes, node);
  return isNodeList(list) ? Array.from(list) : [];
}

export function parentNodeOf(node: Node): Node | null {
  const parent = viaHot(hot().parentNode, node);
  return isNode(parent) ? parent : null;
}

/** The document the node belongs to; `null` for a document itself. */
export function ownerDocumentOf(node: Node): Document | null {
  const doc = viaGetter(Node.prototype, "ownerDocument", node);
  return isDocumentNode(doc) ? doc : null;
}

/** The element's own window (a frame's element: the frame's), or `null`. */
export function windowOf(el: Element): Window | null {
  const doc = ownerDocumentOf(el);
  return doc === null ? null : defaultViewOf(doc);
}

/**
 * The parent in the rendered tree: the DOM parent, a shadow root's host, or —
 * for a frame document's root element — the frame element it is shown in.
 * `null` past the top document's root, and for a detached element or one in a
 * plain fragment.
 */
export function composedParent(el: Element): Element | null {
  const parent = parentNodeOf(el);
  if (isShadowRootNode(parent)) {
    return hostOf(parent);
  }
  if (isElementNode(parent)) {
    return parent;
  }
  if (isDocumentNode(parent)) {
    return frameElementOf(parent);
  }
  return null;
}

/**
 * The frame element a document is shown in, `defaultView.frameElement`; `null`
 * for the top document and across origins. A Window attribute lives on the
 * window object itself ([Global]), so its own descriptor's getter is read first,
 * `Window.prototype`'s only as a fallback.
 */
export function frameElementOf(doc: Document): Element | null {
  const win = defaultViewOf(doc);
  if (win === null) {
    return null;
  }
  try {
    const get =
      Object.getOwnPropertyDescriptor(win, "frameElement")?.get ??
      Object.getOwnPropertyDescriptor(Window.prototype, "frameElement")?.get;
    const el = get?.call(win);
    return isElementNode(el) ? el : null;
  } catch {
    return null;
  }
}

/**
 * The window's `origin`, read like `frameElement` (own descriptor's getter, then
 * `Window.prototype`'s); `null` when the getter is missing, throws, or does not
 * return a string. An opaque origin reads as the string `"null"`.
 */
export function originOf(win: Window): string | null {
  try {
    const get =
      Object.getOwnPropertyDescriptor(win, "origin")?.get ??
      Object.getOwnPropertyDescriptor(Window.prototype, "origin")?.get;
    const origin = get?.call(win);
    return typeof origin === "string" ? origin : null;
  } catch {
    return null;
  }
}

/**
 * A frame element's document through the `HTMLIFrameElement.prototype` /
 * `HTMLFrameElement.prototype` getter matching its local name; `null` for any
 * other element, a cross-origin or unloaded frame, or a getter that throws.
 */
export function contentDocumentOf(el: Element): Document | null {
  const name = localNameOf(el);
  let proto: object;
  if (name === "iframe") {
    proto = HTMLIFrameElement.prototype;
  } else if (name === "frame") {
    // Framesets are still served, so `<frame>` is read too: looked up by name.
    proto = (Reflect.get(globalThis, "HTMLFrameElement") as { readonly prototype: object })
      .prototype;
  } else {
    return null;
  }
  try {
    const doc = viaGetter(proto, "contentDocument", el);
    return isDocumentNode(doc) ? doc : null;
  } catch {
    return null;
  }
}

export function attr(el: Element, name: string): string | null {
  return Element.prototype.getAttribute.call(el, name);
}

export function localNameOf(el: Element): string {
  const name = viaHot(hot().localName, el);
  return typeof name === "string" ? name : "";
}

export function matchesSelector(el: Element, selector: string): boolean {
  return Element.prototype.matches.call(el, selector);
}

/**
 * One of the extension's own UI hosts (panel, toast, cue, palette): an `id` in
 * `OWN_HOST_IDS`, exactly. A page's own element whose id merely starts `nimbus-`
 * is the page's.
 */
export function isOwnHost(el: Element): boolean {
  const id = attr(el, "id");
  return id !== null && OWN_HOST_IDS.has(id);
}

/** The document's window; `null` with none. On a `Document`, `<img name="defaultView">` replaces the property. */
export function defaultViewOf(doc: Document): Window | null {
  const view = viaGetter(Document.prototype, "defaultView", doc);
  // Duck-typed, not `instanceof Window`: a frame's window is another realm's and fails it.
  const isWindow =
    typeof view === "object" &&
    view !== null &&
    typeof Reflect.get(view, "getComputedStyle") === "function";
  return isWindow ? (view as Window) : null;
}

export function documentElementOf(doc: Document): Element | null {
  const el = viaGetter(Document.prototype, "documentElement", doc);
  return isElementNode(el) ? el : null;
}

export function bodyOf(doc: Document): HTMLElement | null {
  const body = viaGetter(Document.prototype, "body", doc);
  return isHTMLElement(body) ? body : null;
}

/** The element's box, through the prototype: a `<form>` control can replace the method. */
export function boxOf(el: Element): DOMRect {
  return Element.prototype.getBoundingClientRect.call(el);
}

/** The element's computed style, from its own window, or `null` with none. */
export function styleOf(el: Element): CSSStyleDeclaration | null {
  return windowOf(el)?.getComputedStyle(el) ?? null;
}

/** A `<slot>` inside a shadow root; one in the light DOM is an ordinary element. */
export function isSlot(el: Element): el is HTMLSlotElement {
  return (
    isHTMLElement(el) &&
    localNameOf(el) === "slot" &&
    isShadowRootNode(Node.prototype.getRootNode.call(el))
  );
}

/**
 * What a slot places, one level at a time: its assigned nodes, else its own
 * children (the fallback content). Never `flatten: true`, which would replace a
 * nested slot by what it places and lose that slot's own style (a nested
 * `display: none` slot must still hide its text); the composed walk visits a
 * nested slot as a slot instead.
 */
export function assignedNodesOf(slot: HTMLSlotElement): readonly Node[] {
  const assigned = HTMLSlotElement.prototype.assignedNodes.call(slot);
  return assigned.length > 0 ? assigned : childNodesOf(slot);
}

/** `innerText` through the prototype getter; `undefined` when the browser has none (jsdom). */
export function innerTextOf(el: HTMLElement): unknown {
  return viaGetter(HTMLElement.prototype, "innerText", el);
}

export function textContentOf(node: Node): string {
  const text = viaGetter(Node.prototype, "textContent", node);
  return typeof text === "string" ? text : "";
}

/**
 * `checkVisibility({ visibilityProperty: true })` through the prototype;
 * `undefined` when the browser has no such method.
 */
export function checkVisible(el: Element): boolean | undefined {
  const check: unknown = Reflect.get(Element.prototype, "checkVisibility");
  if (typeof check !== "function") {
    return undefined;
  }
  return check.call(el, { visibilityProperty: true }) === true;
}

/**
 * A hidden element has no layout box, so innerText degrades to textContent.
 * `checkVisibility({ visibilityProperty: true })` when the browser has it; else
 * the element and each composed ancestor (across a shadow root to its host) up
 * to <html> must be neither `display: none` nor `visibility: hidden`. Every read
 * goes through the prototype: a page's <form> can replace
 * `parentElement` with one of its controls.
 */
export function isRendered(el: Element): boolean {
  const visible = checkVisible(el);
  if (visible !== undefined) {
    return visible;
  }
  for (let node: Element | null = el; node !== null; node = composedParent(node)) {
    // Each ancestor is styled by its own window: past an <iframe> that is the parent's.
    const style = styleOf(node);
    if (style !== null && (style.display === "none" || style.visibility === "hidden")) {
      return false;
    }
  }
  return true;
}
