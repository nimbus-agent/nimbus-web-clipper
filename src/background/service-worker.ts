// MV3 background service worker / Firefox event page. Owns the bearer token and all
// gateway I/O; the popup, options page, and injected panel reach it via messages. It
// also owns the offline retry queue: it drains on a chrome.alarms tick (the alarm is
// live only while the queue is non-empty), on startup, and on popup retries, and it
// keeps the toolbar badge in sync with the pending count.
import { setBadgeBackground, setBadgeCount, setBadgeText } from "../browser/action.ts";
import { addAlarmListener, clearAlarm, ensureAlarm, rearmAlarm } from "../browser/alarms.ts";
import { addCommandListener } from "../browser/commands.ts";
import { addMenuClickListener, createMenu, removeAllMenus } from "../browser/context-menus.ts";
import { hasOrigin } from "../browser/permissions.ts";
import {
  addInstalledListener,
  addMessageListener,
  type MessageSender,
} from "../browser/runtime.ts";
import {
  deliverIntent,
  injectPanel,
  probeContentType,
  runCapture,
  showCue,
  showPalette,
  showToast,
} from "../browser/scripting.ts";
import {
  activeTab,
  addNavigationListener,
  addTabClosedListener,
  listCandidateTabs,
  openExtensionPage,
  type TabNavigation,
  tabInfo,
  tabUrl,
} from "../browser/tabs.ts";
import { doraPagePath } from "../shared/dora.ts";
import type { ItemUrlMap, LaneFindings } from "../shared/findings.ts";
import { gapsOfBrief, laneFindingsFrom, synthesisFrom } from "../shared/findings-guards.ts";
import { isObject } from "../shared/is-object.ts";
import {
  type AgentStateResponse,
  type ClipPdfPageRequest,
  type ClipPdfRequest,
  type ClipPdfResponse,
  type ClipRequest,
  type ClipResponse,
  isAgentRunRequest,
  isAgentStateRequest,
  isAskPageRequest,
  isBriefPanelLatestRequest,
  isBriefPanelStartRequest,
  isBriefStartRequest,
  isCaptureRequest,
  isClipLookupRequest,
  isClipPdfPageRequest,
  isClipPdfRequest,
  isClipRequest,
  isConnectionStatusRequest,
  isCueOpenRequest,
  isDeployPreflightRequest,
  isDiscoverRequest,
  isDoraMetricsRequest,
  isEgressProveRequest,
  isEgressVerifyRequest,
  isEgressWindowRequest,
  isFetchRequest,
  isIncidentRequest,
  isIncidentsHintDismissRequest,
  isMetricsStatsRequest,
  isOpenDoraRequest,
  isPairRequest,
  isPaletteIntentRequest,
  isPassageClearRequest,
  isPassageDropRequest,
  isPrereviewDismissRequest,
  isPrereviewRequest,
  isQueueListRequest,
  isQueueRemoveRequest,
  isQueueRetryRequest,
  isQuickClipRequest,
  isRecogniseRequest,
  isRelatedRequest,
  isResolveRequest,
  isServiceBindingsCheckRequest,
  isServiceBindingsListRequest,
  isServiceBindRequest,
  isServiceUnbindRequest,
  isTagHistoryClearRequest,
  isUnpairRequest,
  type QueueResponse,
  rebuildClipPdfPageRequest,
  type TagHistoryClearResponse,
} from "../shared/messages.ts";
import type { PanelIntent, PanelSelection } from "../shared/panel-host.ts";
import { removeGroup, removePassage } from "../shared/passage.ts";
import { removeSameItem } from "../shared/queue.ts";
import type { AgentError, AgentLane, LaneState, Recognition } from "../shared/types.ts";
import {
  AGENT_RUN_CACHE_TTL_MS,
  clearRuns,
  type RunSubject,
  type StoredRun,
  getRun as storeGetRun,
  listRunning as storeListRunning,
  putItemUrls as storePutItemUrls,
  putRun as storePutRun,
} from "./agent-run-store.ts";
import { fetchAgentRoster } from "./agents-capability.ts";
import { type AmbientDeps, decideAmbient } from "./ambient.ts";
import { getAmbientHosts } from "./ambient-prefs.ts";
import { createBrief, feedBriefSource, getBrief, runBrief, saveBrief } from "./brief-client.ts";
import {
  type BriefDeps,
  type BriefState,
  handleBriefPoll,
  handleBriefSave,
  handleBriefStart,
  handleBriefTabs,
} from "./brief-handlers.ts";
import { appendLogEntry, clearLog, readLog, updateLogEntry } from "./brief-log-store.ts";
import {
  clearBriefRuns,
  getBriefRun,
  latestPanelRun,
  listBriefRuns,
  putBriefRun,
} from "./brief-run-store.ts";
import { getCaptureShape } from "./capture-shape-pref.ts";
import { captureTab } from "./capture-tab.ts";
import { getQueue, updateQueue } from "./clip-queue-store.ts";
import {
  clearConnection,
  getConnection,
  markClipSuccess,
  markStale,
  setConnection,
} from "./connection-store.ts";
import { readConnectorHealth as storeReadConnectorHealth } from "./connector-health-store.ts";
import { fetchServiceResolution } from "./deploy-client.ts";
import {
  type DeployDeps,
  handleDeployPreflight,
  handleServiceBind,
  handleServiceBindingsCheck,
  handleServiceBindingsList,
  handleServiceUnbind,
} from "./deploy-handlers.ts";
import { handleDoraMetrics, handleMetricsStats } from "./dora-handlers.ts";
import { listEgress, proveEgressWindow, verifyEgress } from "./egress-client.ts";
import {
  type EgressDeps,
  handleEgressProve,
  handleEgressVerify,
  handleEgressWindow,
} from "./egress-handlers.ts";
import { showFeedback } from "./feedback.ts";
import {
  confirmPair,
  fetchItem,
  getAgentRun,
  getConnectors,
  invokeAgent,
  postClip,
  postRelated,
  probeHealth,
  resolveFile,
  resolveItem,
  resolveItemIds,
} from "./gateway-client.ts";
import {
  handleAgentRun,
  handleAgentState,
  handleCapture,
  handleClip,
  handleClipLookup,
  handleConnectionStatus,
  handleDiscover,
  handleFetch,
  handlePair,
  handleQueueList,
  handleQueueRemove,
  handleQueueRetry,
  handleRecognise,
  handleRelated,
  handleResolve,
  handleUnpair,
} from "./handlers.ts";
import { type RawScopeGap, withLabel } from "./http-json.ts";
import { getIncidentRecord } from "./incident-client.ts";
import {
  handleIncident,
  handleIncidentsHintDismiss,
  type IncidentDeps,
} from "./incident-handlers.ts";
import { isIncidentsHintDismissed, setIncidentsHintDismissed } from "./incidents-hint-pref.ts";
import { itemIdsOf, resolveItemUrls } from "./item-urls.ts";
import { menuAction, registerMenus } from "./menus.ts";
import { getOrigins } from "./origin-store.ts";
import { type OpenPaletteDeps, openPalette } from "./palette-open.ts";
import { collectPassage, type PassageCollectDeps } from "./passage-collect.ts";
import { getPassages, updatePassages } from "./passage-store.ts";
import { postClipPdf } from "./pdf-client.ts";
import {
  clipPdf,
  contentScriptPdfAllowed,
  isTopFrameContentScript,
  type PdfClipDeps,
} from "./pdf-clip.ts";
import { postPrereview } from "./prereview-client.ts";
import {
  handlePrereview,
  handlePrereviewDismiss,
  type PrereviewDeps,
} from "./prereview-handlers.ts";
import { isPrereviewHintDismissed, setPrereviewHintDismissed } from "./prereview-pref.ts";
import { isPreviewEnabled } from "./preview-pref.ts";
import { type FlushDeps, flushQueue } from "./queue-flush.ts";
import { type QuickClipDeps, quickClip } from "./quick-clip.ts";
import { clearPause, getPauseUntil, setPauseUntil } from "./rate-limit-pause.ts";
import { dropBinding, getBindings, putBinding } from "./service-binding-store.ts";
import { singleFlight } from "./single-flight.ts";
import { clearTagHistory, recordTags } from "./tag-history-store.ts";

const FLUSH_ALARM = "flush-clip-queue";

/**
 * The EVICTION NET, not the poll cadence.
 *
 * `chrome.alarms` has a ONE-MINUTE floor and agent runs finish in SECONDS, so an
 * alarm-driven poll would turn a two-second answer into a sixty-second wait. The
 * real cadence is the in-worker timer below, which runs while the worker is alive.
 * This alarm exists only so a run whose worker was evicted mid-flight is still
 * picked up and completed.
 */
export const AGENT_POLL_ALARM = "nimbus-agent-poll";
const POLL_START_MS = 500;
const POLL_MAX_MS = 2_000;

