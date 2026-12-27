// @vitest-environment jsdom
// The DOM readers on things that are not what they ask for.
import { afterEach, describe, expect, it } from "vitest";
import {
  bodyOf,
  composedParent,
  contentDocumentOf,
  defaultViewOf,
  documentElementOf,
  frameElementOf,
  isNode,
  isShadowRootNode,
  originOf,
  ownerDocumentOf,
  parentNodeOf,
  styleOf,
  windowOf,
} from "../../src/capture/dom-read.ts";

afterEach(() => {
  document.body.replaceChildren();
});

/** A document no window shows. */
const windowless = (): Document => document.implementation.createHTMLDocument("t");

const throwing = (): never => {
  throw new Error("cross-origin");
};

describe("node tests", () => {
  it.each([
    ["null", null],
    ["a string", "div"],
    ["a plain object", { nodeType: 1 }],
  ])("do not take %s for a node", (_name, value) => {
    expect(isNode(value)).toBe(false);
    expect(isShadowRootNode(value)).toBe(false);
  });

  it("does not take a plain fragment for a shadow root", () => {
    expect(isShadowRootNode(document.createDocumentFragment())).toBe(false);
  });
});

describe("parents", () => {
  it("has none for a detached element or one in a plain fragment", () => {
    const detached = document.createElement("div");
    expect(parentNodeOf(detached)).toBeNull();
    expect(composedParent(detached)).toBeNull();
    const inFragment = document.createElement("div");
    document.createDocumentFragment().append(inFragment);
    expect(composedParent(inFragment)).toBeNull();
  });

  it("has no owner document for a document itself", () => {
    expect(ownerDocumentOf(document)).toBeNull();
  });
});

describe("a document with no window", () => {
  it("has no view, frame element or computed style", () => {
    const doc = windowless();
    const el = doc.body.appendChild(doc.createElement("div"));
    expect(defaultViewOf(doc)).toBeNull();
    expect(windowOf(el)).toBeNull();
    expect(frameElementOf(doc)).toBeNull();
    expect(styleOf(el)).toBeNull();
    expect(composedParent(doc.documentElement)).toBeNull();
    expect(documentElementOf(doc)).toBe(doc.documentElement);
    expect(bodyOf(doc)).toBe(doc.body);
  });

  it("has no body or root element when the document is empty", () => {
    const empty = document.implementation.createDocument(null, null);
    expect(documentElementOf(empty)).toBeNull();
    expect(bodyOf(empty)).toBeNull();
  });
});

describe("originOf", () => {
  const windowWith = (get: () => unknown): Window =>
    Object.defineProperty({}, "origin", { get }) as Window;

  it("reads the window's own origin", () => {
    expect(originOf(windowWith(() => "https://example.com"))).toBe("https://example.com");
  });

  it("is null for a window object with no origin of its own or inherited", () => {
    expect(originOf({} as Window)).toBeNull();
  });

  it.each([
    ["is not a string", () => 7],
    ["throws", throwing],
  ])("is null when the getter %s", (_name, get) => {
    expect(originOf(windowWith(get))).toBeNull();
  });
});

describe("contentDocumentOf", () => {
  it("is null for an element that is not a frame", () => {
    expect(contentDocumentOf(document.createElement("div"))).toBeNull();
  });

  it("is null for a frame that has not loaded", () => {
    expect(contentDocumentOf(document.createElement("iframe"))).toBeNull();
  });

  it("is the document of a loaded frame", () => {
    const frame = document.body.appendChild(document.createElement("iframe"));
    expect(contentDocumentOf(frame)).toBe(frame.contentDocument);
  });
});
