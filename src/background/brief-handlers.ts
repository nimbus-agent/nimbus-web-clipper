// src/background/brief-handlers.ts
// The staged brief protocol, as pure orchestration over injected deps.
//
// The worker's routes for these messages (service-worker/brief-routes.ts) only
// check the message and delegate here.
import { BRIEF_CAPS, buildCreateBody } from "../shared/brief.ts";
import type { BriefStartRequest } from "../shared/messages.ts";
import { groupPassages } from "../shared/passage.ts";
import { type BriefDeps, type BriefState, emit, putPhase } from "./brief-handlers/protocol.ts";
import { settleRun } from "./brief-handlers/settle.ts";
import { declare, type FeedResult, feedAll, pickSources } from "./brief-handlers/sources.ts";
import { BRIEF_RUN_TTL_MS } from "./brief-run-store.ts";

export type {
  BriefDeps,
  BriefState,
  FedPassages,
  SkippedSource,
} from "./brief-handlers/protocol.ts";
export { handleBriefPoll, handleBriefSave } from "./brief-handlers/settle.ts";
export { type BriefTabsResult, handleBriefTabs } from "./brief-handlers/sources.ts";

/**
 * The `running` write, carrying what was shortened to fit — ONE write, so the
 * worker's later poll (which has no `fed` of its own) can still report it.
 */
async function putRunning(
  deps: BriefDeps,
  id: string,
  truncated: readonly string[],
): Promise<void> {
  const nowMs = deps.now();
  const existing = await deps.store.get(id, nowMs);
  if (existing === null) {
    return;
  }
  await deps.store.put(
    {
      ...existing,
      phase: { kind: "running" },
      ...(truncated.length === 0 ? {} : { truncated }),
    },
    nowMs,
  );
}

/**
 * The `hint` a create failure may carry, as a spreadable part.
 *
 * Absent rather than `undefined` when there is none: `BriefState` declares
 * `hint` optional, and `exactOptionalPropertyTypes` treats a present-but-
 * undefined key as a different thing from a missing one.
 */
function hintPart(created: { readonly reason: string; readonly hint?: string }): { hint?: string } {
  return created.hint === undefined ? {} : { hint: created.hint };
}

/**
 * Drop the passages this run actually sent, never failing the run over it.
 *
 * `try`/`catch`, not `.catch()`: a storage failure here must never turn a
 * live run into a reported failure, and `.catch()` alone only covers a
 * rejected promise — not a dep that throws synchronously.
 */
async function forgetFed(deps: BriefDeps, fed: FeedResult): Promise<void> {
  if (fed.fedPassages.length === 0) {
    return;
  }
  try {
    await deps.forgetPassages(fed.fedPassages);
  } catch {
    // Swallowed deliberately: see above.
  }
}

/**
 * Create → capture → feed → run → poll.
 *
 * The order matters: every picked source is DECLARED at create even though a
 * tab may fail to capture, because `BriefRun.declared` is fixed at create and
 * the gateway reports the shortfall in the report's `gaps` ("2 of 3").
 * Capturing first and declaring only the survivors would hide it.
 */
export async function handleBriefStart(
  deps: BriefDeps,
  req: BriefStartRequest,
): Promise<BriefState> {
  const generation = deps.pairingGeneration();
  const unpaired = (): boolean => deps.pairingGeneration() !== generation;
  // Returned, never emitted: the caller's own reply carries it, and a broadcast
  // would describe a pairing the browser has already left.
  const leftPairing: BriefState = { kind: "failed", reason: "not_paired" };
  const conn = await deps.connection();
  if (conn === null) {
    return emit(deps, { kind: "failed", reason: "not_paired" });
  }
  const tabs = await deps.listTabs();
  const groups = groupPassages(await deps.passages());
  const picked = pickSources(req.picks, tabs.named, groups);
  const sources = picked.slice(0, BRIEF_CAPS.maxSources);
  if (sources.length === 0) {
    return emit(deps, { kind: "failed", reason: "no_sources" });
  }

  const created = await deps.client.createBrief(
    conn.origin,
    conn.token,
    buildCreateBody(req.question, sources.map(declare), req.useIndex),
  );
  if (unpaired()) {
    return leftPairing;
  }
  if (!created.ok) {
    return emit(deps, {
      kind: "failed",
      reason: created.reason,
      ...hintPart(created),
    });
  }

  const id = created.id;
  const nowMs = deps.now();
  await deps.store.put(
    {
      id,
      question: req.question,
      declared: sources.map(declare),
      phase: { kind: "feeding", received: 0, expected: created.expected },
      expiresAtMs: nowMs + BRIEF_RUN_TTL_MS,
    },
    nowMs,
  );
  emit(deps, { kind: "feeding", id, received: 0, expected: created.expected });

  const fed = await feedAll(deps, conn, id, sources, created.expected, unpaired);
  if (unpaired()) {
    return leftPairing;
  }
  if (fed.accepted === 0) {
    await putPhase(deps, id, { kind: "failed", reason: "no_sources_captured" });
    return emit(deps, {
      kind: "failed",
      id,
      reason: "no_sources_captured",
      ...(fed.skipped.length === 0 ? {} : { skipped: fed.skipped }),
    });
  }

  const started = await deps.client.runBrief(conn.origin, conn.token, id);
  if (!started.ok) {
    await putPhase(deps, id, { kind: "failed", reason: started.reason });
    return emit(deps, { kind: "failed", id, reason: started.reason });
  }

  // The log entry is written HERE — when `/run` is accepted, which is the moment
  // of egress — not when the report arrives. A run that fails during synthesis
  // still sent its source text, so it still gets an entry.
  await deps.log.append({
    runId: id,
    at: deps.now(),
    question: req.question,
    sourceCount: fed.accepted,
    truncatedCount: fed.truncated.length,
    usedIndex: req.useIndex,
  });
  // Cleared HERE, not on the report: this is the moment the text left. Leaving
  // them would mean the next brief silently re-sends text already sent. A run
  // that failed before this line keeps everything, because nothing left.
  await forgetFed(deps, fed);
  // After the log and the forget — the text left either way — but before the
  // run is stored or polled: that would be a run of a pairing already left.
  if (unpaired()) {
    return leftPairing;
  }
  await putRunning(deps, id, fed.truncated);
  emit(deps, { kind: "running", id });

  return settleRun(deps, conn, id, fed);
}
