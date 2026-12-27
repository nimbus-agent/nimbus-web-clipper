// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SETTLE_MAX_MS, SETTLE_QUIET_MS, waitForSettle } from "../../src/capture/settle";
import { installBoxes } from "./helpers/dom-stubs";

const boxes = installBoxes();

const OPTS = { quietMs: SETTLE_QUIET_MS, maxMs: SETTLE_MAX_MS };

function track(doc: Document): { done: () => boolean } {
  let finished = false;
  void waitForSettle(doc, OPTS).then(() => {
    finished = true;
  });
  return { done: () => finished };
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "<p id='p'>hello</p>";
});

afterEach(() => {
  boxes.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("constants", () => {
  test("values", () => {
    expect(SETTLE_QUIET_MS).toBe(500);
    expect(SETTLE_MAX_MS).toBe(3000);
  });
});

describe("waitForSettle", () => {
  test("resolves at the quiet window with no mutations, not before", async () => {
    const s = track(document);
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("a mutation at 400 ms pushes resolution to 900 ms", async () => {
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    document.body.appendChild(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("text removed from the page resets the quiet timer", async () => {
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    document.getElementById("p")?.firstChild?.remove();
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("a characterData edit of a page text node resets the quiet timer", async () => {
    const text = document.getElementById("p")?.firstChild;
    if (!(text instanceof Text)) throw new Error("fixture: #p has no text node");
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    text.textContent = "changed";
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("constant mutations every 100 ms resolve at the 3,000 ms cap", async () => {
    const s = track(document);
    for (let t = 0; t < 2900; t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      document.body.appendChild(document.createElement("span"));
    }
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.done()).toBe(true);
  });

  test("mutations inside a nimbus- host do not reset the timer", async () => {
    const host = document.createElement("div");
    host.id = "nimbus-toast-host";
    document.body.appendChild(host);
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    host.appendChild(document.createElement("span"));
    await vi.advanceTimersByTimeAsync(99);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("appending a nimbus- host to body does not reset the timer", async () => {
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    const host = document.createElement("div");
    host.id = "nimbus-related-host";
    document.body.appendChild(host);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.done()).toBe(true);
  });

  test("a form whose id and parentElement a control clobbers still counts as page change", async () => {
    // A real <form> lets a control named "id" or "parentElement" replace those
    // properties ([LegacyOverrideBuiltIns]); jsdom does not, so the clobber is
    // simulated. The id attribute is untouched.
    const form = document.createElement("form");
    form.id = "edit";
    const field = document.createElement("input");
    form.appendChild(field);
    Object.defineProperty(form, "id", { get: () => field });
    Object.defineProperty(form, "parentElement", { get: () => field });
    document.body.appendChild(form);
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    form.appendChild(document.createElement("span"));
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("mutations inside a page element whose id merely starts nimbus- count", async () => {
    const notes = document.createElement("div");
    notes.id = "nimbus-notes";
    document.body.appendChild(notes);
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    notes.appendChild(document.createElement("span"));
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("no body resolves without timers", async () => {
    const doc = document.implementation.createHTMLDocument("x");
    doc.documentElement.removeChild(doc.body);
    expect(doc.body).toBeNull();
    await waitForSettle(doc, OPTS);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("after resolution no timers remain and the observer is disconnected", async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const s = track(document);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.done()).toBe(true);
    expect(disconnect).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("after the cap no timers remain either", async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const s = track(document);
    for (let t = 0; t < 3000; t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      document.body.appendChild(document.createElement("span"));
    }
    expect(s.done()).toBe(true);
    expect(disconnect).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("waitForSettle inside open shadow roots", () => {
  /** A custom element with an open shadow root holding a <p>, appended to `parent`. */
  function addHost(tag: string, parent: Node = document.body, id?: string): ShadowRoot {
    const el = document.createElement(tag);
    if (id !== undefined) el.id = id;
    const root = el.attachShadow({ mode: "open" });
    root.append(document.createElement("p"));
    parent.appendChild(el);
    return root;
  }

  /** The targets `observe` was called with, from here on. */
  function observedTargets(): Node[] {
    const targets: Node[] = [];
    const real = MutationObserver.prototype.observe;
    vi.spyOn(MutationObserver.prototype, "observe").mockImplementation(function (
      this: MutationObserver,
      target: Node,
      options?: MutationObserverInit,
    ) {
      targets.push(target);
      real.call(this, target, options);
    });
    return targets;
  }

  test("a mutation inside a root present at the start postpones settling", async () => {
    const root = addHost("x-app");
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    root.append(document.createElement("table"));
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("a characterData edit inside a root postpones settling", async () => {
    const root = addHost("x-app");
    const text = document.createTextNode("loading");
    root.append(text);
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    text.data = "loaded";
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("a host added during the wait: its root's later mutation postpones settling", async () => {
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    const root = addHost("x-late");
    await vi.advanceTimersByTimeAsync(400);
    root.append(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("a light card slotted into a shell's root: the card's own root is watched", async () => {
    const shell = document.createElement("x-shell");
    shell.attachShadow({ mode: "open" }).append(document.createElement("slot"));
    const cardRoot = addHost("x-card", shell);
    document.body.append(shell);
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    cardRoot.append(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(499);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("an own host's root is never observed, and its mutations do not count", async () => {
    const targets = observedTargets();
    const root = addHost("div", document.body, "nimbus-palette-host");
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    root.append(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(100);
    expect(s.done()).toBe(true);
    expect(targets).not.toContain(root);
  });

  test("an own host added during the wait is not walked", async () => {
    const targets = observedTargets();
    const s = track(document);
    await vi.advanceTimersByTimeAsync(100);
    const root = addHost("div", document.body, "nimbus-related-host");
    await vi.advanceTimersByTimeAsync(0);
    expect(targets).not.toContain(root);
    await vi.advanceTimersByTimeAsync(400);
    expect(s.done()).toBe(true);
  });

  test("one disconnect stops the body and every root; each root observed once, even when moved", async () => {
    const targets = observedTargets();
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const root = addHost("x-app");
    const s = track(document);
    await vi.advanceTimersByTimeAsync(100);
    document.body.append(root.host);
    await vi.advanceTimersByTimeAsync(600);
    expect(s.done()).toBe(true);
    expect(targets.filter((t) => t === root)).toHaveLength(1);
    expect(targets).toContain(document.body);
    expect(disconnect).toHaveBeenCalledTimes(1);
    root.append(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("waitForSettle inside same-origin frame documents", () => {
  /** A readable iframe appended to the page; its document body is returned. */
  function addFrame(): { frame: HTMLIFrameElement; body: HTMLElement } {
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    boxes.setBox(frame);
    const body = frame.contentDocument?.body;
    if (!body) throw new Error("fixture: no frame body");
    return { frame, body };
  }

  test("mutations in the frame body every 300 ms hold the wait; quiet then resolves", async () => {
    const { body } = addFrame();
    const s = track(document);
    for (let t = 0; t < 1000; t += 300) {
      await vi.advanceTimersByTimeAsync(300);
      body.appendChild(body.ownerDocument.createElement("p"));
    }
    await vi.advanceTimersByTimeAsync(100);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(399);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });

  test("a frame reached twice in one wait is observed once", async () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    document.body.appendChild(host);
    const frame = document.createElement("iframe");
    host.appendChild(frame);
    boxes.setBox(frame);
    const real = MutationObserver.prototype.observe;
    const targets: Node[] = [];
    vi.spyOn(MutationObserver.prototype, "observe").mockImplementation(function (
      this: MutationObserver,
      target: Node,
      options?: MutationObserverInit,
    ) {
      targets.push(target);
      real.call(this, target, options);
    });
    const s = track(document);
    await vi.advanceTimersByTimeAsync(100);
    // The frame stays put; two slots in turn place it, so two walks meet the same document.
    const first = document.createElement("slot");
    shadow.appendChild(first);
    await vi.advanceTimersByTimeAsync(100);
    first.remove();
    shadow.appendChild(document.createElement("slot"));
    await vi.advanceTimersByTimeAsync(600);
    expect(s.done()).toBe(true);
    expect(targets.filter((t) => t === frame.contentDocument?.documentElement)).toHaveLength(1);
  });

  test("a mutation only inside an own host in the frame does not reset the timer", async () => {
    const { body } = addFrame();
    const host = body.ownerDocument.createElement("div");
    host.id = "nimbus-toast-host";
    body.appendChild(host);
    await vi.advanceTimersByTimeAsync(0);
    const s = track(document);
    await vi.advanceTimersByTimeAsync(400);
    host.appendChild(body.ownerDocument.createElement("span"));
    await vi.advanceTimersByTimeAsync(99);
    expect(s.done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done()).toBe(true);
  });
});
