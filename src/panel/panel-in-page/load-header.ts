// Resolve: asks the worker what the pinned page is and puts the answer on the header.

import { sendMessage } from "../../browser/runtime.ts";
import { headerFrom, laneInputsFrom } from "../header-state.ts";
import type { HeaderBoard } from "./header-board.ts";
import type { LaneSubjects } from "./lane-subjects.ts";
import type { PagePin } from "./page-pin.ts";

export function createHeaderLoader(deps: {
  page: PagePin;
  board: HeaderBoard;
  subjects: LaneSubjects;
  paint: () => void;
  /** Runs after each paint of a landed header, for what was waiting on one. */
  landed: () => void;
}): () => Promise<void> {
  const { page, board, subjects, paint, landed } = deps;
  async function loadHeader(): Promise<void> {
    const gen = page.generation;
    let res: unknown;
    try {
      res = await sendMessage({
        kind: "resolve",
        pageUrl: page.url,
        title: document.title,
      });
    } catch {
      if (gen !== page.generation) {
        // A re-read moved this panel on to a different page while this resolve
        // was in flight — the error belongs to the page nobody is describing
        // anymore, and the re-read's own loadHeader call owns `header` now.
        return;
      }
      board.header = { kind: "error", surface: null, message: "Couldn't connect to Nimbus." };
      board.fetchState = null;
      paint();
      landed();
      return;
    }
    if (gen !== page.generation) {
      return;
    }
    // The same derivation the palette uses (`laneInputsFrom`), so the two read
    // one answer the same way. An unreadable answer changes none of the three.
    const inputs = laneInputsFrom(res);
    if (inputs !== null) {
      // The identity of the page this panel describes, from the same response the
      // header is built from — never a second recognition of its own.
      page.recognition = inputs.recognition;
      subjects.offered = inputs.offered;
      subjects.file = inputs.file;
    }
    // Taken ONCE per repaint here, not re-read per rendered line — see the
    // `resolved` state's `nowMs` doc comment in panel-view/state.ts.
    board.header = headerFrom(res, Date.now(), board.fetchSent);
    // A settled answer other than "still a miss" replaces whatever fetch state
    // was showing — this is how `indexed` (via `sendFetch` below, which
    // re-resolves rather than rendering the fetch response) and any other
    // definitive outcome let the normal path render. A miss leaves `board.fetchState`
    // in place; see its doc comment for why.
    if (board.header.kind !== "not-indexed") {
      board.fetchState = null;
    }
    // A capture success message (set by `sendCapturedClip`) stays on screen
    // through an ORDINARY re-resolve — on the unrecognised-page path that
    // message is the flow's only confirmation (see `sendCapturedClip`'s own
    // doc comment: `handleResolve`'s recognise gate means that re-resolve can
    // never produce anything richer), so clearing it on every settle would
    // erase the one confirmation that path can ever show. It clears only once
    // the settled header is something RICHER the user can act on instead:
    // `captured` (item, freshness, "Update this copy"), `resolved` (an
    // ordinary indexed item), `chosen` (a candidate already picked — see
    // `shownHeader`; `headerFrom` itself never produces this kind, but the
    // list stays total over every acted-on state on principle), `ambiguous`
    // (a chooser to pick from) or `needs-scope` (the pairing needs a grant).
    // Without `ambiguous` here, a post-save re-resolve landing on a candidate
    // chooser would leave the sticky "Saved a copy of …" line permanently
    // covering it — a chooser the user could then never reach.
    if (
      board.header.kind === "captured" ||
      board.header.kind === "resolved" ||
      board.header.kind === "chosen" ||
      board.header.kind === "ambiguous" ||
      board.header.kind === "needs-scope"
    ) {
      board.captureState = null;
    }
    paint();
    landed();
  }

  return loadHeader;
}
