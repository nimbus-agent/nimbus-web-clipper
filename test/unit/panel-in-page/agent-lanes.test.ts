// @vitest-environment jsdom
// When the panel offers agent lanes and how running one is invoked.

import { describe, expect, it, vi } from "vitest";
import { AGENT_LANES } from "../../../src/shared/types.ts";
import {
  mountMissPanel,
  mountResolvedPanel,
  recognition,
  resolvedResponse,
} from "./agent-lane-fixtures.ts";
import {
  advanceTimers,
  flush,
  harness,
  headerText,
  host,
  loadPanel,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("panel-in-page agent lanes", () => {
  it("invokes a lane's agent when it is expanded, and only then", async () => {
    const sent: string[] = [];
    const panel = await mountResolvedPanel(sent);
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(0); // collapsed: nothing

    (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
    await flush();

    expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);
  });

  it("does not re-invoke when a done lane is collapsed and expanded again", async () => {
    const sent: string[] = [];
    const panel = await mountResolvedPanel(sent, { impact: { kind: "done", brief: "b" } });
    const summary = panel.querySelector('details[data-lane="impact"] summary') as HTMLElement;
    summary.click();
    await flush();
    summary.click();
    await flush();
    summary.click();
    await flush();
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);
  });

  it("shows no lanes when the page is not resolved", async () => {
    const panel = await mountMissPanel();
    expect(panel.querySelector('details[data-lane="impact"]')).toBeNull();
  });

  it("shows both lanes when the page resolves to one item", async () => {
    const panel = await mountResolvedPanel([]);
    expect(panel.querySelector('details[data-lane="impact"]')).not.toBeNull();
    expect(panel.querySelector('details[data-lane="expert"]')).not.toBeNull();
  });

  /**
   * The other half of the pair above: an AMBIGUOUS answer offers no lanes until
   * the user picks a candidate — and both lanes the moment they do (C2.5;
   * docs/architecture/lanes-with-input.md, "Lanes that take an input").
   *
   * Before the pick there is nothing to ask about. After it there is, and the
   * picked id rides along on `agent-run` so `resolveForAgent` can honour it
   * instead of re-resolving into the same ambiguity and refusing with
   * `not_resolved` under a header naming the item just picked.
   */
  it("shows the lanes on an ambiguous page only once a candidate is chosen", async () => {
    const sent: string[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return {
          kind: "resolve",
          ok: true,
          recognition,
          outcome: {
            kind: "ambiguous",
            fetchable: false,
            truncated: false,
            candidates: [
              { id: "a", service: "github", type: "pr", title: "One", url: null },
              { id: "b", service: "github", type: "pr", title: "Two", url: null },
            ],
          },
        };
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      // The ask section (Phase 1.1) asks for this page's latest run on every
      // header arm — the ambiguous one included. It runs nothing.
      if (kind === "brief-panel-latest") {
        return { run: null };
      }
      sent.push(String(kind));
      throw new Error(`ambiguous panel must not send ${String(kind)}`);
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }

    // Before the pick: the chooser is up, and no lanes.
    expect(body.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(2);
    for (const lane of AGENT_LANES) {
      expect(body.querySelector(`details[data-lane="${lane}"]`)).toBeNull();
    }

    (body.querySelectorAll("button.nimbus-related__candidate")[1] as HTMLButtonElement).click();
    await flush();

    // After the pick: the header names the chosen candidate, and the three
    // pull-request lanes are offered against it.
    expect(body.textContent).toContain("Two");
    expect(body.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(0);
    expect(body.querySelector('details[data-lane="impact"]')).not.toBeNull();
    expect(body.querySelector('details[data-lane="expert"]')).not.toBeNull();
    expect(body.querySelector('details[data-lane="why"]')).not.toBeNull();
    // Still no glossary lane: nothing has selected a term.
    expect(body.querySelector('details[data-lane="glossary"]')).toBeNull();
    // Rendering lanes is not asking anything of them — a lane invokes on its
    // first expand, never on a repaint.
    expect(sent).toEqual([]);
  });

  // The reason the picked id has to travel: without it the worker re-resolves,
  // gets `ambiguous` a second time, and refuses.
  it("carries the picked candidate id on agent-run", async () => {
    const runs: Array<Record<string, unknown>> = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const msg = message as Record<string, unknown>;
      const kind = String(msg["kind"]);
      if (kind === "resolve") {
        return {
          kind: "resolve",
          ok: true,
          recognition,
          outcome: {
            kind: "ambiguous",
            fetchable: false,
            truncated: false,
            candidates: [
              { id: "a", service: "github", type: "pr", title: "One", url: null },
              { id: "b", service: "github", type: "pr", title: "Two", url: null },
            ],
          },
        };
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      if (kind === "agent-run") {
        runs.push(msg);
        return { kind: "agent-state", lane: msg["lane"], state: { kind: "done", brief: "ok" } };
      }
      return { kind: "agent-state", lane: msg["lane"], state: { kind: "collapsed" } };
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }
    (body.querySelectorAll("button.nimbus-related__candidate")[1] as HTMLButtonElement).click();
    await flush();

    const lane = body.querySelector<HTMLDetailsElement>('details[data-lane="impact"]');
    if (lane === null) {
      throw new Error("impact lane not rendered on the chosen candidate");
    }
    lane.open = true;
    lane.dispatchEvent(new Event("toggle"));
    await flush();

    expect(runs).toHaveLength(1);
    expect(runs[0]?.["itemId"]).toBe("b");
  });

  // The rapid-toggle race the cached-state check alone cannot close: unlike the
  // "done, reopened" test above, the FIRST agent-run here never settles before
  // the second and third toggles fire, so `laneState` is still `collapsed` each
  // time — only the in-flight Set (see `laneInFlight`'s doc comment in
  // panel-in-page.ts) stops the second and third from sending their own
  // agent-run.
  it("guards a double invoke on rapid toggling: three quick toggles send exactly one agent-run", async () => {
    const sent: string[] = [];
    let resolveAgentRun: (value: unknown) => void = () => {};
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
        // Held open deliberately: nothing has persisted `{kind:"running"}` yet
        // when the second and third toggles below fire.
        return new Promise((resolve) => {
          resolveAgentRun = resolve;
        });
      }
      throw new Error(`unscripted message kind ${String(kind)}`);
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }

    const summary = body.querySelector('details[data-lane="impact"] summary') as HTMLElement;
    // Each click awaits a flush before the next: a real <details> queues its
    // "toggle" event as its own task (jsdom included) rather than firing it
    // synchronously, so three back-to-back clicks with no yield between them
    // would coalesce into a single net "open" toggle — a false pass that
    // would never exercise this guard at all. Awaiting between clicks is what
    // makes each one its own genuine open/close/open transition, matching a
    // real user's three separate clicks — while `resolveAgentRun` is what
    // keeps the first request from ever settling, which is the actual race:
    // `laneState` is still `collapsed` at every one of these three toggles.
    summary.click(); // expand — sends the only agent-run
    await flush();
    summary.click(); // collapse — the request is still in flight
    await flush();
    summary.click(); // expand again — must be ignored, not sent
    await flush();

    expect(sent).toHaveLength(1);

    // Let the held request settle so it doesn't leak into a later test.
    resolveAgentRun({ kind: "agent-state", lane: "impact", state: { kind: "done", brief: "b" } });
    await flush();
  });

  // The send itself failing (the worker is gone) is a lane failure the user can
  // act on — `unreachable`, with a Re-run — and it must release the in-flight
  // latch, or that Re-run would be a dead control.
  it("an agent-run the worker cannot deliver fails the lane as unreachable, and Re-run works", async () => {
    const sent: string[] = [];
    const panel = await mountResolvedPanel(sent);
    harness.sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));

    (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
    await flush();

    const lane = panel.querySelector('details[data-lane="impact"]');
    expect(lane?.textContent).toContain("Couldn't connect to Nimbus.");
    const rerun = Array.from(lane?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent === "Re-run",
    );
    expect(rerun).toBeDefined();

    (rerun as HTMLButtonElement).click();
    await flush();
    // The rejected send was never recorded; this is the Re-run's own agent-run.
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);
    const after = panel.querySelector('details[data-lane="impact"]')?.textContent;
    expect(after).not.toContain("Couldn't connect to Nimbus.");
    expect(after).toContain("ok");
  });

  // The other half of the panel's two documented dead-control bugs (see the
  // rate-limited "Try again" button and the related panel's single unreachable
  // entry point): `renderLaneBody`'s onRerun is OPTIONAL so it stays testable
  // without one, but every lane THIS panel renders must supply a real handler —
  // never render one that quietly does nothing when clicked.
  it("wires every rendered lane's Re-run button so it isn't a dead control", async () => {
    const sent: string[] = [];
    const panel = await mountResolvedPanel(sent, {
      impact: { kind: "failed", reason: "unreachable" },
      expert: { kind: "failed", reason: "unreachable" },
    });

    for (const lane of ["impact", "expert"] as const) {
      (panel.querySelector(`details[data-lane="${lane}"] summary`) as HTMLElement).click();
      await flush();
    }
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(2);

    const rerunButtons = Array.from(panel.querySelectorAll("button")).filter(
      (b) => b.textContent === "Re-run",
    );
    expect(rerunButtons).toHaveLength(2);
    for (const button of rerunButtons) {
      (button as HTMLButtonElement).click();
    }
    await flush();

    // A lane rendered WITHOUT a real onRerun handler would leave this at 2 —
    // the click would be a dead control.
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(4);
  });

  // CRITICAL 1 (review round 1): `sendAgentRun` and `pollLane` both resume
  // after an `await` — a real round trip to the worker — with no liveness
  // check, so a response landing after the panel was already torn down would
  // start a BRAND NEW poll timer that `stopAgentPolls` has already run past
  // and can never clear. The whole invoke round trip is the window: expand a
  // lane, close the panel before the invoke answers, then let it answer.
  it("stops polling once the panel is closed — a response landing after teardown starts nothing new", async () => {
    const sent: string[] = [];
    let resolveAgentRun: (value: unknown) => void = () => {};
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
        // Held open deliberately: this resolves only AFTER the panel below
        // is torn down, reproducing the exact window CRITICAL 1 describes.
        return new Promise((resolve) => {
          resolveAgentRun = resolve;
        });
      }
      if (kind === "agent-state") {
        sent.push(kind);
        // Still running, every time — if teardown failed to stop the loop,
        // this keeps a bad poll alive forever instead of settling it away.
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
    await flush();
    expect(sent).toEqual(["agent-run"]);

    // Close the panel BEFORE the invoke answers — Escape, same as a real user.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(host()).toBeNull();

    // Switch to fake timers BEFORE the held response resolves: a buggy
    // `sendAgentRun` would call `scheduleLanePoll` — a `setTimeout` — as part
    // of resolving it. Enabling fake timers only AFTER that point would leave
    // any such timer running on the REAL clock, unreachable by
    // `advanceTimers` below and invisible to this test regardless of whether
    // the bug is present — exactly the false-pass this test exists to avoid.
    vi.useFakeTimers();

    // The invoke answers `running` only NOW, after teardown.
    resolveAgentRun({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "running", runId: "r1" },
    });
    // Not `flush()`: `setTimeout` is fake now, so a real-timer flush would
    // hang. `advanceTimers(0)` drains the same pending microtask chain.
    await advanceTimers(0);

    // A live bug here starts a poll loop on a panel that no longer exists.
    // Advance well past several ticks and assert NOTHING further was sent.
    await advanceTimers(10_000);
    expect(sent).toEqual(["agent-run"]);
  });
});
