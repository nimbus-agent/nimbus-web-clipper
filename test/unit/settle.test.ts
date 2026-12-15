// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SETTLE_MAX_MS, SETTLE_QUIET_MS, waitForSettle } from "../../src/capture/settle";

const OPTS = { quietMs: SETTLE_QUIET_MS, maxMs: SETTLE_MAX_MS };

function track(doc: Document): { done: () => boolean } {
  let finished = false;
  void waitForSettle(doc, OPTS).then(() => {
    finished = true;
  });
  return { done: () => finished };
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "<p id='p'>hello</p>";
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("constants", () => {
  test("values", () => {
    expect(SETTLE_QUIET_MS).toBe(500);
    expect(SETTLE_MAX_MS).toBe(3000);
  });
});

describe("waitForSettle", () => {
  test("resolves at the quiet window with no mutations, not before", async () => {
    const s = track(document);
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("a mutation at 400 ms pushes resolution to 900 ms", async () => {
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    document.body.appendChild(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("a characterData edit of a page text node resets the quiet timer", async () => {
    const text = document.getElementById("p")?.firstChild;
    if (!(text instanceof Text)) throw new Error("fixture: #p has no text node");
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    text.textContent = "changed";
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("constant mutations every 100 ms resolve at the 3,000 ms cap", async () => {
    const s = track(document);
    for (let t = 0; t < 2900; t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      document.body.appendChild(document.createElement("span"));
    }
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.done()).toBe(true);
  });

  test("mutations inside a nimbus- host do not reset the timer", async () => {
    const host = document.createElement("div");
    host.id = "nimbus-toast-host";
    document.body.appendChild(host);
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    host.appendChild(document.createElement("span"));
    await vi.advanceTimersByTimeAsync(99);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("appending a nimbus- host to body does not reset the timer", async () => {
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    const host = document.createElement("div");
    host.id = "nimbus-panel-host";
    document.body.appendChild(host);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.done()).toBe(true);
  });

  test("a form whose id and parentElement a control clobbers still counts as page change", async () => {
    // A real <form> lets a control named "id" or "parentElement" replace those
    // properties ([LegacyOverrideBuiltIns]); jsdom does not, so the clobber is
    // simulated. The id attribute is untouched.
    const form = document.createElement("form");
    form.id = "edit";
    const field = document.createElement("input");
    form.appendChild(field);
    Object.defineProperty(form, "id", { get: () => field });
    Object.defineProperty(form, "parentElement", { get: () => field });
    document.body.appendChild(form);
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    form.appendChild(document.createElement("span"));
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("no body resolves without timers", async () => {
    const doc = document.implementation.createHTMLDocument("x");
    doc.documentElement.removeChild(doc.body);
    expect(doc.body).toBeNull();
    await waitForSettle(doc, OPTS);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("after resolution no timers remain and the observer is disconnected", async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const s = track(document);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.done()).toBe(true);
    expect(disconnect).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("after the cap no timers remain either", async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const s = track(document);
    for (let t = 0; t < 3000; t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      document.body.appendChild(document.createElement("span"));
    }
    expect(s.done()).toBe(true);
    expect(disconnect).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
