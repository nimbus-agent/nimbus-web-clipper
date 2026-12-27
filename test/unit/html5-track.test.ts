// @vitest-environment jsdom
// test/unit/html5-track.test.ts
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  chooseTrack,
  isUsableTrack,
  mainVideo,
  preferredTrack,
  readTrack,
  type TrackSeam,
} from "../../src/capture/html5-track.ts";

function html(body: string, lang = ""): Document {
  const doc = document.implementation.createHTMLDocument("t");
  doc.documentElement.setAttribute("lang", lang);
  doc.body.innerHTML = body;
  return doc;
}

function size(el: Element, width: number, height: number): void {
  el.getBoundingClientRect = () => ({ width, height }) as DOMRect;
}

describe("isUsableTrack", () => {
  const track = (attrs: string): HTMLTrackElement => {
    const doc = html(`<video><track ${attrs}></video>`);
    return doc.querySelector("track") as HTMLTrackElement;
  };
  test("needs a non-empty src", () => {
    expect(isUsableTrack(track('src="a.vtt"'))).toBe(true);
    expect(isUsableTrack(track(""))).toBe(false);
    expect(isUsableTrack(track('src=""'))).toBe(false);
  });
  test("kind absent, subtitles and captions are usable; metadata is not", () => {
    expect(isUsableTrack(track('src="a" kind="subtitles"'))).toBe(true);
    expect(isUsableTrack(track('src="a" kind="captions"'))).toBe(true);
    expect(isUsableTrack(track('src="a" kind="metadata"'))).toBe(false);
  });
});

