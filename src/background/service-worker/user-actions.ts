/** What a hotkey, a menu entry or the cue does to a tab: open the panel, clip, collect, open the palette. */

import { setBadgeText } from "../../browser/action.ts";
import {
  injectPanel,
  probeContentType,
  runCapture,
  showPalette,
  showToast,
} from "../../browser/scripting.ts";
import { activeTab, tabInfo, tabUrl } from "../../browser/tabs.ts";
import type { ClipResponse } from "../../shared/messages.ts";
import { getCaptureShape } from "../capture-shape-pref.ts";
import { captureTab } from "../capture-tab.ts";
import { showFeedback } from "../feedback.ts";
import { handleClip } from "../handlers.ts";
import { getOrigins } from "../origin-store.ts";
import type { OpenPaletteDeps } from "../palette-open.ts";
import type { PassageCollectDeps } from "../passage-collect.ts";
import { updatePassages } from "../passage-store.ts";
import { clipPdf } from "../pdf-clip.ts";
import type { QuickClipDeps } from "../quick-clip.ts";
import { clipDeps, pdfClipDeps } from "./clip-deps.ts";
import { reconcileAfterClip, syncQueueState } from "./queue-sync.ts";

export const quickClipDeps: QuickClipDeps = {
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
export const passageCollectDeps: PassageCollectDeps = {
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
export const openPaletteDeps: OpenPaletteDeps = {
  activeTab,
  getOrigins,
  showPalette,
  showFeedback: quickClipDeps.showFeedback,
};

/**
 * The ONE way the panel gets opened from INSIDE the service worker. Three
 * in-worker triggers converge here — the hotkey, the context menu's
 * `show-related` branch, and the ambient cue's `cue-open` route — so the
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
export function openPanel(tabId?: number): void {
  if (tabId !== undefined) {
    injectPanel(tabId).catch(() => undefined);
    return;
  }
  activeTab()
    .then((tab) => injectPanel(tab.id))
    .catch(() => undefined);
}
