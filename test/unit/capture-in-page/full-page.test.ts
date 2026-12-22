// @vitest-environment jsdom

// The full-page shape, one capture at a time, and captures that coalesce.

import "../../../src/capture/capture-in-page.ts";
import { afterEach, describe, expect, test, vi } from "vitest";
import { readFullPageText } from "../../../src/capture/full-page.ts";
import { SETTLE_MAX_MS } from "../../../src/capture/settle.ts";
import { installCheckVisibility } from "../helpers/dom-stubs.ts";
import {
  addMetaDescription,
  captureSettled,
  countObservers,
  getCapture,
  inner,
  LONG_TEXT,
  selectText,
  setArticleDocument,
  setSparseDocument,
  stubInnerText,
  useCapturePageHooks,
} from "./harness.ts";

useCapturePageHooks();

describe("full-page shape", () => {
  function setInnerText(value: string): void {
    inner.setInnerText(document.body, value);
  }

  afterEach(() => {
    document.body.style.display = "";
  });

  test("readFullPageText: a null body reads as empty", () => {
    const xml = document.implementation.createDocument(null, "root");
    expect(xml.body).toBeNull();
    expect(readFullPageText(xml)).toBe("");
  });

  test("readFullPageText: a non-rendered body reads as empty even with innerText set", () => {
    setInnerText("script text that must not leak");
    document.body.style.display = "none";
    expect(readFullPageText(document)).toBe("");
  });

  test("readFullPageText: a body under a hidden <html> reads as empty", () => {
    setInnerText("script text that must not leak");
    document.documentElement.style.display = "none";
    try {
      expect(readFullPageText(document)).toBe("");
    } finally {
      document.documentElement.style.display = "";
    }
  });

  // jsdom has no checkVisibility; install it to reach the branch a real browser
  // takes, and delete it so the other tests keep jsdom's shape.
  test.each([
    [false, ""],
    [true, "hello world"],
  ])("readFullPageText: body.checkVisibility() %s reads %j", (visible, expected) => {
    setInnerText("  hello \t world  ");
    expect("checkVisibility" in document.body).toBe(false);
    const stub = installCheckVisibility(() => visible);
    try {
      expect(readFullPageText(document)).toBe(expected);
    } finally {
      stub.restore();
    }
  });

  test("readFullPageText: a rendered body reads normalised", () => {
    setInnerText("  hello \t world \r\n\r\n\r\n\r\nbye  ");
    expect(readFullPageText(document)).toBe("hello world\n\nbye");
  });

  test("full shape captures the visible text without a Readability parse", async () => {
    setArticleDocument();
    setInnerText("Nav One Two\n\nThe whole page text\n\nCopyright");
    const result = await captureSettled("article", "full");

    expect(result.mode).toBe("article");
    expect(result.readableFound).toBe(true);
    expect(result.body).toBe("Nav One Two\n\nThe whole page text\n\nCopyright");
    expect(result.title).toBe("Document Title");
    expect(result.shape).toBeUndefined();
  });

  test("full shape takes source metadata from the page's own tags", async () => {
    setArticleDocument();
    setInnerText("some text");
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:site_name");
    meta.setAttribute("content", "Example Site");
    document.head.appendChild(meta);
    expect((await captureSettled("article", "full")).source?.siteName).toBe("Example Site");
  });

  test("full shape with no text falls back to the meta description, unreadable", async () => {
    setArticleDocument();
    addMetaDescription("A description");
    setInnerText("   \n  ");
    const result = await captureSettled("article", "full");

    expect(result.body).toBe("A description");
    expect(result.readableFound).toBe(false);
  });

  test("full shape with no text and no description falls back to the URL", async () => {
    setArticleDocument();
    setInnerText("");
    const result = await captureSettled("article", "full");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
  });

  test("a huge page is capped, with the cut marked", async () => {
    setInnerText("y".repeat(2_000_000));
    const result = await getCapture()("article", "full");

    expect(result.body).toHaveLength(200_001);
    expect(result.body.endsWith("…")).toBe(true);
  });

  test("a non-rendered body falls back rather than leaking text", async () => {
    setArticleDocument();
    setInnerText("hidden script text");
    document.body.style.display = "none";
    const result = await captureSettled("article", "full");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
  });

  test.each([[undefined], ["readable"], ["bogus"]])(
    "shape %j behaves as readable",
    async (shape) => {
      setArticleDocument();
      setInnerText("full text that must not be used");
      const result = await getCapture()("article", shape);

      expect(result.readableFound).toBe(true);
      expect(result.body).toContain("local-first index");
      expect(result.body).not.toContain("must not be used");
    },
  );

  test("selection mode ignores shape", async () => {
    setArticleDocument();
    const p = document.querySelector("p");
    if (p) selectText(p);
    const result = await getCapture()("selection", "full");

    expect(result.mode).toBe("selection");
    expect(result.body).toContain("local-first index");
  });
});

