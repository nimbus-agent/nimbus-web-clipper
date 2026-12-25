// @vitest-environment jsdom
// Which engagement panel the transcript is read from: a watch page has several,
// and the transcript does not always open in the one that carries its name.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { readYoutubeTranscript } from "../../../src/capture/youtube-transcript.ts";
import {
  EXPANDED,
  expectNoLeaks,
  HIDDEN,
  observers,
  opts,
  segmentHtml,
  TrackedObserver,
} from "./transcript-page.ts";

const OLD_ID = "engagement-panel-searchable-transcript";
const MODERN_ID = "PAmodern_transcript_view";

interface PanelInit {
  /** The panel's `target-id`; `null` for the panel YouTube gives none ("In this video"). */
  id: string | null;
  open?: boolean;
  segments?: string[];
}

/** The watch page's panels, all under one `#panels` holder as on the live page. */
function panels(inits: PanelInit[], log: string[]): Element[] {
  const holder = document.createElement("div");
  holder.id = "panels";
  const made = inits.map((init) => {
    const p = document.createElement("ytd-engagement-panel-section-list-renderer");
    if (init.id !== null) p.setAttribute("target-id", init.id);
    p.setAttribute("visibility", init.open === true ? EXPANDED : HIDDEN);
    p.innerHTML = `<div id="visibility-button"><button>close</button></div><div id="segments">${(init.segments ?? []).map((t) => segmentHtml(t, "new")).join("")}</div>`;
    p.querySelector("#visibility-button button")?.addEventListener("click", () => {
      log.push(`close ${init.id ?? "no-id"}`);
      p.setAttribute("visibility", HIDDEN);
    });
    holder.append(p);
    return p;
  });
  document.body.append(holder);
  return made;
}

/** A rendered "Show transcript" button that, 50 ms after its click, opens `target` with `texts`. */
function showButton(target: () => Element | undefined, texts: string[], log: string[]): void {
  const section = document.createElement("ytd-video-description-transcript-section-renderer");
  const button = document.createElement("button");
  button.getBoundingClientRect = () => ({ width: 80, height: 20 }) as DOMRect;
  button.addEventListener("click", () => {
    log.push("show");
    setTimeout(() => {
      const panel = target();
      if (panel === undefined) return;
      panel.setAttribute("visibility", EXPANDED);
      panel
        .querySelector("#segments")
        ?.insertAdjacentHTML("beforeend", texts.map((t) => segmentHtml(t, "new")).join(""));
    }, 50);
  });
  section.append(button);
  document.body.append(section);
}

/** The read, and whether it was over after `withinMs` (well inside the 5 s deadline). */
async function readWithin(withinMs: number): Promise<{ pieces: string[]; done: boolean }> {
  let done = false;
  const p = readYoutubeTranscript(document, opts).then((r) => {
    done = true;
    return r.pieces;
  });
  await vi.advanceTimersByTimeAsync(withinMs);
  const finished = done;
  await vi.advanceTimersByTimeAsync(opts.timeoutMs + 1000);
  return { pieces: await p, done: finished };
}

