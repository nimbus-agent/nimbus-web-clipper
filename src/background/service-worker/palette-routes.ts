// The messages that only act on the tab they came from: the cue and the in-page palette.
//
// None replies (`false`), and all act on `sender.tabId` ONLY — the browser's word
// for which tab spoke, never a field of the message — and are dropped when it is
// absent.
import { deliverIntent } from "../../browser/scripting.ts";
import { openExtensionPage } from "../../browser/tabs.ts";
import {
  isAskPageRequest,
  isCueOpenRequest,
  isPaletteIntentRequest,
  isQuickClipRequest,
} from "../../shared/messages.ts";
import type { PanelIntent } from "../../shared/panel-host.ts";
import { isTopFrameContentScript } from "../pdf-clip.ts";
import { quickClip } from "../quick-clip.ts";
import { on, type RoutesFor } from "./routing.ts";
import { openPanel, quickClipDeps } from "./user-actions.ts";

/**
 * `isPanelIntent` passes the caller's object through, extra keys and all, so the
 * intent is REBUILT from its narrowed fields rather than forwarded: what reaches
 * `executeScript`'s `args` is exactly the closed shape and nothing else.
 */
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

export const paletteRoutes: RoutesFor<"cue-open" | "ask-page" | "palette-intent" | "quick-clip"> = {
  /**
   * Open the panel for a cue click, in the tab the BROWSER says the message came
   * from — never a tab id from the message itself. The cue runs in the page, so a
   * payload-supplied tab id would be forgeable on a hostile site; `CueOpenRequest`
   * carries no payload at all for that reason. An undefined tab means the message
   * did not come from a tab (the popup or options page), which nothing here can
   * act on.
   */
  "cue-open": on(isCueOpenRequest, (_message, _respond, sender) => {
    if (sender.tabId !== undefined) {
      // Fire-and-forget: no response is sent, the cue does not wait, and the panel
      // appearing is the answer. A restricted page rejects injection — fail closed.
      openPanel(sender.tabId);
    }
    return false;
  }),
  "ask-page": on(isAskPageRequest, (_message, _respond, sender) => {
    // Opening the brief page needs no page access: the palette's keyboard command
    // granted activeTab for this tab, which makes it a readable brief source until
    // it navigates or closes.
    const tabId = sender.tabId;
    if (tabId !== undefined) {
      openExtensionPage(`brief.html?tab=${tabId}`);
    }
    return false;
  }),
  "palette-intent": on(isPaletteIntentRequest, (message, _respond, sender) => {
    const tabId = sender.tabId;
    if (tabId !== undefined) {
      deliverIntent(tabId, rebuildIntent(message.intent)).catch(() => undefined);
    }
    return false;
  }),
  "quick-clip": on(isQuickClipRequest, (message, _respond, sender) => {
    const tabId = sender.tabId;
    if (tabId !== undefined) {
      // A top-frame content script may save its own tab's PDF, on a probe that says
      // exactly `application/pdf` (`strict`); any other frame never reaches the PDF path.
      quickClip(quickClipDeps, message.mode, tabId, isTopFrameContentScript(sender), true).catch(
        () => undefined,
      );
    }
    return false;
  }),
};
