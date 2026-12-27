// @vitest-environment jsdom
// test/unit/composed-text.test.ts
//
// jsdom has attachShadow, slots and assignedNodes({ flatten: true }), but no
// innerText and no checkVisibility: both are stubbed on the prototype
// (`helpers/dom-stubs.ts`). The body's own stubbed innerText is a sentinel that
// differs from its children's, so each test shows which path produced the text.
import { afterEach, describe, expect, test } from "vitest";
import { composedRawText, findJoints } from "../../src/capture/composed-text.ts";
import { readVisibleText } from "../../src/capture/full-page.ts";
import { installCheckVisibility, installInnerText } from "./helpers/dom-stubs.ts";

const inner = installInnerText();
const SENTINEL = "BODY INNERTEXT SENTINEL";

afterEach(() => {
  inner.clear();
  document.body.replaceChildren();
  document.body.removeAttribute("style");
  document.body.removeAttribute("id");
});

/** An element whose stubbed `innerText` (and text content) is `text`. */
function leaf(tag: string, text: string): HTMLElement {
  const el = document.createElement(tag);
  el.textContent = text;
  inner.setInnerText(el, text);
  return el;
}

/** A custom element with an open shadow root holding `children`. */
function host(tag: string, ...children: (Node | string)[]): HTMLElement {
  const el = document.createElement(tag);
  el.attachShadow({ mode: "open" }).append(...children);
  return el;
}

/** An element with only a stubbed `innerText`: a `<script>` given text content would run. */
function stubOnly(tag: string, text: string): HTMLElement {
  const el = document.createElement(tag);
  inner.setInnerText(el, text);
  return el;
}

function bodyText(): string {
  inner.setInnerText(document.body, SENTINEL);
  return readVisibleText(document.body);
}

describe("fast path", () => {
  test("no shadow root on the page: the body's innerText, as today", () => {
    document.body.append(leaf("p", "child one"), leaf("div", "child two"));
    expect(findJoints(document.body).size).toBe(0);
    expect(bodyText()).toBe(SENTINEL);
  });

  test("a closed root alone makes no joint: the innerText path", () => {
    const closed = document.createElement("x-closed");
    closed.attachShadow({ mode: "closed" }).append(leaf("p", "CLOSED"));
    document.body.append(closed);
    expect(findJoints(document.body).size).toBe(0);
    expect(bodyText()).toBe(SENTINEL);
  });
});

describe("open shadow roots", () => {
  test("an open root's text is read, in order with the light text", () => {
    document.body.append(leaf("p", "light"), host("x-app", leaf("p", "shadow")));
    expect(bodyText()).toBe("light\n\nshadow");
  });

  test("a closed root beside an open one is never read", () => {
    const closed = document.createElement("x-closed");
    closed.attachShadow({ mode: "closed" }).append(leaf("p", "CLOSED"));
    document.body.append(closed, host("x-app", leaf("p", "open text")));
    const text = bodyText();
    expect(text).toBe("open text");
    expect(text).not.toContain("CLOSED");
  });

  test("nested roots: a host inside a root", () => {
    document.body.append(host("x-outer", leaf("p", "outer"), host("x-inner", leaf("p", "deep"))));
    expect(bodyText()).toBe("outer\n\ndeep");
  });

  test("a display:none host hides its shadow content", () => {
    const hidden = host("x-hidden", leaf("p", "SECRET"));
    hidden.style.display = "none";
    document.body.append(leaf("p", "shown"), hidden);
    expect(bodyText()).toBe("shown");
  });

  test("a shadow leaf under a display:none host is not rendered either (composed parents)", () => {
    const p = leaf("p", "SECRET");
    const hidden = host("x-hidden", p);
    hidden.style.display = "none";
    document.body.append(hidden);
    expect(readVisibleText(p)).toBe("");
  });
});

