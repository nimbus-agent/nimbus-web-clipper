// handleBriefStart: declaring, feeding and running, and an unpair part-way through.

import { describe, expect, it, vi } from "vitest";
import { handleBriefStart } from "../../../src/background/brief-handlers.ts";
import type { BriefReport } from "../../../src/shared/brief-report.ts";
import { capture, client, deps, REPORT, start } from "./brief-deps.ts";

describe("handleBriefStart", () => {
  it("declares every picked tab at create, then feeds each", async () => {
    const d = deps();
    await handleBriefStart(d, start);
    const create = (d.client.createBrief as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = create?.[2] as { sources: unknown[] } | undefined;
    expect(body?.sources).toHaveLength(2);
    expect((d.client.feedBriefSource as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
    expect(d.client.runBrief).toHaveBeenCalledTimes(1);
  });

  it("still runs when one tab fails to capture — a partial brief is a real answer", async () => {
    const d = deps({
      capture: (tabId: number) =>
        tabId === 2
          ? Promise.resolve({ ok: false as const, reason: "url-changed" as const })
          : Promise.resolve(capture("https://example.com/a", "A")),
    });
    const state = await handleBriefStart(d, start);
    expect((d.client.feedBriefSource as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
    expect(d.client.runBrief).toHaveBeenCalledTimes(1);
    expect(state.kind).toBe("done");
  });

  it("names the pages it could not read, and why", async () => {
    const d = deps({
      capture: (tabId: number) =>
        tabId === 2
          ? Promise.resolve({ ok: false as const, reason: "restricted" as const })
          : Promise.resolve(capture("https://example.com/a", "A")),
    });
    const state = await handleBriefStart(d, start);
    expect(state.kind === "done" && state.skipped).toEqual([{ title: "B", reason: "restricted" }]);
  });

  it("refuses to run when NO source captured — there is nothing to answer from", async () => {
    const d = deps({
      capture: () => Promise.resolve({ ok: false as const, reason: "restricted" as const }),
    });
    const state = await handleBriefStart(d, start);
    expect(d.client.runBrief).not.toHaveBeenCalled();
    expect(state.kind).toBe("failed");
  });

  it("STOPS feeding on run_capacity but still runs what was accepted", async () => {
    const feed = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, received: 1, expected: 2 })
      .mockResolvedValueOnce({ ok: false, reason: "refused", detail: "run_capacity" });
    const d = deps({ client: client({ feedBriefSource: feed as never }) });
    await handleBriefStart(d, start);
    expect(feed).toHaveBeenCalledTimes(2);
    expect(d.client.runBrief).toHaveBeenCalledTimes(1);
  });

  it("writes the log entry when /run is ACCEPTED, before the report arrives", async () => {
    const d = deps();
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    const append = d.log.append as ReturnType<typeof vi.fn>;
    expect(append).toHaveBeenCalledTimes(1);
    expect(append.mock.calls[0]?.[0]).toMatchObject({ runId: "b1", sourceCount: 1 });
  });

  it("logs a run that FAILS during synthesis — the source text still left", async () => {
    const d = deps({
      client: client({
        getBrief: vi.fn(() =>
          Promise.resolve({ ok: true, status: "failed", failureReason: "x" }),
        ) as never,
      }),
    });
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(d.log.append).toHaveBeenCalledTimes(1);
    expect(d.log.update).toHaveBeenCalledWith("b1", { failed: true });
  });

  it("patches the log with the model that actually answered", async () => {
    const d = deps();
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(d.log.update).toHaveBeenCalledWith("b1", {
      model: "llama3",
      remote: false,
      indexHits: 0,
    });
  });

  it("patches the log with how many DISTINCT indexed items the report drew on", async () => {
    // Two items, one of them cited twice: the egress record says 2, not 3.
    // `indexHits` answers "how much of your index did this run reach", and a
    // clip leaned on twice is still one clip.
    const clip = { kind: "clip" as const, title: "A clip", itemId: "i1" };
    const withHits: BriefReport = {
      ...REPORT,
      findings: [
        { text: "one", citations: [clip, { kind: "source", title: "A tab" }] },
        { text: "two", citations: [clip, { kind: "clip", title: "Other", itemId: "i2" }] },
      ],
    };
    const d = deps({
      client: client({
        getBrief: vi.fn(() =>
          Promise.resolve({ ok: true, status: "done", report: withHits }),
        ) as never,
      }),
    });
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }], useIndex: true });
    expect(d.log.update).toHaveBeenCalledWith("b1", {
      model: "llama3",
      remote: false,
      indexHits: 2,
    });
  });

  it("does not log or feed when create is refused", async () => {
    const d = deps({
      client: client({
        createBrief: vi.fn(() =>
          Promise.resolve({ ok: false, reason: "disabled", hint: "h" }),
        ) as never,
      }),
    });
    const state = await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(state).toMatchObject({ kind: "failed", hint: "h" });
    expect(d.log.append).not.toHaveBeenCalled();
    expect(d.client.feedBriefSource).not.toHaveBeenCalled();
  });

  it("a refused create with no hint carries NO hint key, not an undefined one", async () => {
    const d = deps({
      client: client({
        createBrief: vi.fn(() => Promise.resolve({ ok: false, reason: "disabled" })) as never,
      }),
    });
    const state = await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(state).toEqual({ kind: "failed", reason: "disabled" });
    expect("hint" in state).toBe(false);
  });

  // Only `refused` + `run_capacity` stops the feed loop. Any OTHER feed failure
  // skips that one source, names it, and carries on — the next source is still
  // fed and the run still starts.
  it("skips a source whose feed fails for any other reason, naming the reason", async () => {
    const feed = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: "unreachable" })
      .mockResolvedValueOnce({ ok: true, received: 1, expected: 2 });
    const d = deps({ client: client({ feedBriefSource: feed as never }) });
    const state = await handleBriefStart(d, start);
    expect(feed).toHaveBeenCalledTimes(2);
    expect(d.client.runBrief).toHaveBeenCalledTimes(1);
    expect(state.kind === "done" && state.skipped).toEqual([{ title: "A", reason: "unreachable" }]);
  });

  it("a `refused` feed that is not run_capacity skips, it does not stop", async () => {
    const feed = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: "refused", detail: "too_large" })
      .mockResolvedValueOnce({ ok: true, received: 1, expected: 2 });
    const d = deps({ client: client({ feedBriefSource: feed as never }) });
    const state = await handleBriefStart(d, start);
    expect(feed).toHaveBeenCalledTimes(2);
    expect(state.kind === "done" && state.skipped).toEqual([{ title: "A", reason: "refused" }]);
  });

  it("a poll that fails records the failure on the stored run and emits it", async () => {
    const d = deps({
      client: client({
        getBrief: vi.fn(() => Promise.resolve({ ok: false, reason: "unreachable" })) as never,
      }),
    });
    const state = await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(state).toEqual({ kind: "failed", id: "b1", reason: "unreachable" });
    expect(d.onState).toHaveBeenLastCalledWith({ kind: "failed", id: "b1", reason: "unreachable" });
    const put = d.store.put as ReturnType<typeof vi.fn>;
    expect(put.mock.calls.at(-1)?.[0]).toMatchObject({
      id: "b1",
      phase: { kind: "failed", reason: "unreachable" },
    });
  });

  it("a synthesis failure with no reason of its own reads as synthesis_failed", async () => {
    const d = deps({
      client: client({
        getBrief: vi.fn(() => Promise.resolve({ ok: true, status: "failed" })) as never,
      }),
    });
    const state = await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(state).toEqual({ kind: "failed", id: "b1", reason: "synthesis_failed" });
  });

  it("fails closed with no connection, without touching the client", async () => {
    const d = deps({ connection: () => Promise.resolve(null) });
    const state = await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    expect(state).toMatchObject({ kind: "failed", reason: "not_paired" });
    expect(d.client.createBrief).not.toHaveBeenCalled();
  });

  it("captures only the tabs asked for, and only ones the tab list named", async () => {
    const cap = vi.fn(() => Promise.resolve(capture("https://example.com/a", "A")));
    const d = deps({ capture: cap as never });
    await handleBriefStart(d, {
      ...start,
      picks: [
        { kind: "tab", id: 1 },
        { kind: "tab", id: 999 },
      ],
    });
    expect(cap).toHaveBeenCalledTimes(1);
    expect(cap).toHaveBeenCalledWith(1, "https://example.com/a");
  });

  it("counts truncated sources into the log entry", async () => {
    const d = deps({
      capture: () => Promise.resolve(capture("https://example.com/a", "A", "y".repeat(300 * 1024))),
    });
    await handleBriefStart(d, { ...start, picks: [{ kind: "tab", id: 1 }] });
    const append = d.log.append as ReturnType<typeof vi.fn>;
    expect(append.mock.calls[0]?.[0]).toMatchObject({ truncatedCount: 1 });
  });

  it("sends useIndex as the request asked, and records it on the log entry", async () => {
    const d = deps();
    await handleBriefStart(d, {
      ...start,
      useIndex: true,
      picks: [{ kind: "tab", id: 1 }],
    });
    expect(d.client.createBrief).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ useIndex: true }),
    );
    const append = d.log.append as ReturnType<typeof vi.fn>;
    expect(append.mock.calls[0]?.[0]).toMatchObject({ usedIndex: true });
  });

  it("never puts a source body into the run store", async () => {
    const d = deps();
    await handleBriefStart(d, start);
    const put = d.store.put as ReturnType<typeof vi.fn>;
    const written = JSON.stringify(put.mock.calls.map((c) => c[0]));
    expect(written.toLowerCase()).not.toContain("body text");
  });
});

