// src/capture/settle.ts
// Lets a still-rendering page finish before a thin first read is judged: resolves
// once the body has been quiet for `quietMs`, or `maxMs` after the start. Watches
// with a MutationObserver; the extension's own UI hosts (`OWN_HOST_IDS`) never
// count as page change.

import {
  composedChildrenOf,
  type FrameBudget,
  frameContentOf,
  newFrameBudget,
} from "./composed-tree.ts";
import {
  bodyOf,
  composedParent,
  hostOf,
  isElementNode,
  isOwnHost,
  isShadowRootNode,
  openShadowRoot,
  parentNodeOf,
} from "./dom-read.ts";

export const SETTLE_QUIET_MS = 500;
export const SETTLE_MAX_MS = 3000;

export interface SettleOptions {
  quietMs: number;
  maxMs: number;
}

const WATCH: MutationObserverInit = { childList: true, subtree: true, characterData: true };

/** The element a node sits in: itself, a shadow root's host, or its parent element. */
function elementOf(node: Node): Element | null {
  if (isElementNode(node)) return node;
  const at = isShadowRootNode(node) ? node : parentNodeOf(node);
  if (isShadowRootNode(at)) return hostOf(at);
  return isElementNode(at) ? at : null;
}

/**
 * True when the node sits inside one of the extension's own hosts (`OWN_HOST_IDS`),
 * across shadow roots. Matched on the `id` attribute and walked through
 * prototype reads (`dom-read.ts`), never the `id` / `parentElement` properties:
 * on a `<form>` a control named `id` or `parentElement` replaces them, and the
 * page's DOM is not ours to trust.
 */
function isNimbusNode(node: Node): boolean {
  for (let el = elementOf(node); el !== null; el = composedParent(el)) {
    if (isOwnHost(el)) return true;
  }
  return false;
}

/** A record is ours only if its target is, or it touched nodes and all are ours. */
function isIrrelevant(record: MutationRecord): boolean {
  if (isNimbusNode(record.target)) return true;
  const touched = [...record.addedNodes, ...record.removedNodes];
  return touched.length > 0 && touched.every(isNimbusNode);
}

/**
 * Observes every open shadow root and every readable same-origin frame document
 * under `start` (its composed tree: through roots, the slots that place light
 * children and frames) not observed yet. A mutation inside a shadow root or a
 * frame's document is not delivered to an observer on the light tree. The
 * extension's own hosts are not walked. A frame that loads or navigates during
 * the wait is not watched: its new document replaces the one observed.
 */
function watchRoots(
  start: Node,
  observer: MutationObserver,
  observed: Set<Node>,
  budget: FrameBudget,
): void {
  const stack: Node[] = [start];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (!isElementNode(node) || isOwnHost(node)) continue;
    const content = frameContentOf(node, budget);
    if (content !== null) {
      // The document element, not the body: a body replaced in place stays inside the watch.
      observeOnce(content.ownerDocument.documentElement, observer, observed);
      stack.push(content);
      continue;
    }
    const root = openShadowRoot(node);
    if (root !== null) observeOnce(root, observer, observed);
    // Reverse, so the LIFO stack visits frames in capture's order and the same first 20.
    const children = composedChildrenOf(node, budget);
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child !== undefined) stack.push(child);
    }
  }
}

function observeOnce(target: Node, observer: MutationObserver, observed: Set<Node>): void {
  if (observed.has(target)) return;
  observed.add(target);
  observer.observe(target, WATCH);
}

/**
 * Resolves once the page has been quiet for `quietMs`, or `maxMs` after the
 * start. One observer watches the body, every open shadow root in it and every
 * readable same-origin frame document — those there at the start and those
 * under an element added during the wait — and one `disconnect()` stops them
 * all. Not seen: a root attached, or a frame that becomes readable, during the
 * wait on an element already in the page, and a frame that loads or navigates
 * during the wait (its new document replaces the one observed); `maxMs` bounds
 * those misses.
 */
export function waitForSettle(doc: Document, opts: SettleOptions): Promise<void> {
  const body = bodyOf(doc);
  if (body === null) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let maxTimer: ReturnType<typeof setTimeout> | undefined;
    const observed = new Set<Node>();
    const budget = newFrameBudget();
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const added of record.addedNodes) {
          if (isElementNode(added) && !isNimbusNode(added)) {
            watchRoots(added, observer, observed, budget);
          }
        }
      }
      if (records.every(isIrrelevant)) return;
      clearTimeout(quietTimer);
      quietTimer = setTimeout(finish, opts.quietMs);
    });
    function finish(): void {
      observer.disconnect();
      clearTimeout(quietTimer);
      clearTimeout(maxTimer);
      resolve();
    }
    observer.observe(body, WATCH);
    watchRoots(body, observer, observed, budget);
    quietTimer = setTimeout(finish, opts.quietMs);
    maxTimer = setTimeout(finish, opts.maxMs);
  });
}
