// @vitest-environment jsdom
// test/unit/main-section.test.ts
import { afterEach, describe, expect, test } from "vitest";
import { isRendered, readVisibleText } from "../../src/capture/full-page.ts";
import { gatherLandmarks, mainSection } from "../../src/capture/main-section.ts";
import { installBoxes, installCheckVisibility, installInnerText } from "./helpers/dom-stubs.ts";

const LONG = "word ".repeat(60);

const inner = installInnerText();
const boxes = installBoxes();

function setText(el: Element, text: string): void {
  inner.setInnerText(el, text);
}

function setBox(el: Element, width = 100, height = 100): void {
  boxes.setBox(el, width, height);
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
  inner.clear();
  boxes.clear();
  document.body.replaceChildren();
});

describe("readVisibleText", () => {
  test("no innerText reads as empty", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    expect(readVisibleText(el)).toBe("");
  });

  test("a hidden ancestor reads as empty", () => {
    const wrap = document.createElement("div");
    wrap.style.display = "none";
    const el = document.createElement("p");
    setText(el, "secret");
    wrap.appendChild(el);
    document.body.appendChild(wrap);
    expect(readVisibleText(el)).toBe("");
  });

  test("visibility:hidden reads as empty", () => {
    const el = add("p", "secret");
    el.style.visibility = "hidden";
    expect(readVisibleText(el)).toBe("");
  });

  test("a rendered element reads normalised", () => {
    const el = add("p", "  hello \t world \r\n\r\n\r\n\r\nbye  ");
    expect(readVisibleText(el)).toBe("hello world\n\nbye");
  });

  test.each([
    [false, ""],
    [true, "hi"],
  ])("checkVisibility %s reads %j, asked with visibilityProperty", (visible, expected) => {
    const el = add("p", "hi");
    const stub = installCheckVisibility(() => visible);
    try {
      expect(readVisibleText(el)).toBe(expected);
      expect(stub.spy).toHaveBeenCalledWith({ visibilityProperty: true });
    } finally {
      stub.restore();
    }
  });
});

