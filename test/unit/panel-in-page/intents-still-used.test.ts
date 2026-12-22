// @vitest-environment jsdom
// The "is this resource still used?" intent.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyIntent, flush, headerText, loadPanel, shadow, usePanelHooks } from "./harness.ts";
import {
  FOUND,
  focusedLane,
  heldResolve,
  type Msg,
  ofKind,
  PR,
  script,
  settled,
} from "./intent-fixtures.ts";

usePanelHooks();

describe("panel intents", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/acme/web/pull/482");
  });

  describe("Is this resource still used?", () => {
    const REF = "arn:aws:s3:::legacy";
    const CANT = "Nimbus can't answer “still used?” here";
    const OFFERING = (lanes: readonly string[]) => ({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
      offeredLanes: lanes,
    });
    const janitor = (root: ShadowRoot | null): HTMLDetailsElement | null =>
      root?.querySelector<HTMLDetailsElement>('details[data-lane="janitor"]') ?? null;
    const stillUsed = (text: string) => ({ kind: "selection", text, intent: "still-used" });
    const runs = (sent: Msg[]) => ofKind(sent, "agent-run");
    /** A typed janitor answer naming one teammate — the janitor's prose is never shown. */
    const toldBy = (who: string) => ({
      kind: "done",
      brief: "",
      findings: {
        kind: "janitor",
        query: { idleDays: 30 },
        idle: false,
        proposalSuppressed: false,
        peersClear: 0,
        peersTouched: [{ who, lastSeenDaysAgo: 2 }],
      },
    });

    beforeEach(() => {
      window.history.pushState({}, "", "/console/s3");
    });

    it("waits for the header, then asks once with the ref", async () => {
      const held = heldResolve(OFFERING(["glossary", "janitor"]));
      const sent = script({ resolve: held.resolve });
      await loadPanel();
      applyIntent(stillUsed(REF));
      await flush();
      expect(runs(sent)).toHaveLength(0);
      held.release();
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      await flush();
      expect(runs(sent)).toHaveLength(1);
      expect(runs(sent)[0]).toMatchObject({ lane: "janitor", resourceRef: REF });
      expect(runs(sent)[0]).not.toHaveProperty("term");
      expect(janitor(shadow())?.open).toBe(true);
      expect(janitor(shadow())?.querySelector("summary")?.textContent).toContain(
        `Is “${REF}” still used?`,
      );
      expect(focusedLane()).toBe("janitor");
    });

    // A fresh mount snapshots the live selection as a term; asking "still used?"
    // about that same selection must not leave a Definition lane beside it.
    it("shows no glossary lane for the same live selection", async () => {
      const sel = vi.spyOn(window, "getSelection").mockReturnValue({
        toString: () => REF,
      } as unknown as Selection);
      script({ resolve: () => OFFERING(["glossary", "janitor"]) });
      await loadPanel();
      sel.mockRestore();
      applyIntent(stillUsed(REF));
      await vi.waitFor(() => expect(janitor(shadow())).not.toBeNull());
      expect(shadow()?.querySelector('[data-lane="glossary"]')).toBeNull();
    });

    it("says it can't answer when the roster does not offer it, and sends nothing", async () => {
      const sent = script({ resolve: () => OFFERING(["glossary"]) });
      const root = await settled();
      applyIntent(stillUsed(REF));
      await flush();
      expect(runs(sent)).toHaveLength(0);
      expect(janitor(root)).toBeNull();
      expect(shadow()?.textContent).toContain(CANT);
      // Focus lands on the line itself, so a screen reader reads it out.
      expect(shadow()?.activeElement?.classList.contains("nimbus-panel__notice")).toBe(true);
    });

    // Another lane's poll repaints the panel while the notice holds focus: the
    // repaint replaces the notice, and focus must follow it, not fall out of the panel.
    it("keeps focus on the notice across another lane's repaint", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const sent = script({
          resolve: () => OFFERING(["glossary"]),
          agentRun: () => ({
            kind: "agent-state",
            lane: "glossary",
            state: { kind: "running", runId: "rg" },
          }),
          agentState: () => ({
            kind: "agent-state",
            lane: "glossary",
            state: { kind: "running", runId: "rg" },
          }),
        });
        await settled();
        applyIntent({ kind: "selection", text: "canary", intent: "define" });
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
        applyIntent(stillUsed(REF));
        await flush();
        expect(shadow()?.activeElement?.classList.contains("nimbus-panel__notice")).toBe(true);
        const polls = ofKind(sent, "agent-state").length;
        await vi.advanceTimersByTimeAsync(3_000);
        expect(ofKind(sent, "agent-state").length).toBeGreaterThan(polls);
        expect(shadow()?.activeElement?.classList.contains("nimbus-panel__notice")).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    // The gateway's prose is CLI copy ("Consider cleanup."); with no typed answer
    // the lane says where to read one instead.
    it("never shows the gateway's cleanup prose when the typed answer is missing", async () => {
      const sent = script({
        resolve: () => OFFERING(["janitor"]),
        agentRun: () => ({
          kind: "agent-state",
          lane: "janitor",
          state: { kind: "done", brief: "Idle ≥ 30d across 1 peer(s). Consider cleanup." },
        }),
      });
      await settled();
      applyIntent(stillUsed(REF));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      await flush();
      expect(janitor(shadow())?.textContent).not.toContain("Consider cleanup");
      expect(janitor(shadow())?.textContent).toContain("can't show");
    });

    // A snapshot term on a fresh mount, and the still-used gesture arriving while
    // the header still loads: no Definition lane may flash up meanwhile.
    it("shows no glossary lane while the header loads either", async () => {
      const sel = vi.spyOn(window, "getSelection").mockReturnValue({
        toString: () => REF,
      } as unknown as Selection);
      const held = heldResolve(OFFERING(["glossary", "janitor"]));
      script({ resolve: held.resolve });
      await loadPanel();
      sel.mockRestore();
      applyIntent(stillUsed(REF));
      await flush();
      expect(shadow()?.querySelector('[data-lane="glossary"]')).toBeNull();
      held.release();
      await vi.waitFor(() => expect(janitor(shadow())).not.toBeNull());
      expect(shadow()?.querySelector('[data-lane="glossary"]')).toBeNull();
    });

    // A poll for ref A is already out when the user asks about B: A's late poll
    // answer must not land on B's lane.
    it("drops a poll answer for a ref that moved on while it was in flight", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let releasePoll: (v: unknown) => void = () => undefined;
        const sent = script({
          resolve: () => OFFERING(["janitor"]),
          agentRun: (m) => ({
            kind: "agent-state",
            lane: "janitor",
            state: { kind: "running", runId: `run-${String(m["resourceRef"])}` },
          }),
          agentState: (m) =>
            m["resourceRef"] === "i-0aaa111"
              ? new Promise((r) => {
                  releasePoll = r;
                })
              : {
                  kind: "agent-state",
                  lane: "janitor",
                  state: { kind: "running", runId: "run-B" },
                },
        });
        await settled();
        applyIntent(stillUsed("i-0aaa111"));
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
        await vi.waitFor(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
          expect(ofKind(sent, "agent-state").some((m) => m["resourceRef"] === "i-0aaa111")).toBe(
            true,
          );
        });
        applyIntent(stillUsed("i-0bbb222"));
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(2));
        releasePoll({ kind: "agent-state", lane: "janitor", state: toldBy("LATE A") });
        await flush();
        await flush();
        const lane = janitor(shadow());
        expect(lane?.querySelector("summary")?.textContent).toContain("i-0bbb222");
        expect(lane?.textContent).not.toContain("LATE A");
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ["the roster could not be read", () => ({ ...OFFERING([]), offeredLanes: undefined })],
      [
        "the browser is not paired",
        () => ({ kind: "resolve", ok: false, recognition: PR, reason: "not_paired" }),
      ],
    ])("says so too when %s", async (_label, answer) => {
      const sent = script({ resolve: answer });
      await settled();
      applyIntent(stillUsed(REF));
      await flush();
      expect(runs(sent)).toHaveLength(0);
      expect(shadow()?.textContent).toContain(CANT);
    });

    it("renders the refusal for something that isn't an id, and sends nothing", async () => {
      const sent = script({ resolve: () => OFFERING(["janitor"]) });
      await settled();
      applyIntent(stillUsed("my bucket"));
      await vi.waitFor(() => expect(janitor(shadow())).not.toBeNull());
      expect(runs(sent)).toHaveLength(0);
      expect(janitor(shadow())?.textContent).toContain("That isn't a resource id");
    });

    it("re-asking the same answered ref expands it without a second run", async () => {
      const sent = script({ resolve: () => OFFERING(["janitor"]) });
      await settled();
      applyIntent(stillUsed(REF));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      await flush();
      applyIntent(stillUsed(REF));
      await flush();
      expect(runs(sent)).toHaveLength(1);
    });

    // The run for ref A is still out when the user asks about ref B: A's answer
    // must never paint under B's title, and B gets its own run.
    it("a second ref supersedes one still in flight", async () => {
      let releaseA: (v: unknown) => void = () => undefined;
      const sent = script({
        resolve: () => OFFERING(["janitor"]),
        agentRun: (m) =>
          m["resourceRef"] === "i-0aaa111"
            ? new Promise((r) => {
                releaseA = r;
              })
            : {
                kind: "agent-state",
                lane: "janitor",
                state: toldBy("Answer for B"),
              },
      });
      await settled();
      applyIntent(stillUsed("i-0aaa111"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      applyIntent(stillUsed("i-0bbb222"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(2));
      await flush();
      releaseA({
        kind: "agent-state",
        lane: "janitor",
        state: toldBy("Answer for A"),
      });
      await flush();
      await flush();
      const lane = janitor(shadow());
      expect(lane?.querySelector("summary")?.textContent).toContain("i-0bbb222");
      expect(lane?.textContent).toContain("Answer for B");
      expect(lane?.textContent).not.toContain("Answer for A");
      expect(runs(sent).map((m) => m["resourceRef"])).toEqual(["i-0aaa111", "i-0bbb222"]);
    });

    // A running, polling ref A, then an invalid selection B: no poll may go out
    // without a ref (the worker would answer no_resource), and A's loop stops.
    it("a refused ref stops the previous ref's polling", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const sent = script({
          resolve: () => OFFERING(["janitor"]),
          agentRun: () => ({
            kind: "agent-state",
            lane: "janitor",
            state: { kind: "running", runId: "rA" },
          }),
        });
        await settled();
        applyIntent(stillUsed("i-0aaa111"));
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
        await flush();
        applyIntent(stillUsed("my bucket"));
        await flush();
        const before = ofKind(sent, "agent-state").length;
        await vi.advanceTimersByTimeAsync(10_000);
        const polls = ofKind(sent, "agent-state")
          .slice(before)
          .filter((m) => m["lane"] === "janitor");
        expect(polls).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    // A definition the user ASKED for is not a mount snapshot: still-used must not
    // wipe it, and must never leave its poll asking with no term.
    it("keeps a definition the user asked for, and its poll keeps its term", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const sent = script({
          resolve: () => OFFERING(["glossary", "janitor"]),
          agentRun: (m) => ({
            kind: "agent-state",
            lane: m["lane"],
            state: { kind: "running", runId: `r-${String(m["lane"])}` },
          }),
        });
        await settled();
        applyIntent({ kind: "selection", text: "canary", intent: "define" });
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
        applyIntent(stillUsed(REF));
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(2));
        await vi.advanceTimersByTimeAsync(5_000);
        const glossaryPolls = ofKind(sent, "agent-state").filter((m) => m["lane"] === "glossary");
        expect(glossaryPolls.length).toBeGreaterThan(0);
        expect(glossaryPolls.every((m) => m["term"] === "canary")).toBe(true);
        expect(shadow()?.querySelector('[data-lane="glossary"]')).not.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    // Superseded while the header loads: the withdrawn ask must not surface later.
    it("a still-used superseded before the header lands leaves no janitor lane", async () => {
      const held = heldResolve(OFFERING(["glossary", "janitor"]));
      const sent = script({ resolve: held.resolve });
      await loadPanel();
      applyIntent(stillUsed(REF));
      applyIntent({ kind: "selection", text: "canary", intent: "related" });
      held.release();
      await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
      await flush();
      expect(janitor(shadow())).toBeNull();
      expect(runs(sent).filter((m) => m["lane"] === "janitor")).toHaveLength(0);
    });

    // A → B → A: the first A's late answer must not land on the second A's lane —
    // a sequence, not a ref comparison, is what guarantees that.
    it("asking A, then B, then A again ignores the first A's late answer", async () => {
      const releases: Array<(v: unknown) => void> = [];
      const sent = script({
        resolve: () => OFFERING(["janitor"]),
        agentRun: () =>
          new Promise((r) => {
            releases.push(r);
          }),
      });
      await settled();
      applyIntent(stillUsed("i-0aaa111"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      applyIntent(stillUsed("i-0bbb222"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(2));
      applyIntent(stillUsed("i-0aaa111"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(3));
      releases[0]?.({
        kind: "agent-state",
        lane: "janitor",
        state: toldBy("FIRST A"),
      });
      await flush();
      await flush();
      expect(janitor(shadow())?.textContent).not.toContain("FIRST A");
      releases[2]?.({
        kind: "agent-state",
        lane: "janitor",
        state: toldBy("SECOND A"),
      });
      await flush();
      await flush();
      expect(janitor(shadow())?.textContent).toContain("SECOND A");
    });

    it("a single-page-app navigation clears it", async () => {
      window.history.pushState({}, "", "/acme/web/pull/482");
      const sent = script({ resolve: () => ({ ...FOUND, offeredLanes: ["why", "janitor"] }) });
      await settled();
      applyIntent(stillUsed(REF));
      await vi.waitFor(() => expect(janitor(shadow())).not.toBeNull());
      window.history.pushState({}, "", "/acme/web/pull/517");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "resolve")).toHaveLength(2));
      await flush();
      expect(janitor(shadow())).toBeNull();
    });
  });
});
