// test/unit/tag-history.test.ts
import { describe, expect, test } from "vitest";
import {
  isRememberableTag,
  mergeTagHistory,
  parseTagHistory,
  TAG_HISTORY_MAX,
  TAG_MAX_CHARS,
} from "../../src/shared/tag-history.ts";

describe("isRememberableTag", () => {
  test.each(["a", "a".repeat(64), "q3-planning", "run book"])("accepts %j", (v) => {
    expect(isRememberableTag(v)).toBe(true);
  });

  test.each([
    "",
    "a".repeat(65),
    " a",
    "a ",
    "a,b",
    "a\u0000b",
    "a\u200eb",
    "a\u2028b",
    "a\u2029b",
    1,
    null,
    undefined,
    {},
  ])("rejects %j", (v) => {
    expect(isRememberableTag(v)).toBe(false);
  });

  test("constants", () => {
    expect(TAG_MAX_CHARS).toBe(64);
    expect(TAG_HISTORY_MAX).toBe(50);
  });
});

describe("mergeTagHistory", () => {
  test("batch goes to the front in the order sent, older copies removed", () => {
    expect(mergeTagHistory(["x", "a"], ["a", "b", " c "])).toEqual(["a", "b", "c", "x"]);
  });

  test("dedupe is case-sensitive", () => {
    expect(mergeTagHistory(["a"], ["A"])).toEqual(["A", "a"]);
  });

  test("duplicates inside the batch collapse", () => {
    expect(mergeTagHistory([], ["a", "b", "a"])).toEqual(["a", "b"]);
  });

  test("caps at 50, dropping the oldest", () => {
    const history = Array.from({ length: 50 }, (_, i) => `h${i}`);
    const out = mergeTagHistory(history, ["new"]);
    expect(out).toHaveLength(50);
    expect(out[0]).toBe("new");
    expect(out).not.toContain("h49");
  });

  test("non-string elements of sent are skipped at runtime", () => {
    expect(mergeTagHistory(["x"], [1, null, "a"] as unknown as string[])).toEqual(["a", "x"]);
  });

  test("all-invalid input returns the history unchanged", () => {
    const history = ["a", "b"];
    expect(mergeTagHistory(history, ["", "x,y", "a".repeat(65), "  "])).toEqual(history);
  });
});

describe("parseTagHistory", () => {
  test.each([undefined, null, "x", [], { v: 2, tags: ["a"] }, { v: 1, tags: "x" }, { v: 1 }])(
    "reads %j as empty",
    (raw) => {
      expect(parseTagHistory(raw)).toEqual([]);
    },
  );

  test("keeps valid tags in order", () => {
    expect(parseTagHistory({ v: 1, tags: ["b", "a"] })).toEqual(["b", "a"]);
  });

  test("a hand-edited value of 500 mixed entries reads as at most 50 valid, unique tags", () => {
    const tags: unknown[] = [];
    for (let i = 0; i < 500; i++) {
      tags.push(i % 5 === 0 ? i : i % 5 === 1 ? "x".repeat(10_000) : i % 5 === 2 ? "dup" : `t${i}`);
    }
    const out = parseTagHistory({ v: 1, tags });
    expect(out.length).toBeLessThanOrEqual(50);
    expect(out.length).toBeGreaterThan(0);
    expect(new Set(out).size).toBe(out.length);
    expect(out.every((t) => isRememberableTag(t))).toBe(true);
  });
});
