// test/unit/full-page.test.ts
import { describe, expect, test } from "vitest";
import { isThin, normaliseFullPageText, THIN_CHARS } from "../../src/capture/full-page.ts";
import { MAX_FULL_PAGE_CHARS } from "../../src/shared/types.ts";

describe("normaliseFullPageText", () => {
  test.each([
    ["a\r\nb\rc", "a\nb\nc"],
    ["a \t  b", "a b"],
    ["a  \n  b", "a\nb"],
    ["a\n  \n  \n\nb", "a\n\nb"],
    ["  x  ", "x"],
    ["", ""],
  ])("%j -> %j", (raw, expected) => {
    expect(normaliseFullPageText(raw)).toBe(expected);
  });

  test("strips C0 controls and DEL but keeps tab, newline and carriage return", () => {
    expect(normaliseFullPageText("a\u0000b\u0007c\u000Bd\u000Ce\u001Bf\u007Fg\th\r\ni")).toBe(
      "abcdefg h\ni",
    );
  });

  test("caps at MAX_FULL_PAGE_CHARS and marks the cut with an ellipsis", () => {
    expect(MAX_FULL_PAGE_CHARS).toBe(200_000);
    const out = normaliseFullPageText("x".repeat(250_000));
    expect(out).toHaveLength(200_001);
    expect(out.endsWith("…")).toBe(true);
  });

  test("exactly the cap is left unchanged", () => {
    const exact = "x".repeat(200_000);
    expect(normaliseFullPageText(exact)).toBe(exact);
  });

  test("a cut never splits a surrogate pair", () => {
    // The emoji's high surrogate sits at index 199,999 and its low at 200,000.
    const out = normaliseFullPageText(`${"x".repeat(199_999)}\u{1F600}yyy`);
    expect(out).toBe(`${"x".repeat(199_999)}\u{1F600}…`);
    expect(out.length).toBeGreaterThan(200_000);
  });

  test("lone surrogates become U+FFFD, one unit each; a valid pair is kept", () => {
    expect(normaliseFullPageText("a\uD800b\uDC00c\u{1F600}d")).toBe("a\uFFFDb\uFFFDc\u{1F600}d");
  });
});

describe("isThin", () => {
  test("THIN_CHARS is 200", () => {
    expect(THIN_CHARS).toBe(200);
  });

  test("199 characters are thin, 200 are not", () => {
    expect(isThin("a".repeat(199))).toBe(true);
    expect(isThin("a".repeat(200))).toBe(false);
  });

  test("whitespace runs collapse and the text is trimmed before counting", () => {
    expect(isThin(`  ${"a".repeat(99)} \n\n\t  ${"b".repeat(99)}  `)).toBe(true);
    expect(isThin(`${"a".repeat(100)} ${"b".repeat(99)}`)).toBe(false);
    expect(isThin("")).toBe(true);
  });
});
