// @vitest-environment jsdom
// test/unit/composed-frames.test.ts
//
// Same-origin frames in the composed walk. jsdom gives each <iframe> / <frame>
// its own window and realm (`instanceof HTMLElement` is false for its nodes), so
// every test here proves the readers realm-independent by construction. jsdom
// does not load `srcdoc`: content is written into `contentDocument`. Its boxes
// are all zero, so each frame element gets a stubbed box. `checkVisibility` is
// NOT installed: its `() => true` default would hide the `display: none` cases.
import { afterEach, describe, expect, test } from "vitest";
import { findJoints } from "../../src/capture/composed-text.ts";
import {
  composedChildrenOf,
  frameContentOf,
  isFrameElement,
  MAX_FRAMES,
  newFrameBudget,
} from "../../src/capture/composed-tree.ts";
import { isRendered } from "../../src/capture/dom-read.ts";
import { readFullPageText, readVisibleText } from "../../src/capture/full-page.ts";
import { PANEL_HOST_ID } from "../../src/shared/panel-host.ts";
import { installBoxes, installFrameDocs, installInnerText } from "./helpers/dom-stubs.ts";

const inner = installInnerText();
const boxes = installBoxes();
const frames = installFrameDocs();
const SENTINEL = "BODY INNERTEXT SENTINEL";

afterEach(() => {
  inner.clear();
  boxes.clear();
  frames.clear();
  // The frameset tests replace the body.
  document.body = document.createElement("body");
});

/** An element of `doc` whose stubbed `innerText` (and text content) is `text`. */
function leaf(doc: Document, tag: string, text: string): HTMLElement {
  const el = doc.createElement(tag);
  el.textContent = text;
  inner.setInnerText(el, text);
  return el;
}

/** A frame element appended to `parent`, with a box, and its (real) document. */
function addFrame(
  parent: Element,
  tag: "iframe" | "frame" = "iframe",
): { frame: HTMLElement; doc: Document } {
  const frame = parent.ownerDocument.createElement(tag);
  parent.append(frame);
  boxes.setBox(frame);
  const doc = (frame as HTMLIFrameElement).contentDocument;
  if (doc === null) throw new Error("fixture: no frame document");
  return { frame, doc };
}

/** Writes `<p>text</p>` into the frame's body; the body's innerText is what a browser would give. */
function fill(doc: Document, text: string): HTMLElement {
  const p = leaf(doc, "p", text);
  doc.body.append(p);
  inner.setInnerText(doc.body, text);
  return p;
}

/** `<p>before</p><iframe></iframe><p>after</p>` on the top page; the body's innerText is a browser's. */
function sandwich(): { frame: HTMLElement; doc: Document } {
  document.body.append(leaf(document, "p", "before"));
  const made = addFrame(document.body);
  document.body.append(leaf(document, "p", "after"));
  inner.setInnerText(document.body, "before\n\nafter");
  return made;
}

describe("an iframe's text where it sits", () => {
  test("read between its siblings, set off by newlines though it is inline", () => {
    const { frame, doc } = sandwich();
    frame.style.display = "inline";
    // Its content inline too: only the frame rule sets the text off.
    doc.body.style.display = "inline";
    fill(doc, "inside");
    expect(readVisibleText(document.body)).toBe("before\n\ninside\n\nafter");
  });

  test("an own host inside the frame is skipped, the rest read", () => {
    const { doc } = sandwich();
    const own = leaf(doc, "div", "HOST-TEXT");
    own.id = PANEL_HOST_ID;
    doc.body.append(own, leaf(doc, "p", "kept"));
    const text = readVisibleText(document.body);
    expect(text).toContain("kept");
    expect(text).not.toContain("HOST-TEXT");
  });

  test("a shadow host inside the frame: its open root is read", () => {
    const { doc } = sandwich();
    const host = doc.createElement("x-card");
    host.attachShadow({ mode: "open" }).append(leaf(doc, "p", "SHADOW-TEXT"));
    doc.body.append(host);
    expect(readVisibleText(document.body)).toContain("SHADOW-TEXT");
  });
});

