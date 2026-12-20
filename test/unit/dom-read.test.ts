// @vitest-environment jsdom
// test/unit/dom-read.test.ts
import { afterEach, describe, expect, test, vi } from "vitest";
import { composedChildrenOf } from "../../src/capture/composed-tree.ts";
import {
  assignedNodesOf,
  attr,
  bodyOf,
  checkVisible,
  childNodesOf,
  composedParent,
  hostOf,
  innerTextOf,
  isDocumentNode,
  isElementNode,
  isHTMLElement,
  isOwnHost,
  isRendered,
  isShadowRootNode,
  isSlot,
  isTextNode,
  localNameOf,
  matchesSelector,
  openShadowRoot,
  ownerDocumentOf,
  parentNodeOf,
  styleOf,
  textContentOf,
  windowOf,
} from "../../src/capture/dom-read.ts";
import { installCheckVisibility, installInnerText } from "./helpers/dom-stubs.ts";

const inner = installInnerText();

afterEach(() => {
  inner.clear();
  document.body.replaceChildren();
});

/**
 * A `<form>` whose named controls replace its own properties, as a real browser
 * does ([LegacyOverrideBuiltIns]); jsdom does not, so the clobber is simulated.
 */
function clobberedForm(): { form: HTMLFormElement; input: HTMLInputElement } {
  const form = document.createElement("form");
  form.id = "edit";
  form.setAttribute("role", "main");
  const input = document.createElement("input");
  form.append(input, "form words");
  for (const prop of [
    "shadowRoot",
    "childNodes",
    "parentNode",
    "parentElement",
    "localName",
    "innerText",
    "textContent",
    "id",
    "getAttribute",
    "matches",
  ]) {
    Object.defineProperty(form, prop, { get: () => input, configurable: true });
  }
  return { form, input };
}

describe("on an ordinary element", () => {
  test("each reader returns the element's own value", () => {
    const div = document.createElement("div");
    div.id = "nimbus-related-host";
    div.setAttribute("role", "main");
    div.append("hello");
    document.body.append(div);
    inner.setInnerText(div, "hello");

    expect(openShadowRoot(div)).toBeNull();
    expect(childNodesOf(div)).toHaveLength(1);
    expect(parentNodeOf(div)).toBe(document.body);
    expect(composedParent(div)).toBe(document.body);
    expect(attr(div, "role")).toBe("main");
    expect(attr(div, "missing")).toBeNull();
    expect(localNameOf(div)).toBe("div");
    expect(matchesSelector(div, '[role="main"]')).toBe(true);
    expect(isOwnHost(div)).toBe(true);
    expect(innerTextOf(div)).toBe("hello");
    expect(textContentOf(div)).toBe("hello");
  });

  test("no innerText on the prototype reads as undefined", () => {
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText");
    Reflect.deleteProperty(HTMLElement.prototype, "innerText");
    try {
      expect(innerTextOf(document.createElement("p"))).toBeUndefined();
    } finally {
      if (desc !== undefined) Object.defineProperty(HTMLElement.prototype, "innerText", desc);
    }
  });

  test("only the extension's own host ids are own hosts", () => {
    for (const id of [
      "nimbus-related-host",
      "nimbus-toast-host",
      "nimbus-cue-host",
      "nimbus-palette-host",
    ]) {
      const host = document.createElement("div");
      host.id = id;
      expect(isOwnHost(host)).toBe(true);
    }
    for (const id of ["nimbus-app", "nimbus-notes", "nimbus-", "nimbus-related-host2"]) {
      const div = document.createElement("div");
      div.id = id;
      expect(isOwnHost(div)).toBe(false);
    }
  });

  test("an id that does not start nimbus- is not an own host", () => {
    const div = document.createElement("div");
    div.id = "app-nimbus-";
    expect(isOwnHost(div)).toBe(false);
    expect(isOwnHost(document.createElement("div"))).toBe(false);
  });

  test("textContent of a document is empty, not null", () => {
    expect(textContentOf(document)).toBe("");
  });

  test("a node with no parent has no composed parent", () => {
    expect(parentNodeOf(document.createElement("div"))).toBeNull();
    expect(composedParent(document.documentElement)).toBeNull();
  });
});

