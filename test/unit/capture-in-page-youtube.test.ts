// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.youtube.com/watch?v=test" }
// test/unit/capture-in-page-youtube.test.ts
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "../../src/capture/capture-in-page.ts";
import type { CaptureResult } from "../../src/shared/types.ts";
import { installInnerText } from "./helpers/dom-stubs.ts";
import { type FakeMenu, installLanguageMenu, type MenuInit } from "./helpers/youtube-menu.ts";

const inner = installInnerText();

type CaptureFn = (
  mode: string,
  shape?: string,
  opts?: { interactive?: boolean; transcriptLang?: unknown },
) => Promise<CaptureResult>;

function getCapture(): CaptureFn {
  return (globalThis as unknown as { __nimbusCapture: CaptureFn }).__nimbusCapture;
}

const EXPANDED = "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED";
const HIDDEN = "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN";
const WATCH = "https://www.youtube.com/watch?v=test";

function size(el: Element, width: number, height: number): void {
  el.getBoundingClientRect = () => ({ width, height }) as DOMRect;
}

const ARTICLE_TEXT =
  "This long comment section paragraph is the kind of watch-page text that Readability " +
  "or the full-page reader would happily take for the article, which is exactly what a " +
  "transcript clip must never fall back to when the transcript itself cannot be read. ";

interface PageInit {
  /** The transcript panel before the capture. */
  panel: "none" | "open";
  segments?: string[];
  /** Whether a rendered "Show transcript" button is on the page. */
  button: boolean;
  /** Segments the page renders after the button is clicked. */
  renders?: string[];
  /** Runs inside the button's click, before anything renders. */
  onShow?: () => void;
  /** The panel's language menu, installed when the panel is made. */
  menu?: MenuInit;
}

function segmentsHtml(texts: readonly string[]): string {
  return texts
    .map(
      (t) =>
        `<ytd-transcript-segment-renderer><div class="segment-text">${t}</div></ytd-transcript-segment-renderer>`,
    )
    .join("");
}

/** A watch page with comment-like prose, and YouTube's transcript machinery. */
function watchPage(init: PageInit): { log: string[]; menu(): FakeMenu | undefined } {
  const log: string[] = [];
  let menu: FakeMenu | undefined;
  document.title = "A Video - YouTube";
  document.body.innerHTML = `
    <div id="description"><button id="expand">more</button><button id="collapse">less</button>
      ${init.button ? "<ytd-video-description-transcript-section-renderer><button>Show transcript</button></ytd-video-description-transcript-section-renderer>" : ""}
    </div>
    <article id="comments"><p>${ARTICLE_TEXT.repeat(4)}</p><p>${ARTICLE_TEXT.repeat(4)}</p></article>`;
  inner.setInnerText(document.body, "Comments and recommendations");
  const expand = document.querySelector("#expand");
  const collapse = document.querySelector("#collapse");
  if (expand !== null) size(expand, 0, 0);
  if (collapse !== null) size(collapse, 0, 0);

  const makePanel = (visibility: string): Element => {
    const p = document.createElement("ytd-engagement-panel-section-list-renderer");
    p.setAttribute("target-id", "engagement-panel-searchable-transcript");
    p.setAttribute("visibility", visibility);
    const segs = (init.segments ?? [])
      .map(
        (t) =>
          `<ytd-transcript-segment-renderer><div class="segment-text">${t}</div></ytd-transcript-segment-renderer>`,
      )
      .join("");
    p.innerHTML = `<div id="visibility-button"><button>close</button></div><div id="segments">${segs}</div>`;
    p.querySelector("#visibility-button button")?.addEventListener("click", () => {
      log.push("close");
      p.setAttribute("visibility", HIDDEN);
    });
    if (init.menu !== undefined) menu = installLanguageMenu(p, init.menu, log, segmentsHtml);
    document.body.append(p);
    return p;
  };
  if (init.panel === "open") makePanel(EXPANDED);

  // What YouTube renders on the FIRST click only: a later click reopens the
  // panel with the segment elements it already holds.
  let renders = init.renders ?? [];
  const button = document.querySelector("ytd-video-description-transcript-section-renderer button");
  if (button !== null) {
    size(button, 80, 20);
    button.addEventListener("click", () => {
      log.push("show");
      init.onShow?.();
      const batch = renders;
      renders = [];
      setTimeout(() => {
        const panel =
          document.querySelector("ytd-engagement-panel-section-list-renderer") ??
          makePanel(EXPANDED);
        panel.setAttribute("visibility", EXPANDED);
        panel
          .querySelector("#segments")
          ?.insertAdjacentHTML(
            "beforeend",
            batch
              .map(
                (t) =>
                  `<ytd-transcript-segment-renderer><div class="segment-text">${t}</div></ytd-transcript-segment-renderer>`,
              )
              .join(""),
          );
      }, 50);
    });
  }
  return { log, menu: () => menu };
}

