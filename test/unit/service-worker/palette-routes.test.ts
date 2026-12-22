// The command palette's routes through the service worker.

import { beforeEach, describe, expect, test, vi } from "vitest";
import { addNavigationListener } from "../../../src/browser/tabs.ts";
import {
  CONNECTION_KEY,
  conn,
  freshHarness,
  harness,
  installWorkerHooks,
  jsonRes,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

describe("ambient surfacing", () => {
  const PR_URL = "https://github.com/acme/web/pull/482";
  const OTHER_PR_URL = "https://github.com/acme/web/pull/517";

  /** A `found` resolve answer for the given page, same shape as the existing
   *  "resolve: a recognised page GETs…" test above. */
  function resolveFoundResponse(pageUrl: string): Response {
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
   *  already-installed harness. Unlike the file's own `load()`, this does not
   *  flush via a real setTimeout: fake timers are already active for this whole
   *  describe block (see beforeEach), and every listener this task cares about
   *  is registered synchronously at import time, before the fire-and-forget
   *  startup sequence even begins. */
  async function loadWorker(): Promise<void> {
    vi.resetModules();
    await import("../../../src/background/service-worker.ts");
  }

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

  describe("palette routes", () => {
    // The enclosing block runs on fake timers for the ambient debounce; these
    // routes have none, and `settle()` needs a real clock.
    beforeEach(() => {
      vi.useRealTimers();
    });

    const hookCalls = (): { target: { tabId: number }; args?: unknown[] }[] =>
      harness.executeScript.mock.calls
        .map((c) => c[0] as { target: { tabId: number }; func?: unknown; args?: unknown[] })
        .filter((c) => typeof c.func === "function");

    test("palette-intent calls the hook in the sender's own tab", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab({ kind: "palette-intent", intent: { kind: "deploy" } }, 7);
      await settle();
      const calls = hookCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.target).toEqual({ tabId: 7 });
      expect(calls[0]?.args?.[2]).toEqual({ kind: "deploy" });
    });

    test("ask-page opens the brief page for the sender's own tab", async () => {
      await loadWorker();
      await harness.emitMessageFromTab({ kind: "ask-page" }, 7);
      await settle();
      expect(harness.tabsCreate).toHaveBeenCalledTimes(1);
      expect(harness.tabsCreate).toHaveBeenCalledWith({
        url: "chrome-extension://mock/brief.html?tab=7",
      });
    });

    test("ask-page ignores a tabId in the payload", async () => {
      await loadWorker();
      await harness.emitMessageFromTab({ kind: "ask-page", tabId: 99 }, 7);
      await settle();
      expect(harness.tabsCreate).toHaveBeenCalledWith({
        url: "chrome-extension://mock/brief.html?tab=7",
      });
    });

    test("ask-page with no sender tab opens nothing", async () => {
      await loadWorker();
      await harness.emitMessage({ kind: "ask-page" });
      await settle();
      expect(harness.tabsCreate).not.toHaveBeenCalled();
    });

    test("palette-intent with no sender tab injects nothing", async () => {
      await loadWorker();
      await harness.emitMessage({ kind: "palette-intent", intent: { kind: "deploy" } });
      await settle();
      expect(harness.executeScript).not.toHaveBeenCalled();
    });

    test("a tabId in the payload is ignored", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab(
        { kind: "palette-intent", tabId: 99, intent: { kind: "related", tabId: 99 } },
        7,
      );
      await settle();
      const targets = harness.executeScript.mock.calls.map(
        (c) => (c[0] as { target: { tabId: number } }).target.tabId,
      );
      expect(targets.length).toBeGreaterThan(0);
      expect(targets.every((t) => t === 7)).toBe(true);
    });

    test("extra keys on the intent do not reach the page", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab(
        {
          kind: "palette-intent",
          intent: { kind: "lane", lane: "impact", smuggled: "x" },
        },
        7,
      );
      await settle();
      const calls = hookCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.args?.[2]).toEqual({ kind: "lane", lane: "impact" });
      expect(JSON.stringify(calls[0]?.args)).not.toContain("smuggled");
    });

    test("a selection intent is rebuilt to exactly its three keys", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab(
        {
          kind: "palette-intent",
          intent: { kind: "selection", text: "widget", intent: "define", smuggled: "x" },
        },
        7,
      );
      await settle();
      const calls = hookCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.args?.[2]).toEqual({ kind: "selection", text: "widget", intent: "define" });
      expect(JSON.stringify(calls[0]?.args)).not.toContain("smuggled");
    });

    test("a bare candidates intent is delivered", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab(
        { kind: "palette-intent", intent: { kind: "candidates" } },
        7,
      );
      await settle();
      const calls = hookCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.target).toEqual({ tabId: 7 });
      expect(calls[0]?.args?.[2]).toEqual({ kind: "candidates" });
    });

    test("a malformed palette-intent is not routed", async () => {
      await loadWorker();
      await harness.emitMessageFromTab(
        { kind: "palette-intent", intent: { kind: "lane", lane: "glossary" } },
        7,
      );
      await settle();
      expect(harness.executeScript).not.toHaveBeenCalled();
    });

    test("quick-clip selection runs capture on the sender's tab", async () => {
      await loadWorker();
      harness.storage.set(CONNECTION_KEY, conn);
      harness.executeScript.mockResolvedValue([{ result: undefined }]);
      await harness.emitMessageFromTab({ kind: "quick-clip", mode: "selection" }, 7);
      await settle();
      const targets = harness.executeScript.mock.calls.map(
        (c) => (c[0] as { target: { tabId: number } }).target.tabId,
      );
      expect(targets.length).toBeGreaterThan(0);
      expect(targets.every((t) => t === 7)).toBe(true);
      expect(harness.executeScript).toHaveBeenCalledWith({
        target: { tabId: 7 },
        files: ["capture.js"],
      });
    });

    test("quick-clip with no sender tab does nothing", async () => {
      await loadWorker();
      harness.storage.set(CONNECTION_KEY, conn);
      await harness.emitMessage({ kind: "quick-clip", mode: "article" });
      await settle();
      expect(harness.executeScript).not.toHaveBeenCalled();
      expect(harness.tabsQuery).not.toHaveBeenCalled();
    });
  });
});
