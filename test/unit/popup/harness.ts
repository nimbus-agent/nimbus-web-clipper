// The popup under jsdom: its markup fixture, a booted page against a chrome fake, and the
// clicks and reads the tests drive it with.

import { afterEach, beforeEach, expect, vi } from "vitest";
import type { CaptureResult } from "../../../src/shared/types.ts";
import { type ChromeHarness, installChromeMock } from "../helpers/chrome-mock.ts";

export const FIXTURE = `
  <main class="popup">
    <p id="lookup" hidden></p>
    <input id="tags" type="text" />
    <fieldset id="tag-suggestions" aria-label="Recent tags" hidden></fieldset>
    <div class="popup__actions">
      <button id="clip-page" type="button">Clip page</button>
      <button id="clip-selection" type="button">Clip selection</button>
      <button id="clip-as-pdf" type="button" hidden>Clip as PDF</button>
    </div>
    <fieldset id="capture-shape">
      <label><input type="radio" name="capture-shape" value="readable" checked /> Readable</label>
      <label><input type="radio" name="capture-shape" value="full" /> Full page</label>
    </fieldset>
    <section id="preview" hidden>
      <h2>This is what gets sent</h2>
      <div id="preview-body"></div>
      <div class="preview__actions">
        <button id="preview-confirm" type="button">Send to Nimbus</button>
        <button id="preview-cancel" type="button">Cancel</button>
      </div>
    </section>
    <button id="show-related" type="button">Show related</button>
    <section id="queue" hidden>
      <h2>Waiting to sync (<span id="queue-count">0</span>)</h2>
      <div id="queue-list"></div>
      <button id="queue-retry-all" type="button">Retry all</button>
    </section>
    <output id="status"></output>
    <div id="scope-guidance" hidden></div>
  </main>
`;

export const ARTICLE_CAPTURE: CaptureResult = {
  url: "https://example.com/article",
  title: "An Article",
  mode: "article",
  body: "article body",
  readableFound: true,
};

export let harness: ChromeHarness;

export function statusText(): string {
  return document.getElementById("status")?.textContent ?? "";
}

export function click(id: string): void {
  document.getElementById(id)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

/**
 * The preview defaults ON, so every pre-existing clip test below now lands on
 * the preview instead of sending straight away. This waits for it and clicks
 * through, so those tests keep exercising send()'s behaviour unchanged.
 */
export async function confirmPreview(): Promise<void> {
  await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
  click("preview-confirm");
}

/** Stubs the two-step capture the way every existing clip test in this file does. */
export function stubCapture(): void {
  harness.executeScript
    .mockResolvedValueOnce([{ result: "text/html" }])
    .mockResolvedValueOnce([{ result: undefined }])
    .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
}

/**
 * Re-boots the popup against a different page, after the shared beforeEach,
 * and waits for the reboot's two load-time reads (the queue and the
 * never-clip-twice lookup) so a test's queued replies are not consumed by them.
 */
export async function rebootWith(markup: string = FIXTURE): Promise<void> {
  const before = harness.sendMessage.mock.calls.length;
  document.body.innerHTML = markup;
  document.dispatchEvent(new Event("DOMContentLoaded"));
  await vi.waitFor(() =>
    expect(harness.sendMessage.mock.calls.length).toBeGreaterThanOrEqual(before + 2),
  );
}

export function previewSection(): HTMLElement {
  const el = document.getElementById("preview");
  if (!(el instanceof HTMLElement)) {
    throw new Error("missing #preview");
  }
  return el;
}

export function clipKinds(): string[] {
  return harness.sendMessage.mock.calls
    .map((c) => (c[0] as { kind?: string }).kind)
    .filter((k): k is string => k === "clip");
}

/** A booted popup and a fresh chrome fake before each test. */
export function usePopupHooks(): void {
  beforeEach(async () => {
    harness = installChromeMock();
    document.body.innerHTML = FIXTURE;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    // Let the two reads fired from DOMContentLoaded — refreshQueue() and the
    // never-clip-twice lookup — settle before each test configures its own mock
    // sequencing.
    await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(2));
  });

  afterEach(() => {
    harness.restore();
  });
}