describe("own hosts", () => {
  test("a re-parented light own host on a page with no shadow roots is excluded", () => {
    const panel = document.createElement("div");
    panel.id = "nimbus-related-host";
    panel.append(leaf("p", "PANEL"));
    document.body.append(leaf("p", "page"), panel);
    expect(findJoints(document.body).has(document.body)).toBe(true);
    expect(bodyText()).toBe("page");
  });

  test("an own host with a root is excluded, and not descended", () => {
    const toast = host("div", leaf("p", "TOAST"));
    toast.id = "nimbus-toast-host";
    document.body.append(leaf("p", "page"), toast);
    expect(bodyText()).toBe("page");
  });

  test("an own host as the start element reads as empty", () => {
    const panel = leaf("div", "PANEL");
    panel.id = "nimbus-related-host";
    document.body.append(panel);
    expect(readVisibleText(panel)).toBe("");
  });
});

describe("slots", () => {
  test("light children are placed at the slot, between the shadow text", () => {
    const card = host(
      "x-card",
      leaf("p", "before"),
      document.createElement("slot"),
      leaf("p", "after"),
    );
    card.append(leaf("span", "LIGHT"));
    document.body.append(card);
    expect(bodyText()).toBe("before\nLIGHT\nafter");
  });

  test("an unassigned light child is excluded", () => {
    const card = host("x-card", document.createElement("slot"));
    const unslotted = leaf("span", "UNSLOTTED");
    unslotted.slot = "nowhere";
    card.append(leaf("span", "slotted"), unslotted);
    document.body.append(card);
    const text = bodyText();
    expect(text).toBe("slotted");
    expect(text).not.toContain("UNSLOTTED");
  });

  test("with nothing assigned, the slot's fallback content", () => {
    const slot = document.createElement("slot");
    slot.name = "title";
    slot.append(leaf("em", "FALLBACK"));
    document.body.append(host("x-card", slot));
    expect(bodyText()).toBe("FALLBACK");
  });

  test("slots in nested roots place the outer light content", () => {
    const innerSlot = document.createElement("slot");
    const innerHost = host("x-inner", leaf("p", "inner before"), innerSlot);
    innerHost.append(document.createElement("slot"));
    const outer = host("x-outer", innerHost);
    outer.append(leaf("p", "OUTER LIGHT"));
    document.body.append(outer);
    expect(bodyText()).toBe("inner before\n\nOUTER LIGHT");
  });

  test("a slot whose checkVisibility is false still contributes; so does a display:contents wrapper", () => {
    const stub = installCheckVisibility();
    try {
      const slot = document.createElement("slot");
      const wrapper = document.createElement("div");
      wrapper.style.display = "contents";
      wrapper.append(slot);
      stub.setVisible(slot, false);
      stub.setVisible(wrapper, false);
      const card = host("x-card", wrapper);
      card.append(leaf("p", "slotted text"));
      document.body.append(card);
      expect(bodyText()).toBe("slotted text");
    } finally {
      stub.restore();
    }
  });

  test("a display:none slot does not contribute", () => {
    const slot = document.createElement("slot");
    slot.setAttribute("style", "display: none");
    const card = host("x-card", leaf("p", "shadow"), slot);
    card.append(leaf("p", "HIDDEN LIGHT"));
    document.body.append(card);
    expect(bodyText()).toBe("shadow");
  });
  test("a display:none slot nested as another slot's fallback hides its text", () => {
    const inner = document.createElement("slot");
    inner.setAttribute("name", "nobody");
    inner.setAttribute("style", "display: none");
    inner.append(document.createTextNode("HIDDEN"));
    const outer = document.createElement("slot");
    outer.setAttribute("name", "unused");
    outer.append(inner);
    const card = host("x-card", leaf("p", "shadow"), outer);
    document.body.append(card);
    expect(bodyText()).toBe("shadow");
  });
});

