// Rate-limit pacing as the service worker applies it.

import { describe, expect, test, vi } from "vitest";
import {
  CONNECTION_KEY,
  capture,
  conn,
  FLUSH_ALARM,
  harness,
  installWorkerHooks,
  jsonRes,
  load,
  QUEUE_KEY,
  queued,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

describe("rate-limit pacing", () => {
  const PAUSE_KEY = "clipRateLimitPauseUntil";
  const NOW = 1_700_000_000_000;

  function rateLimitedRes(retryAfter: string): Response {
    return new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": retryAfter },
    });
  }

  test("a 429 clip queues it, arms the pause, and re-arms the alarm with the delay", async () => {
    // Fake ONLY Date — `settle()` relies on real setTimeout to drain the SW's
    // fire-and-forget promise chains.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.alarmsCreate.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(rateLimitedRes("45"));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(res).toEqual({ kind: "clip", ok: false, reason: "rate_limited", queued: true });
    expect(harness.storage.get(PAUSE_KEY)).toBe(NOW + 45_000);
    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, {
      delayInMinutes: 0.75,
      periodInMinutes: 1,
    });
  });

  // Chrome ignores a delay under 0.5 and logs a warning, so short waits round up.
  test("a sub-30s Retry-After is clamped to the 0.5-minute alarm floor", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.alarmsCreate.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(rateLimitedRes("5"));

    await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, {
      delayInMinutes: 0.5,
      periodInMinutes: 1,
    });
  });

  /** Send a clip and settle it, collecting any unhandled rejection raised meanwhile. */
  async function clipCollectingUnhandled(): Promise<{ res: unknown; unhandled: unknown[] }> {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });
      await settle();
      return { res, unhandled };
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  }

  // By the time the badge + alarm are reconciled the clip is already persisted and
  // the pause armed, so a reconcile failure must not replace the queued answer with
  // `server_error` — the user would be told the save failed while the popup's own
  // queue list shows it waiting. And since the reconcile died before its alarm
  // step, the queue would be left with no wakeup at all but for the fallback.
  test("a 429 clip whose reconcile fails still answers queued, and falls back to the periodic flush alarm", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.alarmsCreate.mockClear();
    // syncQueueState()'s badge write fails, so it never reaches the delayed re-arm.
    harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));
    globalThis.fetch = vi.fn().mockResolvedValue(rateLimitedRes("45"));

    const { res, unhandled } = await clipCollectingUnhandled();

    expect(res).toEqual({ kind: "clip", ok: false, reason: "rate_limited", queued: true });
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
    // The failing badge write really was made — the startup paint wrote "", not "1".
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "1" });
    // Exactly one alarm write, and it is the fallback's plain periodic alarm, not the
    // delayed re-arm. Firing before the pause ends is harmless: the pause gate in
    // flushQueue is the authority (see "an alarm flush during an active pause").
    expect(harness.alarmsCreate.mock.calls).toEqual([[FLUSH_ALARM, { periodInMinutes: 1 }]]);
    expect(unhandled).toEqual([]);
  });

  // Best-effort means exactly that: when the fallback's own alarm write fails as
  // well, the answer is STILL the queued one, and nothing escapes the worker. The
  // clip stays persisted for the next worker start's drain to pick up.
  test("a 429 clip whose reconcile and fallback alarm both fail still answers queued", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));
    harness.alarmsGet.mockClear();
    harness.alarmsGet.mockRejectedValueOnce(new Error("alarms boom"));
    globalThis.fetch = vi.fn().mockResolvedValue(rateLimitedRes("45"));

    const { res, unhandled } = await clipCollectingUnhandled();

    expect(res).toEqual({ kind: "clip", ok: false, reason: "rate_limited", queued: true });
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
    // The fallback really ran and really failed: its alarm lookup is the only one
    // this clip makes, since the failed reconcile never reached its own.
    expect(harness.alarmsGet.mock.calls).toEqual([[FLUSH_ALARM]]);
    expect(unhandled).toEqual([]);
  });

  test("a successful clip clears an existing pause", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(PAUSE_KEY, Date.now() + 45_000);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: false });
    expect(harness.storage.get(PAUSE_KEY)).toBe(0);
  });

  // Regression: clearing the pause alone would leave the alarm on the delayed
  // schedule, and the (correctly) idempotent ensureAlarm won't replace it — so the
  // queue would keep waiting out a delay that no longer applies.
  test("ending a pause drops the delayed alarm so a plain periodic one replaces it", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    harness.storage.set(PAUSE_KEY, Date.now() + 45_000);
    harness.alarmsCreate.mockClear();
    harness.alarmsClear.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(harness.alarmsClear).toHaveBeenCalledWith(FLUSH_ALARM);
    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, { periodInMinutes: 1 });
  });

  // The no-op path must not churn the alarm on every ordinary clip.
  test("a successful clip with no pause set leaves the alarm alone", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    harness.alarmsClear.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(harness.alarmsClear).not.toHaveBeenCalled();
  });

  test("an alarm flush during an active pause posts nothing", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    harness.storage.set(PAUSE_KEY, Date.now() + 45_000);
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));
    globalThis.fetch = fetchMock;

    harness.emitAlarm(FLUSH_ALARM);
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
  });

  test("an alarm flush after the pause expires drains the queue", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    harness.storage.set(PAUSE_KEY, Date.now() - 1000);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    harness.emitAlarm(FLUSH_ALARM);
    await settle();

    expect(harness.storage.get(QUEUE_KEY)).toEqual([]);
  });
});
