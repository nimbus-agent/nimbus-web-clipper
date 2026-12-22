/** Waiting for the panel's segments, and for their text to change. */

import { findPanel, fresh, isOpen, segments, texts, YT_SELECTORS } from "./panel.ts";

const OBSERVE: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: [YT_SELECTORS.expandedAttr.name],
};

/** The text waits watch the segments' own text nodes too: YouTube may rewrite them in place. */
const OBSERVE_TEXT: MutationObserverInit = { ...OBSERVE, characterData: true };

/**
 * Points `observer` at the panel, or at the body until the panel exists, and
 * returns what it now watches. A panel YouTube swaps for a new element leaves
 * the watched one detached; its parent sees the swap, and the next check
 * retargets.
 */
function follow(
  observer: MutationObserver,
  doc: Document,
  panel: Element | null,
  watched: Node | null,
  init: MutationObserverInit,
): Node {
  const want: Node = panel ?? doc.body;
  if (want === watched) return want;
  observer.disconnect();
  observer.observe(want, init);
  if (panel?.parentNode) observer.observe(panel.parentNode, { childList: true });
  return want;
}

/**
 * Resolves once the panel is open and holds a segment outside `stale` whose
 * count then stays unchanged for `settleMs`, or when `timeoutMs` runs out
 * (the settle runs inside that budget) — or at once when the open panel holds
 * only stale segments that `reusable` accepts. Watches with a
 * MutationObserver, not a timer poll: a background tab's timers are throttled.
 */
export function waitForSegments(
  doc: Document,
  stale: ReadonlySet<Element>,
  reusable: (panel: Element) => boolean,
  timing: { timeoutMs: number; settleMs: number },
): Promise<void> {
  return new Promise<void>((resolve) => {
    let target: Node | null = null;
    let lastCount = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      observer.disconnect();
      clearTimeout(settle);
      clearTimeout(deadline);
      resolve();
    };
    // A panel that closes, or whose segments go, mid-wait starts the settle
    // over: a later batch must hold for the full settle of its own.
    const disarm = (): void => {
      clearTimeout(settle);
      settle = undefined;
      lastCount = 0;
    };
    const check = (): void => {
      const panel = findPanel(doc);
      target = follow(observer, doc, panel, target, OBSERVE);
      if (!isOpen(panel)) {
        disarm();
        return;
      }
      const count = fresh(panel, stale).length;
      if (count === 0 && reusable(panel)) {
        finish();
        return;
      }
      if (count === 0) {
        disarm();
        return;
      }
      if (count === lastCount) return;
      lastCount = count;
      clearTimeout(settle);
      settle = setTimeout(finish, timing.settleMs);
    };
    const observer = new MutationObserver(check);
    deadline = setTimeout(finish, timing.timeoutMs);
    check();
  });
}

/**
 * Resolves with the open panel's segment texts once `done` has held over them
 * with no change for `settleMs`, or with `null` when `timeoutMs` runs out
 * first. The test is on text, not on elements: YouTube may rewrite the same
 * segment elements in place, and one by one, so any change of the whole list
 * while `done` holds starts the settle over — a rewrite is never read halfway.
 */
export function waitForTexts(
  doc: Document,
  done: (texts: string[]) => boolean,
  timing: { timeoutMs: number; settleMs: number },
): Promise<string[] | null> {
  return new Promise<string[] | null>((resolve) => {
    let target: Node | null = null;
    let snapshot: string | undefined;
    let held: string[] = [];
    let settle: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: string[] | null): void => {
      observer.disconnect();
      clearTimeout(settle);
      clearTimeout(deadline);
      resolve(result);
    };
    const disarm = (): void => {
      clearTimeout(settle);
      settle = undefined;
      snapshot = undefined;
    };
    const check = (): void => {
      const panel = findPanel(doc);
      target = follow(observer, doc, panel, target, OBSERVE_TEXT);
      const now = isOpen(panel) ? texts(segments(panel)) : [];
      if (!isOpen(panel) || !done(now)) {
        disarm();
        return;
      }
      const next = now.join("\0");
      if (next === snapshot) return;
      snapshot = next;
      held = now;
      clearTimeout(settle);
      settle = setTimeout(() => finish(held), timing.settleMs);
    };
    const observer = new MutationObserver(check);
    deadline = setTimeout(() => finish(null), timing.timeoutMs);
    check();
  });
}
