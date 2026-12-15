// src/capture/main-section.ts
import { isThin, readVisibleText } from "./full-page.ts";

/** Rendered, laid out, and carrying a real amount of visible text; `null` otherwise. */
function candidateText(el: HTMLElement, doc: Document): string | null {
  const box = el.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) {
    return null;
  }
  const text = readVisibleText(el, doc);
  return isThin(text) ? null : text;
}

/** The candidate with the most visible text; the first in document order on a tie. */
function richest(candidates: Iterable<Element>, doc: Document): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestLength = 0;
  for (const el of candidates) {
    if (!(el instanceof HTMLElement)) {
      continue;
    }
    const text = candidateText(el, doc);
    if (text !== null && text.length > bestLength) {
      best = el;
      bestLength = text.length;
    }
  }
  return best;
}

/**
 * The page's main section: the richest rendered `main` / `[role="main"]`, else
 * the richest rendered `article`; thin or zero-box candidates never count.
 */
export function mainSection(doc: Document): HTMLElement | null {
  return (
    richest(doc.querySelectorAll('main, [role="main"]'), doc) ??
    richest(doc.querySelectorAll("article"), doc)
  );
}
