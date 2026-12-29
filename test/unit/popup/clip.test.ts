// @vitest-environment jsdom
// Clip page and Clip selection: what is sent, how each failure reads, and Show related.

import "../../../src/popup/popup.ts";
import { describe, expect, test, vi } from "vitest";
import type { CaptureResult } from "../../../src/shared/types.ts";
import {
  ARTICLE_CAPTURE,
  click,
  confirmPreview,
  harness,
  statusText,
  usePopupHooks,
} from "./harness.ts";

usePopupHooks();

describe("clip(article)", () => {
  test("success (created, not bookmarked) sends the clip and reports Saved to Nimbus.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));

    expect(harness.tabsQuery).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
      target: { tabId: 1 },
      func: expect.any(Function),
      args: ["article", "readable", { interactive: true, transcriptLang: "browser" }],
    });
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "clip",
      capture: { ...ARTICLE_CAPTURE, shape: "readable" },
    });
  });

  test("parses the tags input and sends it with the clip", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });
    const tagsInput = document.getElementById("tags");
    if (tagsInput instanceof HTMLInputElement) {
      tagsInput.value = "research, work, research";
    }

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "clip",
      capture: { ...ARTICLE_CAPTURE, shape: "readable" },
      tags: ["research", "work"],
    });
  });

  test("bookmarked responses report Saved as a bookmark.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: true,
    });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Saved as a bookmark."));
  });

  test("updated status reports Updated in Nimbus.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "updated",
      bookmarked: false,
    });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Updated in Nimbus."));
  });

  test("no active tab reports the system-page message and never sends a clip", async () => {
    harness.tabsQuery.mockResolvedValueOnce([]);

    click("clip-page");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't clip browser system or store pages."),
    );
    expect(harness.sendMessage).toHaveBeenCalledTimes(2); // only the two load-time reads
  });

  test("an unexpected sendMessage response reports Unexpected response.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({ not: "a clip response" });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Unexpected response."));
  });
});

describe("clip(selection)", () => {
  test("empty selection body reports Select some text first. without sending a clip", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: { ...ARTICLE_CAPTURE, mode: "selection", body: "" } }]);

    click("clip-selection");

    await vi.waitFor(() => expect(statusText()).toBe("Select some text first."));
    expect(harness.sendMessage).toHaveBeenCalledTimes(2); // only the two load-time reads
  });

  test("non-empty selection sends the clip in selection mode", async () => {
    const selectionCapture: CaptureResult = {
      ...ARTICLE_CAPTURE,
      mode: "selection",
      body: "selected text",
    };
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: selectionCapture }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });

    click("clip-selection");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
      target: { tabId: 1 },
      func: expect.any(Function),
      args: ["selection"],
    });
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "clip",
      capture: selectionCapture,
    });
  });
});

describe("clip error mapping", () => {
  const errorCases: Array<{ reason: string; message: string }> = [
    { reason: "not_paired", message: "Pair a browser first (Options)." },
    { reason: "unauthorized", message: "Pairing expired — re-pair in Options." },
    { reason: "invalid_request", message: "Couldn't save this page." },
    { reason: "unreachable", message: "Can't reach Nimbus — is the gateway running?" },
    { reason: "server_error", message: "Nimbus had an error saving this." },
  ];

  for (const { reason, message } of errorCases) {
    test(`reason "${reason}" reports "${message}" and refreshes the queue`, async () => {
      harness.executeScript
        .mockResolvedValueOnce([{ result: "text/html" }])
        .mockResolvedValueOnce([{ result: undefined }])
        .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
      harness.sendMessage
        .mockResolvedValueOnce({ kind: "clip", ok: false, reason })
        .mockResolvedValueOnce({ kind: "queue", items: [] });

      click("clip-page");
      await confirmPreview();

      await vi.waitFor(() => expect(statusText()).toBe(message));
      await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(4));
      expect(harness.sendMessage).toHaveBeenNthCalledWith(4, { kind: "queue-list" });
    });
  }

  test("an unmapped reason falls back to Couldn't save this page.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage
      .mockResolvedValueOnce({ kind: "clip", ok: false, reason: "something_else" })
      .mockResolvedValueOnce({ kind: "queue", items: [] });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Couldn't save this page."));
  });

  // rate_limited is queued too, but the gateway is UP — it must not claim otherwise.
  test("rate_limited reports the busy status rather than the offline one", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage
      .mockResolvedValueOnce({ kind: "clip", ok: false, reason: "rate_limited", queued: true })
      .mockResolvedValueOnce({ kind: "queue", items: [] });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus is busy — queued, will retry shortly."),
    );
  });

  test("a busy gateway still names the clip removed from a full queue", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage
      .mockResolvedValueOnce({
        kind: "clip",
        ok: false,
        reason: "rate_limited",
        queued: true,
        dropped: { title: "Old page", count: 1 },
      })
      .mockResolvedValueOnce({ kind: "queue", items: [] });
    click("clip-page");
    await confirmPreview();
    await vi.waitFor(() =>
      expect(statusText()).toBe(
        "Nimbus is busy — queued, will retry shortly. The queue was full, so the oldest clip was removed: “Old page”.",
      ),
    );
  });

  test("queued:true reports Saved offline — will sync when Nimbus is back.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage
      .mockResolvedValueOnce({ kind: "clip", ok: false, reason: "unreachable", queued: true })
      .mockResolvedValueOnce({ kind: "queue", items: [] });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() =>
      expect(statusText()).toBe("Saved offline — will sync when Nimbus is back."),
    );
  });
});

describe("showRelated", () => {
  test("injects the panel into the active tab and closes the popup", async () => {
    const closeSpy = vi.spyOn(window, "close").mockImplementation(() => undefined);

    click("show-related");

    await vi.waitFor(() => expect(closeSpy).toHaveBeenCalled());
    expect(harness.tabsQuery).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 1 },
      files: ["panel.js"],
    });

    closeSpy.mockRestore();
  });

  test("no active tab reports the system-page message and never closes the popup", async () => {
    const closeSpy = vi.spyOn(window, "close").mockImplementation(() => undefined);
    harness.tabsQuery.mockResolvedValueOnce([]);

    click("show-related");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't show related on browser system pages."),
    );
    expect(closeSpy).not.toHaveBeenCalled();

    closeSpy.mockRestore();
  });
});
