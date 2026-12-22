/** What the next clip is made with: the capture shape and the tags. */

import { getCaptureShape, setCaptureShape } from "../../background/capture-shape-pref.ts";
import { readTagHistory } from "../../background/tag-history-store.ts";
import { type CaptureShape, isCaptureShape } from "../../shared/types.ts";
import { appendTag, suggestTags } from "../tag-suggestions.ts";

/**
 * The shape "Clip page" will capture in. Seeded by the stored default, then
 * owned by the control: `userChose` marks a choice made in this popup, so the
 * (async) initial read can never overwrite it.
 */
let selected: CaptureShape = "readable";
let userChose = false;
let loaded: Promise<void> = Promise.resolve();

export function selectedShape(): CaptureShape {
  return selected;
}

/** What a click awaits, so an instant click still sees the stored default. */
export function shapeReady(): Promise<void> {
  return loaded;
}

function shapeRadios(): NodeListOf<HTMLInputElement> {
  return document.querySelectorAll<HTMLInputElement>('input[name="capture-shape"]');
}

function showShape(shape: CaptureShape): void {
  for (const radio of shapeRadios()) {
    radio.checked = radio.value === shape;
  }
}

/** A failed read leaves the control on readable — the shape every clip had before. */
async function loadShape(): Promise<void> {
  const stored = await getCaptureShape().catch((): CaptureShape => "readable");
  if (!userChose) {
    selected = stored;
    showShape(stored);
  }
}

/** A new boot of the popup: readable until the stored default arrives. */
export function startShapeChoice(): void {
  userChose = false;
  selected = "readable";
  loaded = loadShape();
}

export function onShapeChange(event: Event): void {
  const value = event.target instanceof HTMLInputElement ? event.target.value : undefined;
  if (!isCaptureShape(value)) {
    return;
  }
  userChose = true;
  selected = value;
  void setCaptureShape(value).catch(() => undefined);
}

/**
 * The remembered tags, read once per boot. `historyLoad` numbers the boot so a
 * read that resolves after a newer DOMContentLoaded is discarded.
 */
let tagHistory: string[] = [];
let historyLoad = 0;

/** Chips for the live `#tags` value; the fieldset is hidden when nothing matches. */
export function renderSuggestions(): void {
  const box = document.getElementById("tag-suggestions");
  const tags = document.getElementById("tags");
  if (box === null || !(tags instanceof HTMLInputElement)) {
    return;
  }
  const chips = suggestTags(tagHistory, tags.value).map((tag) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.textContent = tag;
    chip.title = tag;
    return chip;
  });
  box.replaceChildren(...chips);
  box.hidden = chips.length === 0;
}

async function loadSuggestions(load: number): Promise<void> {
  const history = await readTagHistory().catch((): string[] => []);
  if (load === historyLoad) {
    tagHistory = history;
    renderSuggestions();
  }
}

/** A new boot of the popup: no chips until this boot's read of the history lands. */
export function startSuggestions(): void {
  tagHistory = [];
  historyLoad += 1;
  renderSuggestions();
  void loadSuggestions(historyLoad);
}

export function onSuggestionClick(event: Event): void {
  const tags = document.getElementById("tags");
  if (!(event.target instanceof HTMLButtonElement) || !(tags instanceof HTMLInputElement)) {
    return;
  }
  tags.value = appendTag(tags.value, event.target.title);
  renderSuggestions();
  tags.focus();
}
