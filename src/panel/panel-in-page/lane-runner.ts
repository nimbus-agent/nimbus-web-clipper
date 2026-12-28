// The agent lanes' state: which are open, what each one's run answered, and the
// messages that start a run and follow it.

import { sendMessage } from "../../browser/runtime.ts";
import { isAgentStateResponse } from "../../shared/messages.ts";
import { AGENT_LANES, type AgentLane, LANE_RULES, type LaneState } from "../../shared/types.ts";
import { type LaneContext, laneCanRun, laneRequestInput } from "../lane-input.ts";
import type { LaneSubjects } from "./lane-subjects.ts";
import { attachLaneToggle } from "./lane-toggle.ts";
import type { PagePin } from "./page-pin.ts";

/** How often an OPEN panel re-asks the worker for a running lane's state — a
 *  repaint cadence, not the worker's own poll of the gateway (which lives in
 *  agent-polls.ts's tickAgentPoll and keeps running after this panel closes). */
const AGENT_POLL_MS = 1_000;

function perLane<T>(value: () => T): Record<AgentLane, T> {
  return Object.fromEntries(AGENT_LANES.map((lane) => [lane, value()])) as Record<AgentLane, T>;
}

export function createLaneRunner(deps: {
  page: PagePin;
  subjects: LaneSubjects;
  context: () => LaneContext;
  paint: () => void;
}) {
  const { page, subjects, context: laneContext, paint } = deps;
  // Per-lane state, seeded to `collapsed` — "never opened" — for the life of
  // this panel. WHICH lanes render is `lanesFor` (lane-input.ts); this table
  // holds state for all of them regardless, so a lane that comes and goes (the
  // glossary lane does) keeps its answer across the repaints in between.
  const laneState = perLane<LaneState>(() => ({ kind: "collapsed" }));
  // Whether each lane's own <details> is open, carried across repaints exactly
  // like Related's.
  const laneOpen = perLane(() => false);

  /**
   * Lanes with an `agent-run` genuinely IN FLIGHT — sent but not yet answered.
   * Guards a double invoke on rapid toggling: expand -> collapse -> expand
   * before the worker has persisted `{kind:"running"}` would otherwise send a
   * SECOND `agent-run`, and `handleAgentRun`'s cached-state check would still
   * read null at that point (`chrome.storage` is not transactional) and invoke
   * a second time — two agent runs, and on a configured gateway two model
   * calls, for one question, each consuming one of the gateway's three run
   * slots. `chrome.storage` cannot be made race-free on its own; THIS set is
   * what actually holds. `sendAgentRun` (the only sender of `agent-run`, called
   * from both a lane's toggle-open and its Re-run button) adds on send and
   * removes on response — never left set on a response, success or failure.
   */
  const laneInFlight = new Set<AgentLane>();
  /**
   * One poll timer handle per lane currently `running`. This is a SEPARATE
   * cadence from the worker's own poll of the gateway (`tickAgentPoll` in
   * agent-polls.ts): that one is what completes a run and survives the
   * panel closing; THIS one only repaints an open panel, and stops the moment
   * the lane settles or this panel is torn down (see `stopAgentPolls`).
   */
  const lanePollTimers: Partial<Record<AgentLane, ReturnType<typeof setTimeout>>> = {};
  /** Has this resource lane's question moved on since `seq` was taken? Always
   *  false for any other lane. */
  function resourceMovedOn(lane: AgentLane, seq: number): boolean {
    return LANE_RULES[lane].input === "resource" && seq !== subjects.resourceSeq;
  }
  function clearLanePoll(lane: AgentLane): void {
    const handle = lanePollTimers[lane];
    if (handle !== undefined) {
      clearTimeout(handle);
      delete lanePollTimers[lane];
    }
  }
  function scheduleLanePoll(lane: AgentLane): void {
    clearLanePoll(lane);
    lanePollTimers[lane] = setTimeout(() => {
      pollLane(lane).catch(() => undefined);
    }, AGENT_POLL_MS);
  }
  /** Repaints an OPEN panel while a lane runs — never invokes (see
   *  `AgentStateRequest`'s own doc comment). Reschedules itself while the
   *  answer is still `running`; any terminal state (or an unreadable response)
   *  stops the loop rather than polling forever. */
  async function pollLane(lane: AgentLane): Promise<void> {
    const gen = page.generation;
    // A resource lane's poll can never go out without its ref: every change of
    // `resource` bumps `subjects.resourceSeq` and clears this lane's timer (`takeStillUsed`,
    // `reread`), so a poll only ever runs for the ref its run was sent with.
    const seq = subjects.resourceSeq;
    let res: unknown;
    try {
      // The SAME extra input the run sent — the two messages key one cache
      // entry, so a poll that dropped the term or the picked id would look up a
      // different subject and report `collapsed` forever, which `pollLane` reads
      // as "the run is gone" and turns into a stale failure under a lane that is
      // in fact running fine.
      res = await sendMessage({
        kind: "agent-state",
        lane,
        pageUrl: page.url,
        ...laneRequestInput(lane, laneContext()),
      });
    } catch {
      // The worker itself is unreachable — nothing to retry against here; the
      // next lane toggle or Re-run will find out again. Leave the last known
      // state on screen rather than guessing a new one.
      return;
    }
    if (page.closed || gen !== page.generation || resourceMovedOn(lane, seq)) {
      // The panel was torn down while this poll was in flight, OR a re-read
      // moved it on to a different item — either way, there's nothing left to
      // repaint, and scheduling another tick would poll — and, via
      // handleAgentState's own resolve call, hit the gateway — forever for a
      // page nobody is describing anymore. See `closed`'s own doc comment; a
      // re-read is the same reasoning for a panel that stays mounted.
      return;
    }
    if (!isAgentStateResponse(res)) {
      return;
    }
    if (res.state.kind === "collapsed" && laneOpen[lane]) {
      // A lane the user has OPEN going back to `collapsed` mid-poll means the
      // run this poll was tracking is gone — its TTL lapsed, it was evicted
      // past MAX_STORED_RUNS, or a resolve landed on a different item id
      // (handlers.ts's own `?? {kind:"collapsed"}` fallback). Storing
      // `collapsed` here would repaint straight into `renderLaneBody`'s
      // `collapsed` arm, which is a deliberately EMPTY box for a lane never
      // opened (Task 7) — correct there, but on an OPEN lane it reads as a
      // permanently blank panel with no affordance, since `collapsed` is not
      // `running` and this loop stops right after. `failed`/`stale` is the
      // state that already exists for exactly this condition: "This run is
      // gone — re-run it." with a working Re-run button that genuinely
      // re-invokes (`handleAgentRun` does not short-circuit on `failed`).
      laneState[lane] = { kind: "failed", reason: "stale" };
      paint();
      return;
    }
    laneState[lane] = res.state;
    paint();
    if (res.state.kind === "running") {
      scheduleLanePoll(lane);
    }
  }
  /**
   * Invokes a lane's agent. The ONLY sender of `agent-run` — called both from
   * a lane's toggle-open (first expand) and from `renderLaneBody`'s Re-run
   * button — so the `laneInFlight` guard here is what protects both paths at
   * once.
   */
  async function sendAgentRun(lane: AgentLane): Promise<void> {
    if (laneInFlight.has(lane)) {
      return;
    }
    if (!laneCanRun(lane, laneContext())) {
      // A lane missing its input renders its own reason and never asks. Without
      // this the message would go out, `isAgentRunRequest` would reject it as
      // malformed, and the user would be told the transport failed rather than
      // that they selected three paragraphs.
      return;
    }
    const gen = page.generation;
    const seq = subjects.resourceSeq;
    laneInFlight.add(lane);
    // Optimistic: show progress immediately rather than leaving the lane
    // blank for a first expand, or leaving a stale failure message and its
    // Re-run button on screen for the whole round trip of a Re-run click.
    // Overwritten the moment the real response lands, a few lines down — this
    // placeholder `runId` is never read anywhere: `renderLaneBody`'s `running`
    // arm only ever checks `state.kind`.
    laneState[lane] = { kind: "running", runId: "" };
    paint();
    let res: unknown;
    try {
      res = await sendMessage({
        kind: "agent-run",
        lane,
        pageUrl: page.url,
        ...laneRequestInput(lane, laneContext()),
      });
    } catch {
      if (page.closed || gen !== page.generation || resourceMovedOn(lane, seq)) {
        // Checked BEFORE the delete below: a `reread` already cleared this
        // lane's OLD entry (see `reread`) and a fresh toggle may since have
        // added a NEW one for a genuinely in-flight run. Deleting here
        // unconditionally would clear that newer run's latch instead of this
        // stale one's, defeating the guard `laneInFlight` exists to be.
        return;
      }
      laneInFlight.delete(lane);
      laneState[lane] = { kind: "failed", reason: "unreachable" };
      paint();
      return;
    }
    if (page.closed || gen !== page.generation || resourceMovedOn(lane, seq)) {
      // See `closed`'s own doc comment: a response landing after teardown
      // must not repaint a detached body or start a fresh poll timer that
      // `stopAgentPolls` has already run past. A re-read bumping `generation`
      // is the same hazard for a panel that stays mounted but has moved on to
      // a different item — this is the guard `reread`'s own `clearLanePoll`
      // relies on to make a poll already in flight harmless (see `reread`).
      // The `laneInFlight` delete below is skipped for the same reason as the
      // `catch` arm above: this stale response must not clear a newer run's
      // latch.
      return;
    }
    laneInFlight.delete(lane);
    if (!isAgentStateResponse(res)) {
      laneState[lane] = { kind: "failed", reason: "server_error" };
      paint();
      return;
    }
    laneState[lane] = res.state;
    paint();
    if (res.state.kind === "running") {
      scheduleLanePoll(lane);
    }
  }
  /** A lane's <details> toggle listener. Only the FIRST expand (state still
   *  `collapsed`) invokes: once it has moved on (`running`/`done`/`failed`),
   *  collapsing and re-expanding just shows what's already known — re-running
   *  a `done` lane would waste a model call, and a `failed` lane's own remedy
   *  is its Re-run button, not a silent auto-retry on toggle. */
  function onLaneToggle(lane: AgentLane, open: boolean): void {
    laneOpen[lane] = open;
    if (!open || laneState[lane].kind !== "collapsed") {
      return;
    }
    sendAgentRun(lane).catch(() => undefined);
  }
  /** `renderShell`/`renderLane` build a fresh <details> every repaint — attach
   *  this repaint's toggle listeners after the fact rather than threading a
   *  callback through `Lane`, which every OTHER lane (including "related")
   *  does not need. `attachLaneToggle` (above) is what filters out the
   *  synthetic "toggle" a fresh, already-expanded element queues on its own
   *  — this loop only wires it to this lane's own handler.
   *
   *  A `pollLane` answer of `collapsed` for a lane the user has open is
   *  converted to `failed`/`stale` before it is ever stored (see `pollLane`
   *  above), so that specific path can no longer reach `onLaneToggle`'s own
   *  `kind === "collapsed"` invoke condition while a lane sits open — but
   *  `attachLaneToggle`'s suppression is the general-purpose one underneath
   *  it, independent of whatever the caller's state happens to be. */
  function attachLaneToggles(host: HTMLElement): void {
    for (const lane of AGENT_LANES) {
      const el = host.querySelector<HTMLDetailsElement>(`[data-lane="${lane}"]`);
      if (el === null) {
        continue;
      }
      attachLaneToggle(el, (open) => onLaneToggle(lane, open));
    }
  }

  /** Reads each mounted lane's live open/closed state, before a repaint replaces it. */
  function readOpen(host: HTMLElement): void {
    for (const lane of AGENT_LANES) {
      const el = host.querySelector<HTMLDetailsElement>(`[data-lane="${lane}"]`);
      if (el !== null) {
        laneOpen[lane] = el.open;
      }
    }
  }

  /** Puts one lane back to never asked: its poll, its latch and its answer. */
  function forget(lane: AgentLane): void {
    clearLanePoll(lane);
    // A run genuinely in flight for the OLD subject is not cancelled — there is
    // nothing upstream to cancel (docs/architecture/agent-lanes.md, "Abort is deferred") — but its
    // answer is dropped by the caller's generation or sequence bump, and clearing
    // the latch lets the lane be expanded straight away.
    laneInFlight.delete(lane);
    laneState[lane] = { kind: "collapsed" };
  }

  return {
    state: laneState as Readonly<Record<AgentLane, LaneState>>,
    open: laneOpen,
    run: sendAgentRun,
    readOpen,
    attachToggles: attachLaneToggles,
    clearPoll: clearLanePoll,
    forget,
    /** Every lane back to never asked and closed, for a re-read. */
    reset(): void {
      for (const lane of AGENT_LANES) {
        forget(lane);
        laneOpen[lane] = false;
      }
    },
    /** Stops every lane's poll timer. */
    stopPolls(): void {
      for (const lane of AGENT_LANES) {
        clearLanePoll(lane);
      }
    },
  };
}

export type LaneRunner = ReturnType<typeof createLaneRunner>;
