// Applies what the worker hands an open panel (a selection, a lane, a section to
// show), in the order that keeps it on the item the tab shows.

import { type PanelIntent, type PanelSelection, samePage } from "../../shared/panel-host.ts";
import { sameItem } from "../../shared/recognise/index.ts";
import { type AgentLane, LANE_RULES } from "../../shared/types.ts";
import { type LaneContext, resourceStateFrom, termStateFrom, visibleLanes } from "../lane-input.ts";
import type { HeaderBoard } from "./header-board.ts";
import type { LaneRunner } from "./lane-runner.ts";
import type { LaneSubjects } from "./lane-subjects.ts";
import { recogniseUrl } from "./navigation-watch.ts";
import type { PagePin } from "./page-pin.ts";
import type { RelatedList } from "./related-list.ts";

/** What the panel says when "still used?" cannot be asked here (docs/architecture/lanes-with-input.md, "Resource lanes"). */
const CANT_ANSWER_STILL_USED =
  "Nimbus can't answer “still used?” here — pair this browser with your gateway, or check that your gateway offers it.";

/**
 * Where an intent other than a lane or a selection lands focus, inside the
 * panel body. A `Record`, so a new `PanelIntent` arm without a target is a type
 * error here rather than an intent that silently focuses nothing. Each falls
 * back to the panel's heading when its target is not on screen.
 */
const INTENT_FOCUS: Record<Exclude<PanelIntent["kind"], "selection" | "lane">, string> = {
  deploy: ".nimbus-deploy__title",
  related: laneTitleSelector("related"),
  candidates: ".nimbus-related__candidate",
};

/** A lane's `<summary>` — the focus target for a lane intent and a define. */
function laneTitleSelector(lane: AgentLane | "related"): string {
  return `[data-lane="${lane}"] .nimbus-related__lane-title`;
}