function headTag(tag: "link" | "meta", attrs: Record<string, string>): void {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.head.append(el);
}

async function settle<T>(p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(6000);
  return p;
}

/** A capture with a language switch and its restore: three waits, each within the deadline. */
async function settleSwitch<T>(p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(16000);
  return p;
}

beforeEach(() => {
  vi.useFakeTimers();
  // A failed test can leave a run in flight or a read remembered: start clean.
  Reflect.deleteProperty(globalThis, "__nimbusCaptureInFlight");
  Reflect.deleteProperty(globalThis, "__nimbusYoutubeLast");
  document.head.innerHTML = "";
  window.history.pushState({}, "", WATCH);
});

afterEach(() => {
  vi.useRealTimers();
  inner.clear();
  document.body.innerHTML = "";
});

describe("YouTube watch page", () => {
  test("readable shape: the transcript is the clip", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Hello there.", "Bye."] });
    const result = await settle(getCapture()("article"));

    expect(result).toEqual({
      url: WATCH,
      title: "A Video - YouTube",
      mode: "article",
      body: "Hello there. Bye.",
      readableFound: true,
      transcript: "youtube",
    });
    expect(pg.log).toEqual(["show", "close"]);
  });

  test("full shape: the transcript is the clip, not the page text", async () => {
    watchPage({ panel: "none", button: true, renders: ["Spoken words."] });
    const result = await settle(getCapture()("article", "full"));

    expect(result.body).toBe("Spoken words.");
    expect(result.transcript).toBe("youtube");
  });

  test.each([["readable"], ["full"]])(
    "no transcript, %s shape: the bookmark, never the page's own text",
    async (shape) => {
      watchPage({ panel: "none", button: false });
      const result = await settle(getCapture()("article", shape));

      expect(result.body).toBe(WATCH);
      expect(result.readableFound).toBe(false);
      expect("transcript" in result).toBe(false);
    },
  );

  test("the canonical address and page meta ride on a transcript clip", async () => {
    const link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    link.setAttribute("href", "https://www.youtube.com/watch?v=test");
    document.head.append(link);
    const site = document.createElement("meta");
    site.setAttribute("property", "og:site_name");
    site.setAttribute("content", "YouTube");
    document.head.append(site);
    watchPage({ panel: "open", segments: ["Already open."], button: true });
    const result = await settle(getCapture()("article"));

    expect(result.canonicalUrl).toBe(WATCH);
    expect(result.source?.siteName).toBe("YouTube");
    expect(result.body).toBe("Already open.");
  });

  test("a URL change during the wait: no transcript, the new URL's bookmark", async () => {
    const pg = watchPage({
      panel: "none",
      button: true,
      renders: ["Old video words."],
      onShow: () => {
        window.history.pushState({}, "", "/watch?v=other");
        document.title = "Other Video - YouTube";
      },
    });
    const result = await settle(getCapture()("article"));

    expect(result.url).toBe("https://www.youtube.com/watch?v=other");
    expect(result.title).toBe("Other Video - YouTube");
    expect(result.body).toBe("https://www.youtube.com/watch?v=other");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
    expect(pg.log).toContain("show");
  });

  test("two concurrent captures share one run and one result", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Once."] });
    const first = getCapture()("article");
    const second = getCapture()("article");
    const [a, b] = await settle(Promise.all([first, second]));

    expect(a).toBe(b);
    expect(a.body).toBe("Once.");
    expect(pg.log.filter((e) => e === "show")).toEqual(["show"]);
  });

  test("a readable and a full capture together share one run: one panel open, one result", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Once."] });
    const readable = getCapture()("article", "readable");
    const full = getCapture()("article", "full");
    expect(full).toBe(readable);
    const [a, b] = await settle(Promise.all([readable, full]));

    expect(a).toBe(b);
    expect(a.transcript).toBe("youtube");
    expect(pg.log).toEqual(["show", "close"]);
  });

  test("a selection during an article wait is the selection, and the article still finishes", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Spoken."] });
    const article = getCapture()("article");
    const p = document.querySelector("#comments p");
    if (p !== null) {
      const range = document.createRange();
      range.selectNodeContents(p);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
    const selection = await getCapture()("selection");
    window.getSelection()?.removeAllRanges();

    expect(selection.mode).toBe("selection");
    expect(selection.body).toContain("comment section");
    expect("transcript" in selection).toBe(false);
    const done = await settle(article);
    expect(done.body).toBe("Spoken.");
    expect(pg.log.filter((e) => e === "show")).toEqual(["show"]);
  });

  test("a hash-only change during the wait keeps the transcript and the start URL", async () => {
    watchPage({
      panel: "none",
      button: true,
      renders: ["Chapter words."],
      onShow: () => {
        window.location.hash = "t=42";
      },
    });
    const result = await settle(getCapture()("article"));

    expect(result.url).toBe(WATCH);
    expect(result.body).toBe("Chapter words.");
    expect(result.transcript).toBe("youtube");
  });

  test("a non-interactive capture during an interactive wait never joins it or waits", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Spoken."] });
    const interactive = getCapture()("article");
    // No timer advance: a brief's read must settle without waiting out the click.
    const brief = await getCapture()("article", "readable", { interactive: false });

    expect(brief.body).toBe(WATCH);
    expect("transcript" in brief).toBe(false);
    const done = await settle(interactive);
    expect(done.body).toBe("Spoken.");
    expect(pg.log.filter((e) => e === "show")).toEqual(["show"]);
  });

  test("a non-interactive capture never holds the in-flight slot", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Mine."] });
    const brief = getCapture()("article", "readable", { interactive: false });
    const interactive = getCapture()("article");
    const [b, a] = await settle(Promise.all([brief, interactive]));

    expect(b).not.toBe(a);
    expect(a.body).toBe("Mine.");
    expect(pg.log.filter((e) => e === "show")).toEqual(["show"]);
  });

  test("the in-flight slot clears once a capture settles", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Again."] });
    await settle(getCapture()("article"));
    await settle(getCapture()("article"));

    expect(pg.log.filter((e) => e === "show")).toEqual(["show", "show"]);
  });

  test("non-interactive: a closed transcript is never opened", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Never."] });
    const result = await settle(getCapture()("article", "readable", { interactive: false }));

    expect(result.body).toBe(WATCH);
    expect("transcript" in result).toBe(false);
    expect(pg.log).toEqual([]);
  });

  test("non-interactive: an already open transcript is read", async () => {
    const pg = watchPage({ panel: "open", segments: ["Open already."], button: true });
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(result.body).toBe("Open already.");
    expect(result.transcript).toBe("youtube");
    expect(pg.log).toEqual([]);
  });

  test("a re-clip of the same video reads the transcript it read before, without waiting", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Hello there.", "Bye."] });
    const first = await settle(getCapture()("article"));
    expect(first.transcript).toBe("youtube");

    let done = false;
    const again = getCapture()("article").then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
    const result = await again;
    expect(result.body).toBe("Hello there. Bye.");
    expect(result.transcript).toBe("youtube");
    expect(pg.log).toEqual(["show", "close", "show", "close"]);
  });

  test("after moving to another video, the previous video's segments are not its transcript", async () => {
    watchPage({ panel: "none", button: true, renders: ["First video."] });
    await settle(getCapture()("article"));
    window.history.pushState({}, "", "/watch?v=other");

    const result = await settle(getCapture()("article"));
    expect(result.url).toBe("https://www.youtube.com/watch?v=other");
    expect(result.body).toBe("https://www.youtube.com/watch?v=other");
    expect("transcript" in result).toBe(false);
  });

  test("readable and full on a watch page share one run", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Shared."] });
    const readable = getCapture()("article", "readable");
    const full = getCapture()("article", "full");
    expect(full).toBe(readable);
    const [a, b] = await settle(Promise.all([readable, full]));

    expect(a).toBe(b);
    expect(a.body).toBe("Shared.");
    expect(pg.log.filter((e) => e === "show")).toEqual(["show"]);
  });

  test("a panel left open on the previous video's segments is not this video's transcript", async () => {
    watchPage({ panel: "none", button: true, renders: ["Video A words."] });
    const a = await settle(getCapture()("article"));
    expect(a.transcript).toBe("youtube");
    window.history.pushState({}, "", "/watch?v=other");
    // The user reopens the panel; YouTube has not replaced A's segments yet.
    document
      .querySelector("ytd-engagement-panel-section-list-renderer")
      ?.setAttribute("visibility", EXPANDED);

    const result = await settle(getCapture()("article"));
    expect(result.body).not.toContain("Video A words.");
    expect("transcript" in result).toBe(false);
  });

  test("non-interactive: an open panel on the previous video's segments is not read", async () => {
    watchPage({ panel: "none", button: true, renders: ["Video A words."] });
    await settle(getCapture()("article"));
    window.history.pushState({}, "", "/watch?v=other");
    document
      .querySelector("ytd-engagement-panel-section-list-renderer")
      ?.setAttribute("visibility", EXPANDED);

    const result = await getCapture()("article", "readable", { interactive: false });
    expect(result.body).toBe("https://www.youtube.com/watch?v=other");
    expect("transcript" in result).toBe(false);
  });

  test("a canonical left over from the previous video is dropped, with its page meta", async () => {
    headTag("link", { rel: "canonical", href: "https://www.youtube.com/watch?v=previous" });
    headTag("meta", { property: "og:image", content: "https://i.ytimg.com/vi/previous/x.jpg" });
    headTag("meta", { name: "author", content: "Previous Channel" });
    headTag("meta", { property: "og:site_name", content: "YouTube" });
    watchPage({ panel: "open", segments: ["This video."], button: true });
    const result = await settle(getCapture()("article"));

    expect(result.url).toBe(WATCH);
    expect("canonicalUrl" in result).toBe(false);
    expect("canonicalRejected" in result).toBe(false);
    expect(result.source).toEqual({ siteName: "YouTube" });
    expect(result.body).toBe("This video.");
  });

  test("an og:url left over from the previous video drops the page meta too", async () => {
    headTag("meta", { property: "og:url", content: "https://www.youtube.com/watch?v=previous" });
    headTag("meta", { name: "author", content: "Previous Channel" });
    watchPage({ panel: "open", segments: ["This video."], button: true });
    const result = await settle(getCapture()("article"));

    expect("source" in result).toBe(false);
  });

  test("a stale head's description is not the bookmark's", async () => {
    headTag("link", { rel: "canonical", href: "https://www.youtube.com/watch?v=previous" });
    headTag("meta", { name: "description", content: "The previous video, described." });
    watchPage({ panel: "none", button: false });
    const result = await settle(getCapture()("article"));

    expect(result.body).toBe(WATCH);
    expect("canonicalUrl" in result).toBe(false);
  });

  test("a canonical for this video is kept", async () => {
    headTag("link", { rel: "canonical", href: "https://www.youtube.com/watch?v=test" });
    headTag("meta", { property: "og:url", content: "https://www.youtube.com/watch?v=test" });
    headTag("meta", { name: "author", content: "This Channel" });
    watchPage({ panel: "open", segments: ["This video."], button: true });
    const result = await settle(getCapture()("article"));

    expect(result.canonicalUrl).toBe(WATCH);
    expect(result.source?.author).toBe("This Channel");
  });

  test("selection mode on a watch page is the selection, no transcript attempt", async () => {
    const pg = watchPage({ panel: "none", button: true, renders: ["Never."] });
    const p = document.querySelector("#comments p");
    if (p !== null) {
      const range = document.createRange();
      range.selectNodeContents(p);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
    const result = await getCapture()("selection");

    expect(result.mode).toBe("selection");
    expect(result.body).toContain("comment section");
    expect(pg.log).toEqual([]);
    window.getSelection()?.removeAllRanges();
  });
});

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
