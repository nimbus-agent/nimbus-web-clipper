// What the router refuses or fails closed on: handler errors, tag-history writes and capture requests.

import { describe, expect, test, vi } from "vitest";
import type { ChromeHarness } from "../helpers/chrome-mock.ts";
import {
  CONNECTION_KEY,
  capture,
  conn,
  harness,
  installWorkerHooks,
  jsonRes,
  load,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

describe("tag history — only extension pages write it", () => {
  // Mirrored as a literal: a local const in tag-history-store.ts, not exported.
  const TAG_HISTORY_KEY = "tag-history";

  test("a popup clip's tags are remembered", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    await harness.emitMessage({ kind: "clip", capture, tags: ["runbook", "ops"] });

    expect(harness.storage.get(TAG_HISTORY_KEY)).toEqual({ v: 1, tags: ["runbook", "ops"] });
  });

  // Review focus: a page script cannot plant suggestions in the popup by
  // sending its own `clip` through a content script.
  test("a web page's clip is posted but its tags are never remembered", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    const res = await harness.emitMessageFromTab({ kind: "clip", capture, tags: ["evil"] }, 4);

    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: false });
    expect(harness.storage.has(TAG_HISTORY_KEY)).toBe(false);
  });

  test("clear from Options (an extension page in a tab) removes the history", async () => {
    await load();
    harness.storage.set(TAG_HISTORY_KEY, { v: 1, tags: ["a"] });

    const res = await harness.emitMessageFromExtensionTab({ kind: "tag-history-clear" }, 12);

    expect(res).toEqual({ kind: "tag-history-clear", ok: true });
    expect(harness.storage.has(TAG_HISTORY_KEY)).toBe(false);
  });

  test("clear from a web page is refused and keeps the history", async () => {
    await load();
    harness.storage.set(TAG_HISTORY_KEY, { v: 1, tags: ["a"] });

    const res = await harness.emitMessageFromTab({ kind: "tag-history-clear" }, 4);

    expect(res).toEqual({ kind: "tag-history-clear", ok: false });
    expect(harness.storage.get(TAG_HISTORY_KEY)).toEqual({ v: 1, tags: ["a"] });
  });

  test("clear answers ok:false when the storage remove fails", async () => {
    await load();
    harness.storageRemove.mockRejectedValueOnce(new Error("storage unavailable"));

    const res = await harness.emitMessageFromExtensionTab({ kind: "tag-history-clear" }, 12);

    expect(res).toEqual({ kind: "tag-history-clear", ok: false });
  });
});

describe("message routing — fail-closed on a thrown/rejected handler", () => {
  test("pair: a storage write failure after a successful confirm → server_error, never an unhandled rejection", async () => {
    await load();
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(jsonRes(200, { token: "tok-xyz", label: "chrome" }));
    harness.storageSet.mockRejectedValueOnce(new Error("disk full"));

    const res = await harness.emitMessage({
      kind: "pair",
      origin: "http://127.0.0.1:8765",
      code: "429173",
    });

    expect(res).toEqual({ kind: "pair", ok: false, reason: "server_error" });
  });

  test("clip: a storage read failure → server_error", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(res).toEqual({ kind: "clip", ok: false, reason: "server_error" });
  });

  // The other side of the test above: once the clip itself has settled, a failure in
  // the badge + alarm reconcile after it is NOT the clip failing. Answered as
  // `server_error`, a saved clip would read as lost and a refused one would hide WHY.
  test.each([
    [
      "a saved clip",
      200,
      { id: "1", status: "created" },
      { kind: "clip", ok: true, status: "created", bookmarked: false },
    ],
    [
      "a refused clip",
      413,
      { error: "payload_too_large" },
      { kind: "clip", ok: false, reason: "payload_too_large" },
    ],
  ])(
    "clip: %s whose badge reconcile fails keeps its own answer and arms no alarm",
    async (_label, status, body, expected) => {
      await load();
      harness.storage.set(CONNECTION_KEY, conn);
      harness.alarmsCreate.mockClear();
      harness.setBadgeText.mockClear();
      harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));
      globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(status, body));

      const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });
      await settle();

      expect(res).toEqual(expected);
      // The failing badge write really was made — the reconcile ran and broke.
      expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "" });
      // Nothing was queued, so there is no fallback: the flush alarm exists only
      // while the queue has work in it.
      expect(harness.alarmsCreate).not.toHaveBeenCalled();
    },
  );

  test("related: a storage read failure → server_error", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "related", title: "T" });

    expect(res).toEqual({ kind: "related", ok: false, reason: "server_error" });
  });

  test.each([
    ["agent-run", "impact"],
    ["agent-state", "expert"],
  ])("%s: a storage read failure → that lane, failed with server_error", async (kind, lane) => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind, lane, pageUrl: "https://example.com/nope" });

    expect(res).toEqual({
      kind: "agent-state",
      lane,
      state: { kind: "failed", reason: "server_error" },
    });
  });

  test("queue-list: a storage read failure → empty list, not an unhandled rejection", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "queue-list" });

    expect(res).toEqual({ kind: "queue", items: [] });
  });

  test("queue-retry: a storage read failure → empty list fallback", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "queue-retry" });

    expect(res).toEqual({ kind: "queue", items: [] });
  });

  test("queue-remove: a storage write failure → empty list fallback", async () => {
    await load();
    harness.storageSet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "queue-remove", url: "a" });

    expect(res).toEqual({ kind: "queue", items: [] });
  });

  test("connection-status: a storage read failure → paired:false fallback", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "connection-status" });

    expect(res).toEqual({ kind: "connection", paired: false });
  });

  test("unpair: a storage remove failure → paired:false fallback", async () => {
    await load();
    harness.storageRemove.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "unpair" });

    expect(res).toEqual({ kind: "connection", paired: false });
  });
});

