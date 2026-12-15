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

/** A chosen main section and its visible text, read once. */
export interface MainSection {
  readonly element: HTMLElement;
  readonly text: string;
}

/** The candidate with the most visible text; the first in document order on a tie. */
function richest(candidates: Iterable<Element>, doc: Document): MainSection | null {
  let best: MainSection | null = null;
  for (const el of candidates) {
    if (!(el instanceof HTMLElement)) {
      continue;
    }
    const text = candidateText(el, doc);
    if (text !== null && text.length > (best?.text.length ?? 0)) {
      best = { element: el, text };
    }
  }
  return best;
}

/**
 * The page's main section: the richest rendered `main` / `[role="main"]`, else
 * the richest rendered `article`; thin or zero-box candidates never count. Its
 * visible text comes with it, so the caller does not read it a second time.
 */
export function mainSection(doc: Document): MainSection | null {
  return (
    richest(doc.querySelectorAll('main, [role="main"]'), doc) ??
    richest(doc.querySelectorAll("article"), doc)
  );
}
