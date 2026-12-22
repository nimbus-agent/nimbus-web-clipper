/** Research-brief runs: their deps for the brief page and the panel, and the poll loop behind both. */

import { clearAlarm, ensureAlarm } from "../../browser/alarms.ts";
import { runCapture } from "../../browser/scripting.ts";
import { listCandidateTabs, tabUrl } from "../../browser/tabs.ts";
import { removePassage } from "../../shared/passage.ts";
import { createBrief, feedBriefSource, getBrief, runBrief, saveBrief } from "../brief-client.ts";
import { type BriefDeps, type BriefState, handleBriefPoll } from "../brief-handlers.ts";
import { appendLogEntry, updateLogEntry } from "../brief-log-store.ts";
import { getBriefRun, listBriefRuns, putBriefRun } from "../brief-run-store.ts";
import { captureTab } from "../capture-tab.ts";
import { getConnection } from "../connection-store.ts";
import { getOrigins } from "../origin-store.ts";
import { getPassages, updatePassages } from "../passage-store.ts";
import { POLL_START_MS, pairingChangedSince, pairingGeneration } from "./polling.ts";

/**
 * The eviction net for brief runs — NOT the poll cadence.
 *
 * Same split as {@link AGENT_POLL_ALARM}: `chrome.alarms` has a one-minute floor
 * while the live cadence is a `setTimeout` backoff, so this only resumes runs
 * whose worker died. The floor matters more here than for agent lanes, because
 * synthesis over up to 4 MB of source text can genuinely outlast a worker.
 */
export const BRIEF_POLL_ALARM = "nimbus-brief-poll";

/** Slower ceiling than the agent lanes' `POLL_MAX_MS`: synthesis over up to 4 MB
 *  of source text runs for tens of seconds, so backing off further costs nothing
 *  on loopback and saves a lot of pointless polls. */
const BRIEF_POLL_MAX_MS = 5_000;

/** Brief runs being polled by an in-worker loop, keyed by run id. Mirrors
 *  `activeAgentPolls`: without it the alarm's resume double-polls a run whose
 *  `setTimeout` loop is alive, since Chrome fires a periodic alarm whether or
 *  not the worker died. */
const activeBriefPolls = new Set<string>();

export const briefDeps: BriefDeps = {
  now: () => Date.now(),
  listTabs: listCandidateTabs,
  origins: getOrigins,
  // ALWAYS readable, never the remembered clip shape: a brief (and the panel's
  // Ask, which spreads these deps) reads a page's article, not its chrome.
  // Non-interactive: a brief reads tabs the user is not looking at, so it never
  // clicks a page's transcript button or switches a caption track. The panel's
  // Ask overrides this — see `panelBriefDeps`.
  capture: (tabId, expectedUrl) =>
    captureTab({ tabUrl, runCapture }, tabId, "article", expectedUrl, "readable", {
      interactive: false,
    }),
  passages: getPassages,
  // BY IDENTITY: each fed passage is dropped by the instant it was captured,
  // through the same `removePassage` the composer's per-passage remove uses.
  // Dropping the whole group would also destroy anything the user collected
  // while the run was still feeding, which never left — see `FedPassages`.
  //
  // Every page in ONE read-modify-write, not one write per page: each removal is
  // by identity, so a write that lands leaves the collection exactly as one write
  // per page did, and the store is written once, not once per page. A refusal
  // (`updatePassages` resolves `storage-full` for a failed read or write; it does
  // not reject) now keeps EVERY fed page's passages, where one write per page kept
  // only the refused page's. `forgetFed` keeps the run alive either way.
  forgetPassages: async (fed) => {
    await updatePassages((all) => {
      let kept = all;
      for (const { url, ats } of fed) {
        for (const at of ats) {
          kept = removePassage(kept, url, at);
        }
      }
      return { ok: true, all: kept };
    });
  },
  connection: async () => {
    const conn = await getConnection();
    return conn === null ? null : { origin: conn.origin, token: conn.token };
  },
  client: { createBrief, feedBriefSource, runBrief, getBrief, saveBrief },
  store: { get: getBriefRun, put: putBriefRun },
  log: { append: appendLogEntry, update: updateLogEntry },
  onState: (state) => {
    broadcastBriefState(state);
  },
  pairingGeneration: () => pairingGeneration,
};

/**
 * The brief engine as the in-page panel drives it (Phase 1.1).
 *
 * Three differences from `briefDeps`, all load-bearing. Its capture is
 * interactive (see there). Every write is stamped `surface: "panel"`, so the tick and the alarm's resume know the run is the
 * panel's. And `onState` NEVER broadcasts: a `brief-state` broadcast lands on
 * an open brief page, which would replace what it shows with the panel's run.
 * It only starts the poll loop — the one thing `broadcastBriefState` did that
 * a panel run still needs. The panel polls `brief-state` itself.
 */
