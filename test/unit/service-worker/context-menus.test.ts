// The context-menu routes for PDF tabs, passages, show-related and the selection menus.

import { describe, expect, test, vi } from "vitest";
import { QUEUED_TEXT } from "../../../src/shared/clip-messages.ts";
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
  PASSAGES_KEY,
  QUEUE_KEY,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

describe("quick clip — context menu + shortcut routes", () => {
  describe("on a PDF tab", () => {
    const PDF = "https://ex.com/paper.pdf";
    const pdfWire = { id: "c1", status: "created", pages: 4, truncated: false };

    /** A paired browser on a PDF tab: probe says application/pdf, then toasts. */
    function seedPdf(h: ChromeHarness): void {
      h.storage.set(CONNECTION_KEY, conn);
      h.tabsQuery.mockResolvedValue([{ id: 5, url: PDF, title: "Paper" }]);
      h.tabsGet.mockResolvedValue({ url: PDF, title: "Paper" });
      h.executeScript
        .mockResolvedValueOnce([{ result: "application/pdf" }])
        .mockResolvedValue([{ result: undefined }]);
    }

    test("the hotkey posts the PDF route, never captures, and toasts the result", async () => {
      await load();
      seedPdf(harness);
      globalThis.fetch = vi.fn(async () => jsonRes(200, pdfWire));

      harness.emitCommand("clip-page");
      await settle();

      const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls as [string][];
      expect(calls.map((c) => c[0])).toEqual(["http://127.0.0.1:8765/v1/clips/pdf"]);
      expect(harness.executeScript).not.toHaveBeenCalledWith({
        target: { tabId: 5 },
        files: ["capture.js"],
      });
      expect(harness.executeScript).toHaveBeenLastCalledWith(
        expect.objectContaining({
          args: [{ variant: "success", text: "Saved PDF text to Nimbus (4 pages)." }],
        }),
      );
      expect((harness.storage.get(CONNECTION_KEY) as Connection).lastClipAt).toBeTypeOf("number");
    });

    test("a saved PDF still reads as saved when the badge cannot be repainted", async () => {
      await load();
      seedPdf(harness);
      harness.setBadgeText.mockRejectedValue(new Error("badge boom"));
      globalThis.fetch = vi.fn(async () => jsonRes(200, pdfWire));

      harness.emitCommand("clip-page");
      await settle();

      expect(harness.executeScript).toHaveBeenLastCalledWith(
        expect.objectContaining({
          args: [{ variant: "success", text: "Saved PDF text to Nimbus (4 pages)." }],
        }),
      );
    });

    test("a 401 from the PDF post on the hotkey path marks the pairing stale", async () => {
      await load();
      seedPdf(harness);
      globalThis.fetch = vi.fn(async () => jsonRes(401, { error: "unauthorized" }));

      harness.emitCommand("clip-page");
      await settle();

      expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
    });

    test("a bookmark that queued reconciles the badge and the flush alarm", async () => {
      await load();
      seedPdf(harness);
      harness.alarmsCreate.mockClear();
      globalThis.fetch = vi.fn(async (url: unknown) => {
        if (String(url).endsWith("/v1/clips/pdf")) {
          return jsonRes(403, { error: "insufficient_scope" });
        }
        throw new Error("ECONNREFUSED");
      });

      harness.emitCommand("clip-page");
      await settle();

      expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
      expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "1" });
      expect(harness.alarmsCreate.mock.calls).toEqual([[FLUSH_ALARM, { periodInMinutes: 1 }]]);
      expect(harness.executeScript).toHaveBeenLastCalledWith(
        expect.objectContaining({
          args: [{ variant: "offline", text: expect.stringContaining(QUEUED_TEXT) }],
        }),
      );
    });

    test("a quick-clip from a top-frame content script on a PDF posts the PDF route", async () => {
      await load();
      seedPdf(harness);
      globalThis.fetch = vi.fn(async () => jsonRes(200, pdfWire));

      await harness.emitMessageFromTab({ kind: "quick-clip", mode: "article" }, 5, 0);
      await settle();

      const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls as [string][];
      expect(calls.map((c) => c[0])).toEqual(["http://127.0.0.1:8765/v1/clips/pdf"]);
      expect(harness.executeScript).not.toHaveBeenCalledWith({
        target: { tabId: 5 },
        files: ["capture.js"],
      });
    });

    test("a quick-clip from a sub-frame never probes or posts the PDF route", async () => {
      await load();
      seedPdf(harness);
      globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

      await harness.emitMessageFromTab({ kind: "quick-clip", mode: "article" }, 5, 1);
      await settle();

      const urls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
        String(c[0]),
      );
      expect(urls).not.toContain("http://127.0.0.1:8765/v1/clips/pdf");
      // The first script run is capture.js, not the probe's argument-less func.
      expect(harness.executeScript.mock.calls[0]?.[0]).toEqual({
        target: { tabId: 5 },
        files: ["capture.js"],
      });
    });
  });

  test("the add-passage menu item captures the CLICKED tab's selection and stores a passage", async () => {
    await load();
    harness.executeScript
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([
        {
          result: {
            url: "https://ex.com/a",
            title: "A",
            mode: "selection",
            body: "the selected words",
            readableFound: true,
          },
        },
      ])
      .mockResolvedValue([{ result: undefined }]);

    harness.emitMenuClick("add-passage", 5);
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 5 },
      files: ["capture.js"],
    });
    expect(harness.storage.get(PASSAGES_KEY)).toEqual([
      { url: "https://ex.com/a", title: "A", text: "the selected words", at: expect.any(Number) },
    ]);
    // Confirmed in page, worded exactly like collectPassage's success toast.
    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { tabId: 5 },
        args: [{ variant: "success", text: "Added — 1 passage from this page." }],
      }),
    );
  });

  // The early return the brief spends a full comment justifying: never a `!`,
  // never the active tab as a fallback. A right-click in a non-focused window
  // targets a different tab than tabs.query({active}), and the activeTab grant
  // belongs to the CLICKED tab — so a missing tabId must do nothing at all,
  // not silently reach for whatever tab happens to be active.
  test("an add-passage click with no tabId does nothing — no capture, nothing stored", async () => {
    await load();
    harness.executeScript.mockClear();

    harness.emitMenuClick("add-passage", undefined);
    await settle();

    expect(harness.executeScript).not.toHaveBeenCalled();
    expect(harness.storage.get(PASSAGES_KEY)).toBeUndefined();
  });
});

