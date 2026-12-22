// The service-worker suite's shared setup. Importing the module under test
// registers its listeners against `globalThis.chrome`, so each test installs a
// FRESH chrome mock and resets the module cache *before* importing, then drives
// the freshly-registered listeners via the harness.
import { afterEach, beforeEach, vi } from "vitest";
import type { QueuedClip } from "../../../src/shared/queue.ts";
import type { CaptureResult, Connection } from "../../../src/shared/types.ts";
import { type ChromeHarness, installChromeMock } from "../helpers/chrome-mock.ts";

// Real storage keys (see connection-store.ts / clip-queue-store.ts) and the
// alarm names. FLUSH_ALARM is a local const in service-worker.ts, not
// exported, so it's mirrored here as a literal; AGENT_POLL_ALARM IS exported
// but is mirrored the same way for consistency with FLUSH_ALARM's convention.
export const FLUSH_ALARM = "flush-clip-queue";
export const AGENT_POLL_ALARM = "nimbus-agent-poll";
export const CONNECTION_KEY = "connection";
export const QUEUE_KEY = "clipQueue";
// Mirrored the same way: a local const in passage-store.ts, not exported.
export const PASSAGES_KEY = "passages";

export const conn: Connection = {
  origin: "http://127.0.0.1:8765",
  token: "tok-abc",
  label: "chrome",
  pairedAt: 1,
};

export const capture: CaptureResult = {
  url: "https://ex.com/p",
  title: "T",
  mode: "article",
  body: "b",
  readableFound: true,
};

export function queued(url: string): QueuedClip {
  return {
    payload: { url, title: url, mode: "article", body: "b", tags: [], capturedAt: 1 },
    queuedAt: 1,
    attempts: 0,
  };
}

export function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Flush pending promise chains that aren't awaited by the caller (alarm/command
 * listeners, the fire-and-forget startup sequence). Real macrotask ticks — not
 * fake timers — so every layer of chained storage/fetch awaits gets a turn. */
export async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

export let harness: ChromeHarness;
const originalFetch = globalThis.fetch;

/** A new chrome mock as `harness`, for a block that seeds and imports by hand. */
export function freshHarness(): ChromeHarness {
  harness = installChromeMock();
  return harness;
}

/** Install a fresh chrome mock, optionally seed its storage BEFORE the module
 * is imported (so the fire-and-forget startup sequence sees it), reset the
 * module cache, import the service worker (registering its listeners against
 * the fresh mock), and let the startup sequence settle. */
export async function load(seed?: (h: ChromeHarness) => void): Promise<ChromeHarness> {
  harness = installChromeMock();
  seed?.(harness);
  vi.resetModules();
  await import("../../../src/background/service-worker.ts");
  await settle();
  return harness;
}

// Every REAL timer a test schedules, so afterEach can cancel the ones still
// pending. vi.resetModules() gives each test a fresh worker module, but the
// previous one is not torn down: its timers keep running, and they reach
// `chrome.*` through the global — which by then is the NEXT test's mock. The
// quick-clip toast's 1.5 s badge restore (feedback.ts) is the one that bit: it
// fired mid-way through a later rate-limit test and ran the old module's
// syncQueueState against that test's queue and pause, adding a delayed alarm
// write the test (rightly) says must not happen. Whether it landed inside that
// test depended only on how long the tests between took, so it failed under
// full-suite load and passed alone. Fake timers need no tracking: uninstalling
// them drops whatever they still hold.
const realSetTimeout = globalThis.setTimeout;
const pendingRealTimers = new Set<ReturnType<typeof setTimeout>>();

/** Registers the per-test timer tracking and teardown. Call once, at the top of each file. */
export function installWorkerHooks(): void {
  beforeEach(() => {
    globalThis.setTimeout = ((
      handler: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      const id = realSetTimeout(
        (...a: unknown[]) => {
          pendingRealTimers.delete(id);
          handler(...a);
        },
        ms,
        ...args,
      );
      pendingRealTimers.add(id);
      return id;
    }) as typeof setTimeout;
  });

  afterEach(() => {
    harness.restore();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    // vi.restoreAllMocks() does NOT reset timers. Restoring here — rather than as
    // each fake-timer test's own last statement — means a test that fails (and
    // exits before reaching that statement) does not leave Date/setTimeout faked
    // for every test that runs after it.
    vi.useRealTimers();
    for (const id of pendingRealTimers) {
      clearTimeout(id);
    }
    pendingRealTimers.clear();
    globalThis.setTimeout = realSetTimeout;
  });
}
