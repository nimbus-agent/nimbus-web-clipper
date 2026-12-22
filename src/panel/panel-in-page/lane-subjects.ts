// What the lanes are asked about, besides the page itself: the term, the summoned
// lanes, the resource, and what the resolve said the gateway can serve here.

import type { AgentLane, FileResolution } from "../../shared/types.ts";
import type { ResourceState, TermState } from "../lane-input.ts";

export interface LaneSubjects {
  /**
   * What the gateway told us it can serve here, from the resolve answer. `null`
   * until an answer arrives, and after one that carried no list — both mean the
   * same thing to `lanesFor`: do not filter.
   */
  offered: readonly AgentLane[] | null;
  /** The file probe's answer for the pinned page, or null on any other surface.
   *  Read by `laneContext` (-> `laneContextFrom`) — the header cannot serve as the gate, because it is the
   *  same shape on a hit, a miss and a gateway too old for the route. */
  file: FileResolution | null;
  /**
   * The term this panel is holding, if any — from a selection live on the page
   * when the panel mounted, or one handed over since by a context-menu entry.
   *
   * `none` until there is one, which is why no glossary lane exists on an
   * ordinary panel: the lane materialises with the term and not before.
   */
  term: TermState;
  /**
   * The summoned lanes (`huddle`, `excellence`) the user asked for in this view, from the
   * palette. Empty until asked: a summoned lane never appears on its own. Per
   * page, like `term` — `reread()` clears it — and gone with the panel on close.
   * The ANSWER outlives both: its run is keyed on no page (`{kind:"summoned"}`).
   */
  summoned: AgentLane[];
  /**
   * The resource id the user asked "still used?" about (`janitor`), set only by
   * that gesture — never by a mount snapshot, and never alongside a term. Per
   * page, like `term`: `reread()` clears it, and it goes with the panel on close.
   */
  resource: ResourceState;
  /**
   * Bumped whenever `resource` changes (and on `reread`). A resource lane's run and
   * polls capture it and drop their answer when it moved on, so ref A's verdict can
   * never paint under ref B's title — a sequence, not a ref comparison, so asking
   * A, then B, then A again cannot let the first A's late answer through.
   */
  resourceSeq: number;
}

export function createLaneSubjects(): LaneSubjects {
  return {
    offered: null,
    file: null,
    term: { kind: "none" },
    summoned: [],
    resource: { kind: "none" },
    resourceSeq: 0,
  };
}
