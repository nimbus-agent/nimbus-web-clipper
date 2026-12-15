// @vitest-environment jsdom
// test/unit/transcript-text.test.ts
import { describe, expect, test } from "vitest";
import { cleanCueText, joinTranscript } from "../../src/capture/transcript-text.ts";
import { MAX_FULL_PAGE_CHARS } from "../../src/shared/types.ts";

describe("cleanCueText", () => {
  test.each([
    ["<v Roger Bingham>Hello</v>", "Hello"],
    ["<c.yellow.bg_blue>Hello</c>", "Hello"],
    ["<i>a</i><b>b</b><u>c</u>", "abc"],
    ["<ruby>漢<rt>kan</rt></ruby>", "漢kan"],
    ["<lang en-US>Hi</lang>", "Hi"],
    ["Hel<00:01.500>lo <00:02.000>there", "Hello there"],
    ["<p class=x>para</p>", "para"],
  ])("strips tags: %s", (raw, want) => {
    expect(cleanCueText(raw)).toBe(want);
  });

  test("decodes entities", () => {
    expect(cleanCueText("Tom &amp; Jerry &lt;3")).toBe("Tom & Jerry <3");
  });

  test("a script tag is only text and the page is untouched", () => {
    const before = document.body.innerHTML;
    expect(cleanCueText("a <script>x</script> b")).toBe("a x b");
    expect(document.body.innerHTML).toBe(before);
  });

  test("a lone < with no tag after it stays as text", () => {
    expect(cleanCueText("1 < 2 and 3 > 2")).toBe("1 < 2 and 3 > 2");
  });

  test("newlines and runs of space become single spaces", () => {
    expect(cleanCueText("  one\ntwo \n\n  three ")).toBe("one two three");
  });
});

describe("joinTranscript", () => {
  const sentence = `${"word ".repeat(19)}end.`; // 99 chars

  test("empty input and empty pieces give an empty string", () => {
    expect(joinTranscript([])).toBe("");
    expect(joinTranscript(["", ""])).toBe("");
  });

  test("single spaces within a paragraph, empties dropped", () => {
    expect(joinTranscript(["a", "", "b."])).toBe("a b.");
  });

  test("no break before 600 characters", () => {
    const out = joinTranscript(Array.from({ length: 5 }, () => sentence));
    expect(out).not.toContain("\n\n");
  });

  test("breaks after a sentence end once at least 600", () => {
    const out = joinTranscript(Array.from({ length: 8 }, () => sentence));
    const parts = out.split("\n\n");
    expect(parts).toHaveLength(2);
    expect(parts[0]?.length).toBe(7 * 99 + 6);
    expect(parts[0]?.endsWith(".")).toBe(true);
  });

  test("does not break at 600+ when the piece has no sentence end", () => {
    const pieces = Array.from({ length: 7 }, () => "word ".repeat(19).trim());
    expect(joinTranscript(pieces)).not.toContain("\n\n");
  });

  test("forces a break at 1,200 for unpunctuated text", () => {
    const piece = "x".repeat(99);
    const out = joinTranscript(Array.from({ length: 14 }, () => piece));
    const parts = out.split("\n\n");
    expect(parts).toHaveLength(2);
    expect(parts[0]?.length).toBe(13 * 99 + 12);
    expect(parts[0]?.length).toBeGreaterThanOrEqual(1200);
  });

  test("removes control characters", () => {
    expect(joinTranscript(["a\u0000b", "c\u0007."])).toBe("ab c.");
  });

  test("caps at MAX_FULL_PAGE_CHARS with the ellipsis rule", () => {
    const out = joinTranscript([`${"y".repeat(250_000)}`]);
    expect(out).toBe(`${"y".repeat(MAX_FULL_PAGE_CHARS)}…`);
  });
});
