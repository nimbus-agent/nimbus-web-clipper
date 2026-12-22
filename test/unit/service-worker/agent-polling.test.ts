// Agent-run polling across a worker eviction: resuming, expiry, one loop per run and giving up.

import { describe, expect, test, vi } from "vitest";
import type { StoredRun } from "../../../src/background/agent-run-store.ts";
import {
  AGENT_POLL_ALARM,
  CONNECTION_KEY,
  conn,
  harness,
  installWorkerHooks,
  jsonRes,
  load,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

describe("agent run polling — survives eviction", () => {
  const NOW = 1_700_000_000_000;

  /** Point globalThis.fetch at a handler keyed by URL, recording nothing itself —
   *  callers push into their own `polls` array from inside `handler`. */
  function stubFetch(handler: (url: string) => Response): ReturnType<typeof vi.fn> {
    const fn = vi.fn(async (url: string | URL | Request) => handler(String(url)));
    globalThis.fetch = fn;
    return fn;
  }

  /** Fire the alarm and let its fire-and-forget promise chain settle — same
   *  shape as the "alarm route" describe block above. */
  async function fireAlarm(name: string): Promise<void> {
    harness.emitAlarm(name);
    await settle();
  }

  /**
   * Boot the worker with Date faked at NOW, then pair it.
   *
   * Date is faked (not setTimeout — the poll loop's real setTimeout still needs
   * to interoperate with settle()'s real macrotask ticks) so `Date.now()` inside
   * the SW lines up with the fixed `expiresAtMs` values these tests seed.
   */
  async function loadPairedAtNow(): Promise<void> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
  }

  /**
   * Boot the worker, THEN fake the full timer set, then pair it.
   *
   * For the tests whose assertions are about WHICH backoff ticks fire and when.
   * Load-first on purpose: load()'s own settle() relies on REAL setTimeout(0)
   * ticks, so fake timers can only go on once it has finished.
   */
  async function loadPairedThenFakeTimers(): Promise<void> {
    await load();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    harness.storage.set(CONNECTION_KEY, conn);
  }

  /**
   * Persist a RUNNING run for gh-1/impact directly through the store, bypassing
   * agent-run — whose module is the SAME fresh instance load() just imported.
   *
   * This is the closest this harness gets to modelling "the worker was evicted":
   * module state (activeAgentPolls, any in-flight setTimeout) is gone, storage
   * is not.
   */
  async function seedRunningRun(
    at: { expiresAtMs?: number; writtenAtMs?: number } = {},
  ): Promise<void> {
    const { putRun } = await import("../../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "impact",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: at.expiresAtMs ?? NOW + 60_000,
      },
      at.writtenAtMs ?? NOW,
    );
  }

  /** What `seedRunningRun`'s run looks like now — null once it has been cleared
   *  or has aged out. */
  async function seededRun(): Promise<StoredRun | null> {
    const { getRun } = await import("../../../src/background/agent-run-store.ts");
    return getRun({ kind: "item", id: "gh-1" }, "impact", NOW);
  }

  // Date is faked (not setTimeout — the poll loop's real setTimeout still needs
  // to interoperate with settle()'s real macrotask ticks) so `Date.now()` inside
  // the SW lines up with the fixed `expiresAtMs` values these tests seed.
  test("resumes polling a persisted run after a simulated worker eviction", async () => {
    await loadPairedAtNow();
    // Persist a running run directly through the store (bypassing agent-run,
    // whose module is the SAME fresh instance load() just imported) — the
    // closest this harness gets to modelling "the worker was evicted": module
    // state (activeAgentPolls, any in-flight setTimeout) is gone, storage is not.
    await seedRunningRun();

    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "done", brief: "answered" });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(polls.some((u) => u.includes("/v1/agents/runs/r1"))).toBe(true);
    expect((await seededRun())?.state).toEqual({
      kind: "done",
      brief: "answered",
    });
  });

  test("stops polling a run past its expiry rather than polling forever", async () => {
    await loadPairedAtNow();
    await seedRunningRun({ expiresAtMs: NOW - 1, writtenAtMs: NOW - 2 });

    const polls: string[] = [];
    const fetchMock = stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(polls).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a done poll result also clears the now-empty poll alarm", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    harness.alarmsClear.mockClear();
    stubFetch(() => jsonRes(200, { status: "done", brief: "answered" }));

    await fireAlarm(AGENT_POLL_ALARM);

    expect(harness.alarmsClear).toHaveBeenCalledWith(AGENT_POLL_ALARM);
  });

  // C2.1's done-when is "never a silent empty lane". Without this, a run whose
  // worker keeps waking up unpaired would sit as `running` until its 10-minute
  // TTL lapsed, then silently become `collapsed` — a spinner that quietly
  // resets to nothing, having told the user nothing. No fetch happens at all
  // here (there is no connection to fetch WITH), so a stubbed fetch that throws
  // if called doubles as proof of that.
  test("give-up with no connection to poll with writes not_paired, not silence", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    // Deliberately NOT seeding CONNECTION_KEY.
    await seedRunningRun();
    stubFetch(() => {
      throw new Error("must not fetch with no connection");
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "not_paired",
    });
  });

  // `activeAgentPolls` has two halves, and each needs its own test: the filter in
  // `resumeAgentPolls` (this test) and `startAgentPollLoop`'s own guard (the next
  // one). Neither is covered by any other test here — the suite stayed green with
  // either one deleted.
  //
  // The alarm is PERIODIC, and Chrome fires it every minute whether or not the
  // worker was ever evicted. Without the filter, each tick would start a SECOND
  // uncoordinated backoff loop for a run already being polled — one extra loop per
  // minute for up to the run's 10-minute TTL, and only for runs that stay
  // `running`, i.e. against a gateway that is already slow or down.
  //
  // Fakes setTimeout as well as Date (unlike the Date-only tests above) because the
  // assertion is about WHICH backoff ticks fire and when; with real timers the
  // 750ms step would race the test body.
  test("a second alarm tick does not start a second poll loop for a run already being polled", async () => {
    await loadPairedThenFakeTimers();
    // Well past every tick this test drives: the run must stay `running` the
    // whole way, so nothing here can be mistaken for the expiry give-up.
    await seedRunningRun({ expiresAtMs: NOW + 600_000 });
    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0); // the alarm's immediate first tick
    expect(polls).toHaveLength(1);

    // The next minute-tick, with the run still `running` and its loop mid-backoff.
    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toHaveLength(1);

    // And exactly one loop is still ticking: the single scheduled 500 * 1.5 poll.
    // A second loop would have its own tick at the same moment.
    await vi.advanceTimersByTimeAsync(750);
    expect(polls).toHaveLength(2);
  });

  // The other half: `startAgentPollLoop`'s guard, which the test above cannot
  // reach — `resumeAgentPolls` adds to the Set itself and never calls it. This
  // guard covers the other way one runId can be polled twice: a `running` state
  // persisted for it more than once. Two tabs on the same PR expanding the same
  // lane at the same moment do exactly that whenever the gateway answers both
  // invokes with one run id — which `scripts/screenshots/mock-gateway.ts` does
  // by design (`gateway-fixtures.ts` hands back a fixed `runId` for every
  // invoke), so it is not a hypothetical shape. The
  // guard's promise is one loop per runId, however often that runId is persisted
  // as running.
  test("persisting the same runId as running twice starts one poll loop, not two", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    const runPolls: string[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("/v1/items/resolve")) {
        return jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } });
      }
      if (u.includes("/v1/agents/runs/")) {
        runPolls.push(u);
        return jsonRes(200, { status: "running" });
      }
      return jsonRes(202, { runId: "run-42" });
    });

    vi.useFakeTimers();
    // CONCURRENT, not sequential: sequential calls would find the first run
    // already cached as `running` and short-circuit before invoking at all.
    const [a, b] = await Promise.all([
      harness.emitMessage({
        kind: "agent-run",
        lane: "impact",
        pageUrl: "https://github.com/acme/web/pull/1",
      }),
      harness.emitMessage({
        kind: "agent-run",
        lane: "impact",
        pageUrl: "https://github.com/acme/web/pull/1",
      }),
    ]);
    // Both really did invoke and persist — otherwise this test would be pinning
    // the cache short-circuit instead of the poll-loop guard.
    for (const res of [a, b]) {
      expect(res).toEqual({
        kind: "agent-state",
        lane: "impact",
        state: { kind: "running", runId: "run-42" },
      });
    }
    const invokes = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) =>
      String(url).includes("/v1/agents/impact"),
    );
    expect(invokes).toHaveLength(2);

    // One loop polls once at the 500ms first step; two loops would poll twice.
    await vi.advanceTimersByTimeAsync(500);
    expect(runPolls).toHaveLength(1);
  });

  // The OTHER give-up path: a run that outlives its own TTL. `listRunning`
  // already filters out an ALREADY-expired run before ever polling it (see the
  // "stops polling... rather than polling forever" test above) — this test is
  // different: it reaches EXPIRY WHILE the in-worker backoff loop is actively
  // ticking, which is the branch inside tickAgentPoll itself, not listRunning's
  // filter. Needs real (fake-driven) elapsed time across two ticks, so this one
  // fakes setTimeout too, not just Date — advancing the fake clock is what
  // fake timers are for.
  test("a run that outlives its TTL while still 'running' gives up as stale, not silence", async () => {
    // load()'s own settle() relies on REAL setTimeout(0) ticks, so fake timers
    // (including setTimeout, unlike the Date-only tests above) go on AFTER
    // load() completes, never before.
    await loadPairedThenFakeTimers();
    // Expires 600ms out: past the first backoff step (500ms) but short of the
    // second (500 * 1.5 = 750ms), so the run is still "running" at t=0 (included
    // by listRunning) but has expired by the time the SECOND tick fires.
    await seedRunningRun({ expiresAtMs: NOW + 600 });
    stubFetch(() => jsonRes(200, { status: "running" }));

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0); // the alarm's own immediate first tick
    expect((await seededRun())?.state).toEqual({
      kind: "running",
      runId: "r1",
    });
    await vi.advanceTimersByTimeAsync(750); // the scheduled second tick, past expiry

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "stale",
    });
  });

  // Same expiry boundary, but the last thing actually observed before giving up
  // was a transient gateway failure, not a `running` answer — the give-up must
  // report THAT reason, not invent `stale` for a condition that was never
  // ambiguous about what was wrong.
  test("a run that outlives its TTL after only ever seeing unreachable gives up as unreachable", async () => {
    await loadPairedThenFakeTimers();
    await seedRunningRun({ expiresAtMs: NOW + 600 });
    // A doFetch rejection (not merely a non-2xx status) is what getAgentRun
    // maps to `unreachable` — see its own try/catch.
    stubFetch(() => {
      throw new Error("simulated network failure");
    });

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(750);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "unreachable",
    });
  });
});
