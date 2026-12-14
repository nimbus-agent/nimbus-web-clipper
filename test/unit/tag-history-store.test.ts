// test/unit/tag-history-store.test.ts
import { afterEach, describe, expect, test } from "vitest";
import {
  clearTagHistory,
  readTagHistory,
  recordTags,
} from "../../src/background/tag-history-store.ts";
import { installChromeStub } from "./chrome-stub.ts";

afterEach(() => {
  (globalThis as unknown as { chrome?: unknown }).chrome = undefined;
});

describe("tag-history-store", () => {
  test("reads empty when nothing is stored", async () => {
    installChromeStub();
    expect(await readTagHistory()).toEqual([]);
  });

  test("records under tag-history as { v: 1, tags }", async () => {
    const stub = installChromeStub();
    await recordTags(["a", "b"]);
    expect(stub.storage.get("tag-history")).toEqual({ v: 1, tags: ["a", "b"] });
    await recordTags(["c", "a"]);
    expect(await readTagHistory()).toEqual(["c", "a", "b"]);
  });

  test("no valid tag means no write", async () => {
    const stub = installChromeStub();
    await recordTags(["", "a,b"]);
    await recordTags([]);
    expect(stub.storage.has("tag-history")).toBe(false);
  });

  test("re-recording the tag already at the front does not write", async () => {
    const stub = installChromeStub();
    await recordTags(["a", "b"]);
    const stored = stub.storage.get("tag-history");
    await recordTags(["a"]);
    // A write stores a fresh object; the same reference means no write happened.
    expect(stub.storage.get("tag-history")).toBe(stored);
  });

  test("a new tag into a full history writes, dropping the oldest", async () => {
    const full = { v: 1, tags: Array.from({ length: 50 }, (_, i) => `t${i}`) };
    const stub = installChromeStub({ storage: { "tag-history": full } });
    await recordTags(["fresh"]);
    expect(stub.storage.get("tag-history")).not.toBe(full);
    const next = await readTagHistory();
    expect(next).toHaveLength(50);
    expect(next[0]).toBe("fresh");
    expect(next).not.toContain("t49");
  });

  test("two concurrent records both land", async () => {
    installChromeStub();
    await Promise.all([recordTags(["a"]), recordTags(["b"])]);
    expect([...(await readTagHistory())].sort()).toEqual(["a", "b"]);
  });

  test("record and clear are serialised on one chain", async () => {
    const stub = installChromeStub();
    await Promise.all([recordTags(["a"]), clearTagHistory()]);
    expect(stub.storage.has("tag-history")).toBe(false);
  });

  test("clear removes the key", async () => {
    const stub = installChromeStub({ storage: { "tag-history": { v: 1, tags: ["a"] } } });
    await clearTagHistory();
    expect(stub.storage.has("tag-history")).toBe(false);
    expect(await readTagHistory()).toEqual([]);
  });

  test("a rejected read is an empty history", async () => {
    installChromeStub({ failFirstGet: true });
    expect(await readTagHistory()).toEqual([]);
  });

  test("a hand-edited oversized value reads as at most 50 valid tags", async () => {
    const tags = Array.from({ length: 500 }, (_, i) => (i % 2 ? i : `t${i}`));
    installChromeStub({ storage: { "tag-history": { v: 1, tags } } });
    const out = await readTagHistory();
    // Even indexes are the valid strings; the first 50 of them, in order.
    expect(out).toEqual(Array.from({ length: 50 }, (_, i) => `t${i * 2}`));
  });
});

describe("tag-history-store write failures", () => {
  test("a failed read during record rejects and leaves the history alone", async () => {
    const stub = installChromeStub({
      storage: { "tag-history": { v: 1, tags: ["keep"] } },
      failFirstGet: true,
    });
    await expect(recordTags(["new"])).rejects.toThrow();
    expect(stub.storage.get("tag-history")).toEqual({ v: 1, tags: ["keep"] });
  });
});
