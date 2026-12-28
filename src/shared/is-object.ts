// src/shared/is-object.ts
// The first rung of every boundary guard in this extension: "is this something
// whose properties I may read?" Eleven modules carried their own byte-identical
// copy; this is the one they share.

/**
 * True for any non-null object — ARRAYS INCLUDED, which is what every caller
 * here wants: each goes on to check named fields, and an array has none.
 *
 * Deliberately NOT the rule for a value that must be a plain record and nothing
 * else: that is `isPlainObject`, below.
 */
export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** True for a non-null object that is not an array. */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return isObject(v) && !Array.isArray(v);
}