describe("a frame that is not readable is skipped", () => {
  function expectSkipped(frame: HTMLElement): void {
    expect(findJoints(document.body).has(frame)).toBe(false);
    expect(readVisibleText(document.body)).toBe("before\n\nafter");
  }

  test("contentDocument null (cross-origin, sandboxed)", () => {
    const { frame, doc } = sandwich();
    fill(doc, "inside");
    frames.setFrameDoc(frame, null);
    expectSkipped(frame);
  });

  test("a throwing contentDocument getter", () => {
    const { frame, doc } = sandwich();
    fill(doc, "inside");
    frames.setFrameDoc(frame, "throws");
    expectSkipped(frame);
  });

  test("a zero box", () => {
    const { frame, doc } = sandwich();
    fill(doc, "inside");
    boxes.setBox(frame, 0, 0);
    expectSkipped(frame);
  });

  test("an iframe that is display: none", () => {
    const { frame, doc } = sandwich();
    fill(doc, "inside");
    frame.style.display = "none";
    expectSkipped(frame);
  });

  test("an SVG document", () => {
    const { frame, doc } = sandwich();
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.textContent = "inside";
    doc.replaceChild(svg, doc.documentElement);
    expectSkipped(frame);
  });

  test("a frame document with no body", () => {
    const { frame, doc } = sandwich();
    doc.body.remove();
    expectSkipped(frame);
  });

  test("its own document, or an ancestor's (a cycle)", () => {
    const { frame } = sandwich();
    frames.setFrameDoc(frame, document);
    expectSkipped(frame);
  });

  test("a nested frame showing an ancestor document", () => {
    const { doc } = sandwich();
    fill(doc, "inside");
    const nested = addFrame(doc.body);
    frames.setFrameDoc(nested.frame, document);
    expect(composedChildrenOf(nested.frame)).not.toContain(document.body);
    expect(readVisibleText(document.body)).toBe("before\n\ninside\n\nafter");
  });

  test("an untouched about:blank frame adds nothing", () => {
    sandwich();
    expect(readVisibleText(document.body)).toBe("before\n\nafter");
  });
});

describe("frameset pages", () => {
  test("its frames' text in order, nested framesets included, <noframes> never", () => {
    const frameset = document.createElement("frameset");
    document.body = frameset;
    fill(addFrame(frameset, "frame").doc, "NAV");
    fill(addFrame(frameset, "frame").doc, "CONTENT");
    const nested = document.createElement("frameset");
    frameset.append(nested);
    fill(addFrame(nested, "frame").doc, "NESTED");
    const noframes = leaf(document, "noframes", "NOFRAMES-MARK");
    // jsdom hides <noframes> by its own stylesheet: shown, only the skip list drops it.
    noframes.style.display = "block";
    frameset.append(noframes);
    const text = readFullPageText(document);
    expect(text).toBe("NAV\n\nCONTENT\n\nNESTED");
    expect(text).not.toContain("NOFRAMES-MARK");
  });

  test("a frameset with no readable frame reads nothing", () => {
    const frameset = document.createElement("frameset");
    document.body = frameset;
    const { frame } = addFrame(frameset, "frame");
    frames.setFrameDoc(frame, null);
    expect(readFullPageText(document)).toBe("");
  });
});

describe("MAX_FRAMES", () => {
  test("is 20", () => {
    expect(MAX_FRAMES).toBe(20);
  });

  test("the 21st sibling frame is not entered", () => {
    for (let i = 1; i <= MAX_FRAMES + 1; i++) {
      fill(addFrame(document.body).doc, `F${i}`);
    }
    const text = readVisibleText(document.body);
    expect(text).toContain("F20");
    expect(text).not.toContain("F21");
  });

  test("21 frames nested one in the other: terminates, the 21st not entered", () => {
    let parent: Element = document.body;
    for (let i = 1; i <= MAX_FRAMES + 1; i++) {
      const { doc } = addFrame(parent);
      fill(doc, `F${i}`);
      parent = doc.body;
    }
    const text = readVisibleText(document.body);
    expect(text).toContain("F20");
    expect(text).not.toContain("F21");
  });

  test("a document already entered is returned again without spending budget", () => {
    const { frame, doc } = addFrame(document.body);
    const budget = newFrameBudget();
    expect(frameContentOf(frame, budget)).toBe(doc.body);
    expect(frameContentOf(frame, budget)).toBe(doc.body);
    expect(budget.entered.size).toBe(1);
  });

  test("a skipped frame never spends budget", () => {
    const { frame } = addFrame(document.body);
    boxes.setBox(frame, 0, 0);
    const budget = newFrameBudget();
    expect(frameContentOf(frame, budget)).toBeNull();
    expect(budget.entered.size).toBe(0);
  });
});

describe("frame elements", () => {
  test("iframe and frame in the HTML namespace only", () => {
    expect(isFrameElement(document.createElement("iframe"))).toBe(true);
    expect(isFrameElement(document.createElement("frame"))).toBe(true);
    expect(isFrameElement(document.createElement("div"))).toBe(false);
    expect(isFrameElement(document.createElementNS("http://www.w3.org/2000/svg", "iframe"))).toBe(
      false,
    );
  });

  test("a readable frame's composed children are its frame content", () => {
    const { frame, doc } = addFrame(document.body);
    expect(composedChildrenOf(frame)).toEqual([doc.body]);
  });
});

describe("visibility across the frame boundary", () => {
  test("isRendered is false inside a display: none iframe (no checkVisibility)", () => {
    const { frame, doc } = addFrame(document.body);
    const p = fill(doc, "inside");
    expect("checkVisibility" in p).toBe(false);
    expect(isRendered(p)).toBe(true);
    frame.style.display = "none";
    expect(isRendered(p)).toBe(false);
  });
});

describe("no frame on the page", () => {
  test("the body's innerText, as today", () => {
    document.body.append(leaf(document, "p", "child one"), leaf(document, "div", "child two"));
    inner.setInnerText(document.body, SENTINEL);
    expect(findJoints(document.body).size).toBe(0);
    expect(readVisibleText(document.body)).toBe(SENTINEL);
  });
});
