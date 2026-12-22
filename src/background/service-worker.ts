// MV3 background service worker / Firefox event page. Owns the bearer token and all
// gateway I/O; the popup, options page, and injected panel reach it via messages. It
// also owns the offline retry queue: it drains on a chrome.alarms tick (the alarm is
// live only while the queue is non-empty), on startup, and on popup retries, and it
// keeps the toolbar badge in sync with the pending count.
//
// This module is the wiring: each listener's work lives under service-worker/.
import { setBadgeBackground } from "../browser/action.ts";
import { addAlarmListener } from "../browser/alarms.ts";
import { addCommandListener } from "../browser/commands.ts";
import { addMenuClickListener } from "../browser/context-menus.ts";
import { addInstalledListener, addMessageListener } from "../browser/runtime.ts";
import { addNavigationListener, addTabClosedListener } from "../browser/tabs.ts";
import { AGENT_POLL_ALARM, resumeAgentPolls } from "./service-worker/agent-polls.ts";
import { onNavigation, onTabClosed } from "./service-worker/ambient-watch.ts";
import { BRIEF_POLL_ALARM, resumeBriefPolls } from "./service-worker/brief-polls.ts";
import {
  onCommand,
  onInstalled,
  onMenuClick,
  registerContextMenus,
} from "./service-worker/browser-events.ts";
import { backgroundFlush } from "./service-worker/clip-deps.ts";
import { FLUSH_ALARM, syncQueueState } from "./service-worker/queue-sync.ts";
import { onMessage } from "./service-worker/router.ts";

export { AGENT_POLL_ALARM, BRIEF_POLL_ALARM };

// The periodic alarm drains the queue, then reconciles the badge + alarm lifecycle.
// AGENT_POLL_ALARM is the eviction net for agent runs — see its own doc comment.
function onAlarm(name: string): void {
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
}

// Every listener is added here, synchronously, while the module is first
// evaluated: a browser drops the event that woke the worker otherwise.
addInstalledListener(onInstalled);
addMenuClickListener(onMenuClick);
addMessageListener(onMessage);
addCommandListener(onCommand);
addNavigationListener(onNavigation);
addTabClosedListener(onTabClosed);
addAlarmListener(onAlarm);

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
