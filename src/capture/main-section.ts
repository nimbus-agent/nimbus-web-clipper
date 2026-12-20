// src/capture/main-section.ts
import { composedChildrenOf, type FrameBudget, newFrameBudget } from "./composed-tree.ts";
import {
  boxOf,
  documentElementOf,
  isElementNode,
  isHTMLElement,
  isOwnHost,
  matchesSelector,
} from "./dom-read.ts";
import { isThin, readVisibleText } from "./full-page.ts";

/** Rendered, laid out, and carrying a real amount of visible text; `null` otherwise. */
function candidateText(el: HTMLElement): string | null {
  const box = boxOf(el);
  if (box.width === 0 || box.height === 0) {
    return null;
  }
  const text = readVisibleText(el);
  return isThin(text) ? null : text;
}

/** A chosen main section and its visible text, read once. */
export interface MainSection {
  readonly element: HTMLElement;
  readonly text: string;
}

/** The candidate with the most visible text; the first in composed order on a tie. */
function richest(candidates: readonly HTMLElement[]): MainSection | null {
  let best: MainSection | null = null;
  for (const el of candidates) {
    const text = candidateText(el);
    if (text !== null && text.length > (best?.text.length ?? 0)) {
      best = { element: el, text };
    }
  }
  return best;
}

const MAIN = 'main, [role="main"]';
const ARTICLE = "article";

/** The page's landmark candidates, rendered or not, in composed (rendered-tree) order. */
export interface Landmarks {
  /** Every `main` / `[role="main"]` HTML element. */
  readonly mains: readonly HTMLElement[];
  /** Every `article` HTML element. */
  readonly articles: readonly HTMLElement[];
}

function recordLandmark(node: Element, mains: HTMLElement[], articles: HTMLElement[]): void {
  if (!isHTMLElement(node)) {
    return;
  }
  if (matchesSelector(node, MAIN)) mains.push(node);
  if (matchesSelector(node, ARTICLE)) articles.push(node);
}

function pushComposedChildren(node: Element, stack: Node[], budget: FrameBudget): void {
  const kids = composedChildrenOf(node, budget);
  for (let i = kids.length - 1; i >= 0; i--) {
    const kid = kids[i];
    if (kid !== undefined) stack.push(kid);
  }
}

/**
 * One composed walk from `<html>`: through open shadow roots, light children
 * where their slots place them (one no slot renders is not a candidate), the
 * extension's own hosts skipped. Composed order is the tie order.
 */
export function gatherLandmarks(doc: Document): Landmarks {
  const mains: HTMLElement[] = [];
  const articles: HTMLElement[] = [];
  const html = documentElementOf(doc);
  const stack: Node[] = html === null ? [] : [html];
  const budget = newFrameBudget();
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (!isElementNode(node) || isOwnHost(node)) {
      continue;
    }
    recordLandmark(node, mains, articles);
    pushComposedChildren(node, stack, budget);
  }
  return { mains, articles };
}

/**
 * The page's main section: the richest rendered `main` / `[role="main"]`, else
 * the richest rendered `article`; thin or zero-box candidates never count. Its
 * visible text comes with it, so the caller does not read it a second time.
 * `landmarks` saves a second walk when the caller has gathered them already.
 */
export function mainSection(
  doc: Document,
  landmarks: Landmarks = gatherLandmarks(doc),
): MainSection | null {
  return richest(landmarks.mains) ?? richest(landmarks.articles);
}
