// One repaint: rebuilds the shell from what every part currently holds, then
// brings the sections beside it up to date and puts focus back.

import type { AgentLane } from "../../shared/types.ts";
import { type LaneContext, showsRelated, visibleLanes } from "../lane-input.ts";
import { type Lane, renderError, renderLaneBody, renderShell } from "../panel-view.ts";
import type { createCaptureFlow } from "./capture-flow.ts";
import type { CaptureSlot } from "./capture-slot.ts";
import type { createFetchFlow } from "./fetch-flow.ts";
import { focusKeeper } from "./focus-keeper.ts";
import { type HeaderBoard, shownHeader } from "./header-board.ts";
import type { createIntentRouter } from "./intent-router.ts";
import type { LaneRunner } from "./lane-runner.ts";
import type { createNavigationWatch } from "./navigation-watch.ts";
import type { PagePin } from "./page-pin.ts";
import { syncSections } from "./page-sections.ts";
import type { RelatedList } from "./related-list.ts";

/** The parts a repaint reads. Asked for on each repaint, not at construction. */
export interface PaintSources {
  page: PagePin;
  board: HeaderBoard;
  context: () => LaneContext;
  lanes: LaneRunner;
  related: RelatedList;
  nav: ReturnType<typeof createNavigationWatch>;
  fetch: ReturnType<typeof createFetchFlow>;
  capture: ReturnType<typeof createCaptureFlow>;
  slot: CaptureSlot;
  intents: ReturnType<typeof createIntentRouter>;
  reread: () => Promise<void>;
}

export function createPainter(
  shellHost: HTMLElement,
  sectionHosts: Parameters<typeof syncSections>[0],
  sources: () => PaintSources,
): () => void {
  return function paint(): void {
    const { page, board, context, lanes, related, nav, fetch, capture, slot, intents, reread } =
      sources();
    // A repaint rebuilds every <details> from scratch: read the live open/closed
    // state first, so a lane the user toggled doesn't spring back.
    related.readOpen(shellHost);
    lanes.readOpen(shellHost);
    // One timestamp for this whole repaint, not a different one per lane —
    // see freshness.ts's doc comment on the convention, and related-list.ts
    // for the same pattern.
    const nowMs = Date.now();
    const shown = shownHeader(board);
    // Which lanes render, and under which titles, is `visibleLanes`
    // (lane-input.ts), against the context assembled just below — the same list
    // any other caller of that module sees. Its page-lane gate is the C2.5 rule:
    // a `chosen` header counts as a subject, an ambiguous answer nobody has
    // picked from does not.
    const laneCtx = context();
    // Hoisted out of the `render` arrow below rather than written inline inside it.
    // Inline it was a fourth nested function — map callback -> render -> run callback —
    // which tripped Sonar's nesting-depth rule (`S2004`) and, more to the point, buried
    // "what happens when the user hits run" three indents inside a list literal.
    const runLane =
      (lane: AgentLane): (() => void) =>
      () => {
        lanes.run(lane).catch(() => undefined);
      };
    const agentLanes: Lane[] = visibleLanes(laneCtx).map((visible) => ({
      id: visible.lane,
      title: visible.title,
      expanded: lanes.open[visible.lane],
      render: (doc: Document) =>
        // A lane that cannot run renders its reason here, locally, and sends
        // nothing — the only lane in this panel that is shown precisely so it can
        // say why it will not ask.
        visible.canRun
          ? renderLaneBody(
              doc,
              lanes.state[visible.lane],
              nowMs,
              runLane(visible.lane),
              visible.lane,
            )
          : renderError(doc, visible.refusal ?? ""),
    }));
    const drawn: Lane[] = showsRelated(laneCtx) ? [related.lane(), ...agentLanes] : agentLanes;
    const navAwayState = nav.away()
      ? {
          pinnedRef: page.recognition?.ok === true ? page.recognition.ref : null,
          onReread: () => {
            reread().catch(() => undefined);
          },
        }
      : undefined;
    const fetchPreviewState = fetch.preview();
    const capturePreviewState = capture.preview();
    const pdfConfirmState = capture.pdfConfirm();
    const captureRefusal = slot.refusal();
    const notice = intents.notice();
    const restoreFocus = focusKeeper(shellHost);
    shellHost.replaceChildren(
      renderShell(
        document,
        {
          header: shown,
          lanes: drawn,
          ...(navAwayState === undefined ? {} : { navAway: navAwayState }),
          ...(fetchPreviewState === undefined ? {} : { fetchPreview: fetchPreviewState }),
          ...(capturePreviewState === undefined ? {} : { capturePreview: capturePreviewState }),
          ...(pdfConfirmState === undefined ? {} : { pdfConfirm: pdfConfirmState }),
          ...(captureRefusal === null ? {} : { captureRefusal }),
          ...(notice === null ? {} : { notice }),
        },
        (c) => {
          board.chosen = c;
          paint();
          // The user just picked an item out of an ambiguous answer — Related
          // was last run (if at all) with no item to query, or against a
          // different candidate entirely. Re-run it now that `shownHeader(board)`
          // names the chosen item, same detached/fail-closed style as the
          // mount-time call above.
          related.load().catch(() => undefined);
        },
        (action) => {
          fetch.act(action).catch(() => undefined);
        },
        // The SAME function for both controls — a re-capture is the identical
        // flow (see `sendCapture`'s own doc comment), not a second one.
        capture.run,
        capture.run,
      ),
    );
    lanes.attachToggles(shellHost);
    syncSections(sectionHosts, { recognition: page.recognition, shown, pageUrl: page.url });
    restoreFocus();
  };
}
