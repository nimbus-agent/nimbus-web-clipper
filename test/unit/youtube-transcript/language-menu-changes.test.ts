// @vitest-environment jsdom
// The language menu when YouTube's markup is not what was expected, or changes mid-switch.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { MenuInit } from "../helpers/youtube-menu.ts";
import {
  expectNoLeaks,
  observers,
  opts,
  page,
  runSwitch,
  TrackedObserver,
} from "./transcript-page.ts";

const EN = ["Hello there.", "Goodbye."];
const HE = ["שלום לכם.", "להתראות.", "תודה."];
const MENU: MenuInit = {
  entries: ["English", "Hebrew"],
  selected: "English",
  texts: { English: EN, Hebrew: HE },
};
const he = { ...opts, wanted: ["he"] };

/** The fake menu's trigger button. */
function trigger(): Element {
  const el = document.querySelector("tp-yt-paper-button");
  if (el === null) throw new Error("no trigger");
  return el;
}

/** Runs `change` on the menu's items each time the trigger has opened or closed the menu. */
function onToggle(change: (items: Element[]) => void): void {
  trigger().addEventListener("click", () => {
    change(Array.from(document.querySelectorAll("tp-yt-paper-item")));
  });
}

function relabel(items: Element[], from: string, to: string): void {
  for (const item of items) {
    if (item.textContent?.trim() === from) item.textContent = to;
  }
}

describe("readYoutubeTranscript: a language menu that is not as expected", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    observers.length = 0;
    vi.stubGlobal("MutationObserver", TrackedObserver);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  test("a menu with no selected label is left alone", async () => {
    const pg = page({ panel: "open", segments: EN, button: "none", menu: MENU });
    document.querySelector("#label-text")?.remove();
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(EN);
    expect(read.lang).toBeUndefined();
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("a menu with listed entries and no trigger button still switches and switches back", async () => {
    const pg = page({ panel: "open", segments: EN, button: "none", menu: MENU });
    const label = document.querySelector("#label-text") as Element;
    trigger().replaceWith(label);
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(read.lang).toBe("he");
    expect(label.textContent).toBe("English");
    expect(pg.log).toEqual(["choose:Hebrew", "choose:English"]);
    expectNoLeaks();
  });

  test("an entry that is gone once the menu opens: the default read, no language claimed", async () => {
    const pg = page({ panel: "open", segments: EN, button: "none", menu: MENU });
    onToggle((items) => relabel(items, "Hebrew", "French"));
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(EN);
    expect(read.lang).toBeUndefined();
    expect(pg.log).toEqual(["menu", "menu"]);
    expect(pg.menu()?.isOpen()).toBe(false);
    expectNoLeaks();
  });

  test("an original entry that is gone at the restore: no other entry is picked, the menu is closed", async () => {
    const pg = page({ panel: "open", segments: EN, button: "none", menu: MENU });
    onToggle((items) => {
      if (pg.log.includes("choose:Hebrew")) relabel(items, "English", "English (UK)");
    });
    const read = await runSwitch(he);

    expect(read.pieces).toEqual(HE);
    expect(pg.log).toEqual(["menu", "choose:Hebrew", "menu", "menu"]);
    expect(pg.menu()?.selected()).toBe("Hebrew");
    expect(pg.menu()?.isOpen()).toBe(false);
    expectNoLeaks();
  });
});
