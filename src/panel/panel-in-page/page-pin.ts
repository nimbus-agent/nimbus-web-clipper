// The page the panel describes, and whether an answer still belongs to it.

import type { Recognition } from "../../shared/types.ts";

export interface PagePin {
  /**
   * The page this panel describes, captured ONCE at mount.
   *
   * Every message this panel sends carries this URL, never
   * `window.location.href`: on an SPA the two diverge the moment the user
   * navigates, and a lane answering about the tab's current page under a header
   * naming the pinned one is precisely the defect this exists to make
   * impossible. `reread()` is its only other writer, from an explicit user
   * gesture: the notice's button, or an intent arriving once the tab shows a
   * different item.
   */
  url: string;
  /**
   * The pinned page's identity, taken from the resolve response's `recognition` —
   * which rides on BOTH arms of that response on purpose (see `handleResolve`).
   * One source, so the pin cannot disagree with the header painted from the same
   * response, and a re-read re-pins it as an ordinary consequence of re-running
   * `loadHeader` rather than as a second thing to remember.
   *
   * Null until a resolve RESPONSE lands, not merely attempted: `loadHeader`'s
   * own `catch` arm leaves it null on a rejected send, and a failed re-read
   * leaves it null for as long as resolve keeps failing — there is no separate
   * retry, only whatever resolve `reread` or the initial mount already sent.
   * While it is null, `checkNavigation`'s own early return means the watcher
   * cannot conclude anything about a navigation, no matter how many happen,
   * until a later resolve actually succeeds.
   */
  recognition: Recognition | null;
  /**
   * The pinned page's title, for the ask section's preview — captured with
   * `pinnedUrl` (at mount and at `reread()`), never read live, for the same
   * reason the URL is pinned.
   */
  title: string;
  /**
   * Bumped by `reread()`. Every async function here resumes after a real round
   * trip, and a response belonging to the page the panel has stopped describing
   * must neither store nor paint — the same reasoning as `closed` below, for a
   * panel that stays mounted instead of going away.
   */
  generation: number;
  /**
   * Set once, by the panel's teardown, when this panel is torn down. `pollLane` and
   * `sendAgentRun` both resume after an `await` — a real gateway round trip —
   * with no other liveness check, so a response landing after teardown would
   * otherwise `paint()` into a detached `body` and, worse, call
   * `scheduleLanePoll` to start a brand-new timer that the panel's teardown has
   * already run past and can never clear. Checked immediately after every
   * `await` in both functions, before either effect.
   */
  closed: boolean;
}

export function createPagePin(): PagePin {
  return {
    url: window.location.href,
    recognition: null,
    title: document.title,
    generation: 0,
    closed: false,
  };
}
