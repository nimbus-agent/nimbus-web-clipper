/** The tag box: the saved copy's tags shown in it, and what the next clip says about tags. */

import { parseTags } from "../../shared/clip.ts";
import { renderSuggestions } from "./choices.ts";

type ClipMode = "article" | "selection";

/**
 * Whose saved tags the box has held, so that an empty box means "remove them". Kept per kind: a
 * page clip and a selection clip are separate copies, and the box must have held THAT copy's tags.
 */
const savedShown: Record<ClipMode, boolean> = { article: false, selection: false };

/** A clip from this popup has set the page copy's tags, so the lookup's answer is out of date. */
let pageTagsReplaced = false;

/** The lookup's answer, when it came while the box had to stay as it was. */
let late: readonly string[] | undefined;

/** Clips on their way: what they do to the saved tags is not known yet. */
let sending = 0;

function tagInput(): HTMLInputElement | null {
  const input = document.getElementById("tags");
  return input instanceof HTMLInputElement ? input : null;
}

export function startTagBox(): void {
  savedShown.article = false;
  savedShown.selection = false;
  pageTagsReplaced = false;
  late = undefined;
  sending = 0;
}

/** Put the saved tags in the box, before anything typed while the lookup was on its way. */
export function showSavedTags(saved: readonly string[]): void {
  const input = tagInput();
  if (input === null || pageTagsReplaced) return;
  // Disabled means a preview is open, and the box must keep agreeing with it.
  if (input.disabled || sending > 0) {
    late = saved;
    return;
  }
  const typed = input.value;
  const have = parseTags(typed);
  const missing = saved.filter((tag) => !have.includes(tag));
  // Ends in a separator, as a picked suggestion does, so the next tag can be typed or picked.
  input.value = missing.map((tag) => `${tag}, `).join("") + typed;
  savedShown.article = true;
  renderSuggestions();
}

/** The box is free again: show the saved tags that arrived meanwhile, if they still hold. */
export function showLateTags(): void {
  const saved = late;
  late = undefined;
  if (saved !== undefined) showSavedTags(saved);
}

/** Holds back a late lookup answer until `run` has saved its clip, or failed to. */
export async function whileSending(run: () => Promise<void>): Promise<void> {
  sending += 1;
  try {
    await run();
  } finally {
    sending -= 1;
    showLateTags();
  }
}

/** A clip was saved with `tags`: they are that copy's tags now, and the box shows them. */
export function noteTagsSaved(mode: ClipMode, tags: readonly string[] | undefined): void {
  if (tags === undefined) return;
  if (mode === "article") pageTagsReplaced = true;
  if (tags.length > 0) savedShown[mode] = true;
}

/**
 * The box's tags. An empty box removes the saved tags only when they were shown in it first;
 * otherwise the clip names none and the saved copy keeps what it has.
 */
export function tagsToSend(mode: ClipMode): readonly string[] | undefined {
  const tags = parseTags(tagInput()?.value ?? "");
  return tags.length === 0 && !savedShown[mode] ? undefined : tags;
}
