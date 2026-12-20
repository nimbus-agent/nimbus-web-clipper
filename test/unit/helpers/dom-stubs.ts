// jsdom has no `innerText` and no `checkVisibility`. The capture code reads both
// through the prototype (`src/capture/dom-read.ts`), never the instance, so a
// per-element `Object.defineProperty(el, "innerText", …)` stub is never seen.
// These install the two on the prototype, backed by `WeakMap`s; `installBoxes`
// does the same for `getBoundingClientRect`, which the main-section test calls
// through `Element.prototype` (a page's <form> can clobber the instance's).
//
// `installInnerText()` once per test file, at top level, with `clear()` in
// `afterEach`. `installCheckVisibility()` per test, with `restore()` in
// `afterEach`: it deletes the method, so a test that never installs it still
// sees jsdom's shape (`"checkVisibility" in el === false`).
import { type Mock, vi } from "vitest";

export interface InnerTextStub {
  /** The `innerText` an element reads from now on; unset elements read `undefined`. */
  setInnerText(el: Element, text: string): void;
  /** Forgets every element's text. */
  clear(): void;
}

export function installInnerText(): InnerTextStub {
  let texts = new WeakMap<Element, string>();
  Object.defineProperty(HTMLElement.prototype, "innerText", {
    configurable: true,
    get(this: Element): string | undefined {
      return texts.get(this);
    },
  });
  return {
    setInnerText(el, text) {
      texts.set(el, text);
    },
    clear() {
      texts = new WeakMap();
    },
  };
}

type VisibilityFn = (el: Element, opts?: CheckVisibilityOptions) => boolean;

export interface CheckVisibilityStub {
  /** The installed `Element.prototype.checkVisibility`, called with the element as `this`. */
  readonly spy: Mock<(opts?: CheckVisibilityOptions) => boolean>;
  /** What one element answers, over the default. */
  setVisible(el: Element, visible: boolean): void;
  /** Deletes the method again. */
  restore(): void;
}

export function installCheckVisibility(fn: VisibilityFn = () => true): CheckVisibilityStub {
  const visible = new WeakMap<Element, boolean>();
  const spy = vi.fn(function (this: Element, opts?: CheckVisibilityOptions): boolean {
    return visible.get(this) ?? fn(this, opts);
  });
  Object.defineProperty(Element.prototype, "checkVisibility", {
    configurable: true,
    writable: true,
    value: spy,
  });
  return {
    spy,
    setVisible(el, v) {
      visible.set(el, v);
    },
    restore() {
      Reflect.deleteProperty(Element.prototype, "checkVisibility");
    },
  };
}

export interface BoxStub {
  /** The box an element reports from now on; unset elements report jsdom's zero box. */
  setBox(el: Element, width?: number, height?: number): void;
  /** Forgets every element's box. */
  clear(): void;
}

export function installBoxes(): BoxStub {
  let boxes = new WeakMap<Element, { width: number; height: number }>();
  const real = Element.prototype.getBoundingClientRect;
  Object.defineProperty(Element.prototype, "getBoundingClientRect", {
    configurable: true,
    writable: true,
    value(this: Element): DOMRect {
      const box = boxes.get(this);
      if (box === undefined) return real.call(this);
      const { width, height } = box;
      return {
        width,
        height,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        x: 0,
        y: 0,
      } as DOMRect;
    },
  });
  return {
    setBox(el, width = 100, height = 100) {
      boxes.set(el, { width, height });
    },
    clear() {
      boxes = new WeakMap();
    },
  };
}

/** What a frame element's `contentDocument` reads: a document, `null`, or a throwing getter. */
type FrameDoc = Document | null | "throws";

export interface FrameDocStub {
  /** What one frame element's `contentDocument` reads from now on, over jsdom's real one. */
  setFrameDoc(el: Element, doc: FrameDoc): void;
  /** Forgets every element's stub: each reads its real document again. */
  clear(): void;
}

/**
 * Replaces `contentDocument` on `HTMLIFrameElement.prototype` and
 * `HTMLFrameElement.prototype` (the getters the capture code reads through) by
 * one backed by a `WeakMap`: unset elements read jsdom's real getter, so a test
 * stubs only the cross-origin (`null`) or hostile (`"throws"`) frame. The
 * top window's prototypes: the capture code reads a nested frame through them too.
 */
export function installFrameDocs(): FrameDocStub {
  let docs = new WeakMap<Element, FrameDoc>();
  for (const proto of [HTMLIFrameElement.prototype, HTMLFrameElement.prototype]) {
    const real = Object.getOwnPropertyDescriptor(proto, "contentDocument")?.get;
    if (real === undefined) throw new Error("jsdom: no contentDocument getter");
    Object.defineProperty(proto, "contentDocument", {
      configurable: true,
      get(this: Element): Document | null {
        const doc = docs.get(this);
        if (doc === "throws") throw new Error("stub: contentDocument throws");
        return doc === undefined ? real.call(this) : doc;
      },
    });
  }
  return {
    setFrameDoc(el, doc) {
      docs.set(el, doc);
    },
    clear() {
      docs = new WeakMap();
    },
  };
}
