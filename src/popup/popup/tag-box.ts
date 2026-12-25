/** The tag box: the saved copy's tags shown in it, and what the next clip says about tags. */

import { parseTags } from "../../shared/clip.ts";
import { renderSuggestions } from "./choices.ts";

/** Whether the box has held the saved copy's tags, so that an empty box means "remove them". */
let savedShown = false;

function tagInput(): HTMLInputElement | null {
  const input = document.getElementById("tags");
  return input instanceof HTMLInputElement ? input : null;
}

export function startTagBox(): void {
  savedShown = false;
}

/** Put the saved tags in the box, before anything typed while the lookup was on its way. */
export function showSavedTags(saved: readonly string[]): void {
  const input = tagInput();
  // Disabled means a preview is open, and the box must keep agreeing with it.
  if (input === null || input.disabled) return;
  const typed = input.value;
  const have = parseTags(typed);
  const missing = saved.filter((tag) => !have.includes(tag));
  // Ends in a separator, as a picked suggestion does, so the next tag can be typed or picked.
  input.value = missing.map((tag) => `${tag}, `).join("") + typed;
  savedShown = true;
  renderSuggestions();
}

/** A clip was saved with `tags`: they are the saved copy's tags now, and the box shows them. */
export function noteTagsSaved(tags: readonly string[] | undefined): void {
  if (tags !== undefined && tags.length > 0) savedShown = true;
}

/**
 * The box's tags. An empty box removes the saved tags only when they were shown in it first;
 * otherwise the clip names none and the saved copy keeps what it has.
 */
export function tagsToSend(): readonly string[] | undefined {
  const tags = parseTags(tagInput()?.value ?? "");
  return tags.length === 0 && !savedShown ? undefined : tags;
}