describe("capture route", () => {
  const PAGE = "https://wiki.example.com/runbook";
  const captured = {
    url: PAGE,
    title: "Runbook",
    mode: "article",
    body: "the body text",
    readableFound: true,
  };

  /** capture.js inject, then the capture func whose result is read. */
  function seedCapture(h: ChromeHarness): void {
    h.tabsGet.mockResolvedValue({ url: PAGE });
    h.executeScript
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: captured }]);
  }

  test("a capture from a tab injects into THAT tab and answers with the capture and a preview", async () => {
    await load();
    seedCapture(harness);
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PAGE }, 9);
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 9 },
      files: ["capture.js"],
    });
    expect(res).toMatchObject({ kind: "capture", ok: true, capture: captured });
    expect((res as { preview: unknown }).preview).not.toBeNull();
  });

  test("a panel capture uses the remembered shape and the preview names it", async () => {
    await load();
    harness.storage.set("capture-shape", "full");
    seedCapture(harness);
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PAGE }, 9);
    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 9 },
        args: ["article", "full", { interactive: true, transcriptLang: "browser" }],
      }),
    );
    expect(res).toMatchObject({ kind: "capture", ok: true, capture: { shape: "full" } });
    const fields = (res as { preview: { fields: { label: string; value: string }[] } }).preview
      .fields;
    expect(fields.find((f) => f.label === "Mode")?.value).toBe("article (full page)");
  });

  // No sender tab means no page to capture. Fail closed with the vocabulary the
  // panel already renders, before anything is injected anywhere.
  test("a capture with no sender tab answers injection-failed and injects nothing", async () => {
    await load();
    harness.executeScript.mockClear();
    const res = await harness.emitMessage({ kind: "capture", pageUrl: PAGE });
    expect(res).toEqual({ kind: "capture", ok: false, reason: "injection-failed" });
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("a preview preference that cannot be read fails safe: the capture with a built preview", async () => {
    await load();
    seedCapture(harness);
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "preview-enabled") {
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PAGE }, 9);
    expect(res).toMatchObject({ kind: "capture", ok: true, capture: captured });
    expect((res as { preview: unknown }).preview).not.toBeNull();
  });

  test("a capture whose handler rejects answers injection-failed rather than hanging", async () => {
    await load();
    seedCapture(harness);
    // Every read on the route now fails safe on its own; the clock the preview
    // stamps is what is left to throw, after the capture has been read.
    vi.spyOn(Date, "now").mockImplementation(() => {
      throw new Error("clock unavailable");
    });
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PAGE }, 9);
    vi.mocked(Date.now).mockRestore();
    expect(res).toEqual({ kind: "capture", ok: false, reason: "injection-failed" });
  });

  test("a top-frame capture on a PDF tab answers the pdf arm without running capture.js", async () => {
    const PDF = "https://ex.com/paper.pdf";
    await load();
    harness.tabsGet.mockResolvedValue({ url: `${PDF}#page=3`, title: "Paper" });
    harness.executeScript.mockImplementation(async (opts: { func?: unknown }) => [
      { result: opts.func === undefined ? undefined : "application/pdf" },
    ]);
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PDF }, 9, 0);
    expect(res).toEqual({ kind: "capture", ok: true, pdf: { url: PDF }, preview: true });
    expect(harness.executeScript).not.toHaveBeenCalledWith(
      expect.objectContaining({ files: ["capture.js"] }),
    );
  });
});
