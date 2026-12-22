// @vitest-environment jsdom
// Intents from the palette and the menus: when they are parked, applied or re-read for.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_STATE_HOOK } from "../../../src/shared/panel-host.ts";
import {
  applyIntent,
  callHook,
  flush,
  headerText,
  loadPanel,
  shadow,
  usePanelHooks,
} from "./harness.ts";
import {
  AMBIGUOUS,
  DONE,
  FOUND,
  focused,
  focusedLane,
  heldResolve,
  ofKind,
  PR,
  recogniseByUrl,
  script,
  settled,
} from "./intent-fixtures.ts";

usePanelHooks();

describe("panel intents", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/acme/web/pull/482");
  });

  it("a lane intent on a fresh mount waits for the resolve, then runs exactly once", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(0);

    held.release();
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(1);
    expect(ofKind(sent, "agent-run")[0]).toMatchObject({ lane: "impact" });
  });

  it("two lane intents before the resolve: only the second runs", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    applyIntent({ kind: "lane", lane: "why" });
    held.release();
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    await flush();
    expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["why"]);
  });

  it("a lane the roster does not offer runs nothing and focuses the header", async () => {
    const sent = script({ resolve: () => ({ ...FOUND, offeredLanes: ["why"] }) });
    const root = await settled();
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(0);
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(focused()).toBe("nimbus-related__heading");
  });

  it("a lane intent for a failed lane asks again, once", async () => {
    const sent = script({
      agentRun: (m) =>
        ofKind(sent, "agent-run").length === 1
          ? {
              kind: "agent-state",
              lane: m["lane"],
              state: { kind: "failed", reason: "server_error" },
            }
          : DONE(m["lane"]),
    });
    const root = await settled();
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(1);
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(2);
    expect(root.textContent).toContain("Answer for impact");
  });

  it("a lane intent for a lane already done sends no agent-run, and expands it", async () => {
    const sent = script();
    const root = await settled();
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    const lane = (): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>('details[data-lane="impact"]');
    // The user collapses it; the palette's intent re-expands without re-asking.
    lane()?.querySelector("summary")?.click();
    await flush();
    expect(lane()?.open).toBe(false);
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(1);
    expect(lane()?.open).toBe(true);
  });

  it("a stale pin re-reads first, then runs the define on the NEW page with the new term", async () => {
    const sent = script();
    await settled();
    window.history.pushState({}, "", "/acme/web/pull/517");
    applyIntent({ kind: "selection", text: "widget", intent: "define" });
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    await flush();
    expect(String(ofKind(sent, "resolve").at(-1)?.["pageUrl"])).toMatch(/\/pull\/517$/);
    const run = ofKind(sent, "agent-run")[0];
    expect(run).toMatchObject({ lane: "glossary", term: "widget" });
    expect(String(run?.["pageUrl"])).toMatch(/\/pull\/517$/);
    // The term survived the re-read: the lane is there and answered.
    expect(shadow()?.textContent).toContain("Answer for glossary");
  });

  it("a fragment-only change is the same page: the intent applies with no new resolve", async () => {
    const sent = script();
    const root = await settled();
    applyIntent({ kind: "selection", text: "alpha", intent: "define" });
    await flush();
    window.history.pushState({}, "", "/acme/web/pull/482#issuecomment-1");
    applyIntent({ kind: "lane", lane: "why" });
    await flush();
    expect(ofKind(sent, "resolve")).toHaveLength(1);
    expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["glossary", "why"]);
    // Nothing was reset: the term's lane and its answer are still there.
    expect(root.querySelector('details[data-lane="glossary"]')).not.toBeNull();
    expect(root.textContent).toContain("Answer for glossary");
  });

  describe("a stale pin compares items, not URLs", () => {
    const lane = (root: ShadowRoot, id: string): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>(`details[data-lane="${id}"]`);

    it("a same-item sub-tab move applies a menu Define directly: no re-read, the open lane kept", async () => {
      const sent = script();
      const root = await settled();
      applyIntent({ kind: "lane", lane: "why" });
      await flush();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "selection", text: "widget", intent: "define" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(2));
      await flush();
      expect(ofKind(sent, "resolve")).toHaveLength(1);
      expect(String(ofKind(sent, "recognise").at(-1)?.["pageUrl"])).toMatch(/\/pull\/482\/files$/);
      expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["why", "glossary"]);
      // Answered about the pinned page, which is the same item.
      expect(String(ofKind(sent, "agent-run")[1]?.["pageUrl"])).toMatch(/\/pull\/482$/);
      expect(lane(root, "why")?.open).toBe(true);
      expect(root.textContent).toContain("Answer for why");
      expect(root.textContent).toContain("Answer for glossary");
    });

    it("a same-item sub-tab move applies a palette lane intent directly: lanes and term kept", async () => {
      const sent = script();
      const root = await settled();
      applyIntent({ kind: "selection", text: "alpha", intent: "define" });
      await flush();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(2));
      await flush();
      expect(ofKind(sent, "resolve")).toHaveLength(1);
      expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["glossary", "why"]);
      expect(lane(root, "glossary")?.querySelector("summary")?.textContent).toContain("alpha");
      expect(root.textContent).toContain("Answer for glossary");
    });

    it("a same-item move keeps the candidate the user picked", async () => {
      const sent = script({
        resolve: () => AMBIGUOUS,
        recognise: () => ({ kind: "recognition", ok: true, recognition: AMBIGUOUS.recognition }),
      });
      const root = await settled();
      root.querySelector<HTMLButtonElement>("button.nimbus-related__candidate")?.click();
      await flush();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "related" });
      await vi.waitFor(() => expect(ofKind(sent, "recognise").length).toBeGreaterThan(0));
      await flush();
      expect(ofKind(sent, "resolve")).toHaveLength(1);
      expect((callHook(PANEL_STATE_HOOK) as { chosenId: unknown }).chosenId).toBe("a");
      expect(focusedLane()).toBe("related");
    });

    it("a different item at a new path re-reads, then runs against the new page", async () => {
      const sent = script({
        recognise: () => ({
          kind: "recognition",
          ok: true,
          recognition: { ...PR, ref: "acme/web #517" },
        }),
      });
      await settled();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
      expect(ofKind(sent, "resolve")).toHaveLength(2);
      expect(String(ofKind(sent, "agent-run")[0]?.["pageUrl"])).toMatch(/\/pull\/482\/files$/);
    });

    it.each([
      [
        "answers ok:false",
        () => ({ kind: "recognition", ok: false, reason: "server_error" }) as unknown,
      ],
      [
        "rejects",
        (): unknown => {
          throw new Error("worker gone");
        },
      ],
    ])("a recognise that %s re-reads", async (_label, recognise) => {
      const sent = script({ recognise });
      await settled();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
      expect(ofKind(sent, "resolve")).toHaveLength(2);
      expect(String(ofKind(sent, "resolve")[1]?.["pageUrl"])).toMatch(/\/pull\/482\/files$/);
    });

    it("a newer intent while the recognise is out wins: only it runs", async () => {
      const releases: Array<() => void> = [];
      const sent = script({
        recognise: (m) =>
          new Promise((r) => {
            releases.push(() => r(recogniseByUrl(m)));
          }),
      });
      await settled();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "lane", lane: "impact" });
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(releases.length).toBeGreaterThanOrEqual(2));
      for (const release of releases) {
        release();
      }
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
      await flush();
      expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["why"]);
      expect(ofKind(sent, "resolve")).toHaveLength(1);
    });
  });

  it("a parked intent is released when the resolve send fails: the header takes focus and nothing runs", async () => {
    const sent = script({
      resolve: () => {
        throw new Error("worker gone");
      },
    });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    await vi.waitFor(() => expect(headerText()).toContain("Couldn't connect to Nimbus."));
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(0);
    expect(focused()).toBe("nimbus-related__heading");
  });

  it("a parked lane intent, then a Define before the resolve: only the glossary runs", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    applyIntent({ kind: "selection", text: "widget", intent: "define" });
    held.release();
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    await flush();
    expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["glossary"]);
  });

  it("with the URL changed after mount, a lane intent re-resolves and runs against the new page", async () => {
    const sent = script();
    await settled();
    expect(ofKind(sent, "resolve")).toHaveLength(1);
    window.history.pushState({}, "", "/acme/web/pull/517");
    applyIntent({ kind: "lane", lane: "why" });
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    expect(ofKind(sent, "resolve")).toHaveLength(2);
    expect(String(ofKind(sent, "resolve")[1]?.["pageUrl"])).toMatch(/\/pull\/517$/);
    expect(String(ofKind(sent, "agent-run")[0]?.["pageUrl"])).toMatch(/\/pull\/517$/);
  });

  // The race since C2.5: mount's own selection-less related request could land
  // after the menu's, and overwrite it.
  it("a related selection into a fresh mount: the last related request carries the selection", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "selection", text: "blast radius", intent: "related" });
    held.release();
    await vi.waitFor(() => expect(ofKind(sent, "related").length).toBeGreaterThanOrEqual(2));
    await flush();
    expect(ofKind(sent, "related").at(-1)?.["selection"]).toBe("blast radius");
    expect(ofKind(sent, "agent-run")).toHaveLength(0);
  });

  it("a re-read drops the related selection along with the rest of the old page", async () => {
    const sent = script();
    await settled();
    applyIntent({ kind: "selection", text: "blast radius", intent: "related" });
    await flush();
    window.history.pushState({}, "", "/acme/web/pull/517");
    applyIntent({ kind: "related" });
    await vi.waitFor(() => expect(ofKind(sent, "resolve")).toHaveLength(2));
    await flush();
    expect(ofKind(sent, "related").at(-1)?.["selection"]).not.toBe("blast radius");
  });
});
