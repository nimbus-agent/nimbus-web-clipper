// Notices that the tab has moved to a different item than the pinned one
// (single-page apps change the URL without re-running the panel).

import { sendMessage } from "../../browser/runtime.ts";
import { isRecognitionResponse } from "../../shared/messages.ts";
import { sameItem } from "../../shared/recognise/index.ts";
import type { Recognition } from "../../shared/types.ts";
import type { PagePin } from "./page-pin.ts";

/** How often an OPEN, VISIBLE panel checks whether the tab has moved to a
 *  different indexed item. A string compare per tick; a `recognise` message goes
 *  out only when the URL has actually changed since the last check. */
const NAV_CHECK_MS = 500;

/**
 * Ask the worker what item `url` is — the one recognition both the navigation
 * watcher and `applyIntent`'s stale-pin check use, so the two can never
 * disagree about whether the tab moved. `null` means no conclusion: the
 * worker was unreachable, its answer unreadable, or its own read failed.
 */
export async function recogniseUrl(url: string): Promise<Recognition | null> {
  let res: unknown;
  try {
    res = await sendMessage({ kind: "recognise", pageUrl: url });
  } catch {
    return null;
  }
  return isRecognitionResponse(res) && res.ok ? res.recognition : null;
}

export function createNavigationWatch(deps: {
  page: PagePin;
  /** The panel body: once it is detached there is nothing left to watch for. */
  body: HTMLElement;
  paint: () => void;
}) {
  const { page, body, paint } = deps;
  /** The last URL `checkNavigation` looked at — so a tick on an unchanged URL
   *  costs a string compare and nothing else. */
  let lastCheckedUrl = page.url;
  /** Whether the tab is currently showing a DIFFERENT item than the pinned one.
   *  Not a latch: navigating back to the pinned item clears it. */
  let navAway = false;
  /**
   * Orders `recognise` answers. Rapid navigation puts several in flight, and a
   * LATE answer about an earlier URL would otherwise decide the notice — pinned
   * #482 -> /files -> #517 could clear the notice while the user sits on #517.
   * Each send takes a ticket; only the latest may act.
   */
  let recogniseSeq = 0;
  let navCheckTimer: ReturnType<typeof setInterval> | undefined;
  /**
   * Compare the tab's item identity against the pinned one, and flip `navAway`
   * when it differs. Identity, NOT the URL: `resolveUrl` keeps sub-tab segments
   * and the query string on purpose, so a PR's Files tab is a different URL and
   * the same item — announcing that would be a lie in the other direction.
   *
   * Paints ONLY when `navAway` actually changes. A `paint()` per tick would make
   * this panel's repaints timer-driven, which `HeaderState.resolved`'s `nowMs`
   * doc comment (panel-view/state.ts) explicitly rules out while that value is frozen
   * at response time.
   */
  async function checkNavigation(): Promise<void> {
    if (!body.isConnected) {
      // The host went away without `stopAgentPolls`: a page script detached it,
      // or the self-toggle at the file's own end removed it as a decoy — which a
      // panel left by a reloaded extension is, because its `__nimbusClose` was
      // set from the OLD isolated world and this one cannot see it. Either way
      // this interval would keep firing forever with nothing to paint into.
      stop();
      return;
    }
    if (document.hidden) {
      // Nothing to be right about while the panel cannot be seen. The
      // visibilitychange listener in mount() runs one check on the way back, so
      // the notice is correct the moment the user looks at it.
      return;
    }
    const url = window.location.href;
    if (url === lastCheckedUrl) {
      return;
    }
    const gen = page.generation;
    if (page.recognition === null) {
      // No pinned identity to compare against yet, so there is nothing this
      // check could conclude. Return WITHOUT marking: marking would burn the
      // check and leave this URL matching on every later tick, so the notice for
      // it could never appear. That window is real and not rare — the interval
      // starts at mount, before the first resolve lands, and `reread` nulls the
      // pin again for its whole round trip. Same principle as below: a check
      // that reached no conclusion is not a completed check.
      return;
    }
    // Marked BEFORE the send, so a round trip slower than NAV_CHECK_MS cannot
    // stack duplicate requests for one URL — and rolled back below if the check
    // reaches no conclusion, because a check that never got an answer is not a
    // completed check.
    const previous = lastCheckedUrl;
    lastCheckedUrl = url;
    const seq = ++recogniseSeq;
    const current = await recogniseUrl(url);
    if (page.closed || gen !== page.generation || seq !== recogniseSeq) {
      // A newer check — a later tick, or a `reread` — already owns the marker.
      // Restoring an older URL over it here would make that newer check re-send
      // for a URL it has already moved past. (`generation`'s own doc comment
      // says a stale response must neither store nor paint, and a rollback is
      // a store.)
      return;
    }
    if (current === null) {
      // The worker reached no conclusion — it was unreachable, the response
      // was unreadable, or (on `ok: false`) its storage read failed. "I could
      // not look" is not "there is no item here": treating it as a completed
      // check would leave this URL sitting in `lastCheckedUrl` forever,
      // matching on every later tick, so the notice for it could never appear
      // — the exact defect class this watcher exists to remove. A navigation
      // check has no button, unlike every OTHER failure in this panel, so the
      // next tick is the only recovery there is: roll the marker back to
      // `previous` and that tick re-asks about this same URL.
      lastCheckedUrl = previous;
      return;
    }
    // `page.recognition` cannot actually be null here — the early return above
    // already refused to spend a check without one — but TypeScript does not
    // retain that narrowing of a closure `let` across the `await` on the send
    // above, so it still types as `Recognition | null` at this line.
    const away = page.recognition !== null && !sameItem(page.recognition, current);
    if (away === navAway) {
      return;
    }
    navAway = away;
    paint();
  }

  /** Clears the interval, so nothing keeps messaging the worker. */
  function stop(): void {
    if (navCheckTimer !== undefined) {
      clearInterval(navCheckTimer);
      navCheckTimer = undefined;
    }
  }

  return {
    check: checkNavigation,
    away: (): boolean => navAway,
    start(): void {
      navCheckTimer = setInterval(() => {
        checkNavigation().catch(() => undefined);
      }, NAV_CHECK_MS);
    },
    stop,
    /** For a re-read: the pinned page is the tab's page again. */
    reset(): void {
      lastCheckedUrl = page.url;
      navAway = false;
    },
  };
}
