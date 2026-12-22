// The injected capture under jsdom: its entry point, the pages it is pointed at and the
// layout stubs jsdom lacks.

import { afterEach, beforeEach, vi } from "vitest";
import { SETTLE_MAX_MS } from "../../../src/capture/settle.ts";
import type { CaptureResult } from "../../../src/shared/types.ts";
import { installBoxes, installInnerText } from "../helpers/dom-stubs.ts";

export const inner = installInnerText();
export const boxes = installBoxes();

export type CaptureFn = (
  mode: string,
  shape?: string,
  opts?: { interactive?: boolean; transcriptLang?: unknown },
) => Promise<CaptureResult>;

export function getCapture(): CaptureFn {
  return (globalThis as unknown as { __nimbusCapture: CaptureFn }).__nimbusCapture;
}

// Long, multi-paragraph prose so Mozilla Readability's scoring heuristics
// recognize the container as the article and extract it.
export const PARAGRAPH_A =
  "Nimbus is a local-first index that keeps every clipped page on the owner's own machine, " +
  "never syncing content to a remote server or third-party cloud. The web clipper is a thin " +
  "client: it only ever talks to a gateway bound to the loopback interface, and the bearer " +
  "token that authorizes each request is minted once during an explicit pairing ceremony.";
export const PARAGRAPH_B =
  "Readability was chosen because it is a well-understood, widely deployed heuristic for " +
  "separating the substantive prose of an article from surrounding navigation, ads, and " +
  "boilerplate. Given a full document, it scores candidate containers by paragraph density " +
  "and link density, then reassembles the highest-scoring subtree into a clean article body.";
export const PARAGRAPH_C =
  "When Readability cannot find enough qualifying text, the capture path falls back to a " +
  "short bookmark-style body built from the page's meta description, or from the URL itself " +
  "if no description is present. This keeps every capture usable even on pages that are " +
  "mostly interactive chrome, like dashboards, search results, or single-page applications.";
export const PARAGRAPH_D =
  "Selection capture is a separate, simpler path: whatever text the user has highlighted on " +
  "the page is read directly from the window selection object and sent as-is, bypassing the " +
  "Readability parse entirely. This gives the user a precise, deliberate way to clip a single " +
  "quote or passage without pulling in the rest of the surrounding page.";

export function setArticleDocument(): void {
  document.title = "Document Title";
  document.body.innerHTML = `
    <nav><a href="/one">One</a><a href="/two">Two</a></nav>
    <article>
      <h1>How Nimbus Captures Pages</h1>
      <p>${PARAGRAPH_A}</p>
      <p>${PARAGRAPH_B}</p>
      <p>${PARAGRAPH_C}</p>
      <p>${PARAGRAPH_D}</p>
    </article>
    <footer>Copyright</footer>
  `;
}

/**
 * An interactive capture of a thin page waits for the page to settle; this runs
 * one through that wait under fake timers, to the longest it can take.
 */
export async function captureSettled(...args: Parameters<CaptureFn>): Promise<CaptureResult> {
  vi.useFakeTimers();
  try {
    const pending = getCapture()(...args);
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    return await pending;
  } finally {
    vi.useRealTimers();
  }
}

export function setSparseDocument(): void {
  document.title = "Sparse Page";
  document.body.innerHTML = `<div id="app"><button>Load</button></div>`;
}

export function addMetaDescription(content: string): void {
  const meta = document.createElement("meta");
  meta.setAttribute("name", "description");
  meta.setAttribute("content", content);
  document.head.appendChild(meta);
}

export function addOgDescription(content: string): void {
  const meta = document.createElement("meta");
  meta.setAttribute("property", "og:description");
  meta.setAttribute("content", content);
  document.head.appendChild(meta);
}

export function addCanonicalLink(href: string): void {
  addLink("canonical", href);
}

/** Same, but with the `rel` spelled explicitly — for the token-list and
 *  casing variants HTML allows and an exact-match selector would drop. */
export function addLink(rel: string, href: string): void {
  const link = document.createElement("link");
  link.setAttribute("rel", rel);
  link.setAttribute("href", href);
  document.head.appendChild(link);
}

export function selectText(node: Node): void {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** Over `THIN_CHARS` once whitespace is collapsed: enough to count as real text. */
export const LONG_TEXT = "Visible words the page rendered. ".repeat(10).trim();

export function stubInnerText(el: HTMLElement, value: string): void {
  inner.setInnerText(el, value);
}

/**
 * A laid-out main section (jsdom has no layout or innerText, so both are
 * stubbed) whose markup is thin enough for Readability to find nothing.
 */
export function addMainSection(text: string, tag = "main"): HTMLElement {
  const el = document.createElement(tag);
  el.textContent = "Short.";
  boxes.setBox(el, 800, 600);
  stubInnerText(el, text);
  document.body.append(el);
  return el;
}

/** Counts the MutationObservers constructed from here on: one per settle wait. */
export function countObservers(): { count: number } {
  const counter = { count: 0 };
  const Real = MutationObserver;
  vi.stubGlobal(
    "MutationObserver",
    class extends Real {
      constructor(cb: MutationCallback) {
        super(cb);
        counter.count++;
      }
    },
  );
  return counter;
}

/** An empty document at the root path before each test; timers and stubs cleared after. */
export function useCapturePageHooks(): void {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    document.title = "";
    window.getSelection()?.removeAllRanges();
    // Reset the page path back to the jsdom default root before every test — a
    // few canonical tests push a non-root path to exercise root-collapse,
    // and without this every test that follows would silently inherit it.
    window.history.pushState({}, "", "/");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    inner.clear();
    boxes.clear();
  });
}
