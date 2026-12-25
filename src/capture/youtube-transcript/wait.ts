/** Waiting for the panel's segments, and for their text to change. */

import { findPanel, fresh, isOpen, panelHolders, segments, texts, YT_SELECTORS } from "./panel.ts";

const OBSERVE: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: [YT_SELECTORS.expandedAttr.name],
};

/** The text waits watch the segments' own text nodes too: YouTube may rewrite them in place. */
const OBSERVE_TEXT: MutationObserverInit = { ...OBSERVE, characterData: true };

/**
 * Points `observer` at what holds the engagement panels, or at the body until
 * the page has one, and returns what it now watches. Watching the holders, not
 * one panel, sees the transcript open in another panel than the one found
 * before the click, and a panel YouTube swaps for a new element.
 */
function follow(
  observer: MutationObserver,
  doc: Document,
  watched: readonly Node[],
  init: MutationObserverInit,
): readonly Node[] {
  const want = panelHolders(doc);
  if (want.length === watched.length && want.every((node, i) => node === watched[i])) {
    return watched;
  }
  observer.disconnect();
  for (const node of want) observer.observe(node, init);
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
    let target: readonly Node[] = [];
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
      target = follow(observer, doc, target, OBSERVE);
      const panel = findPanel(doc);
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
    let target: readonly Node[] = [];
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
      target = follow(observer, doc, target, OBSERVE_TEXT);
      const panel = findPanel(doc);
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
