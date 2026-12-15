// @vitest-environment jsdom
// test/unit/youtube-transcript.test.ts
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  isWatchPage,
  type ReadYoutubeOptions,
  readYoutubeTranscript,
  rememberTranscript,
  videoIdOf,
} from "../../src/capture/youtube-transcript.ts";

const EXPANDED = "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED";
const HIDDEN = "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN";

function size(el: Element, width: number, height: number): void {
  el.getBoundingClientRect = () => ({ width, height }) as DOMRect;
}

type Layout = "old" | "new";

function segmentHtml(text: string, layout: Layout): string {
  return layout === "old"
    ? `<ytd-transcript-segment-renderer><div class="segment-timestamp">0:01</div><yt-formatted-string class="segment-text">${text}</yt-formatted-string></ytd-transcript-segment-renderer>`
    : `<transcript-segment-view-model><div class="ytwTranscriptSegmentViewModelTimestamp">0:01</div><span class="yt-core-attributed-string">${text}</span></transcript-segment-view-model>`;
}

interface PageInit {
  /** Whether a transcript panel is in the DOM before the capture, and its state. */
  panel: "none" | "closed" | "open";
  /** Segments already inside the panel. */
  segments?: string[];
  /** The "Show transcript" button: absent, rendered, or zero-size until the description expands. */
  button: "none" | "visible" | "collapsed";
  /** What the page renders after the button is clicked: batches at the given delays. */
  batches?: Array<{ at: number; texts: string[] }>;
  /** Whether a click on the button opens the panel at all. */
  opens?: boolean;
  layout?: Layout;
  /** The description is already expanded by the user (its expander is hidden). */
  descriptionOpen?: boolean;
}

interface Page {
  log: string[];
  panel(): Element | null;
}

function page(init: PageInit): Page {
  const layout = init.layout ?? "old";
  const log: string[] = [];
  const buttonHtml =
    init.button === "none"
      ? ""
      : "<ytd-video-description-transcript-section-renderer><button>Show transcript</button></ytd-video-description-transcript-section-renderer>";
  document.body.innerHTML = `<div id="description"><button id="expand">more</button><button id="collapse">less</button>${buttonHtml}</div>`;

  const makePanel = (visibility: string): Element => {
    const p = document.createElement("ytd-engagement-panel-section-list-renderer");
    p.setAttribute("target-id", "engagement-panel-searchable-transcript");
    p.setAttribute("visibility", visibility);
    p.innerHTML = `<div id="visibility-button"><button>close</button></div><div id="segments">${(init.segments ?? []).map((t) => segmentHtml(t, layout)).join("")}</div>`;
    p.querySelector("#visibility-button button")?.addEventListener("click", () => {
      log.push("close");
      p.setAttribute("visibility", HIDDEN);
    });
    document.body.append(p);
    return p;
  };
  if (init.panel !== "none") makePanel(init.panel === "open" ? EXPANDED : HIDDEN);

  const panel = (): Element | null =>
    document.querySelector("ytd-engagement-panel-section-list-renderer");

  const button = document.querySelector("ytd-video-description-transcript-section-renderer button");
  if (button !== null) {
    size(button, init.button === "visible" ? 80 : 0, init.button === "visible" ? 20 : 0);
    button.addEventListener("click", () => {
      log.push("show");
      if (init.opens === false) return;
      setTimeout(() => {
        (panel() ?? makePanel(HIDDEN)).setAttribute("visibility", EXPANDED);
      }, 50);
      for (const batch of init.batches ?? []) {
        setTimeout(() => {
          const list = panel()?.querySelector("#segments");
          list?.insertAdjacentHTML(
            "beforeend",
            batch.texts.map((t) => segmentHtml(t, layout)).join(""),
          );
        }, batch.at);
      }
    });
  }
  const expand = document.querySelector("#expand");
  const collapse = document.querySelector("#collapse");
  const setDescription = (open: boolean): void => {
    if (expand !== null) size(expand, open ? 0 : 40, open ? 0 : 20);
    if (collapse !== null) size(collapse, open ? 40 : 0, open ? 20 : 0);
  };
  setDescription(init.descriptionOpen === true);
  expand?.addEventListener("click", () => {
    log.push("expand");
    setDescription(true);
    if (button !== null) size(button, 80, 20);
  });
  collapse?.addEventListener("click", () => {
    log.push("collapse");
    setDescription(false);
    if (button !== null) size(button, 0, 0);
  });
  return { log, panel };
}

/** Every MutationObserver the reader makes, and whether it is still connected. */
const observers: Array<{ connected: boolean }> = [];
class TrackedObserver extends MutationObserver {
  state = { connected: false };
  constructor(cb: MutationCallback) {
    super(cb);
    observers.push(this.state);
  }
  override observe(target: Node, options?: MutationObserverInit): void {
    this.state.connected = true;
    super.observe(target, options);
  }
  override disconnect(): void {
    this.state.connected = false;
    super.disconnect();
  }
}

const opts = { interactive: true, timeoutMs: 5000, settleMs: 300 };

async function run(o: ReadYoutubeOptions = opts): Promise<string[]> {
  const p = readYoutubeTranscript(document, o);
  await vi.advanceTimersByTimeAsync(o.timeoutMs + 1000);
  return p;
}

function expectNoLeaks(): void {
  expect(vi.getTimerCount()).toBe(0);
  expect(observers.every((o) => !o.connected)).toBe(true);
}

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
    expect(await readYoutubeTranscript(document, opts)).toEqual(["one", "two"]);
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
    expect(await p).toEqual(["s0", "s1", "s2", "s3", "s4"]);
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
    expect(await readYoutubeTranscript(document, opts)).toEqual(["x", "y"]);
  });

  test("non-interactive never clicks, even with a button", async () => {
    const pg = page({
      panel: "closed",
      segments: ["old"],
      button: "visible",
      batches: [{ at: 100, texts: ["new"] }],
    });
    expect(await readYoutubeTranscript(document, { ...opts, interactive: false })).toEqual([]);
    expect(pg.log).toEqual([]);
    expectNoLeaks();
  });

  test("non-interactive reads an open panel", async () => {
    page({ panel: "open", segments: ["a"], button: "visible" });
    expect(await readYoutubeTranscript(document, { ...opts, interactive: false })).toEqual(["a"]);
  });

  test("a re-clip of the same video accepts the stale segments it read last, without waiting", async () => {
    const pg = page({ panel: "closed", segments: ["one", "two"], button: "visible" });
    const last = rememberTranscript("abc", ["one", "two"]);
    let done = false;
    const p = readYoutubeTranscript(document, { ...opts, videoId: "abc", last }).then((r) => {
      done = true;
      return r;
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
      return r;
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
