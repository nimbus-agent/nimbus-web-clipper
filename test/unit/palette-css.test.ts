// test/unit/palette-css.test.ts
// jsdom computes no layout, so the narrow-window rule is checked as arithmetic
// on the stylesheet's own numbers: beside the panel the palette needs
// 16px margin + 200px minimum width + 16px gap + the 340px panel. Below that the
// left edge would leave the screen, so it centres instead.
import { describe, expect, it } from "vitest";
import { BESIDE_PANEL_MIN_VIEWPORT, PALETTE_CSS } from "../../src/palette/palette-css.ts";

describe("the palette beside an open panel", () => {
  it("needs room for a margin, its minimum width, the gap and the panel", () => {
    expect(BESIDE_PANEL_MIN_VIEWPORT).toBe(16 + 200 + 16 + 340);
  });

  it("centres instead in a window too narrow to sit beside the panel", () => {
    const narrow = PALETTE_CSS.match(
      /@media \(max-width: (\d+)px\) \{\s*\.nimbus-palette--beside-panel \{([^}]*)\}/,
    );
    expect(narrow?.[1]).toBe(String(BESIDE_PANEL_MIN_VIEWPORT - 1));
    const rule = narrow?.[2] ?? "";
    expect(rule).toContain("left: 50%");
    expect(rule).toContain("right: auto");
    expect(rule).toContain("transform: translateX(-50%)");
    expect(rule).toContain("width: min(480px, calc(100vw - 32px))");
  });
});

describe("keyboard focus outlines", () => {
  it("shows a focus outline on the palette input", () => {
    const rule = PALETTE_CSS.match(/\.nimbus-palette__input:focus-visible \{([^}]*)\}/);
    expect(rule?.[1]).toContain("outline: 2px solid var(--nimbus-accent)");
  });
});
