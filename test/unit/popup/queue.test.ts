// @vitest-environment jsdom
// The offline queue in the popup: rendering it and acting on its rows.

import "../../../src/popup/popup.ts";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { click, harness, usePopupHooks } from "./harness.ts";

usePopupHooks();

describe("queue rendering", () => {
  test("a non-empty queue response renders items and reveals the section", async () => {
    harness.sendMessage.mockResolvedValueOnce({
      kind: "queue",
      items: [
        { url: "https://ex.com/a", title: "A", queuedAt: 0, attempts: 0 },
        {
          url: "https://ex.com/b",
          title: "B",
          queuedAt: 0,
          attempts: 1,
          lastReason: "unreachable",
        },
      ],
    });

    click("queue-retry-all");

    await vi.waitFor(() =>
      expect(document.querySelectorAll("#queue-list .queue__item")).toHaveLength(2),
    );
    const section = document.getElementById("queue");
    expect(section instanceof HTMLElement && section.hidden).toBe(false);
    expect(document.getElementById("queue-count")?.textContent).toBe("2");
  });

  test("an empty queue response hides the section", async () => {
    const section = document.getElementById("queue");
    if (section instanceof HTMLElement) {
      section.hidden = false;
    }
    harness.sendMessage.mockResolvedValueOnce({ kind: "queue", items: [] });

    click("queue-retry-all");

    await vi.waitFor(() => {
      const el = document.getElementById("queue");
      expect(el instanceof HTMLElement && el.hidden).toBe(true);
    });
  });
});

describe("onQueueClick", () => {
  beforeEach(async () => {
    harness.sendMessage.mockResolvedValueOnce({
      kind: "queue",
      items: [{ url: "https://ex.com/a", title: "A", queuedAt: 0, attempts: 0 }],
    });
    click("queue-retry-all");
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#queue-list .queue__item")).toHaveLength(1),
    );
  });

  test("clicking Retry sends queue-retry with the entry's url", async () => {
    harness.sendMessage.mockResolvedValueOnce({ kind: "queue", items: [] });
    const retryButton = document.querySelector(".queue__retry");
    expect(retryButton).not.toBeNull();

    retryButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "queue-retry",
        url: "https://ex.com/a",
      }),
    );
  });

  test("clicking Remove sends queue-remove with the entry's url", async () => {
    harness.sendMessage.mockResolvedValueOnce({ kind: "queue", items: [] });
    const removeButton = document.querySelector(".queue__remove");
    expect(removeButton).not.toBeNull();

    removeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "queue-remove",
        url: "https://ex.com/a",
      }),
    );
  });

  test("clicking outside a button (the list itself) sends nothing new", async () => {
    const list = document.getElementById("queue-list");
    const callsBefore = harness.sendMessage.mock.calls.length;

    list?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    // Give any (incorrect) async handling a chance to run before asserting nothing changed.
    await Promise.resolve();
    expect(harness.sendMessage.mock.calls).toHaveLength(callsBefore);
  });

  test("retry-all sends queue-retry without a url", async () => {
    harness.sendMessage.mockResolvedValueOnce({ kind: "queue", items: [] });

    click("queue-retry-all");

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "queue-retry" }),
    );
  });
});

describe("queue clicks that name no action", () => {
  beforeEach(async () => {
    harness.sendMessage.mockResolvedValueOnce({
      kind: "queue",
      items: [{ url: "https://ex.com/a", title: "A", queuedAt: 0, attempts: 0 }],
    });
    click("queue-retry-all");
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#queue-list .queue__item")).toHaveLength(1),
    );
  });

  // A button needs BOTH a url and one of the two action classes; one without
  // either is not a queue action, and a click on it must send nothing.
  test("a button with no url, or with neither action class, sends nothing", async () => {
    const list = document.getElementById("queue-list");
    const noUrl = document.createElement("button");
    noUrl.className = "queue__retry";
    const noAction = document.createElement("button");
    noAction.dataset["url"] = "https://ex.com/a";
    list?.append(noUrl, noAction);
    const callsBefore = harness.sendMessage.mock.calls.length;

    noUrl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    noAction.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();

    expect(harness.sendMessage.mock.calls).toHaveLength(callsBefore);
  });

  test("a synthetic non-mouse click on Retry is ignored", async () => {
    const callsBefore = harness.sendMessage.mock.calls.length;

    document.querySelector(".queue__retry")?.dispatchEvent(new Event("click", { bubbles: true }));
    await Promise.resolve();

    expect(harness.sendMessage.mock.calls).toHaveLength(callsBefore);
  });
});
