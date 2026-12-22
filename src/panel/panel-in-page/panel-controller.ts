// One panel: its state, the parts that fill it, and the repaint that draws them.

import type { PanelHostState, PanelIntent, PanelSelection } from "../../shared/panel-host.ts";
import { type LaneContext, laneContextFrom } from "../lane-input.ts";
import { createCaptureFlow } from "./capture-flow.ts";
import { createCaptureSlot } from "./capture-slot.ts";
import { createFetchFlow } from "./fetch-flow.ts";
import { createHeaderBoard, shownHeader } from "./header-board.ts";
import { createIntentRouter } from "./intent-router.ts";
import { createLaneRunner } from "./lane-runner.ts";
import { createLaneSubjects } from "./lane-subjects.ts";
import { createHeaderLoader } from "./load-header.ts";
import { createNavigationWatch } from "./navigation-watch.ts";
import { createPagePin } from "./page-pin.ts";
import { createPanelAsk } from "./panel-ask.ts";
import { createRelatedList } from "./related-list.ts";
import { createPainter } from "./shell-painter.ts";

/** What the shell (mount.ts) drives a panel through. */
export interface PanelView {
  paint: () => void;
  loadHeader: () => Promise<void>;
  loadRelated: (selection?: string) => Promise<void>;
  stopPolling: () => void;
  stopAsk: () => void;
  checkNavigation: () => Promise<void>;
  applySelection: (text: string, intent: PanelSelection["intent"] | null) => void;
  applyIntent: (intent: PanelIntent) => void;
  state: () => PanelHostState;
}

/**
 * One panel's state and the two loads that fill it. Related now waits on
 * Resolve (see `loadRelated`'s `shownHeader()` read and the mount-time
 * `loadHeader().then(loadRelated)` chain): Related queries the item the
 * header names, so a SLOW resolve delays Related by one loopback round-trip.
 * A FAILING resolve does not, though — `loadHeader` never rejects, it catches
 * its own send failure and paints an error header, so Related still runs
 * (with no `itemId`, falling back to a title-only query).
 *
 * State lives in this closure rather than at module level. Each injection of
 * panel.js re-evaluates the bundle in a fresh scope, so module-level `let` would
 * not actually leak between mounts — but a closure needs no reset step, and it
 * makes "this response belongs to that panel" structural instead of incidental.
 */
