// test/unit/helpers/trusted-click.ts
// A click the panel's `requireTrusted` controls accept, for jsdom tests.
//
// `isTrusted` is [Unforgeable]: jsdom stamps `false` on every event script
// dispatches (`.click()` included), and redefining it on an event throws. So,
// as the harnesses of palette-in-page/ and ask-section/ already do, the `click`
// listeners elements register are recorded as they are added, and a trusted
// click invokes an element's own recorded listeners with a hand-built event
// whose `isTrusted` is `true` — the one field the guard reads. An untrusted
// click stays a real `.click()`.
//
// Call `recordClickListeners()` in `beforeEach` (before anything renders the
// controls) and `stopRecordingClickListeners()` in `afterEach`.
import { type MockInstance, vi } from "vitest";

const clickListeners = new WeakMap<EventTarget, EventListener[]>();
let spy: MockInstance<EventTarget["addEventListener"]> | null = null;

export function recordClickListeners(): void {
  const originalAdd = EventTarget.prototype.addEventListener;
  spy = vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (
    this: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type === "click" && typeof listener === "function") {
      const list = clickListeners.get(this) ?? [];
      list.push(listener);
      clickListeners.set(this, list);
    }
    originalAdd.call(this, type, listener, options);
  });
}

export function stopRecordingClickListeners(): void {
  spy?.mockRestore();
  spy = null;
}

/**
 * A user's click on `el`: its own `click` listeners, in the order they were
 * added, each handed an event with `isTrusted: true`. A missing element is a
 * no-op, like `el?.click()`; a disabled button, like a real one, ignores it.
 */
export function trustedClick(el: Element | null | undefined): void {
  trustedClickWithin(el, el);
}

/**
 * The same click as `container` hears it, for a view that listens once on its
 * container and looks at the event's target.
 */
export function trustedClickWithin(
  container: Element | null | undefined,
  el: Element | null | undefined,
): void {
  if (spy === null) {
    throw new Error("trustedClick: call recordClickListeners() first");
  }
  if (container === null || container === undefined || el === null || el === undefined) {
    return;
  }
  if (el instanceof HTMLButtonElement && el.disabled) {
    return;
  }
  const event = {
    type: "click",
    target: el,
    currentTarget: container,
    isTrusted: true,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
    stopImmediatePropagation: () => undefined,
  } as unknown as Event;
  for (const listener of clickListeners.get(container) ?? []) {
    listener.call(container, event);
  }
}