// The one place the rate-limit pause is written — and, for the same reason, the
// one place `stale` is set for EVERY clip path. Wrapping this seam — rather than
// threading a dependency through handleClip and flushQueue — keeps both of those
// pure and means a 429 or a 401 from ANY path (interactive clip, quick-clip, or
// the queue drain) is handled once. `clipDeps` and `flushDeps` both go through
// this single function, which is what makes it the right seam: the message
// router's `respond` wrap (below) catches only the routes it fronts — the panel
// lanes — and never sees quick-clip or the background drain at all. A storage
// failure here must never fail the clip itself.
const postClipPaced: FlushDeps["postClip"] = async (origin, token, payload) => {
  const r = await postClip(origin, token, payload);
  if (r.ok) {
    await endPause().catch(() => undefined);
  } else if (r.reason === "rate_limited") {
    await setPauseUntil(Date.now() + (r.retryAfterMs ?? 60_000)).catch(() => undefined);
  } else if (r.reason === "unauthorized") {
    // Only the pairing that sent the clip: a 401 landing after a re-pair is the
    // old token's, and must not flag the new one.
    await markStale({ origin, token }).catch(() => undefined);
  }
  return r;
};

// Clearing the stored pause is not enough on its own: the flush alarm is still on
// the delayed schedule armed for that pause, and ensureAlarm deliberately won't
// touch an alarm that already exists. Drop it on the transition so the next
// syncQueueState re-creates the plain periodic one.
async function endPause(): Promise<void> {
  if (await clearPause()) {
    await clearAlarm(FLUSH_ALARM);
  }
}

const flushDeps = {
  getConnection,
  getQueue,
  updateQueue,
  postClip: postClipPaced,
  pausedUntilMs: getPauseUntil,
  nowMs: () => Date.now(),
};

