// @vitest-environment jsdom
// test/unit/queue-view.test.ts
import { describe, expect, test } from "vitest";
import { formatAge, hostOf, renderQueueItem, renderQueueList } from "../../src/popup/queue-view.ts";
import type { QueuedClipView } from "../../src/shared/queue.ts";

const base: QueuedClipView = { url: "https://ex.com/p", title: "Doc", queuedAt: 0, attempts: 0 };

describe("hostOf", () => {
  test("returns the host for a valid URL; echoes a bad one", () => {
    expect(hostOf("https://ex.com/a/b")).toBe("ex.com");
    expect(hostOf("not a url")).toBe("not a url");
  });
});

describe("formatAge", () => {
  test("buckets seconds/minutes/hours/days", () => {
    expect(formatAge(30_000, 0)).toBe("just now");
    expect(formatAge(120_000, 0)).toBe("2m ago");
    expect(formatAge(3 * 3_600_000, 0)).toBe("3h ago");
    expect(formatAge(2 * 86_400_000, 0)).toBe("2d ago");
  });
});

describe("renderQueueItem", () => {
  test("renders title, host·age, and Retry/Remove buttons carrying the url", () => {
    const el = renderQueueItem(document, base, 120_000);
    expect(el.querySelector(".queue__item-title")?.textContent).toBe("Doc");
    expect(el.querySelector(".queue__item-meta")?.textContent).toBe("ex.com · 2m ago");
    expect(el.querySelector(".queue__retry")?.getAttribute("data-url")).toBe("https://ex.com/p");
    expect(el.querySelector(".queue__remove")?.getAttribute("data-url")).toBe("https://ex.com/p");
    // renders no anchor — the manager never navigates (no javascript: href surface)
    expect(el.querySelector("a")).toBeNull();
  });
  test("shows a status line with the reason + attempt count when attempted", () => {
    const el = renderQueueItem(document, { ...base, attempts: 3, lastReason: "unreachable" }, 0);
    expect(el.querySelector(".queue__item-status")?.textContent).toBe(
      "Can't reach Nimbus · 3 tries",
    );
  });
  test("XSS backstop — markup in the title is inert text", () => {
    const el = renderQueueItem(document, { ...base, title: "<img src=x onerror=alert(1)>" }, 0);
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector(".queue__item-title")?.textContent).toBe(
      "<img src=x onerror=alert(1)>",
    );
  });
  test("a rate-limited entry reads as busy, not as an error", () => {
    const li = renderQueueItem(
      document,
      { url: "https://ex.com/p", title: "T", queuedAt: 0, attempts: 2, lastReason: "rate_limited" },
      0,
    );
    expect(li.querySelector(".queue__item-status")?.textContent).toBe("Nimbus is busy · 2 tries");
  });
  test("a page with no title is named by its host instead", () => {
    const el = renderQueueItem(document, { ...base, title: "" }, 0);
    expect(el.querySelector(".queue__item-title")?.textContent).toBe("ex.com");
  });
  // Singular for one attempt — "1 tries" reads as a bug.
  test("one attempt with no recorded reason reads as Pending · 1 try", () => {
    const el = renderQueueItem(document, { ...base, attempts: 1 }, 0);
    expect(el.querySelector(".queue__item-status")?.textContent).toBe("Pending · 1 try");
  });
  // `lastReason` is stored data read back through a string-only guard, so a
  // reason from a newer build can arrive here; it still says it couldn't save.
  test("a reason this build has no label for still says it couldn't save", () => {
    const el = renderQueueItem(
      document,
      { ...base, attempts: 2, lastReason: "teapot" as NonNullable<QueuedClipView["lastReason"]> },
      0,
    );
    expect(el.querySelector(".queue__item-status")?.textContent).toBe("Couldn't save · 2 tries");
  });
  // A reason recorded before any counted attempt: the label alone, no count.
  test("a recorded reason with zero attempts shows the label without a count", () => {
    const el = renderQueueItem(document, { ...base, lastReason: "not_paired" }, 0);
    expect(el.querySelector(".queue__item-status")?.textContent).toBe("Not paired");
  });
  test("a fresh entry with no attempts and no reason has no status line", () => {
    const el = renderQueueItem(document, base, 0);
    expect(el.querySelector(".queue__item-status")).toBeNull();
  });
});

describe("accessible names", () => {
  test("two rows get distinct Retry/Remove names naming title and host", () => {
    const list = renderQueueList(
      document,
      [base, { ...base, url: "https://other.example/q", title: "Doc" }],
      0,
    );
    const names = [...list.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual([
      "Retry Doc (ex.com)",
      "Remove Doc (ex.com)",
      "Retry Doc (other.example)",
      "Remove Doc (other.example)",
    ]);
  });
  test("a clip without a title names its host once, not twice", () => {
    const el = renderQueueItem(document, { ...base, title: "" }, 0);
    expect(el.querySelector(".queue__retry")?.getAttribute("aria-label")).toBe("Retry ex.com");
    expect(el.querySelector(".queue__remove")?.getAttribute("aria-label")).toBe("Remove ex.com");
  });
});

describe("renderQueueList", () => {
  test("renders one item per entry", () => {
    const list = renderQueueList(document, [base, { ...base, url: "https://ex.com/q" }], 0);
    expect(list.querySelectorAll(".queue__item")).toHaveLength(2);
  });
});
