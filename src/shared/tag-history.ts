// src/shared/tag-history.ts
// What counts as a tag worth remembering, and the pure list arithmetic over the
// remembered ones. Shared by the worker's store (write AND read) and its tests.
import { isObject } from "./is-object.ts";

export const TAG_HISTORY_MAX = 50;
export const TAG_MAX_CHARS = 64;

// Control, format/bidi and line/paragraph separator characters — escapes only,
// so the source never carries an invisible character.
const UNSAFE_TAG_CHARS = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

/**
 * A tag the popup could have produced and is safe to show back: 1–64 characters,
 * already trimmed, no comma, no control/format/separator character. A longer or
 * odder tag is still sent with its clip; it just is not remembered.
 */
export function isRememberableTag(v: unknown): v is string {
  return (
    typeof v === "string" &&
    v.length >= 1 &&
    v.length <= TAG_MAX_CHARS &&
    v === v.trim() &&
    !v.includes(",") &&
    !UNSAFE_TAG_CHARS.test(v)
  );
}

/** Keep the first copy of each tag (case-sensitive), capped at the history size. */
function dedupe(tags: Iterable<string>): string[] {
  return [...new Set(tags)].slice(0, TAG_HISTORY_MAX);
}

/**
 * The history after sending `sent`: each valid tag (trimmed) goes to the front in
 * the order sent, its older copy removed, the whole capped at 50. When nothing in
 * `sent` is valid the history comes back unchanged, so the store can skip the write.
 */
export function mergeTagHistory(history: readonly string[], sent: readonly string[]): string[] {
  const fresh = [
    ...new Set(
      sent
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim())
        .filter(isRememberableTag),
    ),
  ];
  if (fresh.length === 0) {
    return [...history];
  }
  return dedupe([...fresh, ...history]);
}

/**
 * Storage is external input: anything that is not `{ v: 1, tags: [...] }` reads
 * empty, and every entry is re-checked, deduped and cut to 50.
 */
export function parseTagHistory(raw: unknown): string[] {
  if (!isObject(raw) || raw["v"] !== 1 || !Array.isArray(raw["tags"])) {
    return [];
  }
  return dedupe((raw["tags"] as unknown[]).filter(isRememberableTag));
}
