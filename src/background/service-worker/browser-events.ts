/** The install, context-menu and keyboard-command listeners. */

import {
  type addMenuClickListener,
  createMenu,
  removeAllMenus,
} from "../../browser/context-menus.ts";
import { deliverIntent } from "../../browser/scripting.ts";
import type { PanelSelection } from "../../shared/panel-host.ts";
import { menuAction, registerMenus } from "../menus.ts";
import { openPalette } from "../palette-open.ts";
import { collectPassage } from "../passage-collect.ts";
import { quickClip } from "../quick-clip.ts";
import { singleFlight } from "../single-flight.ts";
import { openPaletteDeps, openPanel, passageCollectDeps, quickClipDeps } from "./user-actions.ts";

// Menus are re-registered from scratch (removeAll first) so a reload/upgrade can't
// leave a duplicate id behind — chrome.contextMenus.create throws on a duplicate.
// Single-flighted because on a fresh install the startup sequence and onInstalled
// both register: interleaved removeAll/create pairs could otherwise hit a duplicate
// id and surface an unchecked runtime.lastError.
export const registerContextMenus = singleFlight(
  async (): Promise<void> => await registerMenus({ removeAll: removeAllMenus, create: createMenu }),
);

// Both quick-clip routes fail closed like every other listener: the user-visible
// result is the toast/badge, and a rejection here has nowhere to be reported.
export function onInstalled(): void {
  registerContextMenus().catch(() => undefined);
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

export const onMenuClick: Parameters<typeof addMenuClickListener>[0] = (
  menuItemId,
  tabId,
  selectionText,
) => {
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
};

// The hotkey injects the related panel into the active tab. activeTab is granted on
// the command gesture; a restricted page rejects injection — fail closed silently.
export function onCommand(command: string): void {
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
}
