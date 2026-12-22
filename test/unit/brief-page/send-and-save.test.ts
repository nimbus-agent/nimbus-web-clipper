// @vitest-environment jsdom
// Sending a brief, the states pushed back, saving it and booting into a run.
import { describe, expect, test, vi } from "vitest";
import {
  $,
  click,
  compose,
  harness,
  installBriefPageHooks,
  loadPage,
  REPORT,
  tick,
} from "./brief-page-harness.ts";

installBriefPageHooks();

describe("send", () => {
  test("sends the picked question and tab picks, and renders what comes back", async () => {
    await loadPage();
    await compose();
    harness.sendMessage.mockResolvedValueOnce({
      kind: "feeding",
      id: "b1",
      received: 0,
      expected: 2,
    });

    click("run");

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "brief-start",
        question: "Where do these contradict each other?",
        picks: [
          { kind: "tab", id: 1 },
          { kind: "tab", id: 2 },
        ],
        useIndex: false,
      }),
    );
    await vi.waitFor(() => expect($("state").textContent).not.toBe(""));
  });

  // The ticked path had no unit coverage at all: every assertion was on
  // `useIndex: false`, so deleting the `target.id === "use-index"` early return
  // in brief.ts let the box fall through to the generic pick branch — `selected`
  // gains the checkbox's default value "on", the source count is wrong, and
  // `useIndex` stays false forever — with the whole unit suite still green.
  test("ticking the index box sends useIndex, and does NOT enrol it as a source", async () => {
    await loadPage();
    await compose();
    const box = document.querySelector<HTMLInputElement>("#use-index");
    expect(box).not.toBeNull();
    if (box !== null) {
      tick(box, true);
    }

    // The index is not a source: it is the gateway's own corpus, not something
    // this client declares and feeds, so the cap counter must not move.
    await vi.waitFor(() =>
      expect(document.querySelector(".brief__count")?.textContent).toContain("2 of 20"),
    );

    harness.sendMessage.mockResolvedValueOnce({
      kind: "feeding",
      id: "b1",
      received: 0,
      expected: 2,
    });

    click("run");

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "brief-start",
        question: "Where do these contradict each other?",
        // Exactly the two tabs — no third pick built from the checkbox's own
        // value, which is what a fall-through to the generic branch produces.
        picks: [
          { kind: "tab", id: 1 },
          { kind: "tab", id: 2 },
        ],
        useIndex: true,
      }),
    );
  });

  test("an answer without a kind is not rendered as state", async () => {
    await loadPage();
    await compose();
    harness.sendMessage.mockResolvedValueOnce({ nope: true });

    click("run");

    await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(2));
    expect($("state").textContent).toBe("");
  });

  test("a rejected send leaves the page intact rather than throwing", async () => {
    await loadPage();
    await compose();
    harness.sendMessage.mockRejectedValueOnce(new Error("worker gone"));

    click("run");

    await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(2));
    expect($("state").textContent).toBe("");
  });
});

describe("pushed state", () => {
  test("a brief-state broadcast renders", async () => {
    await loadPage();
    await harness.emitMessage({ kind: "brief-state", state: { kind: "running", id: "b1" } });
    expect($("state").textContent).not.toBe("");
  });

  test("an unrelated broadcast is ignored", async () => {
    await loadPage();
    await harness.emitMessage({ kind: "clip", ok: true });
    expect($("state").textContent).toBe("");
  });

  // A content script's `sendMessage` reaches every extension page, not only
  // the worker — so the panel's own poll REQUEST (`brief-state` + `id`, no
  // `state`) arrives here too (Phase 1.1). It is not a broadcast, and must
  // neither blank what the page shows nor throw.
  test("another surface's brief-state request is not mistaken for a broadcast", async () => {
    await loadPage();
    await harness.emitMessage({ kind: "brief-state", state: { kind: "running", id: "b1" } });
    const shown = $("state").textContent;
    await harness.emitMessage({ kind: "brief-state", id: "panel-run" });
    expect($("state").textContent).toBe(shown);
  });
});

