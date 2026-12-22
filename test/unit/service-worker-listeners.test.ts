// The service worker's event registrations. A browser drops the event that woke
// an MV3 worker unless its listener is added in the worker's first turn, so each
// one has to be in place before any startup work runs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

const EVENTS = [
  "runtime.onInstalled",
  "contextMenus.onClicked",
  "runtime.onMessage",
  "commands.onCommand",
  "tabs.onUpdated",
  "tabs.onRemoved",
  "alarms.onAlarm",
] as const;

/** Every registration and every startup call, in the order the worker makes them. */
function recordCalls(harness: ChromeHarness): string[] {
  const calls: string[] = [];
  const root = (globalThis as unknown as { chrome: Record<string, Record<string, unknown>> })
    .chrome;
  for (const path of EVENTS) {
    const [area, event] = path.split(".") as [string, string];
    const target = root[area]?.[event] as { addListener: (cb: unknown) => void };
    const add = target.addListener;
    target.addListener = (cb: unknown): void => {
      calls.push(path);
      add(cb);
    };
  }
  harness.setBadgeBackgroundColor.mockImplementation(async () => {
    calls.push("startup");
  });
  return calls;
}

describe("service worker listener registration", () => {
  let harness: ChromeHarness;

  beforeEach(() => {
    harness = installChromeMock();
    vi.resetModules();
  });

  afterEach(() => {
    harness.restore();
  });

  it("adds each listener once, in order, before the startup work", async () => {
    const calls = recordCalls(harness);
    await import("../../src/background/service-worker.ts");
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([...EVENTS, "startup"]);
  });
});
