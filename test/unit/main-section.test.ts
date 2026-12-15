// @vitest-environment jsdom
// test/unit/main-section.test.ts
import { afterEach, describe, expect, test, vi } from "vitest";
import { readVisibleText } from "../../src/capture/full-page.ts";
import { mainSection } from "../../src/capture/main-section.ts";

const LONG = "word ".repeat(60);

function setText(el: Element, text: string): void {
  Object.defineProperty(el, "innerText", { value: text, configurable: true });
}

function setBox(el: Element, width = 100, height = 100): void {
  Object.defineProperty(el, "getBoundingClientRect", {
    value: () => ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 }),
    configurable: true,
  });
}

/** An element with visible text and a layout box, appended to the body. */
function add(tag: string, text: string, attrs: Record<string, string> = {}): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  setText(el, text);
  setBox(el);
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("readVisibleText", () => {
  test("no innerText reads as empty", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    expect(readVisibleText(el, document)).toBe("");
  });

  test("a hidden ancestor reads as empty", () => {
    const wrap = document.createElement("div");
    wrap.style.display = "none";
    const el = document.createElement("p");
    setText(el, "secret");
    wrap.appendChild(el);
    document.body.appendChild(wrap);
    expect(readVisibleText(el, document)).toBe("");
  });

  test("visibility:hidden reads as empty", () => {
    const el = add("p", "secret");
    el.style.visibility = "hidden";
    expect(readVisibleText(el, document)).toBe("");
  });

  test("a rendered element reads normalised", () => {
    const el = add("p", "  hello \t world \r\n\r\n\r\n\r\nbye  ");
    expect(readVisibleText(el, document)).toBe("hello world\n\nbye");
  });

  test.each([
    [false, ""],
    [true, "hi"],
  ])("checkVisibility %s reads %j, asked with visibilityProperty", (visible, expected) => {
    const el = add("p", "hi");
    const check = vi.fn(() => visible);
    Object.assign(el, { checkVisibility: check });
    expect(readVisibleText(el, document)).toBe(expected);
    expect(check).toHaveBeenCalledWith({ visibilityProperty: true });
  });
});

describe("mainSection", () => {
  test("none reads as null", () => {
    add("div", LONG);
    expect(mainSection(document)).toBeNull();
  });

  test("main beats a longer article", () => {
    const main = add("main", LONG);
    add("article", `${LONG}${LONG}`);
    expect(mainSection(document)?.element).toBe(main);
  });

  test("the winner comes with its visible text", () => {
    add("main", LONG);
    expect(mainSection(document)?.text).toBe(LONG.trim());
  });

  test("[role=main] counts", () => {
    const el = add("div", LONG, { role: "main" });
    expect(mainSection(document)?.element).toBe(el);
  });

  test("two mains: the one with more text wins", () => {
    add("main", LONG);
    const longer = add("main", `${LONG}${LONG}`);
    expect(mainSection(document)?.element).toBe(longer);
  });

  test("equal text: the first in document order wins", () => {
    const first = add("main", LONG);
    add("main", LONG);
    expect(mainSection(document)?.element).toBe(first);
  });

  test("a main under a hidden ancestor is ignored", () => {
    const wrap = document.createElement("div");
    wrap.style.display = "none";
    document.body.appendChild(wrap);
    const hidden = document.createElement("main");
    setText(hidden, LONG);
    setBox(hidden);
    wrap.appendChild(hidden);
    const article = add("article", LONG);
    expect(mainSection(document)?.element).toBe(article);
  });

  test("a main with a zero box is ignored", () => {
    const zero = add("main", LONG);
    setBox(zero, 0, 0);
    const article = add("article", LONG);
    expect(mainSection(document)?.element).toBe(article);
  });

  test("a thin main falls to the article tier", () => {
    add("main", "too short");
    const article = add("article", LONG);
    expect(mainSection(document)?.element).toBe(article);
  });

  test("an svg with role=main is ignored", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("role", "main");
    setText(svg, LONG);
    setBox(svg);
    document.body.appendChild(svg);
    expect(mainSection(document)).toBeNull();
  });
});
