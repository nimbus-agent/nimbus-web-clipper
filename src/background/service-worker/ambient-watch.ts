/** Watches navigations for the ambient cue: debounced, one live run per tab. */

import { hasOrigin } from "../../browser/permissions.ts";
import { showCue } from "../../browser/scripting.ts";
import { type TabNavigation, tabUrl } from "../../browser/tabs.ts";
import type { Recognition } from "../../shared/types.ts";
import { type AmbientDeps, decideAmbient } from "../ambient.ts";
import { getAmbientHosts } from "../ambient-prefs.ts";
import { handleResolve } from "../handlers.ts";
import { getOrigins } from "../origin-store.ts";
import { resolveDeps } from "./page-reads.ts";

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
  resolve: (pageUrl) => handleResolve(resolveDeps, { kind: "resolve", pageUrl }),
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

export function onNavigation(nav: TabNavigation): void {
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
}

export function onTabClosed(tabId: number): void {
  lastCuedByTab.delete(tabId);
  ambientGeneration.delete(tabId);
  const pending = ambientTimers.get(tabId);
  if (pending !== undefined) {
    clearTimeout(pending);
    ambientTimers.delete(tabId);
  }
}