describe("save", () => {
  async function reachDone(): Promise<void> {
    await loadPage();
    await harness.emitMessage({
      kind: "brief-state",
      state: { kind: "done", id: "b1", report: REPORT, skipped: [], truncated: [] },
    });
    await vi.waitFor(() => expect(document.getElementById("save-brief")).not.toBeNull());
  }

  test("sends the finished brief's id and reports the save", async () => {
    await reachDone();
    harness.sendMessage.mockResolvedValueOnce({
      kind: "done",
      id: "b1",
      report: REPORT,
      skipped: [],
      truncated: [],
      savedItemId: "item-9",
    });

    click("save-brief");

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "brief-save", id: "b1" }),
    );
    await vi.waitFor(() => expect($("state").textContent).toContain("Saved to your index."));
  });

  test("a save-failed keeps the report on screen and offers the button again", async () => {
    await reachDone();
    harness.sendMessage.mockResolvedValueOnce({
      kind: "save-failed",
      id: "b1",
      reason: "expired",
    });

    click("save-brief");

    // The report survives a failed save — the whole reason `save-failed` is not
    // a `failed` state — and the retry control comes back.
    await vi.waitFor(() => expect(document.getElementById("save-brief")).not.toBeNull());
    expect($("state").textContent).toContain(REPORT.summary);
  });

  test("a save-failed with no report ever seen renders as its own state", async () => {
    await loadPage();
    await harness.emitMessage({
      kind: "brief-state",
      state: { kind: "save-failed", id: "b1", reason: "expired" },
    });
    expect($("state").textContent).not.toBe("");
  });

  test("a rejected save re-enables the button rather than leaving a dead control", async () => {
    await reachDone();
    harness.sendMessage.mockRejectedValueOnce(new Error("worker gone"));

    click("save-brief");

    await vi.waitFor(() => {
      const save = document.getElementById("save-brief") as HTMLButtonElement | null;
      expect(save?.disabled).toBe(false);
    });
  });

  test("a stray click in the state panel is not a save", async () => {
    await reachDone();
    const calls = harness.sendMessage.mock.calls.length;
    $("state").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(harness.sendMessage.mock.calls).toHaveLength(calls);
  });

  // The save names the brief the page last saw FINISH. With none seen there is
  // nothing to name, so a Save control that exists anyway sends nothing.
  test("a Save click before any brief has finished sends nothing", async () => {
    await loadPage();
    const stray = document.createElement("button");
    stray.id = "save-brief";
    $("state").append(stray);
    const calls = harness.sendMessage.mock.calls.length;

    stray.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(harness.sendMessage.mock.calls).toHaveLength(calls);
    expect(stray.disabled).toBe(false);
  });

  test("a save answer with no kind is not rendered as a state", async () => {
    await reachDone();
    harness.sendMessage.mockResolvedValueOnce("saved");

    click("save-brief");
    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "brief-save", id: "b1" }),
    );
    await Promise.resolve();

    expect($("state").textContent).toContain(REPORT.summary);
    expect($("state").textContent).not.toContain("Saved to your index.");
  });
});

describe("booting", () => {
  // `root()` fails LOUDLY: a page missing its composer is a build error to see,
  // not a blank page to stare at.
  test("refuses to load without its composer", async () => {
    document.body.innerHTML = "<main></main>";
    vi.resetModules();
    await expect(import("../../../src/brief/brief.ts")).rejects.toThrow("missing #composer");
  });

  // The index preference read failing must not cost the user the composer: the
  // page starts with the index off and still enumerates its sources.
  test("an unreadable index preference still loads the composer", async () => {
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "index-search-enabled") {
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    await loadPage();
    expect(document.querySelector<HTMLInputElement>("#use-index")?.checked).toBe(false);
  });
});
