// src/shared/guard-primitives.ts
// The field-level rungs the hand-mirrored gateway guards share, so that no guard
// carries its own copy. The first rung, "may I read this object's fields?", is
// `is-object.ts`.

export function str(v: unknown): v is string {
  return typeof v === "string";
}

/** A finite number: `NaN` and the infinities are not a gateway value. */
export function num(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** A whole number, zero or more. */
export function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

export function bool(v: unknown): v is boolean {
  return typeof v === "boolean";
}

export function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(str);
}

export function nullable<T>(v: unknown, ok: (x: unknown) => x is T): v is T | null {
  return v === null || ok(v);
}

/** All-or-nothing: one bad element rejects the array (undefined). */
export function mapAll<T>(raw: unknown, one: (x: unknown) => T | null): T[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: T[] = [];
  for (const el of raw) {
    const v = one(el);
    if (v === null) {
      return undefined;
    }
    out.push(v);
  }
  return out;
}
