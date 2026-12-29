import { describe, expect, it } from "vitest";
import { STYLES } from "../../src/panel/panel-in-page/styles.ts";

describe("keyboard focus outlines in the panel", () => {
  it.each([
    ".nimbus-related__close",
    ".nimbus-related__fetch-send",
    ".nimbus-related__fetch-cancel",
  ])("shows a focus outline on %s", (selector) => {
    const rule = STYLES.match(
      new RegExp(`${selector.replaceAll(".", "\\.")}:focus-visible[^}]*\\{([^}]*)\\}`),
    );
    expect(rule?.[1]).toContain("outline: 2px solid var(--nimbus-accent)");
    expect(rule?.[1]).toContain("outline-offset: 2px");
  });
});