describe("pieces", () => {
  test("the start element itself a host: its root's paragraphs", () => {
    const xmain = host("x-main", leaf("p", "first"), leaf("p", "second"));
    xmain.setAttribute("role", "main");
    document.body.append(xmain);
    expect(readVisibleText(xmain)).toBe("first\n\nsecond");
  });

  test("a start host under a display:none ancestor reads as empty", () => {
    const wrap = document.createElement("div");
    wrap.style.display = "none";
    const xmain = host("x-main", leaf("p", "SECRET"));
    wrap.append(xmain);
    document.body.append(wrap);
    expect(readVisibleText(xmain)).toBe("");
  });

  test("block separation keeps the words apart", () => {
    document.body.append(host("x-a", leaf("span", "Hello"), leaf("p", "World")));
    expect(bodyText()).toBe("Hello\nWorld");
  });

  test("inline pieces are joined as they are", () => {
    document.body.append(host("x-a", leaf("span", "Hello"), " ", leaf("b", "World")));
    expect(bodyText()).toBe("Hello World");
  });

  test("a formatted text node's source whitespace collapses", () => {
    document.body.append(host("x-a", "\n    Click\n   ", leaf("b", "here"), "\n  "));
    expect(bodyText()).toBe("Click here");
  });

  test("a pre joint keeps its text node's newlines", () => {
    const pre = host("x-a", "line one\nline two");
    pre.style.whiteSpace = "pre";
    document.body.append(pre);
    expect(bodyText()).toBe("line one\nline two");
  });

  test("an svg leaf reads its textContent, whitespace collapsed", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.textContent = "  chart \n label ";
    svg.append(label);
    document.body.append(host("x-a", svg));
    expect(bodyText()).toBe("chart label");
  });

  test("script, style, template and noscript contribute nothing", () => {
    document.body.append(
      host(
        "x-a",
        leaf("p", "kept"),
        stubOnly("script", "SCRIPT"),
        leaf("style", "STYLE"),
        leaf("template", "TEMPLATE"),
        leaf("noscript", "NOSCRIPT"),
      ),
    );
    expect(bodyText()).toBe("kept");
  });

  test("a hidden non-joint leaf contributes nothing", () => {
    const hidden = leaf("p", "SECRET");
    hidden.style.visibility = "hidden";
    document.body.append(host("x-a", leaf("p", "shown"), hidden));
    expect(bodyText()).toBe("shown");
  });

  test("two blocks side by side: a separator after one and before the next", () => {
    document.body.append(host("x-a", leaf("div", "one"), leaf("div", "two")));
    expect(composedRawText(document.body, findJoints(document.body))).toBe("\n\none\n\ntwo\n\n");
  });

  test("composedRawText is raw: separators, not yet normalised", () => {
    document.body.append(host("x-a", leaf("p", "a")));
    const joints = findJoints(document.body);
    expect(composedRawText(document.body, joints)).toBe("\n\na\n\n");
  });
});

describe("hostile DOM", () => {
  test("a clobbered form around a host: the walk reads the real children", () => {
    const form = document.createElement("form");
    form.setAttribute("id", "edit");
    const input = document.createElement("input");
    const field = host("x-field", leaf("p", "FIELD"));
    form.append(input, field);
    inner.setInnerText(form, "form words");
    for (const prop of [
      "id",
      "shadowRoot",
      "parentElement",
      "parentNode",
      "childNodes",
      "innerText",
      "localName",
    ]) {
      Object.defineProperty(form, prop, { get: () => input, configurable: true });
    }
    document.body.append(leaf("p", "page"), form);
    expect(findJoints(document.body).has(form)).toBe(true);
    expect(bodyText()).toBe("page\n\nFIELD");
  });
});

