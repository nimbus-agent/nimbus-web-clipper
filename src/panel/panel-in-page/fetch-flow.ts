// "Fetch this from <product>": the confirm preview, the one outbound fetch, and
// what its answer does to the header.

import { sendMessage } from "../../browser/runtime.ts";
import { isFetchResponse } from "../../shared/messages.ts";
import { surfaceLine } from "../../shared/recognise/index.ts";
import type { FetchTarget, Product } from "../../shared/types.ts";
import type { HeaderState } from "../panel-view.ts";
import type { HeaderBoard } from "./header-board.ts";
import type { PagePin } from "./page-pin.ts";

// `insufficient_scope` and `timeout` are handled BEFORE this map is consulted,
// in `fetchOutcomeHeader` below, where they get their own first-class header
// states (`fetch-blocked`/`needs-fetch-scope` and `fetch-retry`/`still-working`)
// instead of a flat message. What's left here is the generic fallback for the
// remaining five `FetchError` reasons — `not_paired`, `unauthorized`,
// `unsupported`, `unreachable` and `server_error` — every one of them a
// designed, reachable outcome (a stale/missing pairing, a gateway with the
// route disabled, the network down, or an unexpected server failure), not an
// undesigned catch-all. This mirrors `RESOLVE_MESSAGES` (header-state.ts), which is the
// same fallback for the same five reasons on the resolve route.
const FETCH_MESSAGES: Record<string, string> = {
  not_paired: "Pair with Nimbus in Options to fetch this page.",
  unauthorized: "Nimbus rejected this pairing. Re-pair in Options.",
  unsupported: "This Nimbus gateway can't fetch pages yet.",
  unreachable: "Couldn't connect to Nimbus.",
  server_error: "Nimbus had an error fetching this page.",
};

/**
 * Maps a settled `FetchResponse` — everything except `indexed`, which the
 * caller re-resolves instead of rendering (the response carries only
 * `{status:"indexed", itemId}`, no title/url/modified_at to build a `resolved`
 * header from) — to a header state.
 *
 * `!res.ok` is checked BEFORE `res.recognition`, deliberately: `surface` (the
 * function's own parameter) already carries the page identity the panel
 * learned from the resolve that offered the fetch button in the first place —
 * it does NOT come from `res.recognition`. That matters because
 * `service-worker.ts` synthesises `recognition: {ok:false,
 * reason:"unknown-host"}` on ANY rejection from `handleFetch` (e.g. a
 * `chrome.storage` read failing mid-fetch), even for an already-recognised
 * page. Checking `res.recognition` first would read that synthesised,
 * non-recognising value and discard the real surface, rendering "Not a
 * recognised Nimbus surface" for a page the panel had just correctly named a
 * moment earlier — and because `fetchState` has no button in that state, the
 * wrong header would stick until the panel is reopened. Routing `!res.ok`
 * through `FETCH_MESSAGES` first keeps the known `surface` and reports the
 * real failure instead.
 */
function fetchOutcomeHeader(res: unknown, surface: string, product: Product): HeaderState {
  if (!isFetchResponse(res)) {
    return { kind: "error", surface, message: "Couldn't read Nimbus's answer." };
  }
  if (!res.ok) {
    // `timeout` is not a failure: our client-side timer fired, the gateway may
    // still finish. It gets its own retry state that re-resolves rather than
    // re-fetching — see `fetch-retry`/`still-working` in panel-view.ts.
    if (res.reason === "timeout") {
      return { kind: "fetch-retry", surface, reason: "still-working" };
    }
    if (res.reason === "insufficient_scope") {
      return {
        kind: "fetch-blocked",
        surface,
        product,
        reason: "needs-fetch-scope",
        scopeGap: res.scopeGap ?? null,
      };
    }
    return {
      kind: "error",
      surface,
      message: FETCH_MESSAGES[res.reason] ?? "Couldn't fetch this page.",
    };
  }
  if (surfaceLine(res.recognition) === null) {
    return { kind: "unrecognised" };
  }
  const outcome = res.outcome;
  if (outcome.kind === "rate-limited") {
    // Returned before any outbound call happens — safe to retry as a fresh fetch.
    return { kind: "fetch-retry", surface, reason: "rate-limited" };
  }
  if (outcome.kind === "not-configured") {
    return { kind: "fetch-blocked", surface, product, reason: "not-configured", scopeGap: null };
  }
  if (outcome.kind === "indexed") {
    // Not reached: the caller re-resolves on `indexed` before calling this
    // function (see `sendFetch` in `createPanel`). Handled here only so this
    // function stays total over `FetchOutcome`.
    return { kind: "fetching", surface, product };
  }
  // outcome.kind === "unfetchable"
  return { kind: "fetch-blocked", surface, product, reason: "unfetchable", scopeGap: null };
}

