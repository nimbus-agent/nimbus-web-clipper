// handleBriefTabs, handleBriefPoll, handleBriefSave and the panel's use of them.

import { describe, expect, it, vi } from "vitest";
import {
  type BriefDeps,
  handleBriefPoll,
  handleBriefSave,
  handleBriefStart,
  handleBriefTabs,
} from "../../../src/background/brief-handlers.ts";
import { capture, client, deps, REPORT, start, tab } from "./brief-deps.ts";

describe("handleBriefTabs", () => {
  it("returns the named tabs, the hidden count and scaffolded questions", async () => {
    const out = await handleBriefTabs(deps());
    expect(out.named).toHaveLength(2);
    expect(out.hiddenCount).toBe(0);
    expect(out.questions.length).toBeGreaterThan(0);
    expect(out.enumerationFailed).toBe(false);
  });

  it("passes a failed enumeration through rather than reporting an empty tab set", async () => {
    const out = await handleBriefTabs(
      deps({
        listTabs: () => Promise.resolve({ named: [], hiddenCount: 0, enumerationFailed: true }),
      }),
    );
    expect(out.enumerationFailed).toBe(true);
  });
});

describe("handleBriefTabs with a collection", () => {
  it("returns the passage groups beside the tabs, in one answer", async () => {
    const res = await handleBriefTabs(
      deps({
        listTabs: async () => ({
          named: [tab(1, "http://h/a")],
          hiddenCount: 0,
          enumerationFailed: false,
        }),
        passages: async () => [
          { url: "http://h/b", title: "B", text: "one", at: 5 },
          { url: "http://h/b#x", title: "B", text: "two", at: 6 },
        ],
      }),
    );
    expect(res.named).toHaveLength(1);
    expect(res.passages.map((g) => g.url)).toEqual(["http://h/b"]);
    expect(res.passages[0]?.passages).toHaveLength(2);
  });
});

describe("handleBriefPoll", () => {
  it("settles a finished run and patches the log with the model", async () => {
    const d = deps();
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    (d.log.update as ReturnType<typeof vi.fn>).mockClear();
    const state = await handleBriefPoll(d, "b1");
    expect(state.kind).toBe("done");
    expect(d.log.update).toHaveBeenCalledWith("b1", {
      model: "llama3",
      remote: false,
      indexHits: 0,
    });
  });

  it("stays running while the gateway is still working", async () => {
    const d = deps({
      client: client({
        getBrief: vi.fn(() => Promise.resolve({ ok: true, status: "running" })) as never,
      }),
    });
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(await handleBriefPoll(d, "b1")).toEqual({ kind: "running", id: "b1" });
  });

  it("is idle for a run that is gone, rather than broadcasting a failure over the page", async () => {
    const d = deps();
    expect(await handleBriefPoll(d, "vanished")).toEqual({ kind: "idle" });
  });

  it("fails closed when unpaired, without polling", async () => {
    const d = deps({ connection: () => Promise.resolve(null) });
    const state = await handleBriefPoll(d, "b1");
    expect(state).toEqual({ kind: "failed", id: "b1", reason: "not_paired" });
    expect(d.client.getBrief).not.toHaveBeenCalled();
  });
});

describe("handleBriefSave", () => {
  it("returns done with the item id and patches the log", async () => {
    const d = deps();
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    const state = await handleBriefSave(d, "b1");
    expect(state).toMatchObject({ kind: "done", savedItemId: "i1" });
    expect(d.log.update).toHaveBeenCalledWith("b1", { savedItemId: "i1" });
  });

  it("A FAILED SAVE IS save-failed, NEVER failed — the report must survive it", async () => {
    const d = deps({
      client: client({
        saveBrief: vi.fn(() => Promise.resolve({ ok: false, reason: "expired" })) as never,
      }),
    });
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    const state = await handleBriefSave(d, "b1");
    expect(state).toEqual({ kind: "save-failed", id: "b1", reason: "expired" });
  });

  it("reports save-failed when the run is no longer stored", async () => {
    const d = deps();
    const state = await handleBriefSave(d, "gone");
    expect(state).toEqual({ kind: "save-failed", id: "gone", reason: "expired" });
    expect(d.client.saveBrief).not.toHaveBeenCalled();
  });

  it("reports save-failed rather than failed when unpaired", async () => {
    const d = deps({ connection: () => Promise.resolve(null) });
    const state = await handleBriefSave(d, "b1");
    expect(state).toEqual({ kind: "save-failed", id: "b1", reason: "not_paired" });
  });
});

