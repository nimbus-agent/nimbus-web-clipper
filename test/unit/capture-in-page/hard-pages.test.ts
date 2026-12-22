// @vitest-environment jsdom

// Pages Readability struggles with: the readable chain and the readerable gate.

import "../../../src/capture/capture-in-page.ts";
import { isProbablyReaderable, Readability } from "@mozilla/readability";
import { describe, expect, test, vi } from "vitest";
import { SETTLE_MAX_MS } from "../../../src/capture/settle.ts";
import {
  addMainSection,
  boxes,
  captureSettled,
  countObservers,
  getCapture,
  LONG_TEXT,
  setArticleDocument,
  setSparseDocument,
  stubInnerText,
  useCapturePageHooks,
} from "./harness.ts";

useCapturePageHooks();

describe("hard pages: the readable chain", () => {
  test("not thin: the article, and no settle wait at all", async () => {
    const observers = countObservers();
    setArticleDocument();
    const result = await getCapture()("article");

    expect(result.body).toContain("local-first index");
    expect("fallback" in result).toBe(false);
    expect(observers.count).toBe(0);
  });

  test("thin: waits, and content that arrives during the wait is the article", async () => {
    const observers = countObservers();
    vi.useFakeTimers();
    setSparseDocument();
    const pending = getCapture()("article");
    setArticleDocument();
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    const result = await pending;

    expect(observers.count).toBe(1);
    expect(result.readableFound).toBe(true);
    expect(result.body).toContain("local-first index");
    expect("fallback" in result).toBe(false);
  });

  test("still thin after the wait: the main section's visible text", async () => {
    setSparseDocument();
    addMainSection(LONG_TEXT);
    const result = await captureSettled("article");

    expect(result).toEqual({
      url: "http://localhost:3000/",
      title: "Sparse Page",
      mode: "article",
      body: LONG_TEXT,
      readableFound: true,
      fallback: "main",
    });
  });

  test("no main section: the whole page's visible text", async () => {
    setSparseDocument();
    stubInnerText(document.body, LONG_TEXT);
    const result = await captureSettled("article");

    expect(result.body).toBe(LONG_TEXT);
    expect(result.readableFound).toBe(true);
    expect(result.fallback).toBe("page");
  });

  test("no text anywhere: the bookmark, with no fallback marker", async () => {
    setSparseDocument();
    const result = await captureSettled("article");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
    expect("fallback" in result).toBe(false);
  });

  test("non-interactive: no wait, straight on to the main section", async () => {
    const observers = countObservers();
    setSparseDocument();
    addMainSection(LONG_TEXT);
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(observers.count).toBe(0);
    expect(result.fallback).toBe("main");
    expect(result.body).toBe(LONG_TEXT);
  });

  test("non-interactive with no main section: the page text, still no wait", async () => {
    const observers = countObservers();
    setSparseDocument();
    stubInnerText(document.body, LONG_TEXT);
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(observers.count).toBe(0);
    expect(result.fallback).toBe("page");
  });

  test.each([["readable"], ["full"]])(
    "%s: a URL change during the settle wait is the new page's bookmark",
    async (shape) => {
      vi.useFakeTimers();
      setSparseDocument();
      stubInnerText(document.body, "A little old text.");
      const pending = getCapture()("article", shape);
      window.history.pushState({}, "", "/moved");
      document.title = "Moved";
      await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
      const result = await pending;

      expect(result.url).toBe("http://localhost:3000/moved");
      expect(result.title).toBe("Moved");
      expect(result.body).toBe("http://localhost:3000/moved");
      expect(result.readableFound).toBe(false);
      expect("fallback" in result).toBe(false);
    },
  );

  test("a title the page sets during the wait is the clip's title", async () => {
    vi.useFakeTimers();
    setSparseDocument();
    const pending = getCapture()("article");
    document.title = "Late Title";
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);

    expect((await pending).title).toBe("Late Title");
  });

  test("a hash-only change during the wait keeps the start URL", async () => {
    vi.useFakeTimers();
    setSparseDocument();
    const pending = getCapture()("article");
    window.history.pushState({}, "", "#section-2");
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    const result = await pending;

    expect(result.url).toBe("http://localhost:3000/");
    expect(result.body).toBe("http://localhost:3000/");
  });

  test("full shape, thin: waits, then reads the page again, with no fallback marker", async () => {
    const observers = countObservers();
    vi.useFakeTimers();
    setSparseDocument();
    stubInnerText(document.body, "Loading");
    const pending = getCapture()("article", "full");
    stubInnerText(document.body, LONG_TEXT);
    document.body.append(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    const result = await pending;

    expect(observers.count).toBe(1);
    expect(result.body).toBe(LONG_TEXT);
    expect(result.readableFound).toBe(true);
    expect("fallback" in result).toBe(false);
  });

  test("full shape, still thin after the wait: that text, not a fallback", async () => {
    setSparseDocument();
    stubInnerText(document.body, "Just this.");
    const result = await captureSettled("article", "full");

    expect(result.body).toBe("Just this.");
    expect("fallback" in result).toBe(false);
  });
});

