/** The value checks several lanes' guards share. */

export function isNullableString(v: unknown): v is string | null {
  return v === null || typeof v === "string";
}

export function isNullableNumber(v: unknown): v is number | null {
  return v === null || typeof v === "number";
}

/** `absent | null` both normalise to null: the renderer asks "is there one?". */
export function optionalSubject<T>(v: unknown, is: (x: unknown) => x is T): T | null | undefined {
  if (v === undefined || v === null) {
    return null;
  }
  return is(v) ? v : undefined;
}

export function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}
