/** The overlay DOM: the host, its dialog and the listbox rows. */

import { PALETTE_HOST_ID } from "../../shared/panel-host.ts";
import { PALETTE_CSS } from "../palette-css.ts";
import { filterRows, type PaletteRow, type PaletteState } from "../palette-view.ts";

export const HOST_ID = PALETTE_HOST_ID;
const LISTBOX_ID = "nimbus-palette-list";

export interface PaletteHost extends HTMLElement {
  __nimbusClose?: () => void;
}

function optionId(rowId: string): string {
  return `nimbus-palette-opt-${rowId.replaceAll(/[^A-Za-z0-9-]/g, "-")}`;
}

function renderRow(row: PaletteRow, active: boolean): HTMLLIElement {
  const li = document.createElement("li");
  li.id = optionId(row.id);
  li.className = "nimbus-palette__row";
  li.dataset["rowId"] = row.id;
  li.setAttribute("role", "option");
  li.setAttribute("aria-selected", String(active));
  if (!row.enabled) {
    li.setAttribute("aria-disabled", "true");
  }
  const title = document.createElement("span");
  title.className = "nimbus-palette__title";
  title.textContent = row.title;
  li.append(title);
  if (row.hint !== undefined) {
    const hint = document.createElement("span");
    hint.className = "nimbus-palette__hint";
    hint.textContent = row.hint;
    li.append(hint);
  }
  return li;
}

export function renderList(
  list: HTMLElement,
  input: HTMLInputElement,
  rows: readonly PaletteRow[],
  state: PaletteState,
): void {
  const visible = filterRows(rows, state.filter);
  list.replaceChildren(...visible.map((row) => renderRow(row, row.id === state.activeId)));
  const active = visible.find((row) => row.id === state.activeId);
  if (active === undefined) {
    input.removeAttribute("aria-activedescendant");
  } else {
    input.setAttribute("aria-activedescendant", optionId(active.id));
  }
}

export interface PaletteDom {
  readonly host: PaletteHost;
  readonly root: ShadowRoot;
  readonly dialog: HTMLElement;
  readonly input: HTMLInputElement;
  readonly list: HTMLElement;
}

export function buildDom(besidePanel: boolean): PaletteDom {
  const host = document.createElement("div") as PaletteHost;
  host.id = HOST_ID;
  // Open, not closed — the cue's reasoning: closed buys nothing against an
  // isolated-world script's real attack, synthesised input, which every
  // handler below refuses on `!isTrusted`.
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = PALETTE_CSS;

  const dialog = document.createElement("div");
  dialog.className = besidePanel ? "nimbus-palette nimbus-palette--beside-panel" : "nimbus-palette";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Nimbus command palette");

  const input = document.createElement("input");
  input.type = "text";
  input.className = "nimbus-palette__input";
  input.placeholder = "Ask Nimbus about this page…";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", "Nimbus action");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", LISTBOX_ID);

  const list = document.createElement("ul");
  list.id = LISTBOX_ID;
  list.className = "nimbus-palette__list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Nimbus actions");

  dialog.append(input, list);
  root.append(style, dialog);
  return { host, root, dialog, input, list };
}
