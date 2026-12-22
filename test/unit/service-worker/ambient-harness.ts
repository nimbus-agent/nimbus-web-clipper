// The ambient describe's pages, gateway resolve stub and fake-timer setup.
import { beforeEach, vi } from "vitest";
import { addNavigationListener } from "../../../src/browser/tabs.ts";
import { CONNECTION_KEY, conn, freshHarness, harness, jsonRes } from "./worker-harness.ts";

export const PR_URL = "https://github.com/acme/web/pull/482";

export const OTHER_PR_URL = "https://github.com/acme/web/pull/517";

/** A `found` resolve answer for the given page, same shape as the existing
 *  "resolve: a recognised page GETs…" test in page-routes.test.ts. */
export function resolveFoundResponse(pageUrl: string): Response {
  return jsonRes(200, {
    found: true,
    matchKind: "exact",
    item: {
      id: pageUrl,
      service: "github",
      type: "pr",
      title: "Add thing",
      url: pageUrl,
      modified_at: 5,
    },
  });
}

/** Load the worker module fresh, registering its listeners against the
 *  already-installed harness. Unlike `load()` in worker-harness.ts, this does not
 *  flush via a real setTimeout: fake timers are already active for this whole
 *  describe block (see installAmbientHooks), and every listener this task cares about
 *  is registered synchronously at import time, before the fire-and-forget
 *  startup sequence even begins. */
export async function loadWorker(): Promise<void> {
  vi.resetModules();
  await import("../../../src/background/service-worker.ts");
}

/** Advance past the 600ms debounce and let the resulting resolve settle. */
export async function settleAmbient(): Promise<void> {
  await vi.advanceTimersByTimeAsync(700);
}

/** Registers the paired, resolve-stubbed, fake-timer setup. Call inside the describe. */
export function installAmbientHooks(): void {
  beforeEach(() => {
    freshHarness();
    harness.storage.set(CONNECTION_KEY, conn);
    // Keep tabsGet truthful across navigations: decideAmbient re-reads the tab's
    // CURRENT url via tabUrl only after its resolve settles, and the overtaken-run
    // test needs that read to reflect whichever navigation happened most recently,
    // not a fixed fixture value.
    addNavigationListener((nav) => {
      harness.tabsGet.mockResolvedValue({ url: nav.url });
    });
    // The gateway stub for /v1/items/resolve: a `found` outcome for either PR,
    // gated through takeResolveGate so holdNextResolve can hold one call open.
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const gate = harness.takeResolveGate();
      if (gate !== undefined) {
        await gate;
      }
      const u = String(url);
      if (u.includes(encodeURIComponent(PR_URL))) {
        return resolveFoundResponse(PR_URL);
      }
      if (u.includes(encodeURIComponent(OTHER_PR_URL))) {
        return resolveFoundResponse(OTHER_PR_URL);
      }
      return jsonRes(404, {});
    });
    // Fake timers from the START of the test — the debounce's setTimeout is
    // scheduled synchronously inside emitTabUpdated, so the clock it runs on
    // must already be the fake one by the time that call happens.
    vi.useFakeTimers();
  });
}