// Background drains (the periodic alarm and the cold-start drain) can fire together on
// a fresh wake; coalescing them through one in-flight guard stops the same clips being
// POSTed twice. The popup retry path stays direct — it is user-initiated and may carry
// a specific url / manual flag, and its writes are already serialized by updateQueue.
const backgroundFlush = singleFlight(() => flushQueue(flushDeps).then(syncQueueState));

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
async function syncQueueState(): Promise<void> {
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

// One clip pipeline for both entry points: the popup's `clip` message and the
// quick-clip (context menu / hotkey) route go through the same handler deps.
const clipDeps = {
  getConnection,
  postClip: postClipPaced,
  updateQueue,
  recordTags,
  nowMs: () => Date.now(),
};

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
async function reconcileAfterClip(res: ClipResponse | undefined): Promise<void> {
  try {
    await syncQueueState();
  } catch {
    if (res?.ok === false && res.queued === true) {
      await ensureAlarm(FLUSH_ALARM, 1).catch(() => undefined);
    }
  }
}

/**
 * `postClipPdf`, noted the way `postClipPaced` notes `postClip`: a 401 marks the
 * pairing stale on EVERY path (the hotkey's included, which never passes through
 * `wrapRespond`) and a 200 records the success — each on the pairing the request
 * was sent with only, so a reply that lands after a re-pair marks nothing. A
 * storage failure never fails the clip; the PDF post has no rate-limit pause and
 * no queue to feed.
 */
const postClipPdfTracked: PdfClipDeps["postClipPdf"] = async (origin, token, body) => {
  const r = await postClipPdf(origin, token, body);
  if (r.ok) {
    await markClipSuccess(Date.now(), { origin, token }).catch(() => undefined);
    // A bookmark of this page still waiting in the queue would replay over the
    // text just saved (both key the same item): drop it, then repaint the badge.
    await updateQueue((q) => removeSameItem(q, body.url))
      .then(syncQueueState)
      .catch(() => undefined);
  } else if (r.reason === "unauthorized") {
    await markStale({ origin, token }).catch(() => undefined);
  }
  return r;
};

/**
 * The PDF clip's deps. Its `clip` is the bookmark fallback, and takes the same
 * steps `clipThenReply` does: note a success, then reconcile the badge and the
 * flush alarm (a bookmark that queued needs its wakeup) — in a `finally`, as the
 * reconcile never rejects and a rejected clip still syncs.
 */
function pdfClipDeps(rememberTags: boolean): PdfClipDeps {
  return {
    getConnection,
    recordTags,
    tabInfo,
    postClipPdf: postClipPdfTracked,
    clip: async (req) => {
      let res: ClipResponse | undefined;
      try {
        // Pinned to one read of the pairing, so the success is noted on the
        // pairing the bookmark was sent with and never on one paired since.
        const conn = await getConnection();
        res = await handleClip({ ...clipDeps, getConnection: async () => conn }, req, rememberTags);
        if (res.ok && conn !== null) {
          markClipSuccess(Date.now(), conn).catch(() => undefined);
        }
        return res;
      } finally {
        await reconcileAfterClip(res);
      }
    },
    nowMs: () => Date.now(),
  };
}

// The pure handlers work with a domain-shaped run (no `expiresAtMs`); this is the
// one place "now" is read and the TTL applied, mirroring how postClipPaced wraps
// postClip with the side effects handleClip itself stays free of.
const agentStoreDeps = {
  getRun: (subject: RunSubject, lane: AgentLane) => storeGetRun(subject, lane, Date.now()),
  // The read, the freshness check and the write all happen inside the
  // store's own single-writer lock — see `putItemUrls`'s doc comment for why
  // that (and not a `getRun` here followed by a `putRun`) is the point.
  putItemUrls: (subject: RunSubject, lane: AgentLane, runId: string, itemUrls: ItemUrlMap) =>
    storePutItemUrls(subject, lane, runId, itemUrls, Date.now()),
};

// Bound here for the same reason `readConnectorHealth` is: `fetchAgentRoster` takes a
// deps object with its own `doFetch`, and `handleResolve`'s (and `handleAgentRun`'s)
// dep takes (origin, token). This is the one place the real implementation is wired.
const readAgentRoster = (origin: string, token: string) =>
  fetchAgentRoster({ origin, token, doFetch: fetch });

const agentRunDeps = {
  getOrigins,
  getConnection,
  resolveItem,
  invokeAgent,
  readAgentRoster,
  ...agentStoreDeps,
  // Persisting a `running` state is also the ONE place a run starts being polled:
  // wrapping the seam here (rather than threading a "start polling" call through
  // handleAgentRun) keeps the pure handler free of the side effect, exactly as
  // postClipPaced wraps postClip above.
  putRun: async (run: Omit<StoredRun, "expiresAtMs">): Promise<void> => {
    const stored: StoredRun = { ...run, expiresAtMs: Date.now() + AGENT_RUN_CACHE_TTL_MS };
    await storePutRun(stored, Date.now());
    if (stored.state.kind === "running") {
      await ensureAlarm(AGENT_POLL_ALARM, 1).catch(() => undefined);
      startAgentPollLoop(stored);
    }
  },
};

const agentStateDeps = { getOrigins, getConnection, resolveItem, ...agentStoreDeps };

// `readConnectorHealth` (connector-health-store.ts) takes `(deps, origin, nowMs)`;
// `handleResolve`'s dep takes the origin alone. This is the one place the store's
// own deps and the clock are bound, so a handler test can inject a one-argument
// fake and never has to know the store exists.
const readConnectorHealth = (origin: string) =>
  storeReadConnectorHealth({ getConnectors }, origin, Date.now());

// Runs currently being polled by an in-worker loop, keyed by runId. Lets the
// alarm's resume skip a run already being handled locally: unlike the eviction
// case the alarm exists for, Chrome fires a periodic alarm whether or not the
// worker was actually evicted, so without this guard every minute-tick would
// spawn a second, uncoordinated backoff loop for the same still-running run.
// A fresh worker start (real eviction, or this module reloading in tests) means
// an empty Set — exactly the case the alarm needs to be ABLE to resume into.
const activeAgentPolls = new Set<string>();

/**
 * Bumped whenever the pairing changes (a successful pair, or unpair) — see
 * `clearRunsAndBumpGeneration` below, the one place this is incremented.
 *
 * Defends against a poll outliving the pairing it started under: `clearRuns()`
 * empties the store, but a `tickAgentPoll` already awaiting `getConnection` or
 * `getAgentRun` completes AFTER that clear and would otherwise `putRun` a brief
 * from the gateway the browser has just left, silently repopulating the store
 * `clearRuns` just emptied. A poll captures this counter when it starts and
 * re-checks it after every await; a mismatch means the pairing moved on under
 * it, so it drops the run from `activeAgentPolls` and writes nothing — not even
 * a terminal `failed` state, which would be exactly the same kind of write this
 * exists to stop.
 *
 * Deliberately a plain module-level integer, not a new abstraction — the
 * simplest thing that lets a poll tell "my pairing" from "the current one".
 */
let pairingGeneration = 0;

/**
 * The wire's `failed` status is a NORMAL terminal outcome — the transport
 * worked and the gateway is healthy, the agent itself just could not produce
 * an answer — so it maps to `agent_failed`, never `server_error` (that reason
 * is reserved for a genuinely failed CALL). `failureReason` is the gateway's
 * own free-text explanation of why, and is OPTIONAL on the wire (upstream
 * omits the key entirely rather than sending an empty one); carried through as
 * `detail` when it is present and non-blank, omitted (never `detail:
 * undefined`) otherwise. `scopeGap`, when present, needs the device label
 * attached — only `service-worker.ts` holds a `Connection` here — through the
 * same `withLabel` the handlers attach it with.
 */
function terminalLaneState(
  result:
    | {
        readonly ok: true;
        readonly status: "done";
        readonly brief: string;
        readonly findings?: unknown;
        readonly synthesis?: unknown;
      }
    | { readonly ok: true; readonly status: "failed"; readonly failureReason?: string }
    | { readonly ok: false; readonly reason: AgentError; readonly scopeGap?: RawScopeGap },
  label: string,
  lane: AgentLane,
): LaneState {
  if (result.ok) {
    if (result.status === "done") {
      // The one place `unknown` becomes typed. `gaps` and `synthesis` are read
      // without reference to the lane — both are universal — so they survive a
      // lane whose findings arm does not exist yet (none today; every lane has one).
      const gaps = gapsOfBrief(result.findings);
      const synthesis = synthesisFrom(result.synthesis);
      const findings = laneFindingsFrom(lane, result.findings);
      return {
        kind: "done",
        brief: result.brief,
        ...(gaps === undefined ? {} : { gaps }),
        ...(findings === undefined ? {} : { findings }),
        ...(synthesis === undefined ? {} : { synthesis }),
      };
    }
    return result.failureReason === undefined || result.failureReason.trim() === ""
      ? { kind: "failed", reason: "agent_failed" }
      : { kind: "failed", reason: "agent_failed", detail: result.failureReason };
  }
  const scopeGap = withLabel(label, result.scopeGap);
  return scopeGap === undefined
    ? { kind: "failed", reason: result.reason }
    : { kind: "failed", reason: result.reason, scopeGap };
}

/** The reason the loop is STILL GOING as of the last tick — i.e. what it would
 *  mean to give up right now. `"running"` covers both "never polled yet" and
 *  "the gateway keeps saying running": either way, hitting expiry with no
 *  failure ever observed means the run outlived its own TTL, and `stale` is
 *  the honest answer (re-issue is exactly what `stale` means). A transient
 *  `unreachable`/`server_error` carries forward as itself, so giving up at
 *  expiry reports the failure actually observed, not an invented one. */
type PollContinueReason = "running" | "unreachable" | "server_error";

/** True once `pairingGeneration` has moved on from the value a poll captured
 *  when it started — see that counter's own doc comment. */
function pairingChangedSince(generation: number): boolean {
  return generation !== pairingGeneration;
}

/**
 * One poll attempt, right now (no delay). `running` and a transient
 * `unreachable`/`server_error` both reschedule via `scheduleAgentPoll` — the
 * run keeps its slot in `activeAgentPolls` while looping. Every other outcome
 * (`done`, the wire's `failed`, or any other `AgentError` — `unauthorized`,
 * `insufficient_scope`, `stale`, …) is terminal: it is written to the store and
 * the loop stops. A `stale` result is terminal like the rest and, per the
 * `AGENT_ERRORS` doc comment, must never trigger a fresh invoke on its own —
 * only an explicit `agent-run` (a lane expand or Re-run) may do that.
 *
 * BOTH give-up paths — expiry, and no connection to poll with — persist a
 * terminal state rather than returning silently. Silently leaving `running` in
 * the store is what C2.1's "never a silent empty lane" done-when exists to
 * rule out: `handleAgentState` would keep answering the CACHED `running` state
 * until the TTL lapsed, then fall back to `collapsed` — a spinner that quietly
 * becomes an empty lane, having told the user nothing.
 */
async function tickAgentPoll(
  run: StoredRun,
  delayMs: number,
  lastReason: PollContinueReason,
  generation: number,
): Promise<void> {
  // Checked BEFORE the expiry give-up below on purpose: that path also writes
  // (a terminal `stale`/`unreachable`/`server_error` state), and a poll whose
  // pairing has moved on must not write ANYTHING — see pairingGeneration's doc
  // comment.
  if (pairingChangedSince(generation)) {
    activeAgentPolls.delete(run.runId);
    return;
  }
  if (run.expiresAtMs <= Date.now()) {
    activeAgentPolls.delete(run.runId);
    await agentRunDeps.putRun({
      subject: run.subject,
      lane: run.lane,
      runId: run.runId,
      state: { kind: "failed", reason: lastReason === "running" ? "stale" : lastReason },
    });
    return;
  }
  const conn = await getConnection();
  // Re-checked after every await in this function, not only at entry: the
  // whole point is a pairing change that happens WHILE one of these is in
  // flight.
  if (pairingChangedSince(generation)) {
    activeAgentPolls.delete(run.runId);
    return;
  }
  if (conn === null) {
    // No connection to poll with: unlike a transient gateway failure, waiting
    // it out buys nothing — only the user re-pairing can fix this, and Re-run
    // (task 6's own handlers.ts change) is exactly what lets them retry once
    // they have.
    activeAgentPolls.delete(run.runId);
    await agentRunDeps.putRun({
      subject: run.subject,
      lane: run.lane,
      runId: run.runId,
      state: { kind: "failed", reason: "not_paired" },
    });
    return;
  }
  const result = await getAgentRun(conn.origin, conn.token, run.runId);
  if (pairingChangedSince(generation)) {
    activeAgentPolls.delete(run.runId);
    return;
  }
  if (result.ok && result.status === "running") {
    scheduleAgentPoll(run, Math.min(POLL_MAX_MS, delayMs * 1.5), "running", generation);
    return;
  }
  if (!result.ok && (result.reason === "unreachable" || result.reason === "server_error")) {
    scheduleAgentPoll(run, Math.min(POLL_MAX_MS, delayMs * 1.5), result.reason, generation);
    return;
  }
  activeAgentPolls.delete(run.runId);
  const state = terminalLaneState(result, conn.label, run.lane);
  await agentRunDeps.putRun({ subject: run.subject, lane: run.lane, runId: run.runId, state });
  // Fire-and-forget, deliberately NOT awaited: the reader is waiting on the
  // brief just stored above, not on a set of links, and a slow or hanging
  // `resolve-ids` call must never delay that answer landing — see this
  // phase's design spec §2 and the report this task's brief calls for. `why`,
  // `glossary`, `decisions`, `impact`, `ownership` and `oncall` all short-circuit inside
  // `resolveAndPersistItemUrls` via `itemIdsOf` returning `[]`, so this costs
  // nothing on any lane but `expert`/`catchup`.
  if (state.kind === "done" && state.findings !== undefined) {
    void resolveAndPersistItemUrls(run, state.findings, conn.origin, conn.token, generation).catch(
      () => undefined,
    );
  }
}

/**
 * The second half of a completed `expert`/`catchup` run: resolve its item ids
 * against `/v1/items/resolve-ids` and persist the map alongside the run — a
 * SECOND store write, after the terminal one `tickAgentPoll` already made
 * (design spec §2, §5). Never awaited by the caller; see that call site's own
 * comment for why.
 *
 * Every failure here — nothing to resolve, an older/un-scoped gateway, a
 * network error — ends in "write nothing", exactly as `resolveItemUrls`
 * itself promises: a lane rendering titles as plain text is this phase's
 * NORMAL state, not a degraded one.
 *
 * `pairingChangedSince` is re-checked before AND after the network call,
 * mirroring every other await in `tickAgentPoll` — a pairing change while
 * this is in flight must write nothing, or it would repopulate the store a
 * `clearRuns()` on unpair already emptied (see that counter's own doc
 * comment). Attaching the map itself goes through `putItemUrls`, which does
 * its own read-verify-write ATOMICALLY inside the store's single-writer lock
 * — not a `getRun` here followed by a `putRun` — because a Re-run (task 6)
 * can start a fresh invocation for the same subject+lane while this is in
 * flight, and a plain read out here would leave a gap a Re-run's write could
 * land in and be silently clobbered by. See `putItemUrls`'s own doc comment.
 */
async function resolveAndPersistItemUrls(
  run: StoredRun,
  findings: LaneFindings,
  origin: string,
  token: string,
  generation: number,
): Promise<void> {
  const ids = itemIdsOf(findings);
  if (ids.length === 0 || pairingChangedSince(generation)) {
    return;
  }
  const itemUrls = await resolveItemUrls({ origin, token, resolveItemIds }, ids);
  if (Object.keys(itemUrls).length === 0 || pairingChangedSince(generation)) {
    return;
  }
  await agentRunDeps.putItemUrls(run.subject, run.lane, run.runId, itemUrls);
}

/** Schedule the NEXT poll attempt after `delayMs`. Real `setTimeout`, not
 *  `chrome.alarms` — see `AGENT_POLL_ALARM`'s doc comment for why. `generation`
 *  is the pairing generation the run was started under, carried forward
 *  unchanged from tick to tick — see `pairingGeneration`'s doc comment. */
function scheduleAgentPoll(
  run: StoredRun,
  delayMs: number,
  lastReason: PollContinueReason,
  generation: number,
): void {
  setTimeout(() => {
    tickAgentPoll(run, delayMs, lastReason, generation).catch(() => {
      activeAgentPolls.delete(run.runId);
    });
  }, delayMs);
}

/** Start the in-worker loop for a freshly-persisted `running` run. Idempotent
 *  per runId via `activeAgentPolls` — see its own doc comment. Captures the
 *  CURRENT pairing generation: this run belongs to whichever pairing is live
 *  right now. */
function startAgentPollLoop(run: StoredRun): void {
  if (activeAgentPolls.has(run.runId)) {
    return;
  }
  activeAgentPolls.add(run.runId);
  scheduleAgentPoll(run, POLL_START_MS, "running", pairingGeneration);
}

/**
 * The alarm's job: pick up whatever `listRunning` says is still going — which,
 * after a real eviction, is EVERYTHING (the module-local `activeAgentPolls` was
 * wiped along with the rest of module state) — and poll each ONCE, immediately
 * (no artificial delay: we don't know how long the worker was gone). A run
 * already tracked in `activeAgentPolls` is skipped, not double-polled — see its
 * doc comment. Clears the alarm once nothing is left running, so a periodic
 * alarm does not wake the worker forever for no reason.
 */
async function resumeAgentPolls(): Promise<void> {
  const running = await storeListRunning(Date.now());
  await Promise.all(
    running
      .filter((run) => !activeAgentPolls.has(run.runId))
      .map((run) => {
        activeAgentPolls.add(run.runId);
        // Captures the CURRENT pairing generation, same as startAgentPollLoop —
        // a resumed run is tracked against whichever pairing is live right now.
        return tickAgentPoll(run, POLL_START_MS, "running", pairingGeneration).catch(() => {
          activeAgentPolls.delete(run.runId);
        });
      }),
  );
  if ((await storeListRunning(Date.now())).length === 0) {
    await clearAlarm(AGENT_POLL_ALARM).catch(() => undefined);
  }
}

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

const briefDeps: BriefDeps = {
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
const panelBriefDeps: BriefDeps = {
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
async function resumeBriefPolls(): Promise<void> {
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

/**
 * The egress-ledger reads. No writer, deliberately — see egress-handlers.ts.
 */
const egressDeps: EgressDeps = {
  getConnection,
  listEgress,
  verifyEgress,
  proveEgressWindow,
};

// Two of the three deploy reads are unauthenticated (public read-only table);
// `resolveService` is a bearer read under the `resolve` scope, which is why the
// whole connection is injected rather than an origin.
const deployDeps: DeployDeps = {
  getConnection,
  getBindings,
  putBinding,
  dropBinding,
  resolveService: fetchServiceResolution,
  doFetch: fetch,
};

// The pre-review read (N8.1): a bearer call under the `prereview` scope, so the
// whole connection is injected, plus the configured origins the handler
// re-recognises the page against.
const prereviewDeps: PrereviewDeps = {
  getConnection,
  getOrigins,
  isHintDismissed: isPrereviewHintDismissed,
  setHintDismissed: setPrereviewHintDismissed,
  post: postPrereview,
  doFetch: fetch,
};

// The incident-record read (N8.2): a bearer call under the `incidents` scope,
// the same shape as `prereviewDeps` above.
const incidentDeps: IncidentDeps = {
  getConnection,
  getOrigins,
  isHintDismissed: isIncidentsHintDismissed,
  setHintDismissed: setIncidentsHintDismissed,
  get: getIncidentRecord,
  doFetch: fetch,
};

/**
 * The three ledger kinds, narrowed off the raw message by prefix.
 *
 * A prefix check plus a fan-out, exactly like `isBriefMessage` below and for the
 * same reason: the router is at Sonar's cognitive-complexity cap (S3776, 15), so
 * these three kinds arrive through ONE branch and are re-narrowed by their real
 * guards inside the fan-out.
 */
type EgressMessage = { readonly kind: string };

function isEgressMessage(v: unknown): v is EgressMessage {
  if (typeof v !== "object" || v === null) {
    return false;
  }
  const kind = (v as { kind?: unknown }).kind;
  return typeof kind === "string" && kind.startsWith("egress-");
}

async function routeEgressMessage(message: EgressMessage): Promise<unknown> {
  if (isEgressWindowRequest(message)) {
    return await handleEgressWindow(egressDeps, message);
  }
  if (isEgressVerifyRequest(message)) {
    return await handleEgressVerify(egressDeps, message);
  }
  if (isEgressProveRequest(message)) {
    return await handleEgressProve(egressDeps, message);
  }
  return { kind: message.kind, ok: false, reason: "server_error" };
}

/**
 * The six brief kinds, narrowed off the raw message.
 *
 * `id` is optional and only read by the two kinds that carry one; every other
 * field a caller might send is ignored. `brief-start`'s payload gets the real
 * guard (`isBriefStartRequest`) inside the fan-out, since it is the one that
 * drives injection.
 */
type BriefMessage = {
  readonly kind:
    | "brief-tabs"
    | "brief-start"
    | "brief-state"
    | "brief-save"
    | "brief-log"
    | "brief-log-clear";
  readonly id?: string;
};

function isBriefMessage(v: unknown): v is BriefMessage {
  if (typeof v !== "object" || v === null) {
    return false;
  }
  const kind = (v as { kind?: unknown }).kind;
  if (typeof kind !== "string" || !kind.startsWith("brief-")) {
    return false;
  }
  const id = (v as { id?: unknown }).id;
  return id === undefined || typeof id === "string";
}

/**
 * Fan-out for the six brief message kinds.
 *
 * A separate function, not six branches in the router: the router already carries
 * many branches, and has since been split into nine order-preserving slices
 * (`routeCapturePair` / `routeIndexReads` / `routeQueueAndConnection` /
 * `routeDeploy` / `routePrereview` / `routeIncident` / `routeDora` / `routePalette` / `routeSubRouters`) to stay under Sonar's cognitive-complexity cap
 * (S3776, 15) — having earlier needed `openPanelForCue` extracted for the same reason.
 */
async function routeBriefMessage(message: BriefMessage): Promise<unknown> {
  if (message.kind === "brief-tabs") {
    return handleBriefTabs(briefDeps);
  }
  if (message.kind === "brief-start") {
    return isBriefStartRequest(message)
      ? handleBriefStart(briefDeps, message)
      : ({ kind: "failed", reason: "invalid_request" } satisfies BriefState);
  }
  if (message.kind === "brief-save") {
    const id = message.id;
    return id === undefined
      ? ({ kind: "failed", reason: "invalid_request" } satisfies BriefState)
      : handleBriefSave(briefDeps, id);
  }
  if (message.kind === "brief-log") {
    return { entries: await readLog() };
  }
  if (message.kind === "brief-log-clear") {
    await clearLog();
    return { ok: true };
  }
  if (message.kind === "brief-state") {
    const id = message.id;
    return { run: id === undefined ? null : await getBriefRun(id, Date.now()) };
  }
  return { kind: "failed", reason: "unknown_brief_message" } satisfies BriefState;
}

/**
 * The collection's two mutations, narrowed off the raw message.
 *
 * Just the `kind`: unlike `BriefMessage`'s optional `id`, nothing else here is
 * read before the real guards (`isPassageDropRequest` / `isPassageClearRequest`)
 * re-narrow inside the fan-out.
 */
type PassageMessage = {
  readonly kind: "passage-drop" | "passage-clear";
};

/**
 * Is this one of the collection's two mutations?
 *
 * A prefix check like `isBriefMessage`'s, and for the same reason: the router is
 * at Sonar's cognitive-complexity cap, so these two kinds arrive through ONE
 * branch and are re-narrowed by their real guards inside the fan-out.
 */
function isPassageMessage(v: unknown): v is PassageMessage {
  if (typeof v !== "object" || v === null) {
    return false;
  }
  const kind = (v as { kind?: unknown }).kind;
  return kind === "passage-drop" || kind === "passage-clear";
}

/**
 * Apply a collection mutation and report whether it stuck.
 *
 * Every path goes through `updatePassages`, the store's one serialized
 * read-modify-write — a menu click collecting a passage and a composer click
 * dropping one can genuinely interleave.
 */
async function routePassageMessage(message: PassageMessage): Promise<{ ok: boolean }> {
  if (isPassageDropRequest(message)) {
    const { url, at } = message;
    const res = await updatePassages((all) => ({
      ok: true,
      // No `at` means the whole page: the row's own remove, not a passage's.
      all: at === undefined ? removeGroup(all, url) : removePassage(all, url, at),
    }));
    return { ok: res.ok };
  }
  if (isPassageClearRequest(message)) {
    const res = await updatePassages(() => ({ ok: true, all: [] }));
    return { ok: res.ok };
  }
  return { ok: false };
}

const quickClipDeps: QuickClipDeps = {
  activeTab,
  runCapture,
  captureShape: getCaptureShape,
  // The badge sync runs AFTER the response is settled, never gating it: the clip may
  // have enqueued (keep the count fresh), but a storage failure while syncing must
  // not turn a successful clip into a silent no-toast — `reconcileAfterClip` never
  // rejects. It is still awaited (the `finally` holds this promise until it is
  // done) so the queue count repaints BEFORE any badge flash — otherwise a late
  // sync would erase the flash. A rejected clip still syncs, with no outcome to
  // act on.
  clip: async (req) => {
    let res: ClipResponse | undefined;
    try {
      // `false`: a quick clip sends no tags, and nothing it sends is the user's typing.
      res = await handleClip(clipDeps, req, false);
      return res;
    } finally {
      await reconcileAfterClip(res);
    }
  },
  tabInfo,
  probe: probeContentType,
  // Tags are the popup's; a hotkey sends none and remembers none.
  clipPdf: (tabId, expectedUrl) => clipPdf(pdfClipDeps(false), tabId, [], false, expectedUrl),
  showFeedback: (tabId, state, restricted) =>
    showFeedback(
      { showToast, setBadgeText, restoreBadge: syncQueueState },
      tabId,
      state,
      restricted,
    ),
};

// Reuses the same `tabUrl`/`runCapture` seams `quickClipDeps.runCapture` and
// `captureTab` above already use, with "selection" and no `expectedUrl` — a
// menu click has no pinned page to be wrong about.
const passageCollectDeps: PassageCollectDeps = {
  capture: (tabId) => captureTab({ tabUrl, runCapture }, tabId, "selection"),
  update: updatePassages,
  showFeedback: (tabId, state, restricted) =>
    showFeedback(
      { showToast, setBadgeText, restoreBadge: syncQueueState },
      tabId,
      state,
      restricted,
    ),
  now: () => Date.now(),
};

// Unlike `openPanel`, the palette says so on a page it cannot open on (badge flash).
const openPaletteDeps: OpenPaletteDeps = {
  activeTab,
  getOrigins,
  showPalette,
  showFeedback: quickClipDeps.showFeedback,
};

// Menus are re-registered from scratch (removeAll first) so a reload/upgrade can't
// leave a duplicate id behind — chrome.contextMenus.create throws on a duplicate.
// Single-flighted because on a fresh install the startup sequence and onInstalled
// both register: interleaved removeAll/create pairs could otherwise hit a duplicate
// id and surface an unchecked runtime.lastError.
const registerContextMenus = singleFlight(
  async (): Promise<void> => await registerMenus({ removeAll: removeAllMenus, create: createMenu }),
);

// Both quick-clip routes fail closed like every other listener: the user-visible
// result is the toast/badge, and a rejection here has nowhere to be reported.
addInstalledListener(() => {
  registerContextMenus().catch(() => undefined);
});

/**
 * The ONE way the panel gets opened from INSIDE the service worker. Three
 * in-worker triggers converge here — the hotkey, the context menu's
 * `show-related` branch, and the ambient cue's `openPanelForCue` — so the
 * panel cannot behave differently depending on how it was summoned, which is
 * what C1.5 exists to prevent.
 *
 * The popup is a separate context and cannot reach this function at all — it
 * is its own bundle and calls `injectPanel` directly, then reports its own
 * failure ("Nimbus can't show related on browser system pages") rather than
 * failing silently like the callers below. So the popup's convergence with
 * this function is on *behavior*, not on a shared call site.
 *
 * A restricted page rejects injection; fail closed and silently, because there
 * is no surface to report on when the panel is the surface.
 */
function openPanel(tabId?: number): void {
  if (tabId !== undefined) {
    injectPanel(tabId).catch(() => undefined);
    return;
  }
  activeTab()
    .then((tab) => injectPanel(tab.id))
    .catch(() => undefined);
}

/** Which panel intent each selection menu entry sends. */
const SELECTION_MENU_INTENT = {
  "define-selection": "define",
  "related-to-selection": "related",
  "still-used-selection": "still-used",
} as const satisfies Record<string, PanelSelection["intent"]>;

/**
 * The three selection lane entries: hand the selected text to the panel in the clicked
 * tab, opening one if none is there (`deliverIntent` is what keeps that from
 * toggling an open panel shut).
 *
 * A missing `tabId` cannot be recovered from here. Unlike `openPanel`, which
 * falls back to the active tab, a selection belongs to ONE page — delivering it
 * to whichever tab happens to be active would put a term from one page into a
 * panel describing another. Doing nothing is the honest failure.
 *
 * Empty text falls back to opening the panel plainly: the browser only offers a
 * selection entry when there is a selection, so this is a browser-level
 * surprise, and the panel's own mount-time snapshot is a better guess than a
 * request built on nothing.
 */

function handleSelectionMenu(
  action: "define-selection" | "related-to-selection" | "still-used-selection",
  tabId: number | undefined,
  selectionText: string | undefined,
): void {
  if (tabId === undefined) {
    return;
  }
  if (selectionText === undefined || selectionText === "") {
    openPanel(tabId);
    return;
  }
  const intent = SELECTION_MENU_INTENT[action];
  deliverIntent(tabId, { kind: "selection", text: selectionText, intent }).catch(() => undefined);
}

addMenuClickListener((menuItemId, tabId, selectionText) => {
  const action = menuAction(menuItemId);
  if (action === null) {
    return;
  }
  // A switch on the action, not a ternary: a ternary has no exhaustiveness
  // check, so a future MenuAction member (e.g. a link/image clip entry) would
  // fall through the `default` silently rather than failing to compile. The
  // `never` assignment below is what turns "someone added a MenuAction arm
  // and forgot this switch" into a compile error instead of a page quietly
  // getting clipped as an article. This is the action→mode half of the same
  // guarantee `menuAction` already gives the id→action step by returning
  // `null` instead of defaulting — see its own doc comment.
  switch (action) {
    case "show-related":
      // The RIGHT-CLICKED tab, falling back to the active one. A right-click in a
      // non-focused window targets a different tab than tabs.query({active}), and
      // the activeTab grant belongs to the clicked tab — the same reasoning the
      // clip path already documents.
      openPanel(tabId);
      return;
    case "clip-article":
      quickClip(quickClipDeps, "article", tabId, true).catch(() => undefined);
      return;
    case "clip-selection":
      quickClip(quickClipDeps, "selection", tabId, true).catch(() => undefined);
      return;
    case "define-selection":
    case "related-to-selection":
    case "still-used-selection":
      handleSelectionMenu(action, tabId, selectionText);
      return;
    case "add-passage":
      // `tabId` is `number | undefined` here. Early return, never a `!`
      // (`noNonNullAssertion` is an error in this repo) and never the active tab
      // as a fallback: a right-click in a non-focused window targets a different
      // tab than `tabs.query({active})`, and the activeTab grant belongs to the
      // CLICKED tab — the same reasoning the clip path already documents.
      if (tabId === undefined) {
        return;
      }
      collectPassage(passageCollectDeps, tabId).catch(() => undefined);
      return;
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
});

/**
 * Open the panel for a cue click, in the tab the BROWSER says the message came
 * from — never a tab id from the message itself. The cue runs in the page, so a
 * payload-supplied tab id would be forgeable on a hostile site; `CueOpenRequest`
 * carries no payload at all for that reason. An undefined tab means the message
 * did not come from a tab (the popup or options page), which nothing here can
 * act on.
 *
 * Lives outside the message listener rather than inline: the listener is a flat
 * router (now nine order-preserving slices carrying many branches between
 * them), and a nested `if` inside one of them costs more cognitive complexity
 * than the branch itself (SonarCloud S3776, which this pushed to 16 against a
 * threshold of 15). The router routes; this decides.
 */
/**
 * The ONE place `pairingGeneration` is bumped: both `handlePair` (on a
 * confirmed new token) and `handleUnpair` call `clearRuns` — never anywhere
 * else — so wrapping this single seam covers both without touching either
 * handler. Bumped BEFORE the (async) clear itself, so the counter moves the
 * moment the pairing changes rather than after `clearRuns`'s own storage write
 * settles.
 */
/**
 * Bump the generation, then drop every cached answer from the gateway the
 * browser is leaving — agent lane briefs AND research-brief runs alike. A stored
 * report is one gateway's answer, and the next pairing may be a different one.
 *
 * The disclosure log is deliberately NOT cleared here: it records egress that
 * already happened, and a change of pairing does not make it un-happen. Only the
 * user's own "Clear this list" empties it.
 */
async function clearRunsAndBumpGeneration(): Promise<void> {
  pairingGeneration += 1;
  await clearRuns();
  await clearBriefRuns().catch(() => undefined);
}

function openPanelForCue(tabId: number | undefined): void {
  if (tabId === undefined) {
    return;
  }
  // Fire-and-forget: no response is sent, the cue does not wait, and the panel
  // appearing is the answer. A restricted page rejects injection — fail closed.
  openPanel(tabId);
}

/**
 * True when a response tells us the gateway rejected our token.
 *
 * Checked in ONE place rather than hooked into each handler: every route that can
 * 401 already reports it the same way, so a single wrap around `respond` cannot
 * drift, and adding a route later gets the behaviour for free.
 *
 * Except `clip-pdf`: `postClipPdfTracked` has already noted its 401 against the
 * pairing the request was sent with, and an unpinned mark here would flag a
 * pairing made while the PDF was downloading.
 */
function carriesUnauthorized(res: unknown): boolean {
  return (
    typeof res === "object" &&
    res !== null &&
    (res as { kind?: unknown }).kind !== "clip-pdf" &&
    (res as { reason?: unknown }).reason === "unauthorized"
  );
}

/** The reply callback every route is handed — the wrapped one, never `rawRespond`. */
type Respond = (res: unknown) => void;

/**
 * `null` when a route does not recognise the message, so the next one gets a
 * look; otherwise the value the listener must return — `true` to hold the
 * message channel open for an async reply, `false` when nothing will answer.
 */
type Routed = boolean | null;

/** The one place a 401 is noticed, wrapped around every route's replies. */
function wrapRespond(rawRespond: Respond): Respond {
  return (res: unknown): void => {
    if (carriesUnauthorized(res)) {
      // Fire-and-forget: the user's answer must not wait on a storage write, and
      // a failed write only means the flag is set on the next 401.
      //
      // `.catch` is REQUIRED, not decoration. `void` does not attach a rejection
      // handler, so a failing `chrome.storage.local.set` here would surface as an
      // unhandled rejection in the service worker — and fail the Vitest run. This
      // is the same `.catch(() => undefined)` the file already uses for its other
      // fire-and-forget calls (`injectPanel`, `endPause`, `ensureAlarm`).
      void markStale().catch(() => undefined);
    }
    rawRespond(res);
  };
}

/** The answer to an `agent-run` or `agent-state` request whose handler rejected:
 *  that lane, failed with `server_error`. */
function failedLaneReply(lane: AgentLane): AgentStateResponse {
  return { kind: "agent-state", lane, state: { kind: "failed", reason: "server_error" } };
}

/**
 * Answer a queue MUTATION (retry, remove) only once the toolbar badge and the flush
 * alarm have been reconciled with it, via `syncQueueState`. Any failure — the
 * mutation's or the reconcile's — answers an empty queue, as the list read does.
 */
function replyAfterQueueSync(mutation: Promise<QueueResponse>, respond: Respond): void {
  mutation
    .then(async (res) => {
      await syncQueueState();
      respond(res);
    })
    .catch(() => {
      respond({ kind: "queue", items: [] });
    });
}

/**
 * The router is split into ORDER-PRESERVING slices, not for tidiness:
 * one function carrying every branch is past S3776's cognitive-complexity cap,
 * and a message must still meet the same guards in the same sequence, because
 * the guards are not disjoint by construction — only by the order they run in.
 */
function routeCapturePair(message: unknown, respond: Respond, sender: MessageSender): Routed {
  if (isCaptureRequest(message)) {
    const tabId = sender.tabId;
    if (tabId === undefined) {
      // No tab means no page to capture. Fail closed with the same vocabulary the
      // panel already renders rather than inventing a branch for "impossible".
      respond({ kind: "capture", ok: false, reason: "injection-failed" });
      return true;
    }
    handleCapture(
      {
        captureTab: (id, expected, shape) =>
          captureTab({ tabUrl, runCapture }, id, "article", expected, shape),
        captureShape: getCaptureShape,
        previewEnabled: isPreviewEnabled,
        now: () => Date.now(),
        tabInfo,
        probe: probeContentType,
      },
      message,
      { ...sender, tabId },
    )
      .then(respond)
      .catch(() => {
        respond({ kind: "capture", ok: false, reason: "injection-failed" });
      });
    return true;
  }
  if (isPairRequest(message)) {
    handlePair(
      {
        confirmPair,
        setConnection,
        clearRuns: clearRunsAndBumpGeneration,
        nowMs: () => Date.now(),
      },
      message,
    )
      .then(respond)
      .catch(() => {
        respond({ kind: "pair", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isClipRequest(message)) {
    // Only the extension's own pages (the popup) add to the tag history; a
    // content script's `clip` is posted but its tags are never remembered.
    clipThenReply(message, respond, sender.isExtensionPage).catch(() => {
      respond({ kind: "clip", ok: false, reason: "server_error" });
    });
    return true;
  }
  if (isTagHistoryClearRequest(message)) {
    clearTagHistoryThenReply(respond, sender);
    return true;
  }
  if (isClipPdfRequest(message)) {
    return clipPdfThenReply(message, respond, sender);
  }
  if (isClipPdfPageRequest(message)) {
    return clipPdfPageThenReply(rebuildClipPdfPageRequest(message), respond, sender);
  }
  return null;
}

/**
 * The `clip-pdf-page` route: the in-page panel saving the PDF its own tab shows
 * (architecture.md § PDF capture, the sender gate's one exception). Anything but
 * a top-frame content script gets no reply and causes no work (`false`, before
 * any await). Otherwise it always answers a `ClipPdfResponse`: a document the
 * re-probe does not find to be exactly `application/pdf` is `tab_changed` with no
 * gateway call and no bookmark; else the PDF path runs for the SENDER's tab — its
 * URL is the tab's, `expectedUrl` is only compared — with no tags remembered.
 */
function clipPdfPageThenReply(
  message: ClipPdfPageRequest,
  respond: Respond,
  sender: MessageSender,
): boolean {
  if (!isTopFrameContentScript(sender)) {
    return false;
  }
  const { tabId } = sender;
  probeContentType(tabId)
    .then((probe): Promise<ClipPdfResponse> | ClipPdfResponse =>
      contentScriptPdfAllowed(sender, probe)
        ? clipPdf(pdfClipDeps(false), tabId, [], false, message.expectedUrl)
        : { kind: "clip-pdf", ok: false, reason: "tab_changed" },
    )
    .then(respond)
    .catch(() => {
      respond({ kind: "clip-pdf", ok: false, reason: "server_error" });
    });
  return true;
}

/**
 * The `clip-pdf` route, for the extension's own pages only: a content script's
 * request gets no reply and causes no work (`false`). Otherwise the PDF path runs
 * with the popup's tags remembered, and a rejection answers `server_error`.
 */
function clipPdfThenReply(
  message: ClipPdfRequest,
  respond: Respond,
  sender: MessageSender,
): boolean {
  if (!sender.isExtensionPage) {
    return false;
  }
  clipPdf(pdfClipDeps(true), message.tabId, message.tags, true, message.expectedUrl)
    .then(respond)
    .catch(() => {
      respond({ kind: "clip-pdf", ok: false, reason: "server_error" });
    });
  return true;
}

/**
 * Forget the tag history — Options' button. Refused unless the sender is one of
 * the extension's own pages, so a web page cannot wipe it. Answers `{ ok }`.
 */
function clearTagHistoryThenReply(respond: Respond, sender: MessageSender): void {
  const reply = (ok: boolean): void => {
    respond({ kind: "tag-history-clear", ok } satisfies TagHistoryClearResponse);
  };
  if (!sender.isExtensionPage) {
    reply(false);
    return;
  }
  clearTagHistory().then(
    () => reply(true),
    () => reply(false),
  );
}

/**
 * The `clip` route, as one flat sequence: clip, note a success, reconcile the
 * toolbar badge and the flush alarm, then answer with the clip's own outcome. Its
 * caller answers `server_error` only when the clip itself rejects — the reconcile
 * never does, see `reconcileAfterClip`.
 *
 * Noting the success is fire-and-forget, as `wrapRespond`'s `markStale` is: the
 * answer must not wait on that storage write, and its `.catch` is what keeps a
 * failed write from surfacing as an unhandled rejection.
 */
async function clipThenReply(
  message: ClipRequest,
  respond: Respond,
  rememberTags: boolean,
): Promise<void> {
  const res = await handleClip(clipDeps, message, rememberTags);
  if (res.ok) {
    markClipSuccess(Date.now()).catch(() => undefined);
  }
  await reconcileAfterClip(res);
  respond(res);
}

function routeIndexReads(message: unknown, respond: Respond, sender: MessageSender): Routed {
  if (isClipLookupRequest(message)) {
    // Never-clip-twice. The handler folds every failure into `none`; this catch
    // only covers it throwing anyway, with the same answer.
    handleClipLookup({ getConnection, resolveItem }, message, sender)
      .then(respond)
      .catch(() => {
        respond({ kind: "clip-lookup", state: "none" });
      });
    return true;
  }
  if (isRelatedRequest(message)) {
    handleRelated({ getConnection, postRelated }, message)
      .then(respond)
      .catch(() => {
        respond({ kind: "related", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isRecogniseRequest(message)) {
    handleRecognise({ getOrigins }, message)
      .then(respond)
      .catch(() => {
        // The recogniser itself cannot throw, so this is the storage read
        // failing. Report THAT — never a fabricated `{ok:false}` recognition,
        // which the watcher could not tell apart from a genuinely unrecognised
        // page and would render as "you navigated away" on a page the user
        // never left.
        respond({ kind: "recognition", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isResolveRequest(message)) {
    handleResolve(
      { getConnection, getOrigins, resolveItem, resolveFile, readConnectorHealth, readAgentRoster },
      message,
    )
      .then(respond)
      .catch(() => {
        respond({
          kind: "resolve",
          ok: false,
          recognition: { ok: false, reason: "unknown-host" },
          reason: "server_error",
        });
      });
    return true;
  }
  if (isFetchRequest(message)) {
    handleFetch({ getConnection, getOrigins, fetchItem }, message)
      .then(respond)
      .catch(() => {
        respond({
          kind: "fetch",
          ok: false,
          recognition: { ok: false, reason: "unknown-host" },
          reason: "server_error",
        });
      });
    return true;
  }
  if (isAgentRunRequest(message)) {
    handleAgentRun(agentRunDeps, message)
      .then(respond)
      .catch(() => {
        respond(failedLaneReply(message.lane));
      });
    return true;
  }
  if (isAgentStateRequest(message)) {
    handleAgentState(agentStateDeps, message)
      .then(respond)
      .catch(() => {
        respond(failedLaneReply(message.lane));
      });
    return true;
  }
  return null;
}

function routeQueueAndConnection(message: unknown, respond: Respond): Routed {
  if (isQueueListRequest(message)) {
    handleQueueList({ getQueue })
      .then(respond)
      .catch(() => {
        respond({ kind: "queue", items: [] });
      });
    return true;
  }
  if (isQueueRetryRequest(message)) {
    replyAfterQueueSync(
      handleQueueRetry(
        { flush: (opts) => flushQueue(flushDeps, opts).then(() => undefined), getQueue },
        message,
      ),
      respond,
    );
    return true;
  }
  if (isQueueRemoveRequest(message)) {
    replyAfterQueueSync(handleQueueRemove({ updateQueue }, message), respond);
    return true;
  }
  if (isConnectionStatusRequest(message)) {
    handleConnectionStatus({
      getConnection,
      getQueueDepth: async () => (await getQueue()).length,
      probeReachable: (origin) => probeHealth(origin),
    })
      .then(respond)
      .catch(() => {
        respond({ kind: "connection", paired: false });
      });
    return true;
  }
  if (isDiscoverRequest(message)) {
    handleDiscover({ probeReachable: (origin) => probeHealth(origin) })
      .then(respond)
      .catch(() => {
        // A discovery failure is "we did not find one", never an error state —
        // the manual URL field is the fallback and it is always present.
        respond({ kind: "discover", origin: null });
      });
    return true;
  }
  return null;
}

/**
 * The five deploy-readiness kinds (C10). A dedicated slice, not folded into one
 * of the other four: each arm here is guard-narrowed before the handler ever
 * sees the payload — `handleServiceBind` reads `req.binding.defaultBranch`
 * unguarded, trusting that `isServiceBindRequest` has already rejected a
 * malformed one.
 */
function routeDeploy(message: unknown, respond: Respond): Routed {
  if (isDeployPreflightRequest(message)) {
    // The item id rides on `msg`, put there by the panel, which has already
    // resolved the page. Absent is normal, not an error.
    handleDeployPreflight(message, deployDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "deploy-preflight", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isServiceBindRequest(message)) {
    handleServiceBind(message, deployDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "service-bind", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isServiceUnbindRequest(message)) {
    handleServiceUnbind(message, deployDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "service-bind", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isServiceBindingsListRequest(message)) {
    handleServiceBindingsList(deployDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "service-bindings-list", ok: false });
      });
    return true;
  }
  if (isServiceBindingsCheckRequest(message)) {
    handleServiceBindingsCheck(deployDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "service-bindings-check", ok: false, reason: "server_error" });
      });
    return true;
  }
  return null;
}

/**
 * The DORA page's three kinds (C10.2). A slice of its own rather than three
 * more arms on `routeDeploy`, which already carries five and sits near Sonar's
 * cognitive-complexity ceiling (S3776, 15).
 */
function routeDora(message: unknown, respond: Respond): Routed {
  if (isDoraMetricsRequest(message)) {
    handleDoraMetrics(message, deployDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "dora-metrics", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isMetricsStatsRequest(message)) {
    handleMetricsStats(message, deployDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "metrics-stats", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isOpenDoraRequest(message)) {
    // No reply — see `OpenDoraRequest`. `false` closes the channel.
    openExtensionPage(doraPagePath(message.serviceId));
    return false;
  }
  return null;
}

/**
 * The pre-review section's two kinds (N8.1). A slice of its own rather than
 * more arms on `routeDeploy`, which sits near Sonar's cognitive-complexity
 * ceiling (S3776, 15).
 */
function routePrereview(message: unknown, respond: Respond): Routed {
  if (isPrereviewRequest(message)) {
    handlePrereview(message, prereviewDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "prereview", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isPrereviewDismissRequest(message)) {
    // No `.catch`: `handlePrereviewDismiss` never rejects — it folds a failed
    // write into `ok: false` itself, so a catch arm here could never run.
    void handlePrereviewDismiss(prereviewDeps).then(respond);
    return true;
  }
  return null;
}

/**
 * The incident-record section's two kinds (N8.2). Its own slice, like
 * `routePrereview`, rather than more arms on a slice near Sonar's
 * cognitive-complexity ceiling (S3776, 15).
 */
function routeIncident(message: unknown, respond: Respond): Routed {
  if (isIncidentRequest(message)) {
    handleIncident(message, incidentDeps)
      .then(respond)
      .catch(() => {
        respond({ kind: "incident", ok: false, reason: "server_error" });
      });
    return true;
  }
  if (isIncidentsHintDismissRequest(message)) {
    // No `.catch`: `handleIncidentsHintDismiss` never rejects.
    void handleIncidentsHintDismiss(incidentDeps).then(respond);
    return true;
  }
  return null;
}

/**
 * The panel's two brief kinds (Phase 1.1). `null` for anything else.
 *
 * The tab is `sender.tabId` — never a payload field — so a content script can
 * only ever ask about its own tab, and only while that tab is still on the page
 * the panel is pinned to.
 */
function routeBriefPanel(message: unknown, sender: MessageSender): Promise<unknown> | null {
  if (isObject(message) && message["kind"] === "brief-panel-start") {
    return startPanelBrief(message, sender);
  }
  if (isObject(message) && message["kind"] === "brief-panel-latest") {
    return latestForSender(message, sender);
  }
  return null;
}

/**
 * Bound to the sender tab like the start is: the payload's `pageUrl` must be the
 * page that tab is on now, so a content script can only read back an answer
 * about its own page — never another page's, by naming its URL.
 */
async function latestForSender(message: unknown, sender: MessageSender): Promise<unknown> {
  if (!isBriefPanelLatestRequest(message) || sender.tabId === undefined) {
    return { run: null };
  }
  const url = await tabUrl(sender.tabId);
  if (url !== message.pageUrl) {
    return { run: null };
  }
  return { run: await latestPanelRun(url, Date.now()) };
}

async function startPanelBrief(message: unknown, sender: MessageSender): Promise<BriefState> {
  if (!isBriefPanelStartRequest(message)) {
    return { kind: "failed", reason: "invalid_request" };
  }
  const tabId = sender.tabId;
  if (tabId === undefined) {
    return { kind: "failed", reason: "no_sources" };
  }
  const url = await tabUrl(tabId);
  if (url === null) {
    return { kind: "failed", reason: "no_sources" };
  }
  if (url !== message.pageUrl) {
    return { kind: "failed", reason: "url-changed" };
  }
  return handleBriefStart(panelBriefDeps, {
    kind: "brief-start",
    question: message.question,
    useIndex: message.useIndex,
    picks: [{ kind: "tab", id: tabId, url: message.pageUrl }],
  });
}

function routeSubRouters(message: unknown, respond: Respond, sender: MessageSender): Routed {
  // BEFORE the brief branch: `isBriefMessage` matches on a `brief-` prefix, so
  // it would swallow `brief-panel-*` and answer `unknown_brief_message`.
  const panel = routeBriefPanel(message, sender);
  if (panel !== null) {
    panel.then(respond).catch(() => {
      respond({ kind: "failed", reason: "server_error" });
    });
    return true;
  }
  // ONE branch for the three ledger reads, same shape and same reason as the
  // brief branch below.
  if (isEgressMessage(message)) {
    routeEgressMessage(message)
      .then(respond)
      .catch(() => {
        // The REQUEST's kind, not a fixed one: each caller narrows on its own
        // discriminant, and an `egress-window` reply to a verify request does
        // not match that request's response union.
        respond({ kind: message.kind, ok: false, reason: "server_error" });
      });
    return true;
  }
  // ONE branch for six kinds — the fan-out lives in `routeBriefMessage` so this
  // router stays under S3776's cap. Placed before the narrower guards below only
  // because its own guard is exact (a `brief-` prefix plus an optional string id).
  if (isBriefMessage(message)) {
    routeBriefMessage(message)
      .then(respond)
      .catch(() => {
        respond({ kind: "failed", reason: "server_error" });
      });
    return true;
  }
  // ONE branch for the collection's two mutations, same shape and same reason as
  // the brief branch above.
  if (isPassageMessage(message)) {
    routePassageMessage(message)
      .then(respond)
      .catch(() => {
        respond({ ok: false });
      });
    return true;
  }
  if (isUnpairRequest(message)) {
    handleUnpair({ clearConnection, clearRuns: clearRunsAndBumpGeneration })
      .then(respond)
      .catch(() => {
        respond({ kind: "connection", paired: false });
      });
    return true;
  }
  if (isCueOpenRequest(message)) {
    openPanelForCue(sender.tabId);
    return false;
  }
  return null;
}

/**
 * The in-page palette's three messages. None replies (`false`, like `cue-open`),
 * and all act on `sender.tabId` ONLY — the browser's word for which tab spoke,
 * never a field of the message — and are dropped when it is absent.
 *
 * `isPanelIntent` passes the caller's object through, extra keys and all, so the
 * intent is REBUILT from its narrowed fields rather than forwarded: what reaches
 * `executeScript`'s `args` is exactly the closed shape and nothing else.
 */
function routePalette(message: unknown, sender: MessageSender): Routed {
  if (isAskPageRequest(message)) {
    // The tab is the sender's, never a field of the message. Opening the brief
    // page needs no page access: the palette's keyboard command granted
    // activeTab for this tab, which makes it a readable brief source until it
    // navigates or closes.
    const tabId = sender.tabId;
    if (tabId !== undefined) {
      openExtensionPage(`brief.html?tab=${tabId}`);
    }
    return false;
  }
  if (isPaletteIntentRequest(message)) {
    const tabId = sender.tabId;
    if (tabId !== undefined) {
      deliverIntent(tabId, rebuildIntent(message.intent)).catch(() => undefined);
    }
    return false;
  }
  if (isQuickClipRequest(message)) {
    const tabId = sender.tabId;
    if (tabId !== undefined) {
      // A top-frame content script may save its own tab's PDF, on a probe that says
      // exactly `application/pdf` (`strict`); any other frame never reaches the PDF path.
      quickClip(quickClipDeps, message.mode, tabId, isTopFrameContentScript(sender), true).catch(
        () => undefined,
      );
    }
    return false;
  }
  return null;
}

function rebuildIntent(intent: PanelIntent): PanelIntent {
  switch (intent.kind) {
    case "selection":
      return { kind: "selection", text: intent.text, intent: intent.intent };
    case "lane":
      return { kind: "lane", lane: intent.lane };
    case "deploy":
      return { kind: "deploy" };
    case "related":
      return { kind: "related" };
    case "candidates":
      return { kind: "candidates" };
  }
}

addMessageListener((message, rawRespond, sender) => {
  const respond = wrapRespond(rawRespond);
  // `??`, not `||`: a route that handled the message by answering synchronously
  // returns `false`, and that must STOP the chain — only `null` means "not mine".
  return (
    routeCapturePair(message, respond, sender) ??
    routeIndexReads(message, respond, sender) ??
    routeQueueAndConnection(message, respond) ??
    routeDeploy(message, respond) ??
    routePrereview(message, respond) ??
    routeIncident(message, respond) ??
    routeDora(message, respond) ??
    routePalette(message, sender) ??
    routeSubRouters(message, respond, sender) ??
    false
  );
});

// The hotkey injects the related panel into the active tab. activeTab is granted on
// the command gesture; a restricted page rejects injection — fail closed silently.
addCommandListener((command) => {
  if (command === "show_related") {
    openPanel();
    return;
  }
  if (command === "clip-page") {
    quickClip(quickClipDeps, "article", undefined, true).catch(() => undefined);
    return;
  }
  if (command === "clip-selection") {
    quickClip(quickClipDeps, "selection", undefined, true).catch(() => undefined);
    return;
  }
  if (command === "open_palette") {
    openPalette(openPaletteDeps).catch(() => undefined);
  }
});

/**
 * The item last cued per tab — the dedupe memory decision 4 asks for: quiet for
 * this item, in this tab, until you navigate to a different one.
 *
 * Deliberately NOT persisted. A service-worker eviction re-cues you once, which
 * is a better failure than a suppression that outlives the reason for it.
 */
const lastCuedByTab = new Map<number, Recognition>();
const ambientTimers = new Map<number, ReturnType<typeof setTimeout>>();

/**
 * One in-flight ambient run per tab, as the design spec states — enforced by
 * generation, not by cancellation.
 *
 * The debounce coalesces bursts, but it cannot help once a run has STARTED: a
 * navigation 700ms after another leaves two runs overlapping, and the older one
 * can still land last. Bumping a counter per navigation and checking it after
 * the await means the stale run drops its result instead of racing the fresh one
 * to `showCue`.
 *
 * This is deliberately NOT an AbortController. See the spec's "Deferred, with
 * reasons": caller-side cancellation means threading a signal through
 * `resolveItem` and `handleResolve` — a seam the panel shares — to save a
 * request to 127.0.0.1 whose work the gateway has already begun. Correctness is
 * what matters here, and this is what buys it.
 */
const ambientGeneration = new Map<number, number>();

/** SPA URL rewrites arrive in bursts; one navigation should cost one resolve. */
const AMBIENT_DEBOUNCE_MS = 600;

const ambientDeps: AmbientDeps = {
  // The stored preference alone is not enough: a revoke made from
  // chrome://extensions (rather than through Options) never touches this
  // list, and an out-of-band re-grant would otherwise silently resurrect a
  // preference the user last saw being withdrawn. hasOrigin re-checks against
  // the browser's own grant, which is safe to call here (unlike `request`, it
  // needs no user gesture).
  enabledHosts: async () => {
    const patterns = await getAmbientHosts();
    const granted = await Promise.all(patterns.map(hasOrigin));
    return patterns.filter((_, i) => granted[i] === true);
  },
  getOrigins,
  lastCued: (tabId) => lastCuedByTab.get(tabId),
  resolve: (pageUrl) =>
    handleResolve(
      { getConnection, getOrigins, resolveItem, resolveFile, readConnectorHealth, readAgentRoster },
      { kind: "resolve", pageUrl },
    ),
  currentUrl: tabUrl,
};

async function runAmbient(nav: TabNavigation, generation: number): Promise<void> {
  const decision = await decideAmbient(ambientDeps, nav);
  // A newer navigation in this tab supersedes this one, whatever it concluded.
  if (ambientGeneration.get(nav.tabId) !== generation) {
    return;
  }
  if (decision.kind !== "show") {
    return;
  }
  // Inject FIRST, remember second: an attempt abandoned by a restricted page
  // must not suppress the cue the next time the user lands on this item.
  await showCue(nav.tabId, decision.cue);
  // Skip the write only when the tab is GONE — addTabClosedListener has already
  // cleared this tab's maps, and re-adding an entry would leak one for a dead
  // tab. A newer navigation superseding this run is NOT a reason to skip: this
  // run genuinely mounted a cue for `decision.recognition`, that fact stays
  // true regardless of what navigated next, and it can never wrongly suppress a
  // later cue for a DIFFERENT item (the dedupe check compares with sameItem).
  if (ambientGeneration.has(nav.tabId)) {
    lastCuedByTab.set(nav.tabId, decision.recognition);
  }
}

addNavigationListener((nav) => {
  const generation = (ambientGeneration.get(nav.tabId) ?? 0) + 1;
  ambientGeneration.set(nav.tabId, generation);
  const pending = ambientTimers.get(nav.tabId);
  if (pending !== undefined) {
    clearTimeout(pending);
  }
  ambientTimers.set(
    nav.tabId,
    setTimeout(() => {
      ambientTimers.delete(nav.tabId);
      // Fails closed like every other listener here: the user-visible result is
      // a cue or nothing, and a rejection has nowhere to be reported.
      runAmbient(nav, generation).catch(() => undefined);
    }, AMBIENT_DEBOUNCE_MS),
  );
});

addTabClosedListener((tabId) => {
  lastCuedByTab.delete(tabId);
  ambientGeneration.delete(tabId);
  const pending = ambientTimers.get(tabId);
  if (pending !== undefined) {
    clearTimeout(pending);
    ambientTimers.delete(tabId);
  }
});

// The periodic alarm drains the queue, then reconciles the badge + alarm lifecycle.
// AGENT_POLL_ALARM is the eviction net for agent runs — see its own doc comment.
addAlarmListener((name) => {
  if (name === FLUSH_ALARM) {
    backgroundFlush().catch(() => undefined);
    return;
  }
  if (name === AGENT_POLL_ALARM) {
    resumeAgentPolls().catch(() => undefined);
    return;
  }
  if (name === BRIEF_POLL_ALARM) {
    resumeBriefPolls().catch(() => undefined);
  }
});

// On startup, run the sequence deterministically (awaited, not three concurrent
// top-level promises): set the badge color, paint the persisted backlog immediately,
// then attempt a drain and reconcile once more. Sequencing avoids a race where the
// initial badge paint could resolve after the post-drain one and show a stale count.
async function runStartupSequence(): Promise<void> {
  await setBadgeBackground("#5b6470").catch(() => undefined);
  await registerContextMenus().catch(() => undefined);
  await syncQueueState().catch(() => undefined);
  await backgroundFlush().catch(() => undefined);
}

// Deliberate fire-and-forget, not a forgotten top-level await (S7785).
// This is an MV3 service worker: a pending top-level await leaves module
// evaluation unresolved, and runStartupSequence ends in a network-bound
// backgroundFlush(), so awaiting here would gate worker startup — and event
// dispatch — on a gateway round-trip that may hang or fail. Every listener
// above is already registered synchronously during evaluation, which is what
// MV3 actually requires; the startup work is deliberately detached from it.
//
// The marker below must stay a TRAILING comment on the reported line: Sonar
// anchors NOSONAR to the issue's own line, so the same marker sitting in this
// block was silently ignored and the issue stayed open on main.
void runStartupSequence(); // NOSONAR
