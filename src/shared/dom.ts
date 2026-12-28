// src/shared/dom.ts
// The element builders the view modules share.
//
// They are here rather than in one of the views because the views belong to
// separate entry points with separate bundles, and a view importing another
// page's view to borrow a helper is the wrong dependency to create.
//
// `el` is NOT the same helper as the one in `ledger/ledger-view.ts` and
// `options/ledger-summary-view.ts`, which take `(tag, className, text)` with a
// REQUIRED class and return a plain `HTMLElement`. Those two are a different
// function that happens to share a name; unifying them would mean changing
// argument order at every call site in files this sweep is not otherwise
// touching, which is a bigger edit than the duplication is worth.

/**
 * Create an element, optionally with text and a class.
 *
 * `textContent`, never `innerHTML`: every caller here renders gateway-supplied
 * or page-supplied strings, and one of them reaching markup is the difference
 * between a list and an injection.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) {
    node.textContent = text;
  }
  if (className !== undefined) {
    node.className = className;
  }
  return node;
}

/** A paragraph with one class and one text, for the views that are handed their document. */
export function paragraph(doc: Document, className: string, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}
