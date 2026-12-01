// Every context-menu entry, its registration, and the id→action mapping.
//
// Lifted out of service-worker.ts, which is the largest file in the repo and was
// carrying this alongside message routing, alarms and the ambient cue. The menu
// is now one thing in one place, and adding an entry is a table edit plus a
// `menuAction` arm rather than a change inside the router.
import type { MenuItem } from "../browser/context-menus.ts";

export const MENU_CLIP_PAGE = "clip-page";
export const MENU_CLIP_SELECTION = "clip-selection";
export const MENU_SHOW_RELATED = "show-related";
export const MENU_DEFINE = "define-selection";
export const MENU_RELATED_TO_SELECTION = "related-to-selection";
export const MENU_STILL_USED = "still-used-selection";
export const MENU_ADD_PASSAGE = "add-passage";

/**
 * Menu ids and the manifest's command names (`src/manifest/manifest.ts`) are
 * separate namespaces, even where their spellings happen to coincide.
 * `MENU_CLIP_PAGE` / `MENU_CLIP_SELECTION` are byte-identical to the
 * `"clip-page"` / `"clip-selection"` command names — that overlap is
 * incidental, not a contract — while `MENU_SHOW_RELATED` ("show-related")
 * deliberately does NOT match the command name `show_related`. Neither
 * direction should be routed through the other: a menu click reaches
 * `menuAction` here, a command reaches its own listener in
 * `service-worker.ts`, and nothing in either path treats a matching spelling
 * as meaningful.
 */
export const MENU_ITEMS: readonly MenuItem[] = Object.freeze([
  { id: MENU_CLIP_PAGE, title: "Clip page to Nimbus", contexts: ["page"] },
  { id: MENU_CLIP_SELECTION, title: "Clip selection to Nimbus", contexts: ["selection"] },
  // The entry this slice exists for: a way into the panel the browser cannot
  // silently withhold, unlike a hotkey the browser may decline to bind. Chrome
  // only shows a plain "page" item when nothing else is under the cursor, so
  // "page" alone would make this entry invisible on exactly the kind of page
  // it targets — a GitHub PR is mostly links, images and selectable text, so a
  // right-click almost never lands on bare page background. The wider list
  // makes the item reachable wherever the user actually right-clicks.
  {
    id: MENU_SHOW_RELATED,
    title: "Show related in Nimbus",
    contexts: ["page", "link", "image", "selection"],
  },
  // The selection-only lane entries. `selection` alone, unlike `show-related`
  // above: each needs the selected text to mean anything, and Chrome shows a
  // selection item only when there IS a selection, so this is the one context
  // where a narrow list is the correct one rather than a way to disappear.
  { id: MENU_DEFINE, title: "Define in Nimbus", contexts: ["selection"] },
  {
    id: MENU_RELATED_TO_SELECTION,
    title: "What's related to this?",
    contexts: ["selection"],
  },
  // Selection-only for the same reason. Shown on EVERY selection — Chrome cannot
  // hide an entry by what was selected — so a selection that is not a resource id
  // is refused in the panel, where the copy can say why.
  { id: MENU_STILL_USED, title: "Is this resource still used?", contexts: ["selection"] },
  // Selection-only, like the two lane-input entries above and for the same
  // reason: it is meaningless without selected text, and Chrome only offers a
  // selection item when there is some.
  { id: MENU_ADD_PASSAGE, title: "Add to brief", contexts: ["selection"] },
]);

export type MenuAction =
  | "clip-article"
  | "clip-selection"
  | "show-related"
  | "define-selection"
  | "related-to-selection"
  | "still-used-selection"
  | "add-passage";

/**
 * The action an id means, or null when the id is not ours.
 *
 * Null rather than a default: the previous routing treated every non-selection id
 * as "clip the page", so any future entry would have silently clipped until
 * someone noticed. An unknown id must do nothing.
 */
export function menuAction(menuItemId: string): MenuAction | null {
  switch (menuItemId) {
    case MENU_CLIP_PAGE:
      return "clip-article";
    case MENU_CLIP_SELECTION:
      return "clip-selection";
    case MENU_SHOW_RELATED:
      return "show-related";
    case MENU_DEFINE:
      return "define-selection";
    case MENU_RELATED_TO_SELECTION:
      return "related-to-selection";
    case MENU_STILL_USED:
      return "still-used-selection";
    case MENU_ADD_PASSAGE:
      return "add-passage";
    default:
      return null;
  }
}

export interface RegisterMenusDeps {
  readonly removeAll: () => Promise<void>;
  readonly create: (item: MenuItem) => void;
}

/**
 * Re-register from scratch. `removeAll` first because chrome.contextMenus.create
 * throws on a duplicate id, and a reload or upgrade would otherwise leave one
 * behind. The caller single-flights this — on a fresh install the startup
 * sequence and onInstalled both fire, and interleaved removeAll/create pairs can
 * hit a duplicate id.
 */
export async function registerMenus(deps: RegisterMenusDeps): Promise<void> {
  await deps.removeAll();
  for (const item of MENU_ITEMS) {
    // Each entry registers independently: one failure must not cost the others.
    //
    // This is not defensive noise. `show-related` is LAST in MENU_ITEMS, so a
    // throw while creating either clip entry would take out precisely the entry
    // this slice exists to add — and the caller already swallows
    // (`registerContextMenus().catch(() => undefined)`), so that loss would be
    // silent. Isolating does not make it any quieter; it just stops one bad
    // entry from deleting the rest.
    //
    // Swallowed rather than logged because `noConsole` bans console.* in src/.
    try {
      deps.create(item);
    } catch {
      // Intentionally empty — see above.
    }
  }
}
