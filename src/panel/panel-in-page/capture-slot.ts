// What a page capture and a PDF clip share: one attempt at a time, the line on the
// header while it runs, and where a refusal goes.

import type { ScopeGap } from "../../shared/types.ts";
import type { HeaderBoard } from "./header-board.ts";

export type CaptureRefusal = { readonly message: string; readonly scopeGap?: ScopeGap };

export function createCaptureSlot(board: HeaderBoard) {
  /**
   * A capture REFUSAL — `url-changed`, `empty`, `restricted`,
   * `injection-failed`, a connect failure, an unreadable response, or a
   * non-queued clip failure — kept SEPARATE from the board's `captureState`.
   *
   * Unlike `captureState`'s in-flight lines and its terminal success line,
   * a refusal must NOT override the header: `shownHeader()` never reads
   * this. It is instead rendered as its own line BENEATH the header (see
   * `paint()`'s `captureRefusal` and `renderShell`'s own arm for it) so the
   * header — and, critically, its still-live capture offer — stays on
   * screen for the user to retry. Before this field existed, a refusal rode
   * on `captureState` exactly like the in-flight/success lines and replaced
   * the header outright; nothing ever cleared it, and a refusal on a
   * fetchable-only page (e.g. an SPA route change mid-capture) stranded the
   * panel with no control left to click.
   *
   * A queued clip outcome (offline, or rate-limit-paused) is NOT a refusal —
   * the clip was not dropped — and stays on `captureState`; see
   * `sendCapturedClip`'s own comment on that branch.
   *
   * Cleared the moment a fresh capture attempt starts (`sendCapture`) and on
   * `reread()` — the same lifetime as every other per-attempt capture field.
   *
   * `scopeGap` rides only on a PDF clip refused for `insufficient_scope` with
   * no bookmark kept (`sendPdfClip`); the view adds the grant command.
   */
  let captureRefusal: { readonly message: string; readonly scopeGap?: ScopeGap } | null = null;
  /**
   * One capture at a time — the same rule, and the same reason, as
   * `fetchSent`: a stray extra click must not fire a second outbound clip
   * while one might still be running.
   *
   * Unlike `fetchSent`, this is NOT latched for the panel's whole life: it
   * clears on refusal, on Cancel, and once a save settles, so "Update this
   * copy" stays usable on the `captured` header after a successful save —
   * ingest upserts on the canonicalised URL, so a re-capture is meant to be
   * repeatable, not a one-shot-per-panel action like a targeted fetch.
   */
  let capturing = false;

  /**
   * The surface line to carry on a `captureState` status/error box. Reads
   * `header`, the RAW resolve-derived state — deliberately not
   * `shownHeader()`, which folds `fetchState` in and, once a capture state is
   * set, returns that instead: this is called precisely to BUILD a fresh
   * `captureState`, so reading `shownHeader()` here would read the very state
   * it exists to produce.
   *
   * `header` itself can never hold `fetch-blocked` — that kind lives only in
   * `fetchState` (see `fetchOutcomeHeader`; `headerFrom` never produces it) —
   * so `not-indexed` is the only header kind with a `surface` to read here.
   * `unrecognised` and the `captured` re-capture path have none, matching
   * `error`'s own nullable `surface` field.
   */
  function surface(): string | null {
    return board.header.kind === "not-indexed" ? board.header.surface : null;
  }

  return {
    surface,
    busy: (): boolean => capturing,
    refusal: (): CaptureRefusal | null => captureRefusal,
    /** Takes the slot for a fresh attempt. */
    begin(): void {
      capturing = true;
      // A fresh attempt retires whatever refusal the LAST one left on screen —
      // see `captureRefusal`'s own doc comment for why nothing else clears it.
      captureRefusal = null;
    },
    /** Frees the slot, so the offer can be clicked again. */
    release(): void {
      capturing = false;
    },
    /** The line shown on the header: in progress, kept, or saved. */
    line(on: string | null, message: string, scopeGap?: ScopeGap): void {
      board.captureState = {
        kind: "error",
        surface: on,
        message,
        ...(scopeGap === undefined ? {} : { scopeGap }),
      };
    },
    /** The attempt failed: the header comes back, with `message` beneath it. */
    refuse(message: string, scopeGap?: ScopeGap): void {
      board.captureState = null;
      captureRefusal = { message, ...(scopeGap === undefined ? {} : { scopeGap }) };
      capturing = false;
    },
    reset(): void {
      board.captureState = null;
      captureRefusal = null;
      capturing = false;
    },
  };
}

export type CaptureSlot = ReturnType<typeof createCaptureSlot>;