describe("mainVideo", () => {
  const withTrack = '<track src="a.vtt">';
  test("ignores a zero-area video", () => {
    const doc = html(`<video>${withTrack}</video>`);
    size(doc.querySelector("video") as Element, 0, 100);
    expect(mainVideo(doc)).toBeNull();
  });
  test("ignores a video with no usable track", () => {
    const doc = html('<video><track></video><video><track src="a" kind="metadata"></video>');
    for (const v of doc.querySelectorAll("video")) size(v, 100, 100);
    expect(mainVideo(doc)).toBeNull();
  });
  test("the largest wins", () => {
    const doc = html(`<video id="a">${withTrack}</video><video id="b">${withTrack}</video>`);
    size(doc.querySelector("#a") as Element, 100, 100);
    size(doc.querySelector("#b") as Element, 200, 100);
    expect(mainVideo(doc)?.id).toBe("b");
  });
  test("a video in an open shadow root, nested ones included, is found", () => {
    const outer = document.createElement("div");
    const inner = document.createElement("div");
    outer.attachShadow({ mode: "open" }).append(inner);
    inner.attachShadow({ mode: "open" }).innerHTML = `<video id="s">${withTrack}</video>`;
    document.body.append(outer);
    size(inner.shadowRoot?.querySelector("video") as Element, 100, 100);
    expect(mainVideo(document)?.id).toBe("s");
    outer.remove();
  });
  test("a video in a closed shadow root is not looked for", () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<video>${withTrack}</video>`;
    document.body.append(host);
    size(root.querySelector("video") as Element, 100, 100);
    expect(mainVideo(document)).toBeNull();
    host.remove();
  });
  test("a tie goes to the first in document order", () => {
    const doc = html(`<video id="a">${withTrack}</video><video id="b">${withTrack}</video>`);
    for (const v of doc.querySelectorAll("video")) size(v, 100, 100);
    expect(mainVideo(doc)?.id).toBe("a");
  });
});

describe("chooseTrack", () => {
  const video = (tracks: string): HTMLVideoElement =>
    html(`<video>${tracks}</video>`).querySelector("video") as HTMLVideoElement;
  const ids = (el: HTMLTrackElement | null): string | undefined => el?.id;

  test("matches the primary subtag case-insensitively", () => {
    const v = video('<track id="fr" src="a" srclang="fr"><track id="en" src="b" srclang="en-GB">');
    expect(ids(chooseTrack(v, "EN-us"))).toBe("en");
    expect(ids(chooseTrack(v, "en"))).toBe("en");
  });
  test("an empty lang does not match an empty srclang", () => {
    const v = video('<track id="x" src="a"><track id="d" src="b" default>');
    expect(ids(chooseTrack(v, ""))).toBe("d");
  });
  test("falls back to default, then to the first", () => {
    const v = video(
      '<track id="a" src="a" srclang="fr"><track id="b" src="b" srclang="de" default>',
    );
    expect(ids(chooseTrack(v, "en"))).toBe("b");
    const w = video('<track id="a" src="a" srclang="fr"><track id="b" src="b" srclang="de">');
    expect(ids(chooseTrack(w, "en"))).toBe("a");
  });
  test("a video with no usable track has none to choose", () => {
    expect(chooseTrack(video('<track src="a" kind="metadata">'), "en")).toBeNull();
    expect(chooseTrack(video(""), "en")).toBeNull();
  });
  test("skips unusable tracks", () => {
    const v = video('<track id="m" src="a" srclang="en" kind="metadata"><track id="a" src="b">');
    expect(ids(chooseTrack(v, "en"))).toBe("a");
  });
});

interface Fake extends TrackSeam {
  readyState: number;
  cues: ArrayLike<unknown> | null;
  settle(): void;
  listeners: number;
}

function fake(init: {
  mode: TextTrackMode;
  readyState?: number;
  cues?: ArrayLike<unknown> | null;
}): Fake {
  const cbs = new Set<() => void>();
  const seam: Fake = {
    mode: init.mode,
    readyState: init.readyState ?? 0,
    cues: init.cues ?? null,
    get listeners() {
      return cbs.size;
    },
    onSettled(cb) {
      cbs.add(cb);
      return () => cbs.delete(cb);
    },
    settle() {
      for (const cb of [...cbs]) cb();
    },
  };
  return seam;
}

const ident = (s: string): string => s;
const opts = { interactive: true, timeoutMs: 5000, clean: ident };

describe("readTrack", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("reads at once when already loaded, restoring the mode", async () => {
    const seam = fake({ mode: "disabled", readyState: 2, cues: [{ text: "a" }, { text: "b" }] });
    expect(await readTrack(seam, opts)).toEqual(["a", "b"]);
    expect(seam.mode).toBe("disabled");
    expect(seam.listeners).toBe(0);
  });

  test("disabled becomes hidden, settles, reads, then goes back", async () => {
    const seam = fake({ mode: "disabled" });
    const p = readTrack(seam, opts);
    expect(seam.mode).toBe("hidden");
    seam.readyState = 2;
    seam.cues = [{ text: "hi" }];
    seam.settle();
    expect(await p).toEqual(["hi"]);
    expect(seam.mode).toBe("disabled");
    expect(seam.listeners).toBe(0);
  });

  test("captions the user turns on during the wait stay on", async () => {
    const seam = fake({ mode: "disabled" });
    const p = readTrack(seam, opts);
    expect(seam.mode).toBe("hidden");
    seam.mode = "showing";
    seam.readyState = 2;
    seam.cues = [{ text: "hi" }];
    seam.settle();
    expect(await p).toEqual(["hi"]);
    expect(seam.mode).toBe("showing");
  });

  test("a track the capture never switched is left as the user set it", async () => {
    const seam = fake({ mode: "showing" });
    const p = readTrack(seam, opts);
    seam.mode = "disabled";
    await vi.advanceTimersByTimeAsync(5000);
    expect(await p).toEqual([]);
    expect(seam.mode).toBe("disabled");
  });

  test("a track that refuses to be switched yields nothing and is not waited on", async () => {
    const seam = fake({ mode: "disabled", readyState: 2, cues: [{ text: "a" }] });
    Object.defineProperty(seam, "mode", {
      get: (): TextTrackMode => "disabled",
      set() {
        throw new Error("denied");
      },
    });
    expect(await readTrack(seam, opts)).toEqual([]);
    expect(seam.listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("an error yields nothing and restores", async () => {
    const seam = fake({ mode: "disabled" });
    const p = readTrack(seam, opts);
    seam.readyState = 3;
    seam.settle();
    expect(await p).toEqual([]);
    expect(seam.mode).toBe("disabled");
    expect(seam.listeners).toBe(0);
  });

  test("a timeout yields nothing, restores and detaches", async () => {
    const seam = fake({ mode: "disabled" });
    const p = readTrack(seam, opts);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await p).toEqual([]);
    expect(seam.mode).toBe("disabled");
    expect(seam.listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a state change between attaching and checking is seen", async () => {
    const seam = fake({ mode: "disabled" });
    const attach = seam.onSettled.bind(seam);
    seam.onSettled = (cb) => {
      const off = attach(cb);
      seam.readyState = 2;
      seam.cues = [{ text: "late" }];
      return off;
    };
    expect(await readTrack(seam, opts)).toEqual(["late"]);
  });

  test("skips a cue without string text", async () => {
    const seam = fake({
      mode: "showing",
      readyState: 2,
      cues: [{ text: "a" }, {}, { text: 3 }, null, { text: "b" }],
    });
    expect(await readTrack(seam, opts)).toEqual(["a", "b"]);
  });

  test("applies the cleaner", async () => {
    const seam = fake({ mode: "hidden", readyState: 2, cues: [{ text: "a" }] });
    expect(await readTrack(seam, { ...opts, clean: (s) => s.toUpperCase() })).toEqual(["A"]);
  });

  test("non-interactive on a disabled track reads nothing and never waits", async () => {
    const seam = fake({ mode: "disabled", cues: [{ text: "a" }] });
    expect(await readTrack(seam, { ...opts, interactive: false })).toEqual([]);
    expect(seam.mode).toBe("disabled");
    expect(seam.listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("non-interactive reads a showing track that has cues", async () => {
    const seam = fake({ mode: "showing", readyState: 2, cues: [{ text: "a" }] });
    expect(await readTrack(seam, { ...opts, interactive: false })).toEqual(["a"]);
    expect(seam.mode).toBe("showing");
  });

  test("non-interactive on a hidden track with no cues yields nothing", async () => {
    const seam = fake({ mode: "hidden", cues: null });
    expect(await readTrack(seam, { ...opts, interactive: false })).toEqual([]);
  });

  test("non-interactive never reads a track still loading: a partial transcript is not one", async () => {
    const seam = fake({ mode: "hidden", readyState: 1, cues: [{ text: "first cue only" }] });
    expect(await readTrack(seam, { ...opts, interactive: false })).toEqual([]);
    expect(seam.mode).toBe("hidden");
    expect(seam.listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("non-interactive on a track already in error yields nothing", async () => {
    const seam = fake({ mode: "showing", readyState: 3, cues: [] });
    expect(await readTrack(seam, { ...opts, interactive: false })).toEqual([]);
  });

  test("a track already in error settles at once: no 5 s wait, mode restored", async () => {
    const seam = fake({ mode: "disabled", readyState: 3 });
    let done = false;
    const p = readTrack(seam, opts).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(await p).toEqual([]);
    expect(seam.mode).toBe("disabled");
    expect(seam.listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("an error seen between attaching and checking ends the wait at once", async () => {
    const seam = fake({ mode: "disabled" });
    const attach = seam.onSettled.bind(seam);
    seam.onSettled = (cb) => {
      const off = attach(cb);
      seam.readyState = 3;
      return off;
    };
    let done = false;
    const p = readTrack(seam, opts).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(await p).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("preferredTrack", () => {
  const video = (tracks: string): HTMLVideoElement =>
    html(`<video>${tracks}</video>`).querySelector("video") as HTMLVideoElement;
  const srclangOf = (t: HTMLTrackElement | null): string | null =>
    t?.getAttribute("srclang") ?? null;

  test("follows the wanted order, not the page's", () => {
    const v = video('<track src="a" srclang="en" default><track src="b" srclang="he">');
    expect(srclangOf(preferredTrack(v, ["he", "en"]))).toBe("he");
    expect(srclangOf(preferredTrack(v, ["en", "he"]))).toBe("en");
  });
  test("matches an aliased subtag", () => {
    const v = video('<track src="a" srclang="iw"><track src="b" srclang="en">');
    expect(srclangOf(preferredTrack(v, ["he"]))).toBe("iw");
  });
  test("matches on the primary subtag", () => {
    const v = video('<track src="a" srclang="pt-BR">');
    expect(srclangOf(preferredTrack(v, ["pt"]))).toBe("pt-BR");
  });
  test("an empty wanted list gives null", () => {
    expect(preferredTrack(video('<track src="a" srclang="en">'), [])).toBeNull();
  });
  test("an unusable track is skipped", () => {
    const v = video('<track src="a" srclang="he" kind="chapters">');
    expect(preferredTrack(v, ["he"])).toBeNull();
  });
});
