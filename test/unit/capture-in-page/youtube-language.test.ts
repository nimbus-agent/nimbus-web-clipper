// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.youtube.com/watch?v=test" }
// A YouTube watch page: which language the transcript is read in.

import "../../../src/capture/capture-in-page.ts";
import { describe, expect, test, vi } from "vitest";
import type { CaptureResult } from "../../../src/shared/types.ts";
import type { MenuInit } from "../helpers/youtube-menu.ts";
import {
  getCapture,
  headTag,
  segmentsHtml,
  settleSwitch,
  useWatchPageHooks,
  watchPage,
} from "./youtube-page.ts";

useWatchPageHooks();

describe("YouTube watch page: the transcript language", () => {
  const EN = ["Hello there.", "Bye."];
  const HE = ["שלום לכם.", "להתראות.", "תודה."];
  const menu: MenuInit = {
    entries: ["English", "Hebrew"],
    selected: "English",
    texts: { English: EN, Hebrew: HE },
  };
  const inHebrew = { transcriptLang: "he" };

  /** A capture, and whether it settled within `ms` of fake time. */
  async function within(ms: number): Promise<{ done: boolean; result: Promise<CaptureResult> }> {
    let done = false;
    const result = getCapture()("article", "readable", inHebrew).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(ms);
    return { done, result };
  }

  test("the clip is the wanted language's transcript, its source.lang the matched code", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: EN, menu });
    const result = await settleSwitch(getCapture()("article", "readable", inHebrew));

    expect(result.body).toBe(HE.join(" "));
    expect(result.transcript).toBe("youtube");
    expect(result.source).toEqual({ lang: "he" });
    expect(pg.log).toEqual(["show", "menu", "choose:Hebrew", "menu", "choose:English", "close"]);
    expect(pg.menu()?.selected()).toBe("English");
  });

  test("a re-clip after a switch, the panel reopening on the default texts, reads without waiting out 5 s", async () => {
    watchPage({ panel: "none", button: true, renders: EN, menu });
    await settleSwitch(getCapture()("article", "readable", inHebrew));

    const again = await within(2000);
    expect(again.done).toBe(true);
    const result = await again.result;
    expect(result.body).toBe(HE.join(" "));
    expect(result.source).toEqual({ lang: "he" });
  });

  test("a re-clip after a switch, the panel reopening on the chosen texts, reads without waiting out 5 s", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: EN, menu });
    await settleSwitch(getCapture()("article", "readable", inHebrew));
    // A restore that did not take: the closed panel still holds the chosen language.
    const list = document.querySelector("ytd-engagement-panel-section-list-renderer #segments");
    if (list !== null) list.innerHTML = segmentsHtml(HE);
    const label = document.querySelector("#label-text");
    if (label !== null) label.textContent = "Hebrew";
    pg.log.length = 0;

    const again = await within(2000);
    expect(again.done).toBe(true);
    const result = await again.result;
    expect(result.body).toBe(HE.join(" "));
    expect(result.source).toEqual({ lang: "he" });
    expect(pg.log).toEqual(["show", "close"]);
  });

  test("source.lang is set on a stale watch head too", async () => {
    headTag("link", { rel: "canonical", href: "https://www.youtube.com/watch?v=previous" });
    headTag("meta", { name: "author", content: "Previous Channel" });
    headTag("meta", { property: "og:site_name", content: "YouTube" });
    watchPage({ panel: "none", button: true, renders: EN, menu });
    const result = await settleSwitch(getCapture()("article", "readable", inHebrew));

    expect("canonicalUrl" in result).toBe(false);
    expect(result.source).toEqual({ siteName: "YouTube", lang: "he" });
    expect(result.body).toBe(HE.join(" "));
  });
});
