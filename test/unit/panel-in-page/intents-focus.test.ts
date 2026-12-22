// @vitest-environment jsdom
// A summoned lane, where focus lands, and the state hook the worker reads.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_STATE_HOOK } from "../../../src/shared/panel-host.ts";
import { applyIntent, callHook, flush, loadPanel, shadow, usePanelHooks } from "./harness.ts";
import {
  AMBIGUOUS,
  FOUND,
  focused,
  focusedLane,
  heldResolve,
  ofKind,
  script,
  settled,
  UNRECOGNISED,
} from "./intent-fixtures.ts";

usePanelHooks();

describe("panel intents", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/acme/web/pull/482");
  });

  describe("a summoned lane", () => {
    const UNRECOGNISED_OFFERING = (lanes: readonly string[]) => ({
      ...UNRECOGNISED,
      outcome: { kind: "not-indexed", fetchable: false },
      offeredLanes: lanes,
    });
    const huddle = (root: ShadowRoot): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>('details[data-lane="huddle"]');

    it("is not rendered until summoned", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      script({ resolve: () => UNRECOGNISED_OFFERING(["glossary", "huddle"]) });
      const root = await settled();
      expect(huddle(root)).toBeNull();
    });

    it("on a page no recogniser knows: summoning expands it and asks once", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      const sent = script({ resolve: () => UNRECOGNISED_OFFERING(["glossary", "huddle"]) });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "huddle" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
      expect(ofKind(sent, "agent-run")[0]).toMatchObject({ lane: "huddle" });
      expect(ofKind(sent, "agent-run")[0]).not.toHaveProperty("itemId");
      expect(huddle(root)?.open).toBe(true);
      expect(huddle(root)?.querySelector("summary")?.textContent).toContain(
        "What has my team been doing?",
      );
      expect(focusedLane()).toBe("huddle");
    });

    it("a gateway that does not offer it: summoning runs nothing", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      const sent = script({ resolve: () => UNRECOGNISED_OFFERING(["glossary"]) });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "huddle" });
      await flush();
      expect(ofKind(sent, "agent-run")).toHaveLength(0);
      expect(huddle(root)).toBeNull();
    });

    // The guard on the other side of the same rule: a PAGE lane is never summoned.
    it("a page lane intent on an unrecognised page expands nothing", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      const sent = script({ resolve: () => UNRECOGNISED_OFFERING(["impact", "huddle"]) });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "impact" });
      await flush();
      expect(ofKind(sent, "agent-run")).toHaveLength(0);
      expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    });

    it("a single-page-app navigation clears it, like a term", async () => {
      const sent = script({
        resolve: () => ({ ...FOUND, offeredLanes: ["why", "huddle"] }),
      });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "huddle" });
      await vi.waitFor(() => expect(huddle(root)).not.toBeNull());
      window.history.pushState({}, "", "/acme/web/pull/517");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "resolve")).toHaveLength(2));
      await flush();
      expect(huddle(shadow() as ShadowRoot)).toBeNull();
    });

    it("closing the panel forgets it", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      script({ resolve: () => UNRECOGNISED_OFFERING(["huddle"]) });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "huddle" });
      await vi.waitFor(() => expect(huddle(root)).not.toBeNull());
      callHook("__nimbusClose");
      await flush();
      const reopened = await settled();
      expect(huddle(reopened)).toBeNull();
    });
  });

  it("teardown with a parked intent, then the resolve settling, sends nothing", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    callHook("__nimbusClose");
    held.release();
    await flush();
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(0);
  });

  it("a selection/define into an open panel runs glossary with the new term, expanded", async () => {
    const sent = script();
    const root = await settled();
    applyIntent({ kind: "selection", text: "alpha", intent: "define" });
    await flush();
    const glossary = (): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>('details[data-lane="glossary"]');
    glossary()?.querySelector("summary")?.click();
    await flush();
    expect(glossary()?.open).toBe(false);
    applyIntent({ kind: "selection", text: "beta", intent: "define" });
    await flush();
    expect(ofKind(sent, "agent-run").map((m) => m["term"])).toEqual(["alpha", "beta"]);
    expect(glossary()?.open).toBe(true);
    expect(glossary()?.querySelector("summary")?.textContent).toContain("beta");
  });

  describe("focus", () => {
    it("a lane intent focuses that lane's summary, and keeps it through the answer's repaint", async () => {
      script();
      await settled();
      applyIntent({ kind: "lane", lane: "impact" });
      await flush();
      expect(shadow()?.textContent).toContain("Answer for impact");
      expect(focused()).toBe("nimbus-related__lane-title");
      expect(focusedLane()).toBe("impact");
    });

    it("a define focuses the glossary lane's summary", async () => {
      script();
      await settled();
      applyIntent({ kind: "selection", text: "widget", intent: "define" });
      await flush();
      expect(focused()).toBe("nimbus-related__lane-title");
      expect(focusedLane()).toBe("glossary");
    });

    it("related focuses Related's summary", async () => {
      script();
      await settled();
      applyIntent({ kind: "related" });
      expect(focused()).toBe("nimbus-related__lane-title");
      expect(focusedLane()).toBe("related");
    });

    it("candidates focuses the first candidate button", async () => {
      script({ resolve: () => AMBIGUOUS });
      await settled();
      applyIntent({ kind: "candidates" });
      expect(focused()).toBe("nimbus-related__candidate");
      expect(shadow()?.activeElement?.textContent).toContain("One");
    });

    it("candidates with no list falls back to the header", async () => {
      script();
      await settled();
      applyIntent({ kind: "candidates" });
      expect(focused()).toBe("nimbus-related__heading");
    });

    it("deploy focuses the section heading and scrolls it into view", async () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      script();
      const root = await settled();
      await vi.waitFor(() => expect(root.querySelector(".nimbus-deploy__title")).not.toBeNull());
      applyIntent({ kind: "deploy" });
      expect(focused()).toBe("nimbus-deploy__title");
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.contexts[0]).toBe(root.querySelector(".nimbus-deploy__title"));
    });

    // Parked on a fresh mount: released after the header's paint, and the
    // related answer's repaint that follows must not throw focus away.
    it("a parked candidates intent keeps focus on its button through the related repaint", async () => {
      const held = heldResolve(AMBIGUOUS);
      const sent = script({ resolve: held.resolve });
      await loadPanel();
      applyIntent({ kind: "candidates" });
      held.release();
      await vi.waitFor(() => expect(ofKind(sent, "related")).toHaveLength(1));
      await flush();
      expect(focused()).toBe("nimbus-related__candidate");
      expect(shadow()?.activeElement?.textContent).toContain("One");
    });

    it("a parked deploy intent keeps focus on the section heading through the related repaint", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      const held = heldResolve();
      const sent = script({ resolve: held.resolve });
      await loadPanel();
      applyIntent({ kind: "deploy" });
      held.release();
      await vi.waitFor(() => expect(ofKind(sent, "related")).toHaveLength(1));
      await flush();
      expect(focused()).toBe("nimbus-deploy__title");
    });

    it("deploy on a surface without the section falls back to the header", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      script({ resolve: () => UNRECOGNISED });
      await settled();
      applyIntent({ kind: "deploy" });
      expect(focused()).toBe("nimbus-related__heading");
    });
  });

  describe("the state hook", () => {
    it("reports the pinned URL and recognition, and the candidate the user picked", async () => {
      script({ resolve: () => AMBIGUOUS });
      const root = await settled();
      expect(callHook(PANEL_STATE_HOOK)).toEqual({
        pinnedUrl: window.location.href,
        pinnedRecognition: AMBIGUOUS.recognition,
        chosenId: null,
      });
      root.querySelector<HTMLButtonElement>("button.nimbus-related__candidate")?.click();
      await flush();
      expect(callHook(PANEL_STATE_HOOK)).toEqual({
        pinnedUrl: window.location.href,
        pinnedRecognition: AMBIGUOUS.recognition,
        chosenId: "a",
      });
    });

    it("reports a null recognition before the resolve lands", async () => {
      const held = heldResolve();
      script({ resolve: held.resolve });
      await loadPanel();
      expect(
        (callHook(PANEL_STATE_HOOK) as { pinnedRecognition: unknown }).pinnedRecognition,
      ).toBeNull();
      held.release();
    });
  });
});
