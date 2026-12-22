// A fake YouTube watch page, with its transcript panel, for the capture to read.

import { afterEach, beforeEach, vi } from "vitest";
import type { CaptureResult } from "../../../src/shared/types.ts";
import { installInnerText } from "../helpers/dom-stubs.ts";
import { type FakeMenu, installLanguageMenu, type MenuInit } from "../helpers/youtube-menu.ts";

export const inner = installInnerText();

export type CaptureFn = (
  mode: string,
  shape?: string,
  opts?: { interactive?: boolean; transcriptLang?: unknown },
) => Promise<CaptureResult>;

export function getCapture(): CaptureFn {
  return (globalThis as unknown as { __nimbusCapture: CaptureFn }).__nimbusCapture;
}

export const EXPANDED = "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED";
export const HIDDEN = "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN";
export const WATCH = "https://www.youtube.com/watch?v=test";

export function size(el: Element, width: number, height: number): void {
  el.getBoundingClientRect = () => ({ width, height }) as DOMRect;
}

export const ARTICLE_TEXT =
  "This long comment section paragraph is the kind of watch-page text that Readability " +
  "or the full-page reader would happily take for the article, which is exactly what a " +
  "transcript clip must never fall back to when the transcript itself cannot be read. ";

export interface PageInit {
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

export function segmentsHtml(texts: readonly string[]): string {
  return texts
    .map(
      (t) =>
        `<ytd-transcript-segment-renderer><div class="segment-text">${t}</div></ytd-transcript-segment-renderer>`,
    )
    .join("");
}

/** A watch page with comment-like prose, and YouTube's transcript machinery. */
export function watchPage(init: PageInit): { log: string[]; menu(): FakeMenu | undefined } {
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

export function headTag(tag: "link" | "meta", attrs: Record<string, string>): void {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.head.append(el);
}

export async function settle<T>(p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(6000);
  return p;
}

/** A capture with a language switch and its restore: three waits, each within the deadline. */
export async function settleSwitch<T>(p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(16000);
  return p;
}

/** Fake timers and a clean watch page before each test. */
export function useWatchPageHooks(): void {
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
}