describe("the panel the transcript is read from", () => {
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

  test("the newer transcript panel is read, and closed again, with the older one left empty beside it", async () => {
    const log: string[] = [];
    const [modern, old] = panels([{ id: MODERN_ID }, { id: "comments" }, { id: OLD_ID }], log);
    showButton(() => modern, ["one", "two"], log);
    const read = await readWithin(1000);
    expect(read.pieces).toEqual(["one", "two"]);
    // Not waited out: the older panel, found first, never opens.
    expect(read.done).toBe(true);
    expect(log).toEqual(["show", `close ${MODERN_ID}`]);
    expect(modern?.getAttribute("visibility")).toBe(HIDDEN);
    expect(old?.getAttribute("visibility")).toBe(HIDDEN);
    expectNoLeaks();
  });

  test("a transcript that opens in a panel with no id is read, and that panel closed again", async () => {
    const log: string[] = [];
    const made = panels([{ id: MODERN_ID }, { id: null }, { id: OLD_ID }], log);
    showButton(() => made[1], ["in this video"], log);
    const read = await readWithin(1000);
    expect(read.pieces).toEqual(["in this video"]);
    expect(read.done).toBe(true);
    expect(log).toEqual(["show", "close no-id"]);
    expectNoLeaks();
  });

  test("an open panel with no id that holds the transcript is read as is: no click, no close", async () => {
    const log: string[] = [];
    panels(
      [{ id: MODERN_ID }, { id: null, open: true, segments: ["a", "b"] }, { id: OLD_ID }],
      log,
    );
    showButton(() => undefined, [], log);
    expect((await readYoutubeTranscript(document, opts)).pieces).toEqual(["a", "b"]);
    expect(log).toEqual([]);
    expectNoLeaks();
  });

  test("a panel the user opened, still loading, is read once it fills and is left open", async () => {
    const log: string[] = [];
    const made = panels([{ id: MODERN_ID }, { id: null, open: true }, { id: OLD_ID }], log);
    showButton(() => made[1], ["loaded late"], log);
    const read = await readWithin(1000);
    expect(read.pieces).toEqual(["loaded late"]);
    // The click was this capture's; the panel was the user's, so no close.
    expect(log).toEqual(["show"]);
    expect(made[1]?.getAttribute("visibility")).toBe(EXPANDED);
    expectNoLeaks();
  });

  test("a panel open before the capture is left open when YouTube swaps its element", async () => {
    const log: string[] = [];
    const made = panels([{ id: MODERN_ID, open: true }, { id: OLD_ID }], log);
    showButton(
      () => {
        const next = made[0]?.cloneNode(true) as Element;
        next.querySelector("#visibility-button button")?.addEventListener("click", () => {
          log.push("close swapped");
        });
        made[0]?.replaceWith(next);
        return next;
      },
      ["after the swap"],
      log,
    );
    const read = await readWithin(1000);
    expect(read.pieces).toEqual(["after the swap"]);
    expect(log).toEqual(["show"]);
    expectNoLeaks();
  });

  test("an open panel that holds no transcript is not taken for it", async () => {
    const log: string[] = [];
    const [modern] = panels([{ id: MODERN_ID }, { id: "comments", open: true }], log);
    showButton(() => modern, ["said"], log);
    const read = await readWithin(1000);
    expect(read.pieces).toEqual(["said"]);
    expect(log).toEqual(["show", `close ${MODERN_ID}`]);
    expectNoLeaks();
  });

  test("the previous video's segments in one closed panel are not read when another panel opens", async () => {
    const log: string[] = [];
    const [modern] = panels(
      [{ id: MODERN_ID }, { id: null, segments: ["previous video"] }, { id: OLD_ID }],
      log,
    );
    showButton(() => modern, ["this video"], log);
    expect((await readWithin(1000)).pieces).toEqual(["this video"]);
    expectNoLeaks();
  });

  test("a closed panel reopened with the segments it held is still stale", async () => {
    const log: string[] = [];
    const made = panels([{ id: MODERN_ID, segments: ["previous video"] }, { id: OLD_ID }], log);
    showButton(() => made[0], [], log);
    const read = await readWithin(1000);
    expect(read.pieces).toEqual([]);
    expect(read.done).toBe(false);
    expect(log).toEqual(["show", `close ${MODERN_ID}`]);
    expectNoLeaks();
  });

  test("a timestamp is never part of the text", async () => {
    const log: string[] = [];
    panels([{ id: MODERN_ID, open: true, segments: ["only the words"] }], log);
    const pieces = (await readYoutubeTranscript(document, opts)).pieces;
    expect(pieces).toEqual(["only the words"]);
    expect(pieces.join(" ")).not.toMatch(/0:01|1 second/);
  });
});
