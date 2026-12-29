import { describe, expect, test } from "vitest";
import type { QueuedClip } from "../../src/shared/queue.ts";
import {
  enqueue,
  isQueuedClip,
  MAX_QUEUE,
  markAttempt,
  removeFromQueue,
  removeSameItem,
  toView,
} from "../../src/shared/queue.ts";

function entry(url: string, overrides: Partial<QueuedClip> = {}): QueuedClip {
  return {
    payload: {
      url,
      title: `T ${url}`,
      mode: "article",
      body: "b",
      tags: [],
      capturedAt: 1,
    },
    queuedAt: 1,
    attempts: 0,
    ...overrides,
  };
}

describe("enqueue", () => {
  test("appends a new entry", () => {
    expect(enqueue([], entry("a")).queue.map((e) => e.payload.url)).toEqual(["a"]);
  });
  test("replaces an existing entry with the same url (dedup, last-write-wins)", () => {
    const { queue: q } = enqueue([entry("a"), entry("b")], entry("a", { attempts: 9 }));
    expect(q.map((e) => e.payload.url)).toEqual(["b", "a"]);
    expect(q[1]?.attempts).toBe(9);
  });
  test.each([49, 50, 51])("reports the oldest only when save %i exceeds the cap", (n) => {
    const before = Array.from({ length: n - 1 }, (_, i) => entry(`u${i}`));
    const { queue, dropped } = enqueue(before, entry("new"));
    expect(queue).toHaveLength(Math.min(n, MAX_QUEUE));
    expect(queue[0]?.payload.url).toBe(n === 51 ? "u1" : "u0");
    expect(queue.at(-1)?.payload.url).toBe("new");
    expect(dropped).toEqual(n === 51 ? [before[0]] : []);
  });
  test("re-saving a URL at the cap moves it to the end without dropping a clip", () => {
    const full = Array.from({ length: MAX_QUEUE }, (_, i) => entry(`u${i}`));
    const { queue, dropped } = enqueue(full, entry("u0"));
    expect(queue).toEqual([...full.slice(1), entry("u0")]);
    expect(dropped).toEqual([]);
  });
});

describe("removeFromQueue", () => {
  test("drops the entry with the matching url", () => {
    expect(removeFromQueue([entry("a"), entry("b")], "a").map((e) => e.payload.url)).toEqual(["b"]);
  });
});

describe("markAttempt", () => {
  test("increments attempts and sets lastReason on the matching entry only", () => {
    const q = markAttempt([entry("a"), entry("b")], "a", "unreachable");
    expect(q[0]).toMatchObject({ attempts: 1, lastReason: "unreachable" });
    expect(q[1]).toMatchObject({ attempts: 0 });
    expect("lastReason" in (q[1] ?? {})).toBe(false);
  });
});

describe("toView", () => {
  test("projects without the body; omits lastReason when absent", () => {
    expect(toView(entry("a"))).toEqual({ url: "a", title: "T a", queuedAt: 1, attempts: 0 });
  });
  test("includes lastReason when present", () => {
    expect(toView(entry("a", { lastReason: "server_error" })).lastReason).toBe("server_error");
  });
});

describe("isQueuedClip", () => {
  test("accepts a well-formed entry", () => {
    expect(isQueuedClip(entry("a"))).toBe(true);
  });
  test("rejects a bad payload, missing fields, and non-objects", () => {
    expect(isQueuedClip({ ...entry("a"), payload: { url: 1 } })).toBe(false);
    expect(isQueuedClip({ payload: entry("a").payload, attempts: 0 })).toBe(false);
    expect(isQueuedClip(null)).toBe(false);
  });
  test("accepts a payload carrying source", () => {
    const e = entry("a");
    expect(isQueuedClip({ ...e, payload: { ...e.payload, source: { author: "Ada" } } })).toBe(true);
  });
  // Shallow on purpose, and here that is load-bearing rather than merely
  // consistent: clip-queue-store.ts reads the queue as
  // `value.filter(isQueuedClip)`, so rejecting an off-shape MEMBER would not
  // drop the field — it would discard the whole clip the user saved offline.
  test("keeps a payload whose source has an odd member", () => {
    const e = entry("a");
    expect(isQueuedClip({ ...e, payload: { ...e.payload, source: { author: 42 } } })).toBe(true);
  });
  test("rejects a source that is not an object at all", () => {
    const e = entry("a");
    expect(isQueuedClip({ ...e, payload: { ...e.payload, source: "Ada" } })).toBe(false);
  });
  // A real offline clip: a selection, with a canonical address and tags. Every
  // optional field present, and each one checked, not merely tolerated.
  test("accepts a selection clip carrying a canonical url and tags", () => {
    const e = entry("a");
    const payload = {
      ...e.payload,
      mode: "selection",
      canonicalUrl: "https://ex.com/canonical",
      tags: ["research", "auth"],
    };
    expect(isQueuedClip({ ...e, payload })).toBe(true);
  });
  test.each([
    ["a non-string canonicalUrl", { canonicalUrl: 7 }],
    ["a non-string tag among strings", { tags: ["research", 7] }],
    ["an unknown mode", { mode: "page" }],
  ])("rejects a payload with %s", (_why, over) => {
    const e = entry("a");
    expect(isQueuedClip({ ...e, payload: { ...e.payload, ...over } })).toBe(false);
  });
});

describe("removeSameItem", () => {
  const PDF = "https://ex.com/paper.pdf";
  const payload = (over: Partial<QueuedClip["payload"]>): QueuedClip => {
    const e = entry(PDF);
    return { ...e, payload: { ...e.payload, ...over } };
  };

  test("drops an article entry keyed on the same URL, fragment or not", () => {
    const q = [payload({}), payload({ url: `${PDF}#page=2` }), entry("https://ex.com/other")];
    expect(removeSameItem(q, PDF).map((e) => e.payload.url)).toEqual(["https://ex.com/other"]);
  });

  test("keys on the canonical URL when the entry carries one", () => {
    const sameItem = payload({ url: "https://ex.com/view?id=1", canonicalUrl: PDF });
    const otherItem = payload({ canonicalUrl: "https://ex.com/landing" });
    expect(removeSameItem([sameItem, otherItem], PDF)).toEqual([otherItem]);
  });

  test("keeps a selection clip, which is its own item", () => {
    const sel = payload({ mode: "selection" });
    expect(removeSameItem([sel], PDF)).toEqual([sel]);
  });
});
