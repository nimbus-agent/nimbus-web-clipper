// @vitest-environment jsdom

// A video clipped from its HTML5 caption track.

import "../../../src/capture/capture-in-page.ts";
import { describe, expect, test, vi } from "vitest";
import { SETTLE_QUIET_MS } from "../../../src/capture/settle.ts";
import {
  addMainSection,
  captureSettled,
  getCapture,
  inner,
  LONG_TEXT,
  setArticleDocument,
  setSparseDocument,
  stubInnerText,
  useCapturePageHooks,
} from "./harness.ts";

useCapturePageHooks();

describe("HTML5 caption track", () => {
  interface FakeTrack {
    mode: TextTrackMode;
    cues: Array<{ text: string }> | null;
    modeWrites: TextTrackMode[];
    loaded: boolean;
    element?: HTMLTrackElement;
  }

  /** A `<video>` with one captions `<track>` whose TextTrack is already loaded. */
  function addCaptionedVideo(cues: string[], width = 640, height = 360): FakeTrack {
    const video = document.createElement("video");
    video.getBoundingClientRect = () => ({ width, height }) as DOMRect;
    const el = document.createElement("track");
    el.setAttribute("src", "captions.vtt");
    el.setAttribute("kind", "captions");
    const fake: FakeTrack = {
      mode: "disabled",
      cues: cues.map((text) => ({ text })),
      modeWrites: [],
      loaded: true,
    };
    let mode: TextTrackMode = "disabled";
    const track = {
      get mode(): TextTrackMode {
        return mode;
      },
      set mode(m: TextTrackMode) {
        mode = m;
        fake.mode = m;
        fake.modeWrites.push(m);
      },
      get cues(): Array<{ text: string }> | null {
        return fake.cues;
      },
    };
    Object.defineProperty(el, "track", { value: track, configurable: true });
    Object.defineProperty(el, "readyState", {
      get: () => (fake.loaded ? 2 : 0),
      configurable: true,
    });
    fake.element = el;
    video.append(el);
    document.body.append(video);
    return fake;
  }

  interface TrackSpec {
    srclang?: string;
    default?: boolean;
    errored?: boolean;
    mode?: TextTrackMode;
    cues: string[];
  }
  interface MultiTrack {
    elements: HTMLTrackElement[];
    modes: TextTrackMode[];
    loads: number[];
  }

  /** One laid-out `<video>` with several loaded (or errored) captions `<track>`s. */
  function addTracks(specs: TrackSpec[]): MultiTrack {
    const video = document.createElement("video");
    video.getBoundingClientRect = () => ({ width: 640, height: 360 }) as DOMRect;
    const out: MultiTrack = { elements: [], modes: [], loads: [] };
    specs.forEach((spec, i) => {
      const el = document.createElement("track");
      el.setAttribute("src", `c${i}.vtt`);
      el.setAttribute("kind", "captions");
      if (spec.srclang !== undefined) el.setAttribute("srclang", spec.srclang);
      if (spec.default === true) el.setAttribute("default", "");
      let mode: TextTrackMode = spec.mode ?? "disabled";
      out.modes.push(mode);
      const track = {
        get mode(): TextTrackMode {
          return mode;
        },
        set mode(m: TextTrackMode) {
          mode = m;
          out.modes[i] = m;
          if (m === "hidden") out.loads[i] = (out.loads[i] ?? 0) + 1;
        },
        cues: spec.errored === true ? null : spec.cues.map((text) => ({ text })),
      };
      Object.defineProperty(el, "track", { value: track, configurable: true });
      Object.defineProperty(el, "readyState", {
        get: () => (spec.errored === true ? 3 : 2),
        configurable: true,
      });
      out.elements.push(el);
      video.append(el);
    });
    document.body.append(video);
    return out;
  }

  const TWO_TRACKS: TrackSpec[] = [
    { srclang: "en", default: true, cues: ["English words."] },
    { srclang: "he", cues: ["Hebrew words."] },
  ];

  test("transcriptLang he picks the he track and stamps source.lang", async () => {
    setSparseDocument();
    const t = addTracks(TWO_TRACKS);
    const result = await captureSettled("article", "readable", { transcriptLang: "he" });

    expect(result.body).toBe("Hebrew words.");
    expect(result.source).toEqual({ lang: "he" });
    expect(t.modes).toEqual(["disabled", "disabled"]);
  });

  test("source.lang is the trimmed srclang as written", async () => {
    setSparseDocument();
    addTracks([
      { srclang: " pt-BR ", cues: ["Ola."] },
      { srclang: "en", default: true, cues: ["Hi."] },
    ]);
    const result = await captureSettled("article", "readable", { transcriptLang: "pt" });

    expect(result.body).toBe("Ola.");
    expect(result.source?.lang).toBe("pt-BR");
  });

  test("a preferred track that errors falls back to today's track, the page's own lang", async () => {
    setSparseDocument();
    const t = addTracks([
      { srclang: "en", default: true, cues: ["English words."] },
      { srclang: "he", errored: true, cues: [] },
    ]);
    const result = await captureSettled("article", "readable", { transcriptLang: "he" });

    expect(result.body).toBe("English words.");
    expect(result.transcript).toBe("track");
    expect(result.source).toBeUndefined();
    expect(t.modes).toEqual(["disabled", "disabled"]);
  });

  test("a preferred track that is today's choice is tried once", async () => {
    setSparseDocument();
    const t = addTracks([{ srclang: "he", default: true, errored: true, cues: [] }]);
    const result = await captureSettled("article", "readable", { transcriptLang: "he" });

    expect(t.loads[0]).toBe(1);
    expect(result.body).toBe("http://localhost:3000/");
  });

  /** A laid-out video whose `<track>`s have no `TextTrack` behind them, as jsdom leaves them. */
  function addBareTracks(...srclangs: string[]): void {
    const video = document.createElement("video");
    video.getBoundingClientRect = () => ({ width: 640, height: 360 }) as DOMRect;
    for (const srclang of srclangs) {
      const el = document.createElement("track");
      el.setAttribute("src", `${srclang}.vtt`);
      el.setAttribute("srclang", srclang);
      video.append(el);
    }
    document.body.append(video);
  }

  test.each([
    ["the wanted track and the page's", ["en", "he"]],
    ["the only track", ["en"]],
  ])("%s with no TextTrack behind it: the page's bookmark", async (_name, srclangs) => {
    setSparseDocument();
    addBareTracks(...srclangs);
    const result = await captureSettled("article", "readable", { transcriptLang: "he" });

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
  });

  test("transcriptLang page gives today's track", async () => {
    setSparseDocument();
    addTracks(TWO_TRACKS);
    const result = await captureSettled("article", "readable", { transcriptLang: "page" });

    expect(result.body).toBe("English words.");
    expect(result.source).toBeUndefined();
  });

  test("a non-interactive capture ignores the preference", async () => {
    setSparseDocument();
    addTracks([
      { srclang: "en", default: true, mode: "hidden", cues: ["English words."] },
      { srclang: "he", mode: "hidden", cues: ["Hebrew words."] },
    ]);
    const result = await getCapture()("article", "readable", {
      interactive: false,
      transcriptLang: "he",
    });

    expect(result.body).toBe("English words.");
    expect(result.source?.lang).not.toBe("he");
  });

  test("the page moving during the preferred track's wait is the new page's bookmark", async () => {
    setSparseDocument();
    const t = addTracks([
      { srclang: "en", default: true, cues: ["English words."] },
      { srclang: "he", errored: true, cues: [] },
    ]);
    const heTrack = t.elements[1]?.track as { mode: TextTrackMode };
    const proto = Object.getOwnPropertyDescriptor(heTrack, "mode");
    const read = proto?.get?.bind(heTrack) ?? (() => "disabled");
    const write = proto?.set?.bind(heTrack) ?? (() => undefined);
    Object.defineProperty(heTrack, "mode", {
      get: read,
      set(m: TextTrackMode) {
        write(m);
        window.history.pushState({}, "", "/moved");
      },
      configurable: true,
    });
    const result = await captureSettled("article", "readable", { transcriptLang: "he" });

    expect(result.url).toBe("http://localhost:3000/moved");
    expect(result.body).toBe("http://localhost:3000/moved");
    expect(result.transcript).toBeUndefined();
    expect(t.loads[0]).toBeUndefined();
    expect(t.modes[0]).toBe("disabled");
  });

  test("an article with a captioned video keeps its article; the track is untouched", async () => {
    setArticleDocument();
    const track = addCaptionedVideo(["Never read."]);
    const result = await getCapture()("article");

    expect(result.body).toContain("local-first index");
    expect(result.body).not.toContain("Never read.");
    expect("transcript" in result).toBe(false);
    expect(track.modeWrites).toEqual([]);
  });

  test("no article and a captioned video: the track's cues are the clip", async () => {
    setSparseDocument();
    const track = addCaptionedVideo(["Hello <b>there</b>.", "General &amp; Kenobi."]);
    const result = await captureSettled("article");

    expect(result).toEqual({
      url: "http://localhost:3000/",
      title: "Sparse Page",
      mode: "article",
      body: "Hello there. General & Kenobi.",
      readableFound: true,
      transcript: "track",
    });
    // Switched to hidden to load it, then put back.
    expect(track.modeWrites).toEqual(["hidden", "disabled"]);
    expect(track.mode).toBe("disabled");
  });

  test("a non-interactive capture never switches a disabled track", async () => {
    setSparseDocument();
    const track = addCaptionedVideo(["Hidden words."]);
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
    expect(track.modeWrites).toEqual([]);
  });

  test("a captioned video whose track has no cues falls through, here to the bookmark", async () => {
    setSparseDocument();
    addCaptionedVideo([]);
    const result = await captureSettled("article");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
  });

  test("a video that is not laid out is not the main video", async () => {
    setSparseDocument();
    const track = addCaptionedVideo(["Offscreen."], 0, 0);
    const result = await captureSettled("article");

    expect(result.body).toBe("http://localhost:3000/");
    expect(track.modeWrites).toEqual([]);
  });

  test("the full shape on a non-YouTube page never reads the track", async () => {
    setSparseDocument();
    inner.setInnerText(document.body, "");
    const track = addCaptionedVideo(["Not in full shape."]);
    const result = await captureSettled("article", "full");
    expect(result.body).toBe("http://localhost:3000/");
    expect(track.modeWrites).toEqual([]);
  });

  test("a URL change while the track loads: no transcript, the new URL's bookmark", async () => {
    setSparseDocument();
    const track = addCaptionedVideo(["Old page words."]);
    track.loaded = false;
    vi.useFakeTimers();
    const pending = getCapture()("article");
    // Past the settle wait first, so the move happens while the TRACK loads.
    await vi.advanceTimersByTimeAsync(SETTLE_QUIET_MS + 1);
    window.history.pushState({}, "", "/elsewhere");
    document.title = "Elsewhere";
    track.loaded = true;
    track.element?.dispatchEvent(new Event("load"));
    const result = await pending;

    expect(result.url).toBe("http://localhost:3000/elsewhere");
    expect(result.title).toBe("Elsewhere");
    expect(result.body).toBe("http://localhost:3000/elsewhere");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
  });

  test("a main section that renders while the track loads is still found", async () => {
    setSparseDocument();
    const track = addCaptionedVideo([]);
    track.loaded = false;
    vi.useFakeTimers();
    const pending = getCapture()("article");
    // Past the settle wait, so the <main> lands while the TRACK loads.
    await vi.advanceTimersByTimeAsync(SETTLE_QUIET_MS + 1);
    addMainSection(LONG_TEXT);
    track.loaded = true;
    track.element?.dispatchEvent(new Event("load"));
    const result = await pending;

    expect(result.body).toBe(LONG_TEXT);
    expect(result.fallback).toBe("main");
  });

  test("a thin page whose captioned video has no cues falls through to the page text", async () => {
    setSparseDocument();
    addCaptionedVideo([]);
    stubInnerText(document.body, LONG_TEXT);
    const result = await captureSettled("article");

    expect(result.body).toBe(LONG_TEXT);
    expect(result.fallback).toBe("page");
    expect("transcript" in result).toBe(false);
  });

  test("a thin page whose captioned video has cues: the transcript, no fallback", async () => {
    setSparseDocument();
    addCaptionedVideo(["Spoken words."]);
    stubInnerText(document.body, LONG_TEXT);
    const result = await captureSettled("article");

    expect(result.body).toBe("Spoken words.");
    expect(result.transcript).toBe("track");
    expect("fallback" in result).toBe(false);
  });

  test("nothing at all: the bookmark", async () => {
    setSparseDocument();
    const result = await captureSettled("article");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
  });
});
