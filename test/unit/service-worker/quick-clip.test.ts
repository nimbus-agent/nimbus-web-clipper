// Quick clip from the keyboard commands and the context menu.

import { describe, expect, test, vi } from "vitest";
import type { Connection } from "../../../src/shared/types.ts";
import type { ChromeHarness } from "../helpers/chrome-mock.ts";
import {
  CONNECTION_KEY,
  conn,
  FLUSH_ALARM,
  harness,
  installWorkerHooks,
  jsonRes,
  load,
  QUEUE_KEY,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

describe("quick clip — context menu + shortcut routes", () => {
  /** Seed the harness so a quick clip on a normal page runs end to end: a paired
   * connection, an active tab, a capture.js result, and a 200 from the gateway.
   * The executeScript queue is: the content-type probe → capture.js file inject →
   * the capture func (whose result is read) → toast.js inject → the toast func.
   * The hotkey and menu read the target's live URL with `tabs.get` first. */
  function seedQuickClip(h: ChromeHarness, mode: "article" | "selection" = "article"): void {
    h.storage.set(CONNECTION_KEY, conn);
    h.tabsQuery.mockResolvedValue([{ id: 5, url: "https://ex.com/a", title: "A" }]);
    h.tabsGet.mockResolvedValue({ url: "https://ex.com/a", title: "A" });
    h.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([
        {
          result: {
            url: "https://ex.com/a",
            title: "A",
            mode,
            body: "b",
            readableFound: true,
          },
        },
      ])
      .mockResolvedValue([{ result: undefined }]);
  }

  test("registers every context menu on startup (removeAll before create)", async () => {
    await load();

    expect(harness.contextMenusRemoveAll).toHaveBeenCalled();
    expect(harness.contextMenusCreate).toHaveBeenCalledTimes(7);
    const ids = harness.contextMenusCreate.mock.calls.map((c) => (c[0] as { id: string }).id);
    expect(ids).toEqual([
      "clip-page",
      "clip-selection",
      "show-related",
      "define-selection",
      "related-to-selection",
      "still-used-selection",
      "add-passage",
    ]);
  });

  test("onInstalled re-registers the menus (removeAll first, no duplicate ids)", async () => {
    await load();
    harness.contextMenusCreate.mockClear();
    harness.contextMenusRemoveAll.mockClear();

    harness.emitInstalled();
    await settle();

    expect(harness.contextMenusRemoveAll).toHaveBeenCalled();
    expect(harness.contextMenusCreate).toHaveBeenCalledTimes(7);
  });

  test("clip-page command captures the active tab and posts a clip", async () => {
    await load();
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitCommand("clip-page");
    await settle();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/v1/clips",
      expect.objectContaining({ method: "POST" }),
    );
    // Confirmed in page: toast.js injected into the same tab, then invoked.
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 5 },
      files: ["toast.js"],
    });
    // …and the state actually handed to the page is the success toast, worded like
    // the popup. This is the user-visible contract of the whole feature.
    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { tabId: 5 },
        args: [{ variant: "success", text: "Saved to Nimbus." }],
      }),
    );
  });

  test("clip-page with the remembered shape full captures full and the toast says so", async () => {
    await load();
    harness.storage.set("capture-shape", "full");
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 5 },
        args: ["article", "full", { interactive: true, transcriptLang: "browser" }],
      }),
    );
    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { tabId: 5 },
        args: [{ variant: "success", text: "Saved to Nimbus (full page)." }],
      }),
    );
  });

  test("a badge-sync failure does not swallow the success toast", async () => {
    await load();
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));
    // syncQueueState()'s badge write blows up right after the clip succeeds.
    harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [{ variant: "success", text: "Saved to Nimbus." }],
      }),
    );
  });

  // One clip pipeline serves both entry points, and so does its reconcile: a quick
  // clip that QUEUED (the gateway is down) and whose badge sync then fails must still
  // leave the queue a wakeup — otherwise the "will sync" toast it shows would wait
  // for the next worker start instead.
  test("a queued quick clip whose badge sync fails still arms the flush alarm", async () => {
    await load();
    seedQuickClip(harness);
    harness.alarmsCreate.mockClear();
    harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));
    globalThis.fetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [{ variant: "offline", text: "Saved offline — will sync when Nimbus is back." }],
      }),
    );
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
    // The failing badge write really was made — the startup paint wrote "", not "1".
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "1" });
    expect(harness.alarmsCreate.mock.calls).toEqual([[FLUSH_ALARM, { periodInMinutes: 1 }]]);
  });

  test("a rejecting clip pipeline still confirms with an error toast", async () => {
    await load();
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));
    // The connection read inside handleClip fails → the clip promise rejects.
    // Keyed, not the next read: the capture-shape read comes first now.
    let failed = false;
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === CONNECTION_KEY && !failed) {
        failed = true;
        throw new Error("storage boom");
      }
      return { [key]: harness.storage.get(key) };
    });

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [{ variant: "error", text: "Nimbus had an error saving this." }],
      }),
    );
  });

  test("a context-menu click clips the CLICKED tab, not the active one", async () => {
    await load();
    seedQuickClip(harness); // active tab is id 5
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitMenuClick("clip-page", 9);
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 9 },
      files: ["capture.js"],
    });
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 9 },
      files: ["toast.js"],
    });
    const targets = harness.executeScript.mock.calls.map(
      (c) => (c[0] as { target: { tabId: number } }).target.tabId,
    );
    expect(targets).not.toContain(5);
  });

  test("the clip-selection menu item captures in selection mode", async () => {
    await load();
    seedQuickClip(harness, "selection");
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitMenuClick("clip-selection", 5);
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 5 }, args: ["selection"] }),
    );
    expect(globalThis.fetch).toHaveBeenCalled();
  });

  // Regression for the menu-click listener's action→mode switch: these two
  // prove the exhaustiveness refactor (a switch with a `never`-typed default,
  // replacing `action === "clip-selection" ? "selection" : "article"`) still
  // sends the RIGHT mode on the wire for both clip menu entries, not just that
  // some clip happens. A ternary would compile clean even if the switch's
  // cases were swapped or one were deleted; the request body is what would
  // actually catch that.
  test("the clip-page menu item posts an article clip", async () => {
    await load();
    seedQuickClip(harness, "article");
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitMenuClick("clip-page", 5);
    await settle();

    const call = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(String(call[1]?.body))).toEqual(expect.objectContaining({ mode: "article" }));
  });

  test("the clip-selection menu item posts a selection clip", async () => {
    await load();
    seedQuickClip(harness, "selection");
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitMenuClick("clip-selection", 5);
    await settle();

    const call = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(String(call[1]?.body))).toEqual(
      expect.objectContaining({ mode: "selection" }),
    );
  });

  // The keyboard twin of the menu entry above: the hotkey has no clicked tab,
  // so it captures the ACTIVE one — in selection mode, never as an article.
  test("the clip-selection command posts a selection clip from the active tab", async () => {
    await load();
    seedQuickClip(harness, "selection");
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitCommand("clip-selection");
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 5 }, args: ["selection"] }),
    );
    const call = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(String(call[1]?.body))).toEqual(
      expect.objectContaining({ mode: "selection" }),
    );
  });

  test("a restricted page flashes the badge instead of injecting a toast", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.tabsQuery.mockResolvedValue([{ id: 5, url: "chrome://extensions", title: "X" }]);
    harness.tabsGet.mockResolvedValue({ url: "chrome://extensions", title: "X" });
    harness.executeScript.mockClear();
    harness.setBadgeText.mockClear();
    globalThis.fetch = vi.fn();

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "!" });
  });

  // Regression for quick-clip being one of the four clip paths that used to
  // bypass `stale` entirely — this route calls handleClip directly, never
  // through the message router's `respond` wrap, so only postClipPaced can
  // catch it.
  test("a 401 on the quick-clip (hotkey) path sets stale, alongside the error toast", async () => {
    await load();
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(401, { error: "unauthorized" }));

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [{ variant: "error", text: "Pairing expired — re-pair in Options." }],
      }),
    );
    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
  });
});