describe("on a clobbered form", () => {
  test("the readers return the real values, not the control", () => {
    const { form, input } = clobberedForm();
    document.body.append(form);
    inner.setInnerText(form, "form words");

    expect(openShadowRoot(form)).toBeNull();
    expect(childNodesOf(form)).toEqual([input, form.lastChild]);
    expect(parentNodeOf(form)).toBe(document.body);
    expect(composedParent(form)).toBe(document.body);
    expect(composedParent(input)).toBe(form);
    expect(attr(form, "id")).toBe("edit");
    expect(localNameOf(form)).toBe("form");
    expect(matchesSelector(form, '[role="main"]')).toBe(true);
    expect(isOwnHost(form)).toBe(false);
    expect(innerTextOf(form)).toBe("form words");
    expect(textContentOf(form)).toBe("form words");
    expect(composedChildrenOf(form)).toEqual([input, form.lastChild]);
  });
});

describe("shadow roots", () => {
  test("an open root is returned; a closed one never is", () => {
    const open = document.createElement("div");
    const root = open.attachShadow({ mode: "open" });
    const closed = document.createElement("div");
    closed.attachShadow({ mode: "closed" });
    expect(openShadowRoot(open)).toBe(root);
    expect(openShadowRoot(closed)).toBeNull();
  });

  test("composedParent crosses a shadow root to its host", () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    const p = document.createElement("p");
    root.append(p);
    expect(parentNodeOf(p)).toBe(root);
    expect(composedParent(p)).toBe(host);
  });

  test("a host's composed children are its root's, not its light children", () => {
    const host = document.createElement("div");
    host.append(document.createElement("span"));
    const root = host.attachShadow({ mode: "open" });
    const p = document.createElement("p");
    root.append(p);
    expect(composedChildrenOf(host)).toEqual([p]);
    expect(composedChildrenOf(root)).toEqual([p]);
  });

  test("a closed host's composed children are its light children", () => {
    const host = document.createElement("div");
    const light = document.createElement("span");
    host.append(light);
    host.attachShadow({ mode: "closed" });
    expect(composedChildrenOf(host)).toEqual([light]);
  });
});

describe("slots", () => {
  test("a light <slot> is not a slot", () => {
    const slot = document.createElement("slot");
    document.body.append(slot);
    expect(isSlot(slot)).toBe(false);
    expect(isSlot(document.createElement("div"))).toBe(false);
  });

  test("a <slot> in a shadow root is; its composed children are what it places", () => {
    const host = document.createElement("div");
    const light = document.createElement("span");
    host.append(light);
    const root = host.attachShadow({ mode: "open" });
    const slot = document.createElement("slot");
    root.append(slot);
    document.body.append(host);
    expect(isSlot(slot)).toBe(true);
    expect(assignedNodesOf(slot)).toEqual([light]);
    expect(composedChildrenOf(slot)).toEqual([light]);
  });

  test("with nothing assigned, a slot's fallback content", () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    const slot = document.createElement("slot");
    slot.name = "none";
    const fallback = document.createElement("em");
    slot.append(fallback);
    root.append(slot);
    host.append(document.createElement("span"));
    document.body.append(host);
    expect(assignedNodesOf(slot)).toEqual([fallback]);
  });
});

describe("checkVisible", () => {
  test("undefined when the browser has no checkVisibility", () => {
    expect("checkVisibility" in document.body).toBe(false);
    expect(checkVisible(document.body)).toBeUndefined();
  });

  test("the method's answer, asked with visibilityProperty", () => {
    const stub = installCheckVisibility(() => false);
    try {
      const p = document.createElement("p");
      expect(checkVisible(p)).toBe(false);
      stub.setVisible(p, true);
      expect(checkVisible(p)).toBe(true);
      expect(stub.spy).toHaveBeenCalledWith({ visibilityProperty: true });
    } finally {
      stub.restore();
    }
  });
});

