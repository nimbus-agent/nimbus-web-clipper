// Boots a paired worker at a fixed time and seeds the persisted agent run its poll loop resumes.
import { vi } from "vitest";
import type { StoredRun } from "../../../src/background/agent-run-store.ts";
import { CONNECTION_KEY, conn, harness, load, settle } from "./worker-harness.ts";

export const NOW = 1_700_000_000_000;

/** Point globalThis.fetch at a handler keyed by URL, recording nothing itself —
 *  callers push into their own `polls` array from inside `handler`. */
export function stubFetch(handler: (url: string) => Response): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async (url: string | URL | Request) => handler(String(url)));
  globalThis.fetch = fn;
  return fn;
}

/** Fire the alarm and let its fire-and-forget promise chain settle — same
 *  shape as the "alarm route" tests in lifecycle.test.ts. */
export async function fireAlarm(name: string): Promise<void> {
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
export async function loadPairedAtNow(): Promise<void> {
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
export async function loadPairedThenFakeTimers(): Promise<void> {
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
export async function seedRunningRun(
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
export async function seededRun(): Promise<StoredRun | null> {
  const { getRun } = await import("../../../src/background/agent-run-store.ts");
  return getRun({ kind: "item", id: "gh-1" }, "impact", NOW);
}