describe("handleBriefStart across an unpair", () => {
  it("an unpair during the create writes no run, feeds nothing and emits nothing", async () => {
    let gen = 0;
    const c = client({
      createBrief: vi.fn(() => {
        gen += 1;
        return Promise.resolve({ ok: true, id: "b1", expected: 2 });
      }) as never,
    });
    const d = deps({ client: c, pairingGeneration: () => gen });
    const out = await handleBriefStart(d, start);
    expect(out).toEqual({ kind: "failed", reason: "not_paired" });
    expect(d.store.put).not.toHaveBeenCalled();
    expect(c.feedBriefSource).not.toHaveBeenCalled();
    expect(c.runBrief).not.toHaveBeenCalled();
    expect(d.onState).not.toHaveBeenCalled();
  });

  it("an unpair during the feed sends no further source and never runs", async () => {
    let gen = 0;
    const c = client({
      feedBriefSource: vi.fn(() => {
        gen += 1;
        return Promise.resolve({ ok: true, received: 1, expected: 2 });
      }) as never,
    });
    const d = deps({ client: c, pairingGeneration: () => gen });
    const out = await handleBriefStart(d, start);
    expect(out).toEqual({ kind: "failed", reason: "not_paired" });
    expect(c.feedBriefSource).toHaveBeenCalledTimes(1);
    expect(c.runBrief).not.toHaveBeenCalled();
  });

  it("an unpair during /run still logs the egress but stores no running run", async () => {
    let gen = 0;
    const c = client({
      runBrief: vi.fn(() => {
        gen += 1;
        return Promise.resolve({ ok: true });
      }) as never,
    });
    const d = deps({ client: c, pairingGeneration: () => gen });
    const out = await handleBriefStart(d, start);
    expect(out).toEqual({ kind: "failed", reason: "not_paired" });
    expect(d.log.append).toHaveBeenCalledTimes(1);
    const phases = vi
      .mocked(d.store.put)
      .mock.calls.map(([run]) => (run as { phase: { kind: string } }).phase.kind);
    expect(phases).not.toContain("running");
    expect(c.getBrief).not.toHaveBeenCalled();
    expect(d.onState).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "running" }));
  });
});
