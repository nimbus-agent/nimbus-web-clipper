// Agent polls overtaken by a newer generation or a pairing change, and ticks that reject.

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

  // A poll already awaiting the gateway when the pairing changes underneath it
  // must not repopulate the store `clearRuns` just emptied — see
  // `pairingGeneration`'s own doc comment in service-worker.ts. The fetch below
  // is gated so the poll is provably still mid-flight (inside its
  // `getAgentRun` await) at the moment `unpair` runs.
  test("a poll whose generation is superseded mid-flight does not call putRun", async () => {
    await loadPairedAtNow();
    await seedRunningRun();

    let releaseFetch: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    globalThis.fetch = vi.fn(async () => {
      await gate;
      return jsonRes(200, { status: "done", brief: "from the gateway we already left" });
    });

    // The alarm's resumeAgentPolls captures the CURRENT generation and starts
    // polling; settle()'s real macrotask ticks carry it up to (and no further
    // than) the gated fetch call inside getAgentRun.
    await fireAlarm(AGENT_POLL_ALARM);

    // Change the pairing while the poll above is still awaiting the gateway.
    // handleUnpair awaits clearConnection then clearRuns (wrapped to bump the
    // generation) before responding, so by the time this resolves the
    // generation has already moved on and the store is already empty.
    await harness.emitMessage({ kind: "unpair" });
    expect(await seededRun()).toBeNull();

    // Let the gated fetch resolve and the poll's continuation run.
    releaseFetch?.();
    await settle();

    // Had the superseded poll written its result, this would be `done` with
    // the stale brief instead of staying absent.
    expect(await seededRun()).toBeNull();
  });

  // The ENTRY check, which the test above cannot reach (its poll was already
  // past it). A SCHEDULED tick fires after the pairing changed — and after the
  // run's own TTL, so a tick that skipped the entry check would fall into the
  // expiry give-up and write a terminal `stale` state into the store unpair
  // just emptied. That write is exactly what the check exists to prevent.
  test("a scheduled tick whose pairing moved on while it waited writes nothing, even past expiry", async () => {
    await loadPairedThenFakeTimers();
    await seedRunningRun({ expiresAtMs: NOW + 600 });
    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0); // first tick: still running, 750ms tick scheduled
    expect(polls).toHaveLength(1);

    await harness.emitMessage({ kind: "unpair" });
    expect(await seededRun()).toBeNull();

    await vi.advanceTimersByTimeAsync(750); // the scheduled tick, past the run's TTL
    expect(polls).toHaveLength(1);
    expect(await seededRun()).toBeNull();
  });

  // The check AFTER the connection read. The read is parked on a gate while the
  // user unpairs; once it resumes it finds no connection, and a tick that went
  // on would write a terminal `not_paired` state into the emptied store.
  test("a pairing change while the poll reads its connection writes nothing", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    const fetchMock = stubFetch(() => jsonRes(200, { status: "done", brief: "stale" }));
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let gatedOnce = false;
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === CONNECTION_KEY && !gatedOnce) {
        gatedOnce = true;
        await gate;
      }
      return { [key]: harness.storage.get(key) };
    });

    await fireAlarm(AGENT_POLL_ALARM); // the resumed tick is now parked in getConnection
    expect(gatedOnce).toBe(true);
    await harness.emitMessage({ kind: "unpair" });
    expect(await seededRun()).toBeNull();

    release?.();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await seededRun()).toBeNull();
  });

  // A tick that REJECTS (here: its connection read fails) must give up its slot
  // in the active set. Holding it would make every later alarm skip the run as
  // "already being polled" by a loop that no longer exists.
  test("a scheduled tick that rejects frees the run for the next alarm to resume", async () => {
    await loadPairedThenFakeTimers();
    await seedRunningRun({ expiresAtMs: NOW + 600_000 });
    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toHaveLength(1);

    harness.storageGet.mockRejectedValueOnce(new Error("storage unavailable"));
    await vi.advanceTimersByTimeAsync(750); // the scheduled tick fails on its read
    expect(polls).toHaveLength(1);

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toHaveLength(2);
  });

  test("a resumed tick that rejects frees the run too, and keeps the alarm armed", async () => {
    await loadPairedThenFakeTimers();
    await seedRunningRun({ expiresAtMs: NOW + 600_000 });
    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });
    let failedOnce = false;
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === CONNECTION_KEY && !failedOnce) {
        failedOnce = true;
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    harness.alarmsClear.mockClear();

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(failedOnce).toBe(true);
    expect(polls).toHaveLength(0);
    // Still running in the store, so the eviction net stays armed.
    expect(harness.alarmsClear).not.toHaveBeenCalledWith(AGENT_POLL_ALARM);

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toHaveLength(1);
  });
});
