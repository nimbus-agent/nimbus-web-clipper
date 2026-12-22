// What the header area holds: the resolve answer, and the states that are shown
// over it while the panel fetches or saves this page.

import type { ResolveCandidate } from "../../shared/types.ts";
import type { HeaderState } from "../panel-view.ts";

export interface HeaderBoard {
  header: HeaderState;
  // The candidate the user picked out of an `ambiguous` header. Only meaningful
  // alongside an `ambiguous` header — see the narrowing in `shownHeader` below.
  chosen: ResolveCandidate | null;
  /**
   * Whether an outbound provider request may currently be IN FLIGHT for this
   * panel — not simply "a fetch message was sent". That distinction matters
   * for exactly one outcome: `rate-limited` is returned BEFORE any outbound
   * call happens, so nothing is in flight when it comes back, and `sendFetch`
   * clears this latch back to `false` in that one case so "Try again" can send
   * a genuinely fresh fetch.
   *
   * For every other outcome — most importantly `timeout`, the case this latch
   * exists for, where our client-side timer fired but the gateway may still be
   * completing the outbound call — it stays `true` for the life of this panel,
   * and the Fetch button never returns, not even if a recovery resolve is
   * still a miss. The panel cannot tell "still fetching" from "the fetch
   * died", so re-offering the button in that case would risk a second
   * outbound request for work that may still be running. Reopening the panel
   * resets this, which is the deliberate escape hatch: a fresh resolve either
   * finds the item or offers the button again, by which point the original
   * fetch has landed or genuinely failed.
   */
  fetchSent: boolean;
  /**
   * The fetch-related header (`fetching` / `fetch-blocked` / `fetch-retry`),
   * shown INSTEAD of `header` for as long as it is non-null.
   *
   * It is set the moment a fetch is sent and cleared only when a resolve lands
   * with something other than a miss (`found`, `ambiguous`, `needs-scope`,
   * `unrecognised`, or an error) — see load-header.ts. A recovery resolve
   * that comes back as another miss leaves it untouched: `header` itself would
   * flip back to `not-indexed`, but `paint()` never shows that while this is set,
   * which is what keeps the button from reappearing.
   */
  fetchState: HeaderState | null;
  /**
   * Mirrors `fetchState`: an override that wins in `shownHeader()` while a
   * capture is reading the page, saving the clip, or — the ONE terminal
   * outcome this also covers — once it has SUCCEEDED. A REFUSAL is
   * deliberately NOT one of the things this holds; see `captureRefusal`
   * (capture-slot.ts) for why and where those go instead.
   *
   * The success line is sticky on purpose: on the primary target for this
   * feature — a page with no configured connector at all — a post-save
   * re-resolve can never produce anything richer (`handleResolve`'s own
   * recognise gate means it never even calls the gateway for a page it
   * cannot recognise), so this line is the only confirmation that path can
   * ever show. `loadHeader` clears it once the settled header is something
   * richer the user can act on instead — see its own doc comment for the
   * exact list.
   *
   * NOT set while merely awaiting the user's own confirmation — that is
   * `capturePreview` (capture-flow.ts), the same split `fetchState`/`fetchPreview` already
   * draw: confirming an outbound write is not yet attempting it, so there is
   * no network activity for a status line to describe.
   */
  captureState: HeaderState | null;
}

export function createHeaderBoard(): HeaderBoard {
  return {
    header: { kind: "loading" },
    chosen: null,
    fetchSent: false,
    fetchState: null,
    captureState: null,
  };
}

/**
 * The header actually on screen.
 *
 * `board.fetchState` wins whenever it is set — see its doc comment above for why a
 * recovery resolve that is still a miss must not displace it. A chosen
 * candidate renders via `chosen`, never `resolved` — candidates carry no
 * `modifiedAt`, and `resolved` would demand one.
 *
 * Extracted from `paint()` because the lane path now needs the same answer:
 * whether a lane may run, and which item id it sends, both follow from the
 * header the user is looking at. Deriving that twice would be two chances to
 * derive it differently.
 */
export function shownHeader(board: HeaderBoard): HeaderState {
  // `board.captureState` wins over `board.fetchState` — NOT the other way round. Capture
  // is only ever reachable once a fetch has already settled terminally
  // (`offersCapture` is true only for `unrecognised`, `fetch-blocked`, and
  // an unfetchable `not-indexed` miss), so the two are never in flight at
  // once — this is a precedence choice with no live conflict to arbitrate.
  // But `fetch-blocked` EXISTS ONLY as a `board.fetchState` value (`headerFrom`
  // never produces it), so checking `board.fetchState` first would make every
  // capture state invisible on that whole arm: no "Capturing this page…",
  // no "Saving to Nimbus…", and no refusal sentence from `CAPTURE_MESSAGES`
  // — the offer's own click would repaint straight back to the unchanged
  // `fetch-blocked` box, reading as a dead control.
  if (board.captureState !== null) {
    return board.captureState;
  }
  if (board.fetchState !== null) {
    return board.fetchState;
  }
  return board.chosen !== null && board.header.kind === "ambiguous"
    ? { kind: "chosen", surface: board.header.surface, candidate: board.chosen }
    : board.header;
}

/**
 * The item the shown header names: `resolved`'s item, `chosen`'s candidate, or
 * nothing at all on a miss, an error, or an unpicked ambiguous answer.
 */
export function shownItemId(shown: HeaderState): string | undefined {
  if (shown.kind === "resolved") {
    return shown.item.id;
  }
  if (shown.kind === "chosen") {
    return shown.candidate.id;
  }
  return undefined;
}
