// The parenthetical stripping in `normaliseLabel` on odd inputs.
import { describe, expect, it } from "vitest";
import { normaliseLabel } from "../../src/capture/youtube-language";

const name = (raw: string): string => normaliseLabel(raw).name;

describe("normaliseLabel trailing parentheticals", () => {
  it("leaves empty, blank and parenthesis-free labels alone", () => {
    expect(normaliseLabel("")).toEqual({ name: "", auto: false });
    expect(name("   ")).toBe("");
    expect(name("  Deutsch  ")).toBe("deutsch");
  });

  it("strips whitespace on both sides of a trailing parenthetical", () => {
    expect(name("English   (x)   ")).toBe("english");
    expect(name("English\u00a0\t\n(x)\u3000")).toBe("english");
    expect(name("English(x)")).toBe("english");
    expect(name("(x)")).toBe("");
    expect(name("English ()")).toBe("english");
  });

  it("strips only a parenthetical that ends the label", () => {
    expect(name("English (x) captions")).toBe("english (x) captions");
    expect(name("English (x).")).toBe("english (x).");
  });

  it("strips the innermost pair of nested parentheses and then stops", () => {
    expect(name("a (b (c))")).toBe("a (b (c))");
    expect(name("a (b) (c)")).toBe("a");
  });

  it("leaves an unbalanced parenthesis", () => {
    expect(name("English)")).toBe("english)");
    expect(name("English (")).toBe("english (");
    expect(name("English (a) b)")).toBe("english (a) b)");
    expect(name("English ((a)")).toBe("english (");
  });

  it("does not pair an ASCII parenthesis with a fullwidth one", () => {
    expect(name("English (x）")).toBe("english (x）");
    expect(name("English （x)")).toBe("english （x)");
    expect(name("English （a (b) c）")).toBe("english");
    expect(name("English (a （b） c)")).toBe("english");
  });

  it("handles other scripts and astral characters", () => {
    expect(name("עברית (אוטומטי)")).toBe("עברית");
    expect(name("Emoji 😀 (😀)")).toBe("emoji 😀");
  });

  it("answers quickly for a very long run of spaces", () => {
    const raw = `a${" ".repeat(200_000)}b (x)`;
    expect(name(raw)).toBe(`a${" ".repeat(200_000)}b`);
  }, 2_000);
});