/**
 * `n` short paragraphs, each under the 140 characters `isProbablyReaderable`
 * needs before a paragraph counts: Readability still joins them into text, but
 * the page does not read as an article.
 */
function shortParagraphs(n: number): string {
  return Array.from(
    { length: n },
    (_, i) =>
      `<p>Row ${i + 1}: a short status line from the service, under the readerable bar.</p>`,
  ).join("");
}

/** Readability's text on the page as it stands, whitespace collapsed: a test's premise. */
function readabilityLength(): number {
  const article = new Readability(document.cloneNode(true) as Document).parse();
  return (article?.textContent ?? "").replace(/\s+/g, " ").trim().length;
}

describe("hard pages: the readerable gate", () => {
  test("a readerable page keeps the article, even beside a main section", async () => {
    const observers = countObservers();
    setArticleDocument();
    addMainSection(LONG_TEXT);
    expect(isProbablyReaderable(document)).toBe(true);
    const result = await getCapture()("article");

    expect(result.body).toContain("local-first index");
    expect("fallback" in result).toBe(false);
    expect(observers.count).toBe(0);
  });

  test("not readerable, with a main section: the main section, though Readability returned 1,200 characters", async () => {
    const observers = countObservers();
    document.title = "Console";
    document.body.innerHTML = `<div class="feed">${shortParagraphs(18)}</div>`;
    addMainSection(LONG_TEXT);
    expect(isProbablyReaderable(document)).toBe(false);
    expect(readabilityLength()).toBeGreaterThanOrEqual(1_200);
    const result = await getCapture()("article");

    expect(result.fallback).toBe("main");
    expect(result.body).toBe(LONG_TEXT);
    expect(observers.count).toBe(0);
  });

  test("not readerable, no main section, Readability under 500 characters: on to the page text", async () => {
    document.body.innerHTML = `<div class="feed">${shortParagraphs(3)}</div>`;
    stubInnerText(document.body, LONG_TEXT);
    const length = readabilityLength();
    expect(length).toBeGreaterThanOrEqual(200);
    expect(length).toBeLessThan(500);
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(result.fallback).toBe("page");
    expect(result.body).toBe(LONG_TEXT);
  });

  test("not readerable, no main section, Readability at 500 characters or more: the article", async () => {
    const observers = countObservers();
    document.body.innerHTML = `<div class="feed">${shortParagraphs(8)}</div>`;
    expect(isProbablyReaderable(document)).toBe(false);
    expect(readabilityLength()).toBeGreaterThanOrEqual(500);
    const result = await getCapture()("article");

    expect(result.body).toContain("Row 8: a short status line");
    expect("fallback" in result).toBe(false);
    expect(observers.count).toBe(0);
  });

  test("not readerable, its main still thin: waits, then the main section that rendered", async () => {
    const observers = countObservers();
    vi.useFakeTimers();
    document.body.innerHTML = `<header>${shortParagraphs(8)}</header><main>Loading…</main>`;
    const main = document.querySelector("main");
    if (!(main instanceof HTMLElement)) throw new Error("fixture: no <main>");
    boxes.setBox(main, 800, 600);
    expect(readabilityLength()).toBeGreaterThanOrEqual(500);
    const pending = getCapture()("article");
    stubInnerText(main, LONG_TEXT);
    main.append(document.createElement("table"));
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    const result = await pending;

    expect(observers.count).toBe(1);
    expect(result.fallback).toBe("main");
    expect(result.body).toBe(LONG_TEXT);
  });

  test("not readerable, its main still thin, non-interactive: no wait, never Readability's text — the page text", async () => {
    const observers = countObservers();
    document.body.innerHTML = `<header>${shortParagraphs(8)}</header><main>Loading…</main>`;
    stubInnerText(document.body, LONG_TEXT);
    expect(readabilityLength()).toBeGreaterThanOrEqual(500);
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(observers.count).toBe(0);
    expect(result.fallback).toBe("page");
    expect(result.body).toBe(LONG_TEXT);
  });

  test("not readerable, its main still thin when the wait ends: the page text, not Readability's", async () => {
    const observers = countObservers();
    vi.useFakeTimers();
    document.body.innerHTML = `<header>${shortParagraphs(8)}</header><main>Loading…</main>`;
    stubInnerText(document.body, LONG_TEXT);
    expect(readabilityLength()).toBeGreaterThanOrEqual(500);
    const pending = getCapture()("article");
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    const result = await pending;

    expect(observers.count).toBe(1);
    expect(result.fallback).toBe("page");
    expect(result.body).toBe(LONG_TEXT);
  });

  /** An app-shell custom element whose open root holds `main`, after the body's markup. */
  function addShadowShell(main: HTMLElement): HTMLElement {
    const shell = document.createElement("x-shell");
    shell.attachShadow({ mode: "open" }).append(main);
    document.body.append(shell);
    return shell;
  }

  function shadowMain(markup: string): HTMLElement {
    const main = document.createElement("main");
    main.textContent = markup;
    boxes.setBox(main, 800, 600);
    return main;
  }

  test("not readerable, a rich main inside a shadow root: the main section", async () => {
    document.title = "Console";
    document.body.innerHTML = `<div class="feed">${shortParagraphs(18)}</div>`;
    const main = shadowMain("Short.");
    stubInnerText(main, LONG_TEXT);
    addShadowShell(main);
    expect(isProbablyReaderable(document)).toBe(false);
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(result.fallback).toBe("main");
    expect(result.body).toBe(LONG_TEXT);
  });

  test("not readerable, its only main thin inside a shadow root: waits, then the main that rendered", async () => {
    const observers = countObservers();
    vi.useFakeTimers();
    document.body.innerHTML = `<header>${shortParagraphs(8)}</header>`;
    const main = shadowMain("Loading…");
    addShadowShell(main);
    expect(readabilityLength()).toBeGreaterThanOrEqual(500);
    const pending = getCapture()("article");
    stubInnerText(main, LONG_TEXT);
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    const result = await pending;

    expect(observers.count).toBe(1);
    expect(result.fallback).toBe("main");
    expect(result.body).toBe(LONG_TEXT);
  });

  test.each([["thin"], ["hidden"]])(
    "not readerable, a %s main inside a shadow root: never Readability's text — the page text",
    async (kind) => {
      document.body.innerHTML = `<header>${shortParagraphs(8)}</header>`;
      const header = document.querySelector("header");
      if (!(header instanceof HTMLElement)) throw new Error("fixture: no <header>");
      stubInnerText(header, LONG_TEXT);
      const main = shadowMain("Loading…");
      if (kind === "hidden") {
        stubInnerText(main, LONG_TEXT);
        main.style.display = "none";
      }
      addShadowShell(main);
      expect(readabilityLength()).toBeGreaterThanOrEqual(500);
      const result = await getCapture()("article", "readable", { interactive: false });

      expect(result.fallback).toBe("page");
      expect(result.body).toBe(LONG_TEXT);
    },
  );

  test("paragraphs a stylesheet hides do not make the page readerable", async () => {
    setArticleDocument();
    const style = document.createElement("style");
    style.textContent = "article { display: none; }";
    document.head.append(style);
    addMainSection(LONG_TEXT);
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(result.fallback).toBe("main");
    expect(result.body).toBe(LONG_TEXT);
  });
});
