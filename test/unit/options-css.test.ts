// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

const read = (name: string): string => readFileSync(`src/options/${name}`, "utf8");

describe("options page styles", () => {
  beforeEach(() => {
    document.documentElement.innerHTML = read("options.html");
    const style = document.createElement("style");
    style.textContent = read("options.css");
    document.head.append(style);
  });

  it("stretches the text boxes over the row", () => {
    expect(getComputedStyle(document.querySelector("#origin") as Element).width).toBe("100%");
  });

  // Stretched, a tick box takes the row and squeezes its own words into a narrow column.
  it("leaves every tick box at its own size, beside its words", () => {
    const boxes = [...document.querySelectorAll('input[type="checkbox"]')];
    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes.filter((b) => getComputedStyle(b).width === "100%").map((b) => b.id)).toEqual([]);
  });
});
