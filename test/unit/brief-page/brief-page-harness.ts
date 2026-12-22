// Mounts src/brief/brief.ts in jsdom and drives it. `brief-view.test.ts` covers
// what the DOM looks like; the tests using this cover what the page DOES.
//
// The page binds its listeners as a MODULE-EVALUATION side effect, so the
// fixture must exist before the import and every test re-imports through
// `vi.resetModules()` — a second import of a live module would drive the
// previous test's listeners against a detached DOM.
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { BriefReport } from "../../../src/shared/brief-report.ts";
import { type ChromeHarness, installChromeMock } from "../helpers/chrome-mock.ts";

export const FIXTURE = `
  <main class="brief">
    <section id="composer"></section>
    <section id="preview" hidden>
      <div id="preview-body"></div>
      <button id="run" type="button">Send</button>
    </section>
    <section id="state"></section>
  </main>
`;

export const TABS = {
  named: [
    { id: 1, url: "https://example.com/a", title: "A" },
    { id: 2, url: "https://example.com/b", title: "B" },
  ],
  hiddenCount: 0,
  questions: ["Where do these contradict each other?"],
  enumerationFailed: false,
};

export const REPORT: BriefReport = {
  summary: "They disagree about the rollout date.",
  findings: [],
  conflicts: [],
  gaps: [],
  synthesis: { model: "llama-3", remote: false },
};

export let harness: ChromeHarness;

export function $(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (node === null) {
    throw new Error(`missing #${id}`);
  }
  return node;
}

/** A row's box, found by its PICK ID — `tab:<id>` or `passages:<url>`. */
export function pickBox(id: string): HTMLInputElement {
  const box = document.querySelector<HTMLInputElement>(
    `#composer input[type="checkbox"][value="${id}"]`,
  );
  if (box === null) {
    throw new Error(`no checkbox for ${id}`);
  }
  return box;
}

export function checkbox(tabId: number): HTMLInputElement {
  return pickBox(`tab:${tabId}`);
}

/**
 * `.click()` rather than a synthetic MouseEvent: a checkbox's pre-click
 * activation behaviour TOGGLES `checked`, so assigning it first and then
 * dispatching flips it back and the delegated handler sees the opposite of what
 * the test asked for.
 */
export function tick(box: HTMLInputElement, checked: boolean): void {
  if (box.checked !== checked) {
    box.click();
  }
}

export function pickQuestion(): void {
  const button = document.querySelector<HTMLButtonElement>("#composer button[data-question]");
  button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

export function click(id: string): void {
  $(id).dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

/** Load the page module against the current fixture and let its initial
 *  `loadTabs()` settle. */
export async function loadPage(opts: { search?: string; rows?: number } = {}): Promise<void> {
  // The page reads `?tab=` at start-up. jsdom's location survives
  // `vi.resetModules()`, so it is set here and reset in `afterEach`.
  window.history.replaceState(null, "", `/brief.html${opts.search ?? ""}`);
  document.body.innerHTML = FIXTURE;
  vi.resetModules();
  await import("../../../src/brief/brief.ts");
  await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "brief-tabs" }));
  await vi.waitFor(() =>
    expect(document.querySelectorAll("#composer .brief__tabs input")).toHaveLength(opts.rows ?? 2),
  );
}

/** Select both tabs and a question — the state from which Send is meaningful. */
export async function compose(): Promise<void> {
  tick(checkbox(1), true);
  tick(checkbox(2), true);
  pickQuestion();
  await vi.waitFor(() => expect($("preview").hidden).toBe(false));
}

/**
 * Window listeners added by the page module during a test.
 *
 * Every test imports a FRESH copy of brief.ts (`vi.resetModules()`), and each
 * copy adds a `focus` listener to the one shared jsdom window. Left in place, a
 * later test's `focus` makes every earlier copy reload too — and each paints its
 * own stale state into the same `#composer`, so the last one to answer wins.
 * They are recorded here and removed after each test.
 */
let windowListeners: Array<[string, EventListenerOrEventListenerObject, unknown]> = [];
const realAddEventListener = window.addEventListener.bind(window);

/** Registers the per-test chrome mock and listener teardown. Call once, at the top of each file. */
export function installBriefPageHooks(): void {
  beforeEach(() => {
    harness = installChromeMock();
    harness.sendMessage.mockResolvedValue(TABS);
    windowListeners = [];
    window.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      windowListeners.push([type, listener, options]);
      realAddEventListener(type, listener, options);
    }) as typeof window.addEventListener;
  });

  afterEach(() => {
    for (const [type, listener, options] of windowListeners) {
      window.removeEventListener(type, listener, options as boolean | EventListenerOptions);
    }
    window.addEventListener = realAddEventListener;
    harness.restore();
    window.history.replaceState(null, "", "/brief.html");
  });
}
