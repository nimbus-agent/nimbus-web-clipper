/** Following a run that is running: poll it, settle it, save its report. */

import { countIndexHits } from "../../shared/brief-report.ts";
import { type BriefDeps, type BriefState, emit, putPhase } from "./protocol.ts";
import type { FeedResult } from "./sources.ts";

/**
 * Poll once and interpret the result.
 *
 * The cadence itself belongs to the caller in the service worker — one poller,
 * and it is never in the page.
 */
export async function settleRun(
  deps: BriefDeps,
  conn: { origin: string; token: string },
  id: string,
  fed: FeedResult,
): Promise<BriefState> {
  const res = await deps.client.getBrief(conn.origin, conn.token, id);
  if (!res.ok) {
    await putPhase(deps, id, { kind: "failed", reason: res.reason });
    return emit(deps, { kind: "failed", id, reason: res.reason });
  }
  if (res.status === "failed") {
    await deps.log.update(id, { failed: true });
    const reason = res.failureReason ?? "synthesis_failed";
    await putPhase(deps, id, { kind: "failed", reason });
    return emit(deps, { kind: "failed", id, reason });
  }
  // Narrowed positively rather than by exclusion: `collecting | running` is one
  // arm with a union-typed discriminant, which does not narrow away cleanly.
  if (res.status === "done") {
    const report = res.report;
    // The egress record is completed here, at the one moment it can be: the
    // count of indexed items is a property of the REPORT, and the entry was
    // written back when `/run` was accepted, long before one existed.
    // `countIndexHits` counts DISTINCT items, not citations — see its comment.
    await deps.log.update(id, {
      model: report.synthesis.model,
      remote: report.synthesis.remote,
      indexHits: countIndexHits(report),
    });
    await putPhase(deps, id, { kind: "done", report });
    return emit(deps, {
      kind: "done",
      id,
      report,
      skipped: fed.skipped,
      truncated: fed.truncated,
    });
  }
  return emit(deps, { kind: "running", id });
}

/**
 * Poll a run once and settle it if it has finished.
 *
 * The worker's loop calls this; the cadence lives there, never here and never in
 * the page. Reached both by the live `setTimeout` loop and by the eviction-net
 * alarm after a worker death.
 *
 * `truncated` is recovered from the store, where `handleBriefStart` wrote it
 * with the `running` phase. `skipped` still is not: it is per-attempt
 * knowledge held by `handleBriefStart`'s call frame, which a resumed poll does
 * not have. The gateway's own `gaps` still carries the authoritative "2 of 3
 * sources" account, so a resumed run reports that shortfall from the report
 * rather than losing it — it just cannot re-name which local tab failed and why.
 */
export async function handleBriefPoll(deps: BriefDeps, id: string): Promise<BriefState> {
  const conn = await deps.connection();
  if (conn === null) {
    return { kind: "failed", id, reason: "not_paired" };
  }
  const stored = await deps.store.get(id, deps.now());
  if (stored === null) {
    // Expired or cleared under us. Emit nothing: there is no run to report on,
    // and a `failed` broadcast here would overwrite whatever the page is
    // legitimately showing.
    return { kind: "idle" };
  }
  return settleRun(deps, conn, id, {
    accepted: 0,
    skipped: [],
    truncated: stored.truncated ?? [],
    fedPassages: [],
  });
}

/**
 * Save on the user's explicit click.
 *
 * EVERY failure path here is `save-failed`, never `failed`. A brief the user is
 * reading must not vanish because the save they tried afterwards was refused —
 * and refusal is a real state, not a theoretical one: the gateway retains only
 * `MAX_RETAINED_TERMINAL_RUNS` finished runs and does not refresh the TTL on
 * access, so a brief left open for half an hour is genuinely no longer saveable.
 */
export async function handleBriefSave(deps: BriefDeps, id: string): Promise<BriefState> {
  const conn = await deps.connection();
  if (conn === null) {
    return emit(deps, { kind: "save-failed", id, reason: "not_paired" });
  }
  const nowMs = deps.now();
  const stored = await deps.store.get(id, nowMs);
  if (stored?.phase.kind !== "done") {
    return emit(deps, { kind: "save-failed", id, reason: "expired" });
  }
  const saved = await deps.client.saveBrief(conn.origin, conn.token, id);
  if (!saved.ok) {
    return emit(deps, { kind: "save-failed", id, reason: saved.reason });
  }
  await deps.log.update(id, { savedItemId: saved.itemId });
  const phase = stored.phase;
  await deps.store.put({ ...stored, phase: { ...phase, savedItemId: saved.itemId } }, nowMs);
  return emit(deps, {
    kind: "done",
    id,
    report: phase.report,
    skipped: [],
    truncated: stored.truncated ?? [],
    savedItemId: saved.itemId,
  });
}
