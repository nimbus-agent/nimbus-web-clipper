/** What the palette borrows from the page and gives back: the selection and the focus. */

import type { PaletteAction } from "../palette-view.ts";

/**
 * How the palette closed, which decides what it gives back to the page (`docs/architecture/command-palette.md` § The command palette, "The overlay"):
 *
 * - `dismiss` — Esc, Tab, the toggle, a URL change, focus going nowhere: restore
 *   the selection and refocus the element that had focus at mount.
 * - `clip-page` — the same as `dismiss`, before the clip message is sent.
 * - `clip-selection` — restore the selection but refocus nothing: refocusing a
 *   contenteditable after `addRange` can move the very selection the capture
 *   is about to read.
 * - `intent` — restore the selection but refocus nothing: focus would bounce
 *   page → panel, and focusing a page input can collapse the selection just
 *   restored. The panel takes focus itself.
 * - `leave` — focus moved to a page element the user chose. Nothing is pulled
 *   back: refocusing the mount-time element or restoring an old selection over
 *   the user's own click would fight them.
 */
export type CloseHow = "dismiss" | "clip-page" | "clip-selection" | "intent" | "leave";

export function closeHowFor(action: PaletteAction): CloseHow {
  if (action.kind === "intent") {
    return "intent";
  }
  if (action.kind === "ask-page") {
    return "dismiss";
  }
  return action.mode === "article" ? "clip-page" : "clip-selection";
}

interface SavedSelection {
  readonly ranges: readonly Range[];
  readonly text: string;
}

/** Taken before the input is focused, because focusing it collapses the page
 *  selection that Clip selection and a freshly mounted panel both read (docs/architecture/command-palette.md, "The overlay"). */
export function saveSelection(): SavedSelection {
  const sel = window.getSelection();
  if (sel === null) {
    return { ranges: [], text: "" };
  }
  const ranges: Range[] = [];
  for (let i = 0; i < sel.rangeCount; i++) {
    ranges.push(sel.getRangeAt(i).cloneRange());
  }
  return { ranges, text: sel.toString() };
}

export function restoreSelection(saved: SavedSelection): void {
  if (saved.ranges.length === 0) {
    return;
  }
  try {
    const sel = window.getSelection();
    sel?.removeAllRanges();
    for (const range of saved.ranges) {
      sel?.addRange(range);
    }
  } catch {
    // The page mutated the range's nodes. Clip selection then fails the way a
    // lost selection already does: the "Select some text first." toast.
  }
}

export function refocus(el: Element | null): void {
  if (el instanceof HTMLElement && el.isConnected) {
    el.focus({ preventScroll: true });
  }
}
