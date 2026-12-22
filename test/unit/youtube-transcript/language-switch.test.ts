// @vitest-environment jsdom
// Switching the transcript panel's language and switching it back.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { MenuInit } from "../helpers/youtube-menu.ts";
import {
  EXPANDED,
  expectNoLeaks,
  HIDDEN,
  observers,
  opts,
  page,
  runSwitch,
  TrackedObserver,
} from "./transcript-page.ts";

const EN = ["Hello there.", "Goodbye."];
const HE = ["שלום לכם.", "להתראות.", "תודה."];

function bilingual(extra: Partial<MenuInit> = {}): MenuInit {
  return {
    entries: ["English", "Hebrew"],
    selected: "English",
    texts: { English: EN, Hebrew: HE },
    ...extra,
  };
}

function panelTexts(): string[] {
  return Array.from(document.querySelectorAll(".segment-text"), (el) => el.textContent ?? "");
}

describe("readYoutubeTranscript: the language switch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    observers.length = 0;
    vi.stubGlobal("MutationObserver", TrackedObserver);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
    window.history.pushState({}, "", "/");
  });

  const he = { ...opts, wanted: ["he", "en"] };

  test("the selected entry already in the first wanted language: no click, the language known", async () => {
    const pg = page({ panel: "open", segments: EN, button: "none", menu: bilingual() });
    const read = await runSwitch({ ...opts, wanted: ["en"] });

    expect(read.pieces).toEqual(EN);
    expect(read.defaultPieces).toEqual(EN);
    expect(read.lang).toBe("en");
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("an auto-generated selected entry that is still the best one: no click, the language known", async () => {
    const auto = "English (auto-generated)";
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: { entries: [auto], selected: auto, texts: { [auto]: EN } },
    });
    const read = await runSwitch({ ...opts, wanted: ["en"] });

    expect(read.pieces).toEqual(EN);
    expect(read.lang).toBe("en");
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("it switches to the wanted language and puts the page back as found", async () => {
    const pg = page({
      panel: "closed",
      button: "visible",
      batches: [{ at: 100, texts: EN }],
      menu: bilingual(),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(read.defaultPieces).toEqual(EN);
    expect(read.lang).toBe("he");
    expect(pg.menu()?.selected()).toBe("English");
    expect(pg.menu()?.isOpen()).toBe(false);
    expect(panelTexts()).toEqual(EN);
    expect(pg.log).toEqual(["show", "menu", "choose:Hebrew", "menu", "choose:English", "close"]);
    expect(pg.panel()?.getAttribute("visibility")).toBe(HIDDEN);
    expectNoLeaks();
  });

  test("segments rewritten in place, more of them than before: the full new list", async () => {
    page({ panel: "open", segments: EN, button: "none", menu: bilingual({ swap: "inplace" }) });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(read.lang).toBe("he");
    expectNoLeaks();
  });

  test("segments rewritten one by one, 100 ms apart: the complete new list", async () => {
    page({ panel: "open", segments: EN, button: "none", menu: bilingual({ swap: "stagger" }) });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expectNoLeaks();
  });

  test("items re-rendered when the menu opens: the click goes to a fresh item, never a stale one", async () => {
    const pg = page({ panel: "open", segments: EN, button: "none", menu: bilingual() });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(pg.log.some((e) => e.startsWith("stale:"))).toBe(false);
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu", "choose:English"]);
    expectNoLeaks();
  });

  test("a default read that is a subset of the panel: the switch waits for the panel to change", async () => {
    const pg = page({
      panel: "closed",
      segments: ["old video"],
      button: "visible",
      batches: [{ at: 100, texts: EN }],
      menu: bilingual({ delay: 1000 }),
    });
    const read = await runSwitch(he);

    expect(read.defaultPieces).toEqual(EN);
    expect(read.pieces).toEqual(HE);
    expect(read.lang).toBe("he");
    expect(panelTexts()).toEqual(EN);
    expect(pg.log).toEqual(["show", "menu", "choose:Hebrew", "menu", "choose:English", "close"]);
    expectNoLeaks();
  });

  test("a menu open before the capture is left open", async () => {
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ open: true }),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(pg.menu()?.selected()).toBe("English");
    expect(pg.menu()?.isOpen()).toBe(true);
    expect(pg.log).toEqual(["choose:Hebrew", "menu", "choose:English", "menu"]);
    expectNoLeaks();
  });

  test("a menu open before the capture, with no switch: left open, nothing clicked", async () => {
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ open: true, entries: ["English", "French"] }),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(EN);
    expect(pg.menu()?.isOpen()).toBe(true);
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("items with nested markup and inner whitespace: an auto-generated selected entry is still found selected", async () => {
    const auto = "English (auto-generated)";
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: {
        entries: [auto, "Hebrew"],
        selected: auto,
        texts: { [auto]: EN, Hebrew: HE },
        nested: true,
      },
    });
    const read = await runSwitch({ ...opts, wanted: ["en"] });

    expect(read.pieces).toEqual(EN);
    expect(read.lang).toBe("en");
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("items with nested markup and inner whitespace: the restore re-finds the original entry", async () => {
    const us = "English (United States)";
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: {
        entries: [us, "Hebrew"],
        selected: us,
        texts: { [us]: EN, Hebrew: HE },
        nested: true,
      },
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(pg.menu()?.selected()).toBe(us);
    expect(panelTexts()).toEqual(EN);
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu", `choose:${us}`]);
    expectNoLeaks();
  });

  test("a menu open before the capture, then a navigation: not re-opened on the next video", async () => {
    window.history.pushState({}, "", "/watch?v=abc");
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ open: true }),
    });
    setTimeout(() => window.history.pushState({}, "", "/watch?v=other"), 200);
    await runSwitch({ ...he, videoId: "abc" });

    expect(pg.log).toEqual(["choose:Hebrew"]);
    expect(pg.menu()?.isOpen()).toBe(false);
    expectNoLeaks();
  });

  test("a navigation while the original entry reloads: the next video's closed menu is not opened", async () => {
    window.history.pushState({}, "", "/watch?v=abc");
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ open: true, delay: 100 }),
    });
    // Navigate right after the restore clicks the original entry, while its text reloads.
    const watch = setInterval(() => {
      if (!pg.log.includes("choose:English")) return;
      clearInterval(watch);
      window.history.pushState({}, "", "/watch?v=other");
    }, 10);
    await runSwitch({ ...he, videoId: "abc" });

    expect(pg.log.at(-1)).toBe("choose:English");
    expect(pg.menu()?.isOpen()).toBe(false);
    expectNoLeaks();
  });

  test("items rendered only while the menu is open: it opens the menu to list them", async () => {
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ lazy: true }),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(pg.menu()?.isOpen()).toBe(false);
    expect(pg.menu()?.selected()).toBe("English");
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu", "choose:English"]);
    expectNoLeaks();
  });

  test("an aria-expanded trigger: the switch and the restore still leave the menu closed", async () => {
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ aria: true }),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(pg.menu()?.isOpen()).toBe(false);
    expectNoLeaks();
  });

  test.each<[string, MenuInit | undefined]>([
    ["no menu", undefined],
    ["no matching entry", bilingual({ entries: ["English", "French"] })],
    ["an unreadable selected label", bilingual({ selected: "  " })],
  ])("%s: the default read, nothing clicked, no language", async (_name, menu) => {
    const pg = page({ panel: "open", segments: EN, button: "none", ...(menu ? { menu } : {}) });
    const read = await runSwitch({ ...opts, wanted: ["he"] });

    expect(read.pieces).toEqual(EN);
    expect(read.lang).toBeUndefined();
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("texts that never change: the default read, the original re-selected only because the label changed", async () => {
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ broken: { entry: "Hebrew", how: "label-only" } }),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(EN);
    expect(read.lang).toBeUndefined();
    expect(pg.menu()?.selected()).toBe("English");
    expect(pg.menu()?.isOpen()).toBe(false);
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu", "choose:English"]);
    expectNoLeaks();
  });

  test("a click that does nothing: the default read, no re-select, the opened menu closed", async () => {
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ broken: { entry: "Hebrew", how: "ignore" } }),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(EN);
    expect(pg.menu()?.isOpen()).toBe(false);
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu"]);
    expectNoLeaks();
  });

  test("a click that throws before changing anything: the default read, the menu closed", async () => {
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ broken: { entry: "Hebrew", how: "throw" } }),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(EN);
    expect(read.defaultPieces).toEqual(EN);
    expect(read.lang).toBeUndefined();
    expect(pg.menu()?.selected()).toBe("English");
    expect(pg.menu()?.isOpen()).toBe(false);
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu"]);
    expectNoLeaks();
  });

  test("a click that throws after selecting: the original re-selected, the menu closed", async () => {
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ broken: { entry: "Hebrew", how: "throw-after-select" } }),
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(EN);
    expect(pg.menu()?.selected()).toBe("English");
    expect(pg.menu()?.isOpen()).toBe(false);
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "choose:English"]);
    expectNoLeaks();
  });

  test("the address bar's v changes before the restore: no re-selection, the panel it opened closed as today", async () => {
    window.history.pushState({}, "", "/watch?v=abc");
    const pg = page({
      panel: "closed",
      button: "visible",
      batches: [{ at: 100, texts: EN }],
      menu: bilingual(),
    });
    setTimeout(() => window.history.pushState({}, "", "/watch?v=other"), 600);
    await runSwitch({ ...he, videoId: "abc" });

    expect(pg.log).toEqual(["show", "menu", "choose:Hebrew", "close"]);
    expect(pg.menu()?.selected()).toBe("Hebrew");
    expect(pg.panel()?.getAttribute("visibility")).toBe(HIDDEN);
    expectNoLeaks();
  });

  test("the address bar's v changes mid-read: a menu this capture opened is still closed", async () => {
    window.history.pushState({}, "", "/watch?v=abc");
    const pg = page({
      panel: "open",
      segments: EN,
      button: "none",
      menu: bilingual({ broken: { entry: "Hebrew", how: "ignore" } }),
    });
    setTimeout(() => window.history.pushState({}, "", "/watch?v=other"), 200);
    await runSwitch({ ...he, videoId: "abc" });

    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu"]);
    expect(pg.menu()?.isOpen()).toBe(false);
    expect(pg.panel()?.getAttribute("visibility")).toBe(EXPANDED);
    expectNoLeaks();
  });

  test("an already open panel: it switches, restores, and the panel stays open", async () => {
    const pg = page({ panel: "open", segments: EN, button: "visible", menu: bilingual() });
    const read = await runSwitch({ ...opts, wanted: ["he"] });

    expect(read.pieces).toEqual(HE);
    expect(read.lang).toBe("he");
    expect(panelTexts()).toEqual(EN);
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu", "choose:English"]);
    expect(pg.panel()?.getAttribute("visibility")).toBe(EXPANDED);
    expectNoLeaks();
  });

  test("non-interactive: the menu is untouched and the open panel is read", async () => {
    const pg = page({ panel: "open", segments: EN, button: "visible", menu: bilingual() });
    const read = await runSwitch({ ...opts, interactive: false, wanted: ["he"] });

    expect(read.pieces).toEqual(EN);
    expect(read.lang).toBeUndefined();
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("an empty wanted list: no switch, as today", async () => {
    const pg = page({
      panel: "closed",
      button: "visible",
      batches: [{ at: 100, texts: EN }],
      menu: bilingual(),
    });
    const read = await runSwitch({ ...opts, wanted: [] });

    expect(read.pieces).toEqual(EN);
    expect(read.lang).toBeUndefined();
    expect(pg.log).toEqual(["show", "close"]);
    expectNoLeaks();
  });
});
