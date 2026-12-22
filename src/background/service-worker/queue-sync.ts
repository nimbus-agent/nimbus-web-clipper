/** Keeps the toolbar badge and the retry alarm in step with the offline queue. */

import { setBadgeCount } from "../../browser/action.ts";
import { clearAlarm, ensureAlarm, rearmAlarm } from "../../browser/alarms.ts";
import type { ClipResponse } from "../../shared/messages.ts";
import { getQueue } from "../clip-queue-store.ts";
import { clearPause, getPauseUntil } from "../rate-limit-pause.ts";

export const FLUSH_ALARM = "flush-clip-queue";

// Clearing the stored pause is not enough on its own: the flush alarm is still on
// the delayed schedule armed for that pause, and ensureAlarm deliberately won't
// touch an alarm that already exists. Drop it on the transition so the next
// syncQueueState re-creates the plain periodic one.
export async function endPause(): Promise<void> {
  if (await clearPause()) {
    await clearAlarm(FLUSH_ALARM);
  }
}

// Reconcile the toolbar badge and the flush alarm with the current queue length:
// the alarm exists only while there is work to do (no idle wakeups). While a
// rate-limit pause is active the alarm is re-armed to fire at the gateway's own
// reset time instead of an arbitrary point in the fixed one-minute cadence.
//
// Invariant: the pause gate in flushQueue is the AUTHORITY; this alarm is only a
// wakeup hint. Concurrent callers can therefore race here harmlessly — an alarm
// armed from slightly stale state at worst fires early, and the gate no-ops it.
// (While paused, the re-armed delay also shrinks monotonically, so repeated calls
// cannot push the alarm out indefinitely.)
export async function syncQueueState(): Promise<void> {
  const n = (await getQueue()).length;
  await setBadgeCount(n);
  if (n === 0) {
    await clearAlarm(FLUSH_ALARM);
    return;
  }
  const remainingMs = (await getPauseUntil()) - Date.now();
  if (remainingMs > 0) {
    // Chrome honours a 30s floor (values under 0.5 are ignored and warn), so a
    // shorter Retry-After rounds up. An early or late tick is harmless — the pause
    // gate in flushQueue no-ops it.
    await rearmAlarm(FLUSH_ALARM, Math.max(0.5, remainingMs / 60_000), 1);
    return;
  }
  await ensureAlarm(FLUSH_ALARM, 1);
}

/**
 * The reconcile that follows a clip, shared by both entry points for the reason
 * `clipDeps` is. It never rejects, because by the time it runs the clip has
 * SETTLED: a saved clip is saved, and a queued one is persisted with any
 * rate-limit pause already armed. Letting a failed badge or alarm write stand in
 * for that outcome would report a saved clip as lost, or a queued one as failed
 * while the popup's own queue list shows it waiting.
 *
 * A failure anywhere in `syncQueueState` can leave its alarm step unrun — the
 * queue read, the badge write and the pause read all come first. For a clip that
 * just queued, the queue then has work and may have no wakeup, so this arms the
 * plain periodic alarm: not the delayed one a pause wants, which needs the very
 * reads that may have failed. Early is harmless — the pause gate in `flushQueue`
 * is the authority. A clip that queued nothing gets no fallback, since the alarm
 * exists only while the queue has work.
 *
 * Not logged — `noConsole` bans console.* in src/, as `registerMenus` notes — so
 * nothing the failure leaves undone may depend on being noticed: the answer is
 * the clip's own outcome, a clip that queued still gets its wakeup, and whatever
 * the fallback cannot cover, the next worker start does (`runStartupSequence`
 * reconciles and drains the queue again).
 */
export async function reconcileAfterClip(res: ClipResponse | undefined): Promise<void> {
  try {
    await syncQueueState();
  } catch {
    if (res?.ok === false && res.queued === true) {
      await ensureAlarm(FLUSH_ALARM, 1).catch(() => undefined);
    }
  }
}
