// Every way to put a value of the wrong type somewhere in a wire payload.

export interface Mutation {
  /** Dotted path of the value that was replaced. */
  readonly path: string;
  readonly value: unknown;
}

function wrongFor(v: unknown): unknown {
  if (typeof v === "string") return 7;
  if (typeof v === "number") return "7";
  if (typeof v === "boolean") return "yes";
  if (v === null) return true;
  return Array.isArray(v) ? {} : 7;
}

function replaced(root: unknown, keys: readonly string[], value: unknown): unknown {
  const copy = structuredClone(root) as Record<string, unknown>;
  let at = copy;
  for (const key of keys.slice(0, -1)) {
    at = at[key] as Record<string, unknown>;
  }
  at[keys.at(-1) ?? ""] = value;
  return copy;
}

/** One copy of `root` per value inside it, each with that value's type broken. */
export function wrongTypes(root: unknown): Mutation[] {
  const out: Mutation[] = [];
  const walk = (v: unknown, keys: readonly string[]): void => {
    if (keys.length > 0) {
      out.push({ path: keys.join("."), value: replaced(root, keys, wrongFor(v)) });
    }
    if (typeof v === "object" && v !== null) {
      for (const [key, child] of Object.entries(v)) {
        walk(child, [...keys, key]);
      }
    }
  };
  walk(root, []);
  return out;
}