describe("one capture at a time", () => {
  test("a capture that rejects does not wedge the next one", async () => {
    setArticleDocument();
    const spy = vi.spyOn(document, "cloneNode").mockImplementationOnce(() => {
      throw new Error("boom");
    });
    try {
      await expect(getCapture()("article")).rejects.toThrow("boom");
    } finally {
      spy.mockRestore();
    }
    expect((await getCapture()("article")).body).toContain("local-first index");
  });

  // jsdom has no innerText; the full shape reads it.
  function withInnerText(text: string): void {
    inner.setInnerText(document.body, text);
  }

  test("readable and full on an ordinary page run separately, each in its own shape", async () => {
    setArticleDocument();
    withInnerText("Whole page text, navigation and all.");
    const soloReadable = await getCapture()("article", "readable");
    const soloFull = await getCapture()("article", "full");
    expect(soloFull).not.toEqual(soloReadable);

    const [readable, full] = await Promise.all([
      getCapture()("article", "readable"),
      getCapture()("article", "full"),
    ]);
    expect(readable).toEqual(soloReadable);
    expect(full).toEqual(soloFull);
  });

  test("an absent shape shares the readable run", async () => {
    setArticleDocument();
    const first = getCapture()("article");
    const second = getCapture()("article", "readable");
    expect(second).toBe(first);
    await first;
  });

  test("identical calls on an ordinary page share one run", async () => {
    setArticleDocument();
    withInnerText("Whole page text.");
    const first = getCapture()("article", "full");
    const second = getCapture()("article", "full");
    expect(second).toBe(first);
    await first;
  });

  test("a previous build's lone in-flight promise is replaced, never returned", async () => {
    setArticleDocument();
    const old = Promise.resolve({ stale: true });
    (globalThis as unknown as { __nimbusCaptureInFlight: unknown }).__nimbusCaptureInFlight = old;
    const result = await getCapture()("article");
    expect(result.body).toContain("local-first index");
  });
});

describe("hard pages: coalescing", () => {
  test('an omitted shape and "readable" share one run', async () => {
    vi.useFakeTimers();
    setSparseDocument();
    const a = getCapture()("article");
    const b = getCapture()("article", "readable");
    expect(b).toBe(a);
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    await a;
  });

  test("two concurrent identical calls share one run", async () => {
    const observers = countObservers();
    vi.useFakeTimers();
    setSparseDocument();
    const a = getCapture()("article", "full");
    const b = getCapture()("article", "full");
    expect(b).toBe(a);
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    await a;
    expect(observers.count).toBe(1);
  });

  test("a full call during a readable run runs separately", async () => {
    const observers = countObservers();
    vi.useFakeTimers();
    setSparseDocument();
    const a = getCapture()("article", "readable");
    const b = getCapture()("article", "full");
    expect(b).not.toBe(a);
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    await Promise.all([a, b]);
    expect(observers.count).toBe(2);
  });

  test("a non-interactive call during an interactive run runs on its own, at once", async () => {
    vi.useFakeTimers();
    setSparseDocument();
    stubInnerText(document.body, LONG_TEXT);
    const a = getCapture()("article");
    const b = getCapture()("article", "readable", { interactive: false });
    expect(b).not.toBe(a);
    expect((await b).fallback).toBe("page");
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    await a;
  });

  test("a settled run frees its slot: the next identical call starts afresh", async () => {
    vi.useFakeTimers();
    setSparseDocument();
    const a = getCapture()("article");
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    await a;
    const b = getCapture()("article");
    expect(b).not.toBe(a);
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS);
    await b;
  });
});
