// @vitest-environment jsdom
// Polling a running lane, and the toggle listener that starts one.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountResolvedPanel, resolvedResponse } from "./agent-lane-fixtures.ts";
import {
  advanceTimers,
  flush,
  harness,
  headerText,
  host,
  loadPanel,
  MODULE_PATH,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("panel-in-page agent lanes", () => {
  describe("agent-state polling", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("polls agent-state while a lane is running and stops when it settles", async () => {
      const sent: string[] = [];
      const panel = await mountResolvedPanel(sent, {}, [
        { kind: "running", runId: "r1" },
        { kind: "running", runId: "r1" },
        { kind: "done", brief: "answered" },
      ]);
      (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      await advanceTimers(3_000);

      expect(panel.textContent).toContain("answered");
      const before = sent.filter((k) => k === "agent-state").length;
      await advanceTimers(5_000);
      // Settled: the panel must stop asking. A poll that never stops is a battery bug
      // and keeps the worker alive for no reason.
      expect(sent.filter((k) => k === "agent-state")).toHaveLength(before);
    });

    /** A resolved panel whose impact lane is running, with every agent-state
     *  poll answered by `poll` — recorded into `sent` either way. */
    async function mountRunningLane(sent: string[], poll: () => unknown): Promise<HTMLElement> {
      harness.sendMessage.mockImplementation(async (message: unknown) => {
        const kind = (message as { kind?: string }).kind;
        if (kind === "resolve") {
          return resolvedResponse;
        }
        if (kind === "related") {
          return { kind: "related", ok: true, items: [] };
        }
        // The ask section's one mount-time read (Phase 1.1) — not lane traffic.
        if (kind === "brief-panel-latest") {
          return { run: null };
        }
        sent.push(String(kind));
        if (kind === "agent-run") {
          return { kind: "agent-state", lane: "impact", state: { kind: "running", runId: "r1" } };
        }
        return poll();
      });
      await loadPanel();
      await vi.waitFor(() => {
        expect(headerText()).not.toContain("Checking Nimbus");
      });
      const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
      if (body === null || body === undefined) {
        throw new Error("panel body not found");
      }
      (body.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      await advanceTimers(0);
      return body;
    }

    // The poll has no button of its own to recover with, and the worker being
    // gone says nothing about the run: the lane keeps what it last knew rather
    // than inventing a failure, and the loop stops instead of hammering a dead
    // worker every second.
    it("a poll the worker cannot answer keeps the lane as it was and stops asking", async () => {
      const sent: string[] = [];
      const panel = await mountRunningLane(sent, () => {
        throw new Error("Extension context invalidated.");
      });

      await advanceTimers(1_000);
      expect(sent).toEqual(["agent-run", "agent-state"]);
      expect(panel.querySelector('details[data-lane="impact"]')?.textContent).toContain("Working…");

      await advanceTimers(5_000);
      expect(sent).toEqual(["agent-run", "agent-state"]);
    });

    // A `done` with no brief fails the response guard. Storing it would paint a
    // finished lane with nothing in it; the panel keeps the last good state.
    it("an unreadable poll answer is not stored, and the loop stops", async () => {
      const sent: string[] = [];
      const panel = await mountRunningLane(sent, () => ({
        kind: "agent-state",
        lane: "impact",
        state: { kind: "done" },
      }));

      await advanceTimers(1_000);
      expect(panel.querySelector('details[data-lane="impact"]')?.textContent).toContain("Working…");
      await advanceTimers(5_000);
      expect(sent).toEqual(["agent-run", "agent-state"]);
    });

    // This is an END-TO-END regression test for a USER-VISIBLE property, NOT
    // a test of `attachLaneToggle`'s own suppression — see
    // `describe("panel-in-page attachLaneToggle", …)` below for that. Do not
    // read a failure here as proof `attachLaneToggle` broke: TWO independent
    // fixes both prevent this specific outcome today (`attachLaneToggle`'s
    // synthetic-toggle suppression, AND `pollLane` no longer ever storing
    // `collapsed` for an open lane — see review round 2), so this test can
    // no longer tell you WHICH one is doing the work. It is kept anyway
    // because the property itself — repainting an expanded lane must never
    // auto-invoke an agent on its own — is worth holding independently of
    // which layer currently delivers it.
    //
    // Original finding (review round 1, CRITICAL 2): `renderLane`
    // (panel-view.ts) sets `details.open = lane.expanded` on a FRESH element
    // every repaint. Per the HTML spec — confirmed directly in jsdom — that
    // queues a "toggle" task just like a real click, even on a still-detached
    // element, regardless of when a listener is attached relative to it. So
    // repainting an EXPANDED lane always synthesises an open event out of
    // nothing. Left unguarded, once a lane's cached state went stale back to
    // `collapsed` (a resumed run's TTL lapsing, or eviction past
    // MAX_STORED_RUNS — handleAgentState's own `?? {kind:"collapsed"}`
    // fallback), each repaint invoked a brand-new gateway run, WHOSE OWN
    // optimistic+real repaints queued their own synthetic toggle too — a
    // tight, self-sustaining loop from one real click, confirmed directly
    // against the unfixed code (it did not merely grow linearly; it pegged
    // the event loop until the test runner itself gave up). The 3rd scripted
    // answer below is what keeps an unfixed run bounded rather than an actual
    // hang in this suite: `done` is neither `running` (nothing left to poll)
    // nor `collapsed` (`onLaneToggle`'s own guard then blocks any further
    // synthetic re-invoke), so a regression here fails with a clean, finite
    // assertion instead of timing out the whole file.
    it("does not auto-re-invoke when a repaint reflects a lane that has gone stale back to collapsed", async () => {
      const sent: string[] = [];
      const panel = await mountResolvedPanel(sent, {}, [
        { kind: "running", runId: "r1" },
        { kind: "collapsed" },
        { kind: "done", brief: "stop" },
      ]);
      (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      // Settle the click's own agent-run (`running`) and its first poll tick,
      // which answers `collapsed` — as if the run's TTL lapsed or its entry
      // was evicted while the panel sat open. The lane is still visually
      // expanded, so that repaint recreates its <details> with open=true
      // again — the HTML spec (see the probe referenced above) queues that as
      // its own toggle task even though nothing was clicked. This needs more
      // than one poll interval of virtual time for that queued task to
      // actually fire — 1_000ms alone is not enough headroom.
      await advanceTimers(2_000);

      expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);
    });

    // Review round 2: the empty render this closes pre-dated CRITICAL 2's own
    // fix above — it just used to be masked, because the (buggy) synthetic
    // re-invoke silently replaced the blank `collapsed` lane with a fresh
    // `running` one before anyone could see it sitting empty. Once the
    // synthetic toggle stopped re-invoking, a lane the user has open that
    // polls back to `collapsed` (TTL lapse, eviction past MAX_STORED_RUNS, or
    // a resolve landing on a different item id — handlers.ts's own
    // `?? {kind:"collapsed"}` fallback) would otherwise sit open and
    // PERMANENTLY BLANK: `renderLaneBody`'s `collapsed` arm is a deliberately
    // empty box (correct for a lane never opened), and polling stops the
    // moment the answer isn't `running`, so nothing would ever repaint it
    // again without an invisible manual collapse+reopen. `pollLane` now
    // stores `failed`/`stale` instead whenever this happens to an OPEN lane —
    // the state that already exists for "this run is gone", with a Re-run
    // button that genuinely works.
    it("shows the stale message with a working Re-run — never a permanently blank lane — when a poll answers collapsed", async () => {
      const sent: string[] = [];
      const panel = await mountResolvedPanel(sent, {}, [
        { kind: "running", runId: "r1" },
        { kind: "collapsed" },
        { kind: "running", runId: "r2" },
      ]);
      (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      await advanceTimers(1_000); // fire the poll tick that answers `collapsed`

      expect(panel.textContent).toContain("This run is gone — re-run it.");
      const rerun = Array.from(panel.querySelectorAll("button")).find(
        (b) => b.textContent === "Re-run",
      );
      expect(rerun).toBeDefined();
      // No auto re-invoke — the one agent-run so far is the user's original
      // click, not something the stale-recovery repaint fired on its own.
      expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);

      // The button is not a dead control either: handleAgentRun does not
      // short-circuit on a cached `failed` state, so this genuinely re-invokes.
      (rerun as HTMLButtonElement).click();
      await advanceTimers(0);
      expect(sent.filter((k) => k === "agent-run")).toHaveLength(2);
    });

    // CRITICAL 1's other half: `pollLane` resumes after its OWN await, not
    // just `sendAgentRun`'s. A poll already in flight when the panel closes
    // must not reschedule once its answer lands late, either.
    it("also stops a poll already in flight when the panel closes before it answers", async () => {
      const sent: string[] = [];
      let resolvePoll: (value: unknown) => void = () => {};
      let pollCalls = 0;
      harness.sendMessage.mockImplementation((message: unknown) => {
        const kind = (message as { kind?: string }).kind;
        if (kind === "resolve") {
          return Promise.resolve(resolvedResponse);
        }
        if (kind === "related") {
          return Promise.resolve({ kind: "related", ok: true, items: [] });
        }
        if (kind === "agent-run") {
          sent.push(kind);
          return Promise.resolve({
            kind: "agent-state",
            lane: "impact",
            state: { kind: "running", runId: "r1" },
          });
        }
        if (kind === "agent-state") {
          sent.push(kind);
          pollCalls += 1;
          if (pollCalls === 1) {
            // Held open: the panel closes WHILE this specific poll is in
            // flight, reproducing CRITICAL 1's window on the poll path.
            return new Promise((resolve) => {
              resolvePoll = resolve;
            });
          }
          // Only reached if a live bug reschedules a second poll.
          return Promise.resolve({
            kind: "agent-state",
            lane: "impact",
            state: { kind: "running", runId: "r1" },
          });
        }
        throw new Error(`unscripted message kind ${String(kind)}`);
      });

      await loadPanel();
      await vi.waitFor(() => {
        expect(headerText()).not.toContain("Checking Nimbus");
      });
      const panelBody = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
      if (panelBody === null || panelBody === undefined) {
        throw new Error("panel body not found");
      }

      (panelBody.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      await advanceTimers(0); // settle agent-run (`running`), schedules the first poll
      expect(sent).toEqual(["agent-run"]);

      await advanceTimers(1_000); // fire the first poll tick — sent, held open
      expect(sent).toEqual(["agent-run", "agent-state"]);

      // Close the panel WHILE this poll is in flight.
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(host()).toBeNull();

      // Let the held poll response land, now that the panel is gone.
      resolvePoll({ kind: "agent-state", lane: "impact", state: { kind: "running", runId: "r1" } });
      await advanceTimers(0);

      // A live bug reschedules another poll here. Advance well past several
      // ticks and confirm nothing further was sent.
      await advanceTimers(10_000);
      expect(sent).toEqual(["agent-run", "agent-state"]);
    });
  });
});

// Review round 3: `attachLaneToggle`'s own invariant, pinned one level down
// from the full panel — no panel state, message scripting, or poll. The
// end-to-end test above ("does not auto-re-invoke when a repaint reflects a
// lane that has gone stale back to collapsed") no longer discriminates this
// function in isolation, since a second, independent fix (pollLane never
// storing `collapsed` for an open lane) now also prevents that outcome. THIS
// describe block is what actually exercises `attachLaneToggle`'s own
// contract: swallow exactly the first toggle that just repeats the value the
// element was created with, and deliver every other one.
describe("panel-in-page attachLaneToggle", () => {
  /** `panel-in-page.ts` runs mount() as a module-level side effect on import
   *  (see the file's own docblock) — there is no way to import it without
   *  that side effect firing. `attachLaneToggle` itself needs none of that
   *  side effect's state: it is a pure DOM-level helper, so the mounted panel
   *  this leaves behind is inert clutter, cleaned up like every other test's
   *  by the file's global `afterEach`. */
  async function loadAttachLaneToggle(): Promise<
    (el: HTMLDetailsElement, onToggle: (open: boolean) => void) => void
  > {
    vi.resetModules();
    const mod = (await import(MODULE_PATH)) as {
      attachLaneToggle: (el: HTMLDetailsElement, onToggle: (open: boolean) => void) => void;
    };
    return mod.attachLaneToggle;
  }

  it("swallows a toggle event whose open value matches what the element started with — a programmatic open is not a user action", async () => {
    const attachLaneToggle = await loadAttachLaneToggle();
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    details.append(summary);
    // As renderLane does for an already-expanded lane: `open` is set on a
    // FRESH element BEFORE any listener is attached.
    details.open = true;
    document.body.append(details);

    const calls: boolean[] = [];
    attachLaneToggle(details, (open) => calls.push(open));

    // Let the HTML-spec-queued "toggle" task fire — confirmed directly in
    // jsdom that setting `open` on a fresh element queues this task even
    // though nothing was clicked, and even on an element not yet attached to
    // the document at the moment `open` was set.
    await flush();

    expect(calls).toEqual([]);
  });

  it("still delivers a genuine second toggle on the same element — the guard does not just swallow everything", async () => {
    const attachLaneToggle = await loadAttachLaneToggle();
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    details.append(summary);
    details.open = true;
    document.body.append(details);

    const calls: boolean[] = [];
    attachLaneToggle(details, (open) => calls.push(open));
    await flush(); // the synthetic one, swallowed — see the test above

    summary.click(); // a REAL user click — flips `open` to a DIFFERENT value
    await flush();

    // A guard that simply swallowed every event would leave this empty too —
    // this is the positive control that proves it does not.
    expect(calls).toEqual([false]);
  });

  it("delivers the very first toggle when the element was created collapsed — a real first expand is never mistaken for a synthetic one", async () => {
    const attachLaneToggle = await loadAttachLaneToggle();
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    details.append(summary);
    // Left at the default `false` — no attribute change happens, so no
    // synthetic task is ever queued for this element in the first place.
    document.body.append(details);

    const calls: boolean[] = [];
    attachLaneToggle(details, (open) => calls.push(open));

    summary.click(); // a REAL first expand
    await flush();

    expect(calls).toEqual([true]);
  });
});