describe("isRendered without checkVisibility", () => {
  test("a child of a shadow root whose host is display:none is not rendered", () => {
    const host = document.createElement("div");
    host.style.display = "none";
    const root = host.attachShadow({ mode: "open" });
    const p = document.createElement("p");
    root.append(p);
    document.body.append(host);
    expect(isRendered(p)).toBe(false);
  });

  test("a child of a rendered host's shadow root is rendered", () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    const p = document.createElement("p");
    root.append(p);
    document.body.append(host);
    expect(isRendered(p)).toBe(true);
  });

  test("a form whose parentElement a control clobbers: terminates, and is correct", () => {
    // jsdom does not clobber; simulate it. The getter throws once it has been
    // asked far more often than any real walk would, so a loop fails, not hangs.
    const wrap = document.createElement("div");
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.name = "parentElement";
    form.append(input);
    let reads = 0;
    for (const prop of ["parentElement", "parentNode"]) {
      Object.defineProperty(form, prop, {
        get: () => {
          reads++;
          if (reads > 100) throw new Error("looped on the clobbered parentElement");
          return input;
        },
        configurable: true,
      });
    }
    wrap.append(form);
    document.body.append(wrap);
    expect(isRendered(input)).toBe(true);
    wrap.style.display = "none";
    expect(isRendered(input)).toBe(false);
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

/** A custom element with an open shadow root holding `children`, appended to the body. */
function addHost(tag: string, ...children: Node[]): HTMLElement {
  const el = document.createElement(tag);
  el.attachShadow({ mode: "open" }).append(...children);
  document.body.appendChild(el);
  return el;
}

/** A laid-out element with visible text, not yet in the page. */
function make(tag: string, text: string): HTMLElement {
  const el = document.createElement(tag);
  setText(el, text);
  setBox(el);
  return el;
}

describe("gatherLandmarks", () => {
  test("mains and articles in composed order, light and shadow, own hosts skipped", () => {
    const light = add("main", LONG);
    const shadowMain = make("main", LONG);
    const shadowArticle = make("article", LONG);
    addHost("x-app", shadowMain, shadowArticle);
    const panel = document.createElement("div");
    panel.id = "nimbus-related-host";
    panel.append(make("main", LONG));
    document.body.append(panel);
    const role = add("div", LONG, { role: "main" });

    const landmarks = gatherLandmarks(document);
    expect(landmarks.mains).toEqual([light, shadowMain, role]);
    expect(landmarks.articles).toEqual([shadowArticle]);
  });
});

describe("mainSection through shadow roots", () => {
  test("a main inside an open root is found, with its text", () => {
    const main = make("main", LONG);
    addHost("x-app", main);
    expect(mainSection(document)).toEqual({ element: main, text: LONG.trim() });
  });

  test("the richer of a light and a shadow main wins", () => {
    add("main", LONG);
    const shadow = make("main", `${LONG}${LONG}`);
    addHost("x-app", shadow);
    expect(mainSection(document)?.element).toBe(shadow);
  });

  test("two slotted mains rank in slot order, not DOM order", () => {
    const slotA = document.createElement("slot");
    slotA.name = "a";
    const slotB = document.createElement("slot");
    slotB.name = "b";
    const shell = addHost("x-shell", slotA, slotB);
    const second = make("main", LONG);
    second.slot = "b";
    const first = make("main", LONG);
    first.slot = "a";
    shell.append(second, first);
    expect(gatherLandmarks(document).mains).toEqual([first, second]);
    expect(mainSection(document)?.element).toBe(first);
  });

  test("an unassigned light main is not a candidate", () => {
    const shell = addHost("x-shell", make("p", "no slot here"));
    shell.append(make("main", LONG));
    const article = add("article", LONG);
    expect(mainSection(document)?.element).toBe(article);
  });

  test("an own host's main is ignored", () => {
    const panel = document.createElement("div");
    panel.id = "nimbus-related-host";
    panel.append(make("main", LONG));
    document.body.append(panel);
    const shadowPanel = document.createElement("div");
    shadowPanel.id = "nimbus-palette-host";
    shadowPanel.attachShadow({ mode: "open" }).append(make("main", LONG));
    document.body.append(shadowPanel);
    expect(mainSection(document)).toBeNull();
  });

  test("landmarks handed in are used, not gathered again", () => {
    const main = add("main", LONG);
    expect(mainSection(document, { mains: [], articles: [] })).toBeNull();
    expect(mainSection(document, { mains: [main], articles: [] })?.element).toBe(main);
  });
});

describe("review fixes", () => {
  test("a main whose id starts nimbus- is a candidate", () => {
    const main = add("main", LONG, { id: "nimbus-main" });
    expect(mainSection(document)?.element).toBe(main);
  });

  test("a form role=main whose getBoundingClientRect a control clobbers is still measured", () => {
    const form = add("form", LONG, { role: "main" });
    const input = document.createElement("input");
    form.append(input);
    Object.defineProperty(form, "getBoundingClientRect", { get: () => input, configurable: true });
    expect(mainSection(document)?.element).toBe(form);
  });

  test("a document whose documentElement an element clobbers: the walk starts at <html>", () => {
    const main = add("main", LONG);
    const img = document.createElement("img");
    Object.defineProperty(document, "documentElement", { get: () => img, configurable: true });
    try {
      expect(gatherLandmarks(document).mains).toEqual([main]);
    } finally {
      Reflect.deleteProperty(document, "documentElement");
    }
  });
});

describe("frames", () => {
  const MAIN_MARK = `MAIN-MARK ${LONG}`;

  /** An iframe with a box, appended to `parent`, and its (real) document. */
  function addFrame(parent: Element = document.body): { frame: HTMLElement; doc: Document } {
    const frame = document.createElement("iframe");
    parent.append(frame);
    setBox(frame);
    const doc = (frame as HTMLIFrameElement).contentDocument;
    if (doc === null) throw new Error("fixture: no frame document");
    return { frame, doc };
  }

  /** A `<main>` of `doc` with visible text and a box, appended to its body. */
  function frameMain(doc: Document, text: string): HTMLElement {
    const main = doc.createElement("main");
    setText(main, text);
    setBox(main);
    doc.body.append(main);
    return main;
  }

  test("a main inside a same-origin frame beats the top page's sidebar", () => {
    add("nav", `SIDEBAR ${LONG}`);
    const { doc } = addFrame();
    const main = frameMain(doc, MAIN_MARK);
    expect(gatherLandmarks(document).mains).toEqual([main]);
    const section = mainSection(document);
    expect(section?.element).toBe(main);
    expect(section?.text).toContain("MAIN-MARK");
  });

  test("the richer of a top-page main and a frame main wins", () => {
    add("main", LONG);
    const { doc } = addFrame();
    const rich = frameMain(doc, `${LONG}${LONG}`);
    expect(mainSection(document)?.element).toBe(rich);
  });

  test("on equal length the top page's main, first in composed order, wins", () => {
    const top = add("main", LONG);
    const { doc } = addFrame();
    const inFrame = frameMain(doc, LONG);
    expect(gatherLandmarks(document).mains).toEqual([top, inFrame]);
    expect(mainSection(document)?.element).toBe(top);
  });

  test("a main whose iframe is display: none is not chosen", () => {
    const { frame, doc } = addFrame();
    frameMain(doc, MAIN_MARK);
    frame.style.display = "none";
    expect(gatherLandmarks(document).mains).toEqual([]);
    expect(mainSection(document)).toBeNull();
  });
});

describe("a document with no root element", () => {
  test("has no landmarks and no main section", () => {
    const empty = document.implementation.createDocument(null, null);
    expect(gatherLandmarks(empty)).toEqual({ mains: [], articles: [] });
    expect(mainSection(empty)).toBeNull();
  });
});