describe("another realm", () => {
  function frameFixture() {
    const iframe = document.createElement("iframe");
    document.body.append(iframe);
    const frameDoc = iframe.contentDocument;
    const frameWin = iframe.contentWindow;
    if (frameDoc === null || frameWin === null) throw new Error("fixture: no frame");
    frameDoc.head.innerHTML = "<style>#p { display: none }</style>";
    frameDoc.body.innerHTML =
      '<p id="p">frame text</p><form id="f"><input name="parentNode"></form><div id="host"></div>';
    const host = frameDoc.getElementById("host");
    if (host === null) throw new Error("fixture: no host");
    host.attachShadow({ mode: "open" });
    const frameP = frameDoc.getElementById("p");
    const form = frameDoc.getElementById("f");
    if (frameP === null || form === null) throw new Error("fixture");
    return { iframe, frameDoc, frameWin, frameP, form, host };
  }

  test("the fixture is another realm", () => {
    const { frameP } = frameFixture();
    expect(frameP instanceof HTMLElement).toBe(false);
  });

  test("node predicates see through the realm", () => {
    const { frameDoc, frameP, host } = frameFixture();
    expect(isElementNode(frameP)).toBe(true);
    expect(isHTMLElement(frameP)).toBe(true);
    expect(isTextNode(frameP.firstChild)).toBe(true);
    expect(isShadowRootNode(host.shadowRoot)).toBe(true);
    expect(isShadowRootNode(frameDoc.createDocumentFragment())).toBe(false);
    expect(isHTMLElement(frameDoc.createElementNS("http://www.w3.org/2000/svg", "svg"))).toBe(
      false,
    );
    expect(isElementNode({})).toBe(false);
    expect(isElementNode(null)).toBe(false);
  });

  test("documents, owners, windows and hosts across the realm", () => {
    const { frameDoc, frameWin, frameP, host } = frameFixture();
    expect(isDocumentNode(frameDoc)).toBe(true);
    expect(isDocumentNode(frameP)).toBe(false);
    expect(ownerDocumentOf(frameP)).toBe(frameDoc);
    expect(ownerDocumentOf(frameDoc)).toBeNull();
    expect(windowOf(frameP)).toBe(frameWin);
    expect(windowOf(frameP)).not.toBe(window);
    const root = host.shadowRoot;
    if (root === null) throw new Error("fixture: no root");
    expect(hostOf(root)).toBe(host);
  });

  test("composedParent crosses a frame document to its frame element", () => {
    const { iframe, frameDoc } = frameFixture();
    expect(composedParent(frameDoc.documentElement)).toBe(iframe);
    expect(composedParent(document.documentElement)).toBeNull();
  });

  test("composedParent is null for a detached element and one in a plain fragment", () => {
    const { frameDoc } = frameFixture();
    expect(composedParent(frameDoc.createElement("p"))).toBeNull();
    const fragment = frameDoc.createDocumentFragment();
    const inFragment = frameDoc.createElement("p");
    fragment.append(inFragment);
    expect(composedParent(inFragment)).toBeNull();
  });

  test("reads go through the prototype", () => {
    const { frameDoc, form, host } = frameFixture();
    expect(childNodesOf(frameDoc.body)).toHaveLength(3);
    expect(openShadowRoot(host)).toBe(host.shadowRoot);
    expect(bodyOf(frameDoc)).toBe(frameDoc.body);
    const input = form.firstChild;
    if (input === null) throw new Error("fixture");
    expect(parentNodeOf(input)).toBe(form);
  });

  test("styleOf asks the frame's own window", () => {
    const { frameWin, frameP } = frameFixture();
    const own = vi.spyOn(frameWin, "getComputedStyle");
    const top = vi.spyOn(window, "getComputedStyle");
    expect(styleOf(frameP)).not.toBeNull();
    expect(own).toHaveBeenCalledWith(frameP);
    expect(top).not.toHaveBeenCalled();
    own.mockRestore();
    top.mockRestore();
  });

  test("isRendered reads the frame's own stylesheet", () => {
    const { frameP } = frameFixture();
    expect("checkVisibility" in frameP).toBe(false);
    expect(isRendered(frameP)).toBe(false);
  });
});