export function createPanel(body: HTMLElement, heading: HTMLElement): PanelView {
  /**
   * The body is FIVE permanent hosts, appended once here and never moved:
   * `shellHost` (the header and lanes — the only one `paint()` rebuilds),
   * `deployHost`, `prereviewHost` (N8.1), `incidentHost` (N8.2) and `askHost`
   * (Phase 1.1). A repaint replaces the shell's
   * children and nothing else, so the deploy section and the ask section stay
   * connected — a half-typed question keeps its value, focus and IME
   * composition through every lane poll.
   *
   * `deployHost` is created once per panel mount — `mountDeploySection` keys
   * its idempotency off this element's identity, so a fresh one each paint
   * would re-ask on every tick. Bare here on purpose: the section classes and
   * fills it (`.nimbus-deploy-section`, deploy-section.ts), so its title and
   * insets live beside its own CSS rather than here. Off a deploy surface it is
   * emptied with `unmountDeploySection`, never removed. `prereviewHost` is
   * the same arrangement for prereview-section.ts, on pull-request pages only,
   * and `incidentHost` for incident-section.ts, on the pages `hasIncidentRecord`
   * admits (a PagerDuty incident, a Sentry issue, a Monte Carlo alert) only.
   */
  const shellHost = document.createElement("div");
  shellHost.className = "nimbus-related__shell";
  const deployHost = document.createElement("div");
  const prereviewHost = document.createElement("div");
  const incidentHost = document.createElement("div");
  const askHost = document.createElement("div");
  body.append(shellHost, deployHost, prereviewHost, incidentHost, askHost);
  const sectionHosts = { deploy: deployHost, prereview: prereviewHost, incident: incidentHost };
  const page = createPagePin();
  const board = createHeaderBoard();
  const subjects = createLaneSubjects();
  const ask = createPanelAsk(askHost, page, reread);
  const paint = createPainter(shellHost, sectionHosts, () => ({
    page,
    board,
    context,
    lanes,
    related,
    nav,
    fetch,
    capture,
    slot,
    intents,
    reread,
  }));
  const slot = createCaptureSlot(board);
  const lanes = createLaneRunner({ page, subjects, context, paint });
  const nav = createNavigationWatch({ page, body, paint });
  const related = createRelatedList({ page, board, paint });
  const loadHeader = createHeaderLoader({
    page,
    board,
    subjects,
    paint,
    landed: () => {
      ask.mountOnce();
      intents.release();
    },
  });
  const fetch = createFetchFlow({ page, board, paint, loadHeader });
  const capture = createCaptureFlow({ page, board, slot, paint, loadHeader });
  const intents = createIntentRouter({
    page,
    board,
    subjects,
    lanes,
    related,
    context,
    body,
    heading,
    paint,
    reread,
  });

  /** The panel's inputs to `laneContextFrom` (lane-input.ts), which owns the rule. */
  function context(): LaneContext {
    return laneContextFrom({
      shown: shownHeader(board),
      recognition: page.recognition,
      file: subjects.file,
      offered: subjects.offered,
      term: subjects.term,
      summoned: subjects.summoned,
      resource: subjects.resource,
    });
  }

  /**
   * Re-pin to the page the tab is on now and describe THAT page instead.
   *
   * Reached from the notice's own button, and from `applyIntent` when an intent
   * (a menu entry, a palette choice) arrives for a tab now showing a different
   * item (or one the recogniser could not place) — both
   * explicit user actions, which is why it is allowed to spend two gateway calls
   * when nothing else in this panel re-reads on its own.
   *
   * `board.fetchSent` resets deliberately: the one-fetch-per-panel rule exists to stop
   * a second outbound provider request for the SAME item, and this is a different
   * item behind a click. A lane whose new item was already answered still replays
   * from the worker's store on first expand (`agent-run-store` keys by item id),
   * so resetting lane state here costs no re-run.
   */
  async function reread(): Promise<void> {
    page.generation += 1;
    // Drop the old page's <details> BEFORE resetting the flags below. `paint()`
    // opens by carrying over each lane's live open/closed state from the mounted
    // elements — correct on every ordinary repaint, and fatal here: it would
    // restore the very flags this function is clearing, and a lane left expanded
    // on the old item would reopen EMPTY on the new one (its lane state is now
    // `collapsed`, whose rendered body is deliberately blank, and
    // `attachLaneToggle` swallows the programmatic re-open, so no run starts).
    shellHost.replaceChildren();
    page.url = window.location.href;
    page.title = document.title;
    ask.reset();
    nav.reset();
    page.recognition = null;
    // Belongs with the other per-page resets above/below for the same reason as
    // `page.recognition`: the offered-lanes list is computed per surface
    // (`offeredLanes(roster, kind)`), so carrying the old page's list forward
    // would be wrong in principle. Today it is not observable, though: the
    // transient paint() below runs with `header: loading` and `term: none`,
    // both of which already block every offered-gated lane on their own, and
    // by the time a header state that unblocks one can be reached, loadHeader
    // has always just overwritten this from that same response (its
    // `laneInputsFrom` step, which sets the offered list from every readable
    // answer) — reachable header kinds and knowledge of `subjects.offered` come
    // from the same response. So this line is here for when that ordering someday
    // changes, not because a test can currently tell its absence from its
    // presence — see the "offered-lanes gate" describe block in
    // panel-in-page.test.ts for the reasoning trail.
    subjects.offered = null;
    // A stale `found` from the previous page would offer lanes on a file the
    // gateway has not placed for THIS one — see this slot's own doc comment.
    subjects.file = null;
    board.header = { kind: "loading" };
    board.chosen = null;
    fetch.reset();
    // A capture in flight (or awaiting confirmation) belonged to the OLD
    // page, exactly like the fetch state just above;
    // its own `generation` guard already stops it from storing or painting,
    // this just drops the now-stale UI state instead of leaving it stuck on
    // screen under a header describing a different page.
    capture.reset();
    // The selection belonged to the page this panel has stopped describing.
    // Keeping it would leave a glossary lane on the new page titled with a term
    // lifted from the old one.
    subjects.term = { kind: "none" };
    subjects.summoned = [];
    subjects.resource = { kind: "none" };
    subjects.resourceSeq += 1;
    intents.clearNotice();
    related.reset();
    lanes.reset();
    paint();
    // Sequential, not `Promise.all`, for the same reason as the mount-time
    // chain below: `loadRelated` reads the header synchronously and must not
    // run until `loadHeader` has assigned it.
    await loadHeader();
    await related.load();
  }

  /** Stops every lane's poll timer, clears the navigation-check interval, and
   *  marks this panel closed — called on panel teardown. Stopping the watcher
   *  here is not incidental: it is the only thing standing between a closed
   *  panel and a 2 Hz loop that would otherwise keep messaging the worker
   *  forever with nothing left to paint into. The worker's own poll of the
   *  gateway is untouched: it survives this panel closing by design. Setting
   *  `page.closed` here (not just clearing pending timers) is what stops an
   *  invoke or poll already in flight from starting a brand-new timer once its
   *  response lands — see that field's own doc comment. */
  function stopAgentPolls(): void {
    page.closed = true;
    // A parked intent belongs to a panel that is going away: a resolve settling
    // after teardown must not release it into a run nobody can see.
    intents.drop();
    lanes.stopPolls();
    nav.stop();
  }

  nav.start();

  return {
    paint,
    loadHeader,
    loadRelated: related.load,
    stopPolling: stopAgentPolls,
    stopAsk: () => {
      ask.stop();
    },
    checkNavigation: nav.check,
    applySelection: intents.applySelection,
    applyIntent: intents.apply,
    state: () => ({
      pinnedUrl: page.url,
      pinnedRecognition: page.recognition,
      chosenId: board.chosen?.id ?? null,
    }),
  };
}
