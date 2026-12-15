// src/capture/dom-read.ts
// Every DOM read the capture chain makes on a page element, through the
// prototype rather than the instance. The page's DOM is not ours to trust: on a
// <form>, a control named `id`, `parentElement`, `shadowRoot`, `childNodes` or
// `innerText` replaces that property ([LegacyOverrideBuiltIns]), so
// `form.parentElement` can be an <input> and a walk up from it loops forever.
//
// Nothing is looked up at module scope: this file is imported by modules whose
// pure parts are tested under node, where there is no DOM, and a browser (or a
// test) may add `innerText` / `checkVisibility` after the module loads.
//
import { OWN_HOST_IDS } from "../shared/panel-host.ts";

// Open shadow roots only. A closed root is never looked up — see
// docs/architecture.md § Hard pages.

/** The prototype's getter for `name`, called on `target`; `undefined` when there is none. */
function viaGetter(proto: object, name: string, target: object): unknown {
  const get = Object.getOwnPropertyDescriptor(proto, name)?.get;
  return get === undefined ? undefined : get.call(target);
}

/** The element's open shadow root, or `null` (none, or a closed one). */
export function openShadowRoot(el: Element): ShadowRoot | null {
  const root = viaGetter(Element.prototype, "shadowRoot", el);
  return root instanceof ShadowRoot ? root : null;
}

/** The node's DOM children, copied out of the live list. */
export function childNodesOf(node: Node): readonly Node[] {
  const list = viaGetter(Node.prototype, "childNodes", node);
  return list instanceof NodeList ? Array.from(list) : [];
}

export function parentNodeOf(node: Node): Node | null {
  const parent = viaGetter(Node.prototype, "parentNode", node);
  return parent instanceof Node ? parent : null;
}

/** The parent in the rendered tree: the DOM parent, or a shadow root's host; `null` past an element. */
export function composedParent(el: Element): Element | null {
  const parent = parentNodeOf(el);
  const up = parent instanceof ShadowRoot ? parent.host : parent;
  return up instanceof Element ? up : null;
}

export function attr(el: Element, name: string): string | null {
  return Element.prototype.getAttribute.call(el, name);
}

export function localNameOf(el: Element): string {
  const name = viaGetter(Element.prototype, "localName", el);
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
  return view instanceof Window ? view : null;
}

export function documentElementOf(doc: Document): Element | null {
  const el = viaGetter(Document.prototype, "documentElement", doc);
  return el instanceof Element ? el : null;
}

export function bodyOf(doc: Document): HTMLElement | null {
  const body = viaGetter(Document.prototype, "body", doc);
  return body instanceof HTMLElement ? body : null;
}

/** The element's box, through the prototype: a `<form>` control can replace the method. */
export function boxOf(el: Element): DOMRect {
  return Element.prototype.getBoundingClientRect.call(el);
}

/** The element's computed style, or `null` with no window. */
export function styleOf(el: Element, doc: Document): CSSStyleDeclaration | null {
  return defaultViewOf(doc)?.getComputedStyle(el) ?? null;
}

/** A `<slot>` inside a shadow root; one in the light DOM is an ordinary element. */
export function isSlot(el: Element): el is HTMLSlotElement {
  return el instanceof HTMLSlotElement && Node.prototype.getRootNode.call(el) instanceof ShadowRoot;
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

/**
 * The node's children in rendered (flat-tree) order: a host's open root's
 * children (its light children render only where a slot places them), a slot's
 * placed nodes, else its DOM children.
 */
export function composedChildrenOf(node: Node): readonly Node[] {
  if (node instanceof Element) {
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
export function isRendered(doc: Document, el: Element): boolean {
  const visible = checkVisible(el);
  if (visible !== undefined) {
    return visible;
  }
  const view = defaultViewOf(doc);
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