export function createIntentRouter(deps: {
  page: PagePin;
  board: HeaderBoard;
  subjects: LaneSubjects;
  lanes: LaneRunner;
  related: RelatedList;
  context: () => LaneContext;
  /** The panel body, and the heading focus falls back to. */
  body: HTMLElement;
  heading: HTMLElement;
  paint: () => void;
  reread: () => Promise<void>;
}) {
  const { page, board, subjects, lanes, related, context, body, heading, paint, reread } = deps;
  /**
   * The one parking slot for an intent that arrived before the header did
   * (`applyIntent`). A newer intent replaces it — the last gesture wins and runs
   * never queue. `loadHeader` releases it after its paint, `reread` keeps it,
   * and teardown (`stopAgentPolls`) drops it.
   */
  let pendingIntent: PanelIntent | null = null;
  /**
   * Orders intents across `applyIntent`'s stale-pin recognise. Each intent
   * takes a ticket; a recognise answer acts only for the latest one, so an
   * intent superseded while its round trip was out never runs.
   */
  let intentSeq = 0;
  /** One line about a gesture this panel could not carry out (see PanelState.notice). */
  let notice: string | null = null;
  /**
   * Take in a selection: the one the panel found live on the page when it
   * mounted, or one a context-menu entry handed to an already-open panel.
   *
   * `define` runs the lane immediately — the user asked a question, and an
   * answer is the gesture's whole point. `related` does not: the term becomes
   * visible to the panel (so the lane appears, collapsed) but nobody asked for a
   * definition, and spending an agent run on an unasked question is how ambient
   * UI earns a reputation for noise. `null` intent is the mount snapshot, which
   * asks for nothing at all.
   */
  function applySelection(text: string, intent: PanelSelection["intent"] | null): void {
    subjects.term = termStateFrom(text);
    if (intent === "define") {
      // Expanded from here rather than by the user's click, so the run has to be
      // started explicitly: `attachLaneToggle` deliberately swallows the
      // synthetic toggle a freshly-rendered open <details> fires, which is what
      // stops a repaint from re-invoking every open lane.
      expandLane("glossary");
      lanes.run("glossary").catch(() => undefined);
      return;
    }
    paint();
    if (intent === "related") {
      related.ask(text);
    }
  }
  /**
   * Opens a lane from code and repaints. Not just `laneOpen[lane] = true`:
   * `paint` opens by reading each lane's LIVE `<details>` back into `laneOpen`,
   * so a lane already on screen collapsed would read back closed and stay so.
   * Opening the live element first is what makes the flag survive that read.
   */
  function expandLane(lane: AgentLane): void {
    const live = body.querySelector<HTMLDetailsElement>(`details[data-lane="${lane}"]`);
    if (live !== null) {
      live.open = true;
    }
    lanes.open[lane] = true;
    paint();
  }
  /** Focus `selector` inside the body, else the panel heading. */
  function focusIn(selector: string): HTMLElement {
    const target = body.querySelector<HTMLElement>(selector) ?? heading;
    target.focus();
    return target;
  }
  /**
   * Apply an intent from the worker (`deliverIntent`), in this order:
   *
   * 1. A STALE PIN first, for every kind, selection included — decided by
   *    ITEM, the rule `checkNavigation` uses, so the two can never disagree.
   *    The same URL with the fragment dropped (`samePage`) is the same item
   *    and applies now. Any other URL is recognised (`recogniseUrl`) and
   *    compared with `sameItem` against `page.recognition`: the same item (a
   *    PR's Conversation → Files changed tab) applies directly; a different
   *    one, or a recognise that reached no conclusion, parks the intent and
   *    re-reads (`staleThenApply`). First because `reread` resets `term`,
   *    which would wipe a selection applied before it — and because a palette
   *    lane must never run against a different item than the pinned one.
   * 2. A selection goes straight to `applySelection`, even while the header is
   *    loading — today's menu behaviour; it sets `term` before it paints or runs.
   *    It also drops any parked intent: the last gesture wins. The exception is a
   *    `still-used` selection, which parks like a lane intent: the roster decides
   *    whether its lane may exist, so nothing is sent before the header lands.
   * 3. Anything else waits in `pendingIntent` while the header is loading.
   * 4. Otherwise it is applied now (`applyResolvedIntent`).
   */
  function applyIntent(intent: PanelIntent): void {
    // Every intent takes a ticket, so one that lands while an earlier one's
    // recognise is still out supersedes it: the last gesture wins.
    const seq = ++intentSeq;
    if (samePage(page.url, window.location.href)) {
      applyOnPinnedItem(intent);
      return;
    }
    // A newer gesture also supersedes one parked behind a loading header.
    pendingIntent = null;
    staleThenApply(intent, seq).catch(() => undefined);
  }
  /** Step 1's round trip: is the tab's URL still the pinned item? */
  async function staleThenApply(intent: PanelIntent, seq: number): Promise<void> {
    const gen = page.generation;
    const current = await recogniseUrl(window.location.href);
    if (page.closed || gen !== page.generation || seq !== intentSeq) {
      return;
    }
    if (page.recognition !== null && current !== null && sameItem(page.recognition, current)) {
      applyOnPinnedItem(intent);
      return;
    }
    // Parked BEFORE the re-read, which leaves it parked: its `loadHeader`
    // releases it once the new page's header lands.
    pendingIntent = intent;
    reread().catch(() => undefined);
  }
  /** Steps 2–4 of `applyIntent`: the pin names the item the tab is on. */
  function applyOnPinnedItem(intent: PanelIntent): void {
    if (intent.kind === "selection" && intent.intent === "still-used") {
      pendingIntent = null;
      if (board.header.kind === "loading") {
        // Unlike `define`, this waits for the header: the roster decides whether
        // the lane may exist at all, and nothing may be sent before it is known.
        // The resource is NOT taken yet — a gesture that supersedes this one before
        // the header lands must leave no janitor lane behind — but the snapshot term
        // is dropped now, so no Definition lane flashes up meanwhile.
        dropSnapshotTerm();
        notice = null;
        paint();
        pendingIntent = intent;
        return;
      }
      takeStillUsed(intent.text);
      applyStillUsed();
      return;
    }
    notice = null;
    if (intent.kind === "selection") {
      // The last gesture wins and runs never queue: a lane parked while the
      // header loads must not also run once it lands.
      pendingIntent = null;
      applySelection(intent.text, intent.intent);
      if (intent.intent === "define") {
        focusIn(laneTitleSelector("glossary"));
      }
      return;
    }
    if (board.header.kind === "loading") {
      pendingIntent = intent;
      return;
    }
    applyResolvedIntent(intent);
  }
  /** Step 4 of `applyIntent`: the header has landed for the page in the tab. */
  function applyResolvedIntent(intent: Exclude<PanelIntent, { kind: "selection" }>): void {
    if (intent.kind === "lane") {
      applyLaneIntent(intent.lane);
      return;
    }
    const target = focusIn(INTENT_FOCUS[intent.kind]);
    if (intent.kind === "deploy" && target !== heading) {
      target.scrollIntoView({ block: "nearest" });
    }
  }
  /**
   * Drop a term nobody asked about — a fresh mount's snapshot of the live
   * selection, whose glossary lane was never run. A definition the user DID ask
   * for (its lane has left `collapsed`) is kept, poll and all: a still-used
   * gesture answers a different question, and must not wipe this one or leave its
   * poll asking with no term.
   */
  function dropSnapshotTerm(): void {
    if (lanes.state.glossary.kind === "collapsed") {
      subjects.term = { kind: "none" };
      lanes.clearPoll("glossary");
    }
  }
  /**
   * Take in a "still used?" selection: it drops the mount snapshot's term (see
   * `dropSnapshotTerm`) and becomes the resource. A different question than the one on screen
   * supersedes it: the old run's latch and poll timer are dropped, its answers
   * will be discarded (`subjects.resourceSeq`), and the lane starts again from collapsed.
   */
  function takeStillUsed(text: string): void {
    const next = resourceStateFrom(text);
    dropSnapshotTerm();
    notice = null;
    if (JSON.stringify(next) !== JSON.stringify(subjects.resource)) {
      subjects.resource = next;
      subjects.resourceSeq += 1;
      lanes.forget("janitor");
    }
    paint();
  }
  /**
   * Ask the janitor lane, once the header (and so the roster) is known. A gateway
   * that cannot answer here — it does not offer the lane, its roster could not be
   * read, or this browser is not paired — gets one line rather than nothing: the
   * menu entry is on every selection, so silence would look like a broken click.
   * The ask is withdrawn, so a later reload of this view cannot surface it unasked.
   */
  function applyStillUsed(): void {
    if (!visibleLanes(context()).some((visible) => visible.lane === "janitor")) {
      subjects.resource = { kind: "none" };
      subjects.resourceSeq += 1;
      notice = CANT_ANSWER_STILL_USED;
      paint();
      focusIn(".nimbus-panel__notice");
      return;
    }
    expandLane("janitor");
    const kind = lanes.state.janitor.kind;
    if (kind === "collapsed" || kind === "failed") {
      lanes.run("janitor").catch(() => undefined);
    }
    focusIn(laneTitleSelector("janitor"));
  }
  /**
   * Expand a lane and ask it — but only a lane this panel would show, and only
   * when it has nothing to show yet: `collapsed`, or `failed` (re-asking a failed
   * lane is the Re-run the user would otherwise click). `sendAgentRun` has no
   * `done` guard of its own and would overwrite a finished answer, so `running`
   * and `done` are expanded and focused only. A lane the page or roster does not
   * offer runs nothing and focuses the header.
   */
  function applyLaneIntent(lane: AgentLane): void {
    // Asking IS what makes a summoned lane exist — tried before the visibility
    // check, which still decides (on the roster) whether it may show at all. A
    // summon the roster refused is withdrawn, so a later reload of this view that
    // learns the gateway serves it does not show it unasked.
    const before = subjects.summoned;
    if (LANE_RULES[lane].input === "summoned" && !subjects.summoned.includes(lane)) {
      subjects.summoned = [...subjects.summoned, lane];
    }
    if (!visibleLanes(context()).some((visible) => visible.lane === lane)) {
      subjects.summoned = before;
      heading.focus();
      return;
    }
    expandLane(lane);
    const kind = lanes.state[lane].kind;
    if (kind === "collapsed" || kind === "failed") {
      lanes.run(lane).catch(() => undefined);
    }
    focusIn(laneTitleSelector(lane));
  }
  /** `loadHeader`'s last step: apply the intent that was waiting for it. */
  function releaseParked(): void {
    const parked = pendingIntent;
    if (parked === null || page.closed) {
      return;
    }
    pendingIntent = null;
    applyIntent(parked);
  }

  return {
    applySelection,
    apply: applyIntent,
    release: releaseParked,
    notice: (): string | null => notice,
    /** Drops a parked intent: the panel is going away. */
    drop(): void {
      pendingIntent = null;
    },
    /** For a re-read: the notice was about the old page. A parked intent stays. */
    clearNotice(): void {
      notice = null;
    },
  };
}
