// The injected panel under jsdom: how to load it, reach into its shadow root and click
// its controls, and the per-test chrome fake those helpers answer from.

import { afterEach, beforeEach, expect, vi } from "vitest";
import { PANEL_INTENT_HOOK } from "../../../src/shared/panel-host.ts";
import type { RelatedHit } from "../../../src/shared/types.ts";
import { type ChromeHarness, installChromeMock } from "../helpers/chrome-mock.ts";
import {
  recordClickListeners,
  stopRecordingClickListeners,
  trustedClick,
} from "../helpers/trusted-click.ts";

// panel-in-page.ts is an injected content script: it runs its mount/self-toggle
// logic as a module-level side effect on import (see the file's final lines).
// Re-injection is simulated here by resetting the module registry and
// re-importing — the same way the browser re-runs the injected script.
export const MODULE_PATH = "../../../src/panel/panel-in-page.ts";
export const HOST_ID = "nimbus-related-host";

export let harness: ChromeHarness;

export async function loadPanel(): Promise<void> {
  vi.resetModules();
  await import(MODULE_PATH);
}

/** Flushes pending microtasks (chained `await`s in the click handlers under
 *  test) via a real macrotask tick — Node drains the microtask queue fully
 *  before any queued macrotask runs, so one tick is enough regardless of how
 *  deep the awaited chain is (e.g. fetch -> re-resolve). */
export async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Advances FAKE timers by `ms`, awaiting any promise chains a fired timer
 *  kicks off along the way — the panel's agent-state poll reschedules its own
 *  next tick from inside an async callback, so the plain synchronous
 *  `vi.advanceTimersByTime` would fire a timer without ever letting that
 *  callback's `await sendMessage(...)` resolve. Callers must have
 *  `vi.useFakeTimers()` active already. */
export async function advanceTimers(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

export function host(): HTMLElement | null {
  return document.getElementById(HOST_ID);
}

/** Call a hook the mounted panel exposes on its host element, by its SHARED
 *  name — the lookup `callIntentHook` (browser/scripting.ts) performs. */
export function callHook(name: string, ...args: unknown[]): unknown {
  const fn = (host() as (HTMLElement & Record<string, unknown>) | null)?.[name];
  if (typeof fn !== "function") {
    throw new Error(`no ${name} hook on the panel host`);
  }
  return (fn as (...a: unknown[]) => unknown)(...args);
}

/** Hand the mounted panel an intent, as the worker's `deliverIntent` does. */
export function applyIntent(intent: unknown): void {
  callHook(PANEL_INTENT_HOOK, intent);
}

export function shadow(): ShadowRoot | null {
  return host()?.shadowRoot ?? null;
}

/** The RELATED lane's status line. Scoped to the lane on purpose: since the panel
 *  grew a recognition header, that header carries its own `__status` element and
 *  an unscoped query would return it instead. */
export function status(): string | null | undefined {
  return shadow()?.querySelector(".nimbus-related__lane .nimbus-related__status")?.textContent;
}

/** The recognition header's text — surface line plus item/status. */
export function headerText(): string | null | undefined {
  return shadow()?.querySelector(".nimbus-related__header-state")?.textContent;
}

/** Mounts the panel with a stubbed "resolve" response (and an empty "related"
 *  response), waiting for the header to settle past "Checking Nimbus…". Returns
 *  the shadow root so callers can query/click into the rendered header. */
export async function mountPanelWithResolve(resolveResponse: unknown): Promise<ShadowRoot> {
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    const kind = (message as { kind?: string }).kind;
    if (kind === "resolve") {
      return resolveResponse;
    }
    return { kind: "related", ok: true, items: [] };
  });

  await loadPanel();
  await vi.waitFor(() => {
    expect(headerText()).not.toContain("Checking Nimbus");
  });

  const root = shadow();
  if (root === null) {
    throw new Error("panel shadow root not found");
  }
  return root;
}

/**
 * Mounts the panel with a scripted SEQUENCE of responses per message kind, and
 * records each "resolve"/"fetch" kind sent (in order) into `sent` — the
 * assertion surface for "exactly one fetch, ever". "related" traffic is
 * answered with a fixed empty response and deliberately NOT recorded: it fires
 * in parallel with every mount and isn't part of the fetch state machine under
 * test, so recording it would make `sent` an unpredictable interleave instead
 * of the ordered ["resolve", "fetch", ...] trace these tests assert on.
 *
 * Each kind's array is consumed in order; once exhausted, its last entry
 * repeats for any further call of that kind (a recovery resolve after a single
 * scripted miss keeps returning that same miss).
 *
 * Returns the panel's BODY element (not the full shadow root) so callers can
 * do `panel.querySelector("button")` unambiguously — the shadow root's first
 * button is the panel's own close control, which lives outside the body.
 */