describe("show-related context menu", () => {
  test("clicking it injects the panel into the RIGHT-CLICKED tab", async () => {
    await load();
    harness.executeScript.mockClear();
    harness.emitMenuClick("show-related", 42);
    await settle();
    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 42 }, files: ["panel.js"] }),
    );
  });

  test("an unknown menu id does nothing at all — it does not fall through to a clip", async () => {
    await load();
    harness.executeScript.mockClear();
    harness.emitMenuClick("not-ours", 42);
    await settle();
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("the menu registers every entry", async () => {
    await load();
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
});

describe("the selection context menus", () => {
  /** The call the worker makes to reach an open panel's hook: a `func`
   *  injection, never `files: ["panel.js"]` — that entry self-toggles and would
   *  close the panel it was trying to hand a selection to. */
  function hookCalls(): unknown[] {
    return harness.executeScript.mock.calls
      .map((c) => c[0] as { func?: unknown; args?: unknown[] })
      .filter((arg) => typeof arg.func === "function");
  }

  function fileCalls(): unknown[] {
    return harness.executeScript.mock.calls
      .map((c) => c[0] as { files?: string[] })
      .filter((arg) => arg.files !== undefined);
  }

  test("hands the selection to an ALREADY-OPEN panel without re-injecting it", async () => {
    await load();
    harness.executeScript.mockClear();
    // The hook reports it handled the delivery — a panel is open.
    harness.executeScript.mockResolvedValue([{ result: true }]);

    harness.emitMenuClick("define-selection", 42, "blast radius");
    await settle();

    expect(hookCalls()).toHaveLength(1);
    // The load-bearing assertion: panel.js is NOT injected, so the open panel
    // stays open instead of being toggled shut.
    expect(fileCalls()).toEqual([]);
    const [arg] = hookCalls() as Array<{ args: unknown[] }>;
    expect(arg?.args?.[2]).toEqual({ kind: "selection", text: "blast radius", intent: "define" });
  });

  test("mounts a panel first when none is open, then delivers", async () => {
    await load();
    harness.executeScript.mockClear();
    // First hook call finds no panel; the injection resolves; the retry lands.
    harness.executeScript
      .mockResolvedValueOnce([{ result: false }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValue([{ result: true }]);

    harness.emitMenuClick("related-to-selection", 7, "canary");
    await settle();

    expect(fileCalls()).toEqual([expect.objectContaining({ files: ["panel.js"] })]);
    expect(hookCalls()).toHaveLength(2);
    const last = hookCalls().at(-1) as { args: unknown[] };
    expect(last.args[2]).toEqual({ kind: "selection", text: "canary", intent: "related" });
  });

  test("still-used delivers the selection as a still-used intent", async () => {
    await load();
    harness.executeScript.mockClear();
    harness.executeScript.mockResolvedValue([{ result: true }]);

    harness.emitMenuClick("still-used-selection", 42, "arn:aws:s3:::legacy");
    await settle();

    expect(fileCalls()).toEqual([]);
    const [arg] = hookCalls() as Array<{ args: unknown[] }>;
    expect(arg?.args?.[2]).toEqual({
      kind: "selection",
      text: "arn:aws:s3:::legacy",
      intent: "still-used",
    });
  });

  test("targets the RIGHT-CLICKED tab", async () => {
    await load();
    harness.executeScript.mockClear();
    harness.executeScript.mockResolvedValue([{ result: true }]);

    harness.emitMenuClick("define-selection", 99, "canary");
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 99 } }),
    );
  });

  // A selection belongs to ONE page. Falling back to the active tab — as the
  // plain panel entry does — could put a term from one page into a panel
  // describing another.
  test("does nothing at all without a tab id", async () => {
    await load();
    harness.executeScript.mockClear();

    harness.emitMenuClick("define-selection", undefined, "canary");
    await settle();

    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  // The browser only offers a selection entry when there IS a selection, so an
  // empty one is a browser-level surprise: open the panel and let its own
  // mount-time snapshot do better than a request built on nothing.
  test("falls back to opening the panel when the browser sends no text", async () => {
    await load();
    harness.executeScript.mockClear();

    harness.emitMenuClick("define-selection", 5, "");
    await settle();

    expect(fileCalls()).toEqual([expect.objectContaining({ files: ["panel.js"] })]);
    expect(hookCalls()).toEqual([]);
  });
});