describe("Phase 1.1 panel support", () => {
  const BIG = "y".repeat(300 * 1024);
  const lastPut = (d: BriefDeps, id: string) => {
    const calls = (d.store.put as ReturnType<typeof vi.fn>).mock.calls;
    const mine = calls.filter((c) => (c[0] as { id: string }).id === id);
    return mine[mine.length - 1]?.[0] as Record<string, unknown> | undefined;
  };

  it("drops a tab pick whose tab has moved off the pick's url", async () => {
    const d = deps({
      listTabs: () =>
        Promise.resolve({
          named: [tab(1, "https://a.test/y")],
          hiddenCount: 0,
          enumerationFailed: false,
        }),
    });
    const state = await handleBriefStart(d, {
      ...start,
      picks: [{ kind: "tab", id: 1, url: "https://a.test/x" }],
    });
    expect(state).toMatchObject({ kind: "failed", reason: "no_sources" });
    expect(d.client.createBrief).not.toHaveBeenCalled();
  });

  it("keeps a tab pick whose tab is still on the pick's url", async () => {
    const d = deps({
      listTabs: () =>
        Promise.resolve({
          named: [tab(1, "https://a.test/x", "X")],
          hiddenCount: 0,
          enumerationFailed: false,
        }),
    });
    await handleBriefStart(d, {
      ...start,
      picks: [{ kind: "tab", id: 1, url: "https://a.test/x" }],
    });
    const body = (d.client.createBrief as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as {
      sources: { url: string }[];
    };
    expect(body.sources.map((s) => s.url)).toEqual(["https://a.test/x"]);
  });

  it("stores what was shortened with the running phase", async () => {
    const d = deps({
      client: client({
        getBrief: vi.fn(() => Promise.resolve({ ok: true, status: "running" })) as never,
      }),
      capture: () => Promise.resolve(capture("https://example.com/a", "A", BIG)),
    });
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    const put = lastPut(d, "b1");
    expect(put?.["phase"]).toEqual({ kind: "running" });
    expect(put?.["truncated"]).toEqual(["A"]);
  });

  it("stores no truncated key when nothing was shortened", async () => {
    const d = deps({
      client: client({
        getBrief: vi.fn(() => Promise.resolve({ ok: true, status: "running" })) as never,
      }),
    });
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(lastPut(d, "b1") !== undefined && "truncated" in (lastPut(d, "b1") ?? {})).toBe(false);
  });

  it("a poll and a save both report what was shortened, from the store", async () => {
    let status = "running";
    const d = deps({
      client: client({
        getBrief: vi.fn(() =>
          Promise.resolve(
            status === "done" ? { ok: true, status, report: REPORT } : { ok: true, status },
          ),
        ) as never,
      }),
      capture: () => Promise.resolve(capture("https://example.com/a", "A", BIG)),
    });
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    status = "done";
    const polled = await handleBriefPoll(d, "b1");
    expect(polled.kind === "done" && polled.truncated).toEqual(["A"]);
    const saved = await handleBriefSave(d, "b1");
    expect(saved.kind === "done" && saved.truncated).toEqual(["A"]);
  });

  it("no_sources_captured names each source it could not read", async () => {
    const d = deps({
      capture: () => Promise.resolve({ ok: false as const, reason: "restricted" as const }),
    });
    const state = await handleBriefStart(d, start);
    expect(state).toMatchObject({
      kind: "failed",
      reason: "no_sources_captured",
      skipped: [
        { title: "A", reason: "restricted" },
        { title: "B", reason: "restricted" },
      ],
    });
  });
});
