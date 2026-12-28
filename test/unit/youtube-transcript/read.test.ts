// @vitest-environment jsdom
// Reading YouTube's transcript panel, and recognising a watch page.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  isWatchPage,
  readYoutubeTranscript,
  rememberTranscript,
  videoIdOf,
} from "../../../src/capture/youtube-transcript.ts";
import {
  EXPANDED,
  expectNoLeaks,
  HIDDEN,
  observers,
  opts,
  page,
  run,
  segmentHtml,
  TrackedObserver,
} from "./transcript-page.ts";

describe("readYoutubeTranscript", () => {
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

  test("an open panel is read as is: no click, no close, blanks dropped, trimmed", async () => {
    const pg = page({ panel: "open", segments: [" one ", "  ", "two"], button: "visible" });
    expect((await readYoutubeTranscript(document, opts)).pieces).toEqual(["one", "two"]);
    expect(pg.log).toEqual([]);
    expect(pg.panel()?.getAttribute("visibility")).toBe(EXPANDED);
    expectNoLeaks();
  });

  test("a closed panel with stale segments and no button yields nothing", async () => {
    const pg = page({ panel: "closed", segments: ["old video"], button: "none" });
    expect(await run()).toEqual([]);
    expect(pg.log).toEqual(["expand", "collapse"]);
    expectNoLeaks();
  });

  test("a closed panel with stale segments: only the new segments, panel closed after", async () => {
    const pg = page({
      panel: "closed",
      segments: ["old video"],
      button: "visible",
      batches: [{ at: 100, texts: ["new one", "new two"] }],
    });
    expect(await run()).toEqual(["new one", "new two"]);
    expect(pg.log).toEqual(["show", "close"]);
    expect(observers.length).toBeGreaterThan(0);
    expect(pg.panel()?.getAttribute("visibility")).toBe(HIDDEN);
    expectNoLeaks();
  });

  test("a panel that is not in the DOM yet is waited for on the body", async () => {
    const pg = page({
      panel: "none",
      button: "visible",
      batches: [{ at: 100, texts: ["hello"] }],
    });
    expect(await run()).toEqual(["hello"]);
    expect(pg.log).toEqual(["show", "close"]);
    expectNoLeaks();
  });

  test("a collapsed description is expanded, read, then collapsed again", async () => {
    const pg = page({
      panel: "none",
      button: "collapsed",
      batches: [{ at: 100, texts: ["a"] }],
    });
    expect(await run()).toEqual(["a"]);
    expect(pg.log).toEqual(["expand", "show", "close", "collapse"]);
    expectNoLeaks();
  });

  test("segments arriving in two batches are both read", async () => {
    page({
      panel: "none",
      button: "visible",
      batches: [
        { at: 100, texts: ["first"] },
        { at: 350, texts: ["second"] },
      ],
    });
    expect(await run()).toEqual(["first", "second"]);
    expectNoLeaks();
  });

  test("a list emptied during the wait re-arms the settle for its replacement", async () => {
    page({
      panel: "none",
      button: "visible",
      batches: [
        { at: 100, texts: ["a", "b"] },
        { at: 350, texts: ["c", "d"] },
        { at: 500, texts: ["e"] },
      ],
    });
    setTimeout(() => {
      const list = document.querySelector("#segments");
      if (list !== null) list.innerHTML = "";
    }, 200);
    expect(await run()).toEqual(["c", "d", "e"]);
    expectNoLeaks();
  });

  test("a panel closed during the wait re-arms the settle when it reopens", async () => {
    const pg = page({ panel: "none", button: "visible", batches: [{ at: 100, texts: ["a"] }] });
    setTimeout(() => pg.panel()?.setAttribute("visibility", HIDDEN), 200);
    setTimeout(() => {
      const list = pg.panel()?.querySelector("#segments");
      if (list) list.innerHTML = segmentHtml("x", "old");
      pg.panel()?.setAttribute("visibility", EXPANDED);
    }, 380);
    setTimeout(() => {
      pg.panel()
        ?.querySelector("#segments")
        ?.insertAdjacentHTML("beforeend", segmentHtml("y", "old"));
    }, 450);
    expect(await run()).toEqual(["x", "y"]);
    expectNoLeaks();
  });

  test("the settle runs inside the budget: a list still growing at the deadline is read as it is", async () => {
    const batches = Array.from({ length: 20 }, (_, i) => ({ at: 100 + i * 200, texts: [`s${i}`] }));
    page({ panel: "none", button: "visible", batches });
    const p = readYoutubeTranscript(document, { ...opts, timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await p).pieces).toEqual(["s0", "s1", "s2", "s3", "s4"]);
    await vi.advanceTimersByTimeAsync(5000);
    expectNoLeaks();
  });

  test("an already expanded description with no button is left alone", async () => {
    const pg = page({ panel: "none", button: "none", descriptionOpen: true });
    expect(await run()).toEqual([]);
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("no button anywhere yields nothing", async () => {
    const pg = page({ panel: "none", button: "none" });
    expect(await run()).toEqual([]);
    expect(pg.log).toEqual(["expand", "collapse"]);
    expectNoLeaks();
  });

  test("a timeout yields nothing and closes the panel it opened", async () => {
    const pg = page({ panel: "closed", segments: ["old"], button: "visible" });
    expect(await run()).toEqual([]);
    expect(pg.log).toEqual(["show", "close"]);
    expect(pg.panel()?.getAttribute("visibility")).toBe(HIDDEN);
    expectNoLeaks();
  });

  test("a timeout where the panel never opened clicks no close", async () => {
    const pg = page({ panel: "closed", button: "visible", opens: false });
    expect(await run()).toEqual([]);
    expect(pg.log).toEqual(["show"]);
    expectNoLeaks();
  });

  test("page changes that add no segment do not put off the end of the wait", async () => {
    const pg = page({ panel: "closed", button: "visible", batches: [{ at: 100, texts: ["a"] }] });
    const busy = setInterval(() => pg.panel()?.append(document.createElement("i")), 100);
    let pieces: string[] | undefined;
    const read = readYoutubeTranscript(document, opts).then((r) => {
      pieces = r.pieces;
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(pieces).toEqual(["a"]);
    clearInterval(busy);
    await read;
    expectNoLeaks();
  });

  test("a thrown error yields nothing and still restores the description", async () => {
    const pg = page({ panel: "none", button: "collapsed" });
    const button = document.querySelector(
      "ytd-video-description-transcript-section-renderer button",
    ) as HTMLElement;
    button.click = () => {
      throw new Error("boom");
    };
    expect(await run()).toEqual([]);
    expect(pg.log).toEqual(["expand", "collapse"]);
    expectNoLeaks();
  });

  test("the newer layout is read without its timestamp", async () => {
    page({
      panel: "none",
      button: "visible",
      layout: "new",
      batches: [{ at: 100, texts: ["newer"] }],
    });
    expect(await run()).toEqual(["newer"]);
  });

  test("an open panel in the newer layout is read without timestamps", async () => {
    page({ panel: "open", segments: ["x", "y"], button: "none", layout: "new" });
    expect((await readYoutubeTranscript(document, opts)).pieces).toEqual(["x", "y"]);
  });

  test("non-interactive never clicks, even with a button", async () => {
    const pg = page({
      panel: "closed",
      segments: ["old"],
      button: "visible",
      batches: [{ at: 100, texts: ["new"] }],
    });
    expect((await readYoutubeTranscript(document, { ...opts, interactive: false })).pieces).toEqual(
      [],
    );
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("non-interactive reads an open panel", async () => {
    page({ panel: "open", segments: ["a"], button: "visible" });
    expect((await readYoutubeTranscript(document, { ...opts, interactive: false })).pieces).toEqual(
      ["a"],
    );
  });

  test("a re-clip of the same video accepts the stale segments it read last, without waiting", async () => {
    const pg = page({ panel: "closed", segments: ["one", "two"], button: "visible" });
    const last = rememberTranscript("abc", ["one", "two"]);
    let done = false;
    const p = readYoutubeTranscript(document, { ...opts, videoId: "abc", last }).then((r) => {
      done = true;
      return r.pieces;
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
    expect(await p).toEqual(["one", "two"]);
    expect(pg.log).toEqual(["show", "close"]);
    expectNoLeaks();
  });

  test("after moving to another video, the remembered segments are still stale", async () => {
    const pg = page({ panel: "closed", segments: ["one", "two"], button: "visible" });
    const last = rememberTranscript("abc", ["one", "two"]);
    expect(await run({ ...opts, videoId: "xyz", last })).toEqual([]);
    expect(pg.log).toEqual(["show", "close"]);
    expectNoLeaks();
  });

  test("the same video with other segment texts is still stale", async () => {
    page({ panel: "closed", segments: ["one", "changed"], button: "visible" });
    const last = rememberTranscript("abc", ["one", "two"]);
    expect(await run({ ...opts, videoId: "abc", last })).toEqual([]);
    expectNoLeaks();
  });

  test("a panel element replaced during the wait is followed, not waited out", async () => {
    page({ panel: "none", button: "visible" });
    setTimeout(() => {
      const next = document.createElement("ytd-engagement-panel-section-list-renderer");
      next.setAttribute("target-id", "engagement-panel-searchable-transcript");
      next.setAttribute("visibility", EXPANDED);
      next.innerHTML = `<div id="visibility-button"><button>close</button></div><div id="segments">${segmentHtml("swapped", "old")}</div>`;
      document.querySelector("ytd-engagement-panel-section-list-renderer")?.replaceWith(next);
    }, 100);
    let done = false;
    const p = readYoutubeTranscript(document, opts).then((r) => {
      done = true;
      return r.pieces;
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(true);
    expect(await p).toEqual(["swapped"]);
    expectNoLeaks();
  });
});

describe("videoIdOf / rememberTranscript", () => {
  test("the v parameter, or null", () => {
    expect(videoIdOf("https://www.youtube.com/watch?v=abc&t=4")).toBe("abc");
    expect(videoIdOf("https://www.youtube.com/watch")).toBeNull();
    expect(videoIdOf("/watch?v=rel", "https://www.youtube.com/watch?v=x")).toBe("rel");
    expect(videoIdOf("http://[bad")).toBeNull();
  });

  test("a switched read is remembered by both fingerprints", () => {
    expect(rememberTranscript("abc", ["a", "b"], ["x", "y", "z", "w"])).toEqual({
      videoId: "abc",
      head: ["a", "b"],
      count: 2,
      alt: { head: ["x", "y", "z"], count: 4 },
    });
    expect(rememberTranscript("abc", ["a"], [])).toEqual({ videoId: "abc", head: ["a"], count: 1 });
  });

  test("nothing is remembered without a video id or a read", () => {
    expect(rememberTranscript(null, ["a"])).toBeUndefined();
    expect(rememberTranscript("abc", [])).toBeUndefined();
  });
});

describe("isWatchPage", () => {
  test("www.youtube.com/watch only", () => {
    expect(isWatchPage({ hostname: "www.youtube.com", pathname: "/watch" })).toBe(true);
    expect(isWatchPage({ hostname: "m.youtube.com", pathname: "/watch" })).toBe(false);
    expect(isWatchPage({ hostname: "www.youtube.com", pathname: "/shorts/abc" })).toBe(false);
    expect(isWatchPage({ hostname: "youtube.com", pathname: "/watch" })).toBe(false);
    expect(isWatchPage({ hostname: "www.youtube.com", pathname: "/watchlater" })).toBe(false);
  });
});