export async function mountPanelWithScript(
  sent: string[],
  script: {
    readonly resolve?: unknown[];
    readonly fetch?: unknown[];
    readonly capture?: unknown[];
    readonly clip?: unknown[];
  },
): Promise<HTMLElement> {
  const counters: Record<string, number> = {};
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    const kind = (message as { kind?: string }).kind;
    if (kind === "related") {
      return { kind: "related", ok: true, items: [] };
    }
    if (kind !== "resolve" && kind !== "fetch" && kind !== "capture" && kind !== "clip") {
      throw new Error(`mountPanelWithScript: unscripted message kind ${String(kind)}`);
    }
    sent.push(kind);
    const responses = script[kind] ?? [];
    const i = counters[kind] ?? 0;
    counters[kind] = i + 1;
    return responses[Math.min(i, responses.length - 1)];
  });

  await loadPanel();
  await vi.waitFor(() => {
    expect(headerText()).not.toContain("Checking Nimbus");
  });

  const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
  if (body === null || body === undefined) {
    throw new Error("panel body not found");
  }
  return body;
}

/**
 * Selects the panel's Fetch button — by CLASS, not position. Once a fetch
 * preview can be open, "the first button in the panel" is ambiguous between
 * this control and the preview's own Send/Cancel (see the fetch-state-machine
 * describe block in fetch.test.ts), so every caller that means "click Fetch" must say so
 * by class, never `panel.querySelector("button")`.
 */
export function clickFetch(root: ParentNode): void {
  root.querySelector<HTMLButtonElement>("button.nimbus-related__fetch")?.click();
}

/** Selects the open preview's Send (confirm) control — by class, for the same
 *  reason as `clickFetch` above. A TRUSTED click: Send acts only on
 *  `event.isTrusted` (`requireTrusted`), and jsdom's `.click()` is untrusted. */
export function clickPreviewSend(root: ParentNode): void {
  trustedClick(root.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send"));
}

/** Selects the open preview's Cancel control — by class, for the same reason
 *  as `clickFetch` above. */
export function clickPreviewCancel(root: ParentNode): void {
  root.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-cancel")?.click();
}

/** Selects the capture offer — by CLASS, for the same reason as `clickFetch`:
 *  once a confirm preview can be open, "the first button in the panel" is
 *  ambiguous. */
export function clickCapture(root: ParentNode): void {
  trustedClick(root.querySelector<HTMLButtonElement>("button.nimbus-related__capture"));
}

/** Selects the captured header's "Update this copy" control — by class, same
 *  reason as `clickFetch` above. */
export function clickRecapture(root: ParentNode): void {
  trustedClick(root.querySelector<HTMLButtonElement>("button.nimbus-related__recapture"));
}

export const hit: RelatedHit = {
  id: "1",
  title: "Doc",
  service: "drive",
  snippet: "a snippet",
  url: "https://ex.com/d",
};

/** A fresh document and chrome fake before each test; the panel closed after it. */
export function usePanelHooks(): void {
  beforeEach(() => {
    // Fresh <html> on every test: drops any host/listeners a prior test left behind
    // and resets document.title (the <title> element lives in <head>).
    document.documentElement.innerHTML = "<head></head><body></body>";
    window.getSelection()?.removeAllRanges();
    harness = installChromeMock();
    recordClickListeners();
  });

  afterEach(() => {
    // Most tests leave the panel mounted; its Escape keydown listener lives on
    // `document` and only detaches via the host's own teardown hook. Close it
    // deterministically here, before the next test's beforeEach resets the DOM —
    // otherwise stale document-level listeners accumulate across tests (the
    // "Escape closes the panel" test in mount.test.ts would then pass partly by luck).
    // No-op when no panel is mounted.
    const el = host();
    const closePanel = (el as unknown as { __nimbusClose?: () => void } | null)?.__nimbusClose;
    closePanel?.();
    harness.restore();
    stopRecordingClickListeners();
    // A successful agent-run schedules a real in-worker poll timer via setTimeout;
    // vi.resetModules() does not cancel it. Restoring real timers here — rather
    // than as each fake-timer test's own last statement — means a test that fails
    // (and exits before reaching that statement) does not leave setTimeout faked
    // for every test that runs after it. Mirrors service-worker.test.ts's afterEach.
    vi.useRealTimers();
  });
}
