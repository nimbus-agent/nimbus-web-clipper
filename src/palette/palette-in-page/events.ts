/** The listeners a mounted palette wires up. */

import {
  enterAction,
  filterRows,
  type PaletteAction,
  type PaletteEvent,
  type PaletteRow,
  type PaletteState,
} from "../palette-view.ts";
import type { PaletteDom } from "./dom.ts";
import type { CloseHow } from "./page-state.ts";

/** Everything one mounted palette owns. */
export interface Palette {
  readonly dom: PaletteDom;
  readonly signal: AbortSignal;
  readonly rows: () => readonly PaletteRow[];
  readonly state: () => PaletteState;
  readonly dispatch: (event: PaletteEvent) => void;
  readonly close: (how: CloseHow) => boolean;
  readonly run: (action: PaletteAction) => void;
}

function onInputKey(p: Palette, event: KeyboardEvent): void {
  if (!event.isTrusted) {
    return;
  }
  // Keys typed here must not reach the page's own shortcuts: the event is
  // retargeted to our host, which a page's "ignore keys typed in inputs" check
  // does not recognise as an input.
  event.stopPropagation();
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    p.dispatch({ kind: "move", delta: event.key === "ArrowDown" ? 1 : -1 });
  } else if (event.key === "Enter") {
    event.preventDefault();
    const action = enterAction(p.state(), p.rows(), event.isComposing);
    if (action !== null) {
      p.run(action);
    }
  } else if (event.key === "Tab") {
    // Not trapped: it closes, like focus leaving, and the default move goes on.
    p.close("dismiss");
  }
}

function onRowClick(p: Palette, event: MouseEvent): void {
  if (!event.isTrusted || !(event.target instanceof Element)) {
    return;
  }
  const rowId = event.target.closest<HTMLElement>("[data-row-id]")?.dataset["rowId"];
  const row = filterRows(p.rows(), p.state().filter).find((r) => r.id === rowId);
  if (row?.enabled === true && row.action !== null) {
    p.run(row.action);
  }
}

function onFocusOut(p: Palette, event: FocusEvent): void {
  if (!event.isTrusted) {
    return;
  }
  const next = event.relatedTarget;
  if (next instanceof Node && p.dom.root.contains(next)) {
    return;
  }
  p.close(next === null ? "dismiss" : "leave");
}

function stopKeyBubble(event: Event): void {
  if (event.isTrusted) {
    event.stopPropagation();
  }
}

export function wire(p: Palette): void {
  const { signal } = p;
  const { dialog, input } = p.dom;
  // Window CAPTURE, so it runs before the panel's document-capture Escape and
  // stops it: one Esc closes the palette and leaves the panel open.
  window.addEventListener(
    "keydown",
    (event) => {
      // Mid-composition, Escape is the IME's: it cancels the candidate text.
      if (!event.isTrusted || event.key !== "Escape" || event.isComposing) {
        return;
      }
      event.stopImmediatePropagation();
      event.preventDefault();
      p.close("dismiss");
    },
    { signal, capture: true },
  );
  input.addEventListener("keydown", (event) => onInputKey(p, event), { signal });
  input.addEventListener(
    "input",
    (event) => {
      if (event.isTrusted) {
        p.dispatch({ kind: "type", filter: input.value });
      }
    },
    { signal },
  );
  dialog.addEventListener("keyup", stopKeyBubble, { signal });
  dialog.addEventListener("keypress", stopKeyBubble, { signal });
  // Keeps focus in the input, so the row is still in the DOM when `click` fires.
  dialog.addEventListener(
    "pointerdown",
    (event) => {
      if (event.isTrusted) {
        event.preventDefault();
      }
    },
    { signal },
  );
  // A real press anywhere outside the palette is the user choosing a place on
  // the page. Closed as `leave` HERE, before the browser moves the caret: a
  // click on plain text focuses nothing, so its focusout carries a null
  // relatedTarget and would read as `dismiss` — restoring the old selection
  // over the click, or under the start of a new drag.
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (event.isTrusted && !event.composedPath().includes(p.dom.host)) {
        p.close("leave");
      }
    },
    { signal, capture: true },
  );
  p.dom.list.addEventListener("click", (event) => onRowClick(p, event), { signal });
  dialog.addEventListener("focusout", (event) => onFocusOut(p, event), { signal });
}