describe("review fixes", () => {
  test("a display:contents wrapper with no joint inside, beside a host, is kept though checkVisibility is false", () => {
    const stub = installCheckVisibility();
    try {
      const wrapper = document.createElement("div");
      wrapper.style.display = "contents";
      wrapper.append(leaf("p", "WRAPPED"), " loose ");
      stub.setVisible(wrapper, false);
      document.body.append(wrapper, host("x-time", leaf("span", "shadow")));
      expect(findJoints(document.body).has(wrapper)).toBe(false);
      expect(bodyText()).toBe("WRAPPED\nloose shadow");
    } finally {
      stub.restore();
    }
  });

  test("a display:none non-joint display:contents ancestor still hides", () => {
    const wrap = document.createElement("div");
    wrap.style.display = "none";
    const contents = document.createElement("div");
    contents.style.display = "contents";
    contents.append(leaf("p", "SECRET"));
    wrap.append(contents);
    document.body.append(wrap, host("x-a", leaf("p", "shown")));
    expect(bodyText()).toBe("shown");
  });

  test("a page element whose id merely starts nimbus- is the page's: the fast path, as before", () => {
    document.body.id = "nimbus-app";
    const notes = leaf("div", "note text");
    notes.id = "nimbus-notes";
    document.body.append(notes);
    expect(findJoints(document.body).size).toBe(0);
    expect(bodyText()).toBe(SENTINEL);
  });

  test("a nimbus- page element beside a host is read", () => {
    const notes = leaf("div", "NOTES");
    notes.id = "nimbus-note-content";
    document.body.append(notes, host("x-a", leaf("p", "shadow")));
    expect(bodyText()).toBe("NOTES\n\nshadow");
  });

  test("a closed <details> holding a host: nothing of it is read", () => {
    const stub = installCheckVisibility();
    try {
      const details = document.createElement("details");
      details.append("LOOSE TEXT ", host("x-a", "ROOT TEXT"));
      stub.setVisible(details, false);
      document.body.append(leaf("p", "shown"), details);
      expect(bodyText()).toBe("shown");
    } finally {
      stub.restore();
    }
  });

  test("a content-visibility:hidden host (checkVisibility false) is not read", () => {
    const stub = installCheckVisibility();
    try {
      const hidden = host("x-a", leaf("p", "SKIPPED"));
      stub.setVisible(hidden, false);
      document.body.append(leaf("p", "shown"), hidden);
      expect(bodyText()).toBe("shown");
    } finally {
      stub.restore();
    }
  });

  test("a slot whose visibility is hidden: its placed text nodes are skipped", () => {
    const slot = document.createElement("slot");
    slot.style.visibility = "hidden";
    const card = host("x-card", leaf("p", "shadow"), slot);
    card.append("HIDDEN TEXT");
    document.body.append(card);
    expect(bodyText()).toBe("shadow");
  });

  test("a closed host's unslotted open-host child (checkVisibility false) is not read", () => {
    const stub = installCheckVisibility();
    try {
      const closed = document.createElement("x-closed");
      closed.attachShadow({ mode: "closed" });
      const unslotted = host("x-open", leaf("p", "UNSLOTTED"));
      stub.setVisible(unslotted, false);
      closed.append(unslotted);
      document.body.append(leaf("p", "shown"), closed);
      expect(bodyText()).toBe("shown");
    } finally {
      stub.restore();
    }
  });

  test("a <br> under a joint is a line break", () => {
    document.body.append(host("x-a", "line one", document.createElement("br"), "line two"));
    expect(bodyText()).toBe("line one\nline two");
  });

  test("a 10,000-deep nesting with a host at the bottom does not throw", () => {
    const stub = installCheckVisibility();
    try {
      let bottom: HTMLElement = document.createElement("div");
      const top = bottom;
      for (let i = 0; i < 10_000; i++) {
        const next = document.createElement("span");
        bottom.append(next);
        bottom = next;
      }
      bottom.append(host("x-deep", "DEEP"));
      document.body.append(top);
      expect(bodyText()).toBe("DEEP");
    } finally {
      stub.restore();
    }
    // jsdom alone takes seconds to connect a tree this deep.
  }, 60_000);

  test("a document whose defaultView an element clobbers: still read", () => {
    const img = document.createElement("img");
    Object.defineProperty(document, "defaultView", { get: () => img, configurable: true });
    try {
      document.body.append(host("x-a", leaf("p", "shadow")));
      expect(bodyText()).toBe("shadow");
    } finally {
      Reflect.deleteProperty(document, "defaultView");
    }
  });
});

describe("an element with no box of its own, read on its own", () => {
  // `checkVisibility` answers false for a slot or a `display: contents` element
  // though what it places renders: only `display: none` on the way up hides it.
  function boxless(): { wrapper: HTMLElement; el: HTMLElement } {
    const wrapper = document.createElement("div");
    const el = host("x-boxless", leaf("p", "shadow words"));
    el.style.display = "contents";
    wrapper.append(el);
    document.body.append(wrapper);
    return { wrapper, el };
  }

  test("its text is read when nothing above it is display: none", () => {
    const { el } = boxless();
    const stub = installCheckVisibility((target) => target !== el);
    try {
      expect(readVisibleText(el)).toBe("shadow words");
    } finally {
      stub.restore();
    }
  });

  test("it reads as empty inside a display: none ancestor", () => {
    const { wrapper, el } = boxless();
    wrapper.style.display = "none";
    expect(readVisibleText(el)).toBe("");
  });
});