export const panelBriefDeps: BriefDeps = {
  ...briefDeps,
  // Interactive, unlike a brief: the user asked from the tab they are looking
  // at, so its transcript may be opened (and closed again) for the answer.
  capture: (tabId, expectedUrl) =>
    captureTab({ tabUrl, runCapture }, tabId, "article", expectedUrl, "readable"),
  store: {
    get: getBriefRun,
    put: (run, nowMs) => putBriefRun({ ...run, surface: "panel" }, nowMs),
  },
  onState: (state) => {
    if (state.kind === "running") {
      startBriefPollLoop(state.id);
    }
  },
};

/**
 * Push a state to the brief page if it is open, and keep the loop alive.
 *
 * A broadcast with no listener rejects ("Receiving end does not exist"), which
 * is the normal case with the page closed — swallowed, because the store is
 * still correct and reopening the page reads it.
 */
function broadcastBriefState(state: BriefState): void {
  chrome.runtime.sendMessage({ kind: "brief-state", state }).catch(() => undefined);
  if (state.kind === "running") {
    startBriefPollLoop(state.id);
  }
}

function scheduleBriefPoll(id: string, delayMs: number, generation: number): void {
  setTimeout(() => {
    tickBriefPoll(id, delayMs, generation).catch(() => {
      activeBriefPolls.delete(id);
    });
  }, delayMs);
}

/** One poll, then either reschedule or stop. Honours `pairingGeneration` for the
 *  same reason `tickAgentPoll` does: a poll that outlives its pairing must write
 *  nothing, not even a terminal state.
 *
 *  The stored run is read FIRST, to learn whose run it is: a panel run is polled
 *  under `panelBriefDeps` and never broadcast (see there). A run that is gone is
 *  dropped without a poll or a broadcast. And an `idle` answer — the run vanished
 *  between this read and the handler's own — is never broadcast either: it would
 *  blank whatever an open brief page is showing. */
async function tickBriefPoll(id: string, delayMs: number, generation: number): Promise<void> {
  if (pairingChangedSince(generation)) {
    activeBriefPolls.delete(id);
    return;
  }
  const stored = await getBriefRun(id, Date.now());
  if (pairingChangedSince(generation)) {
    activeBriefPolls.delete(id);
    return;
  }
  if (stored === null) {
    activeBriefPolls.delete(id);
    await disarmBriefAlarmIfIdle();
    return;
  }
  const isPanel = stored.surface === "panel";
  const state = await handleBriefPoll(isPanel ? panelBriefDeps : briefDeps, id);
  if (pairingChangedSince(generation)) {
    activeBriefPolls.delete(id);
    return;
  }
  if (state.kind === "running") {
    scheduleBriefPoll(id, Math.min(delayMs * 2, BRIEF_POLL_MAX_MS), generation);
    return;
  }
  activeBriefPolls.delete(id);
  if (!isPanel && state.kind !== "idle") {
    chrome.runtime.sendMessage({ kind: "brief-state", state }).catch(() => undefined);
  }
  await disarmBriefAlarmIfIdle();
}

/** Start the in-worker loop for a run now `running`. Idempotent per id, and the
 *  one place the eviction net is armed. */
function startBriefPollLoop(id: string): void {
  if (activeBriefPolls.has(id)) {
    return;
  }
  activeBriefPolls.add(id);
  ensureAlarm(BRIEF_POLL_ALARM, 1).catch(() => undefined);
  scheduleBriefPoll(id, POLL_START_MS, pairingGeneration);
}

/**
 * Clear the alarm ONLY when nothing is left running.
 *
 * Clearing whenever *a* run reaches a terminal state would disarm the net for a
 * second brief still in flight — and two can overlap, since the gateway allows
 * three concurrent runs.
 */
async function disarmBriefAlarmIfIdle(): Promise<void> {
  const runs = await listBriefRuns(Date.now()).catch(() => []);
  if (runs.some((r) => r.phase.kind === "running")) {
    return;
  }
  await clearAlarm(BRIEF_POLL_ALARM).catch(() => undefined);
}

/** The alarm's job: after a real eviction `activeBriefPolls` was wiped with the
 *  rest of module state, so poll every still-running brief once, immediately. */
export async function resumeBriefPolls(): Promise<void> {
  const running = (await listBriefRuns(Date.now())).filter((r) => r.phase.kind === "running");
  await Promise.all(
    running
      .filter((run) => !activeBriefPolls.has(run.id))
      .map((run) => {
        activeBriefPolls.add(run.id);
        return tickBriefPoll(run.id, POLL_START_MS, pairingGeneration).catch(() => {
          activeBriefPolls.delete(run.id);
        });
      }),
  );
  await disarmBriefAlarmIfIdle();
}
