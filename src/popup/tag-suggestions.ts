// src/popup/tag-suggestions.ts
// The pure view behind the popup's recent-tag chips. `suggestTags` and
// `appendTag` share one matcher so what a chip offers is what a click replaces.
import { parseTags } from "../shared/clip.ts";

export const MAX_SUGGESTIONS = 8;

/** The text after the last comma, and the segments before it. */
function splitInput(input: string): { before: string; fragment: string } {
  const at = input.lastIndexOf(",");
  return at === -1
    ? { before: "", fragment: input }
    : { before: input.slice(0, at), fragment: input.slice(at + 1) };
}

/** Empty fragment, or a case-insensitive prefix of the tag. `toLowerCase`, never the locale variant. */
function matches(fragment: string, tag: string): boolean {
  const f = fragment.trim().toLowerCase();
  return f === "" || tag.toLowerCase().startsWith(f);
}

/**
 * Up to `max` remembered tags, in history order, that the trailing fragment
 * matches and the field does not already hold (case-sensitive, as sent).
 */
export function suggestTags(
  history: readonly string[],
  input: string,
  max: number = MAX_SUGGESTIONS,
): string[] {
  const present = new Set(parseTags(input));
  const { fragment } = splitInput(input);
  return history.filter((tag) => !present.has(tag) && matches(fragment, tag)).slice(0, max);
}

/**
 * The field's new text after choosing `tag`: the earlier segments re-parsed, the
 * trailing fragment replaced by `tag` when it matches it (else kept as a tag of
 * its own), joined ", " with a trailing ", " ready for the next tag.
 */
export function appendTag(input: string, tag: string): string {
  const { before, fragment } = splitInput(input);
  const kept = matches(fragment, tag) ? "" : fragment;
  const joined = parseTags(`${before},${kept},${tag}`).join(", ");
  return `${joined}, `;
}
