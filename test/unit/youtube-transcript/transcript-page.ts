// A fake watch page with YouTube's transcript panel, and the reads run against it.

import { expect, vi } from "vitest";
import {
  type ReadYoutubeOptions,
  readYoutubeTranscript,
  type YoutubeRead,
} from "../../../src/capture/youtube-transcript.ts";
import { type FakeMenu, installLanguageMenu, type MenuInit } from "../helpers/youtube-menu.ts";

export const EXPANDED = "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED";
export const HIDDEN = "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN";

function size(el: Element, width: number, height: number): void {
  el.getBoundingClientRect = () => ({ width, height }) as DOMRect;
}

type Layout = "old" | "new";

export function segmentHtml(text: string, layout: Layout): string {
  return layout === "old"
    ? `<ytd-transcript-segment-renderer><div class="segment-timestamp">0:01</div><yt-formatted-string class="segment-text">${text}</yt-formatted-string></ytd-transcript-segment-renderer>`
    : // The newer layout as the live watch page had it on 2026-12-25: two timestamp elements, then the text.
      `<transcript-segment-view-model class="ytwTranscriptSegmentViewModelHost"><div aria-hidden="true" class="ytwTranscriptSegmentViewModelTimestamp">0:01</div><div class="ytwTranscriptSegmentViewModelTimestampA11yLabel">1 second</div><span class="ytAttributedStringHost ytAttributedStringLinkInheritColor" role="text">${text}</span></transcript-segment-view-model>`;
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
  /** The panel's language menu, installed when the panel is made. */
  menu?: MenuInit;
}

interface Page {
  log: string[];
  panel(): Element | null;
  menu(): FakeMenu | undefined;
}

export function page(init: PageInit): Page {
  const layout = init.layout ?? "old";
  const log: string[] = [];
  let menu: FakeMenu | undefined;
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
    if (init.menu !== undefined) {
      menu = installLanguageMenu(p, init.menu, log, (ts) =>
        ts.map((t) => segmentHtml(t, layout)).join(""),
      );
    }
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
  return { log, panel, menu: () => menu };
}

/** Every MutationObserver the reader makes, and whether it is still connected. */
export const observers: Array<{ connected: boolean }> = [];
export class TrackedObserver extends MutationObserver {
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

export const opts = { interactive: true, timeoutMs: 5000, settleMs: 300 };

export async function run(o: ReadYoutubeOptions = opts): Promise<string[]> {
  const p = readYoutubeTranscript(document, o);
  await vi.advanceTimersByTimeAsync(o.timeoutMs + 1000);
  return (await p).pieces;
}

/** A read with a language switch and its restore: three waits, each within the deadline. */
export async function runSwitch(o: ReadYoutubeOptions): Promise<YoutubeRead> {
  const p = readYoutubeTranscript(document, o);
  await vi.advanceTimersByTimeAsync(o.timeoutMs * 3 + 1000);
  return p;
}

export function expectNoLeaks(): void {
  expect(vi.getTimerCount()).toBe(0);
  expect(observers.every((o) => !o.connected)).toBe(true);
}