export function createFetchFlow(deps: {
  page: PagePin;
  board: HeaderBoard;
  paint: () => void;
  loadHeader: () => Promise<void>;
}) {
  const { page, board, paint, loadHeader } = deps;
  /**
   * The "about to fetch" confirm target, shown INSTEAD of the normal header
   * for as long as it is non-null — set by `handleFetchAction("fetch")`,
   * reached from both the initial "Fetch this from X" button and a
   * rate-limited "Try again" click, since both fire the SAME outbound
   * provider request under the user's stored credential and both must be
   * confirmed before it goes out.
   *
   * Setting this does NOT touch `board.fetchSent` — see that flag's own doc comment
   * for why. Opening the preview is not an attempt; only `confirmFetch`
   * (the Send control) hands off to the real `sendFetch`, which is where
   * `board.fetchSent` latches. `cancelFetchPreview` (Cancel) clears this and
   * repaints back to the ordinary header, leaving the Fetch button exactly as
   * usable as before it was ever clicked.
   */
  let fetchPreview: FetchTarget | null = null;
  /**
   * Sends a fetch for this panel instance. Guarded by `board.fetchSent` — "an
   * outbound provider request may be in flight" (see its doc comment) — so a
   * stray extra call can't fire a second outbound request while one might
   * still be running.
   *
   * This normally means one fetch for the panel's life: `board.fetchSent` latches
   * `true` below, before the request goes out, and stays `true`. The one
   * exception is `rate-limited`, cleared back to `false` below because that
   * outcome means no outbound call happened — so a second call through here
   * is exactly as safe as the first.
   */
  async function sendFetch(): Promise<void> {
    if (board.fetchSent || board.header.kind !== "not-indexed") {
      return;
    }
    const gen = page.generation;
    const { surface, product } = board.header;
    board.fetchSent = true;
    board.fetchState = { kind: "fetching", surface, product };
    paint();
    let res: unknown;
    try {
      res = await sendMessage({ kind: "fetch", pageUrl: page.url });
    } catch {
      if (gen !== page.generation) {
        // A re-read moved this panel on while the fetch was in flight — this
        // page's fetch state is no longer what the panel describes.
        return;
      }
      board.fetchState = { kind: "error", surface, message: "Couldn't connect to Nimbus." };
      paint();
      return;
    }
    if (gen !== page.generation) {
      return;
    }
    if (isFetchResponse(res) && res.ok && res.outcome.kind === "indexed") {
      // The fetch response carries only {status:"indexed", itemId} — no title,
      // url or modified_at — so the panel cannot build a `resolved` header from
      // it directly. Re-send resolve and let the normal path render.
      board.fetchState = null;
      await loadHeader();
      return;
    }
    const outcomeHeader = fetchOutcomeHeader(res, surface, product);
    if (outcomeHeader.kind === "fetch-retry" && outcomeHeader.reason === "rate-limited") {
      // Returned before any outbound call happens (see fetchOutcomeHeader's
      // rate-limited branch) — nothing is in flight, so this is not the
      // condition `board.fetchSent` guards against. Clear it so "Try again" sends a
      // genuinely fresh fetch instead of silently doing nothing.
      board.fetchSent = false;
    }
    board.fetchState = outcomeHeader;
    paint();
  }
  /**
   * The confirm preview's Send control. Clears `fetchPreview`, then runs the
   * ordinary `sendFetch` — UNCHANGED, including its own `board.fetchSent` latch and
   * every guard/comment on it. This is the one and only path that actually
   * sends the outbound request; opening the preview never does.
   */
  function confirmFetch(): void {
    fetchPreview = null;
    sendFetch().catch(() => undefined);
  }
  /**
   * The confirm preview's Cancel control. Clears `fetchPreview` and repaints
   * back to the ordinary header — deliberately does NOT touch `board.fetchSent`.
   * Declining once must leave the Fetch button exactly as usable as it was
   * before the click that opened the preview; latching here would turn "no
   * thanks" into "never again" for this panel.
   */
  function cancelFetchPreview(): void {
    fetchPreview = null;
    paint();
  }
  /**
   * `renderShell`'s `onFetch` callback. `"resolve"` re-checks via a normal
   * resolve — used by the recovery button on `fetch-retry` states; it is a
   * read against our own gateway, not an outbound provider request, so it
   * needs no confirm step. `"fetch"` — reached from both the initial "Fetch
   * this from X" button and a rate-limited "Try again" click — no longer
   * sends anything itself: it NAMES the target and opens the confirm preview
   * (`fetchPreview`), and only `confirmFetch` (Send, above) goes on to call
   * `sendFetch`. Never conflate `"resolve"` with `"fetch"`: a `still-working`
   * retry that opened a fetch preview (or, worse, sent one) would defeat the
   * one-fetch-per-panel rule.
   */
  async function handleFetchAction(action: "fetch" | "resolve"): Promise<void> {
    if (action === "resolve") {
      await loadHeader();
      return;
    }
    // The surface KIND (`SurfaceKind`, e.g. "pr") comes from `page.recognition`,
    // not from `header` — same reasoning as `paint()`'s own `surfaceKind` above:
    // the `not-indexed` HeaderState carries only the human surface LINE, not the
    // typed kind `FetchTarget` needs.
    const surfaceKind = page.recognition?.ok === true ? page.recognition.kind : null;
    if (board.header.kind !== "not-indexed" || surfaceKind === null) {
      return;
    }
    fetchPreview = { product: board.header.product, surface: surfaceKind, url: page.url };
    paint();
  }

  return {
    act: handleFetchAction,
    /** The confirm preview to show, while one is open. */
    preview: () =>
      fetchPreview === null
        ? undefined
        : { target: fetchPreview, onSend: confirmFetch, onCancel: cancelFetchPreview },
    /** For a re-read: this page's fetch is no longer what the panel describes. */
    reset(): void {
      board.fetchState = null;
      board.fetchSent = false;
      fetchPreview = null;
    },
  };
}
