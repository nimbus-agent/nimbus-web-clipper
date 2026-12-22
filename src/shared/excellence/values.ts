/** The bounds on an answer, and how each value and list is read and cut to them. */

import { str } from "../guard-primitives.ts";
import type { ExcellenceOmitted } from "./views.ts";

/** Identifier/token strings over this length reject the answer; free text over `EXCELLENCE_TEXT_MAX` is cut. */
export const EXCELLENCE_ID_MAX = 256;
export const EXCELLENCE_TEXT_MAX = 280;

export const EXCELLENCE_LIMITS = {
  services: 50,
  owners: 10,
  changeRows: 50,
  top: 3,
  doraServices: 10,
  metrics: 8,
  incidents: 50,
  staleKeys: 10,
  flagList: 20,
  rowList: 10,
} as const;

export type Tally = { -readonly [K in keyof ExcellenceOmitted]: number };

export type Capped<T> = { readonly items: T[]; readonly dropped: number };

export function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

export function isToken(v: unknown): v is string {
  return str(v) && v.length <= EXCELLENCE_ID_MAX;
}

export function tokenOf(v: unknown): string | undefined {
  return isToken(v) ? v : undefined;
}

export function textOf(v: unknown): string | undefined {
  if (!str(v)) {
    return undefined;
  }
  return v.length > EXCELLENCE_TEXT_MAX ? `${v.slice(0, EXCELLENCE_TEXT_MAX)}…` : v;
}

/** All-or-nothing over every element (dropped ones included), then keep the first `max`. */
export function capped<T>(
  raw: unknown,
  one: (x: unknown) => T | undefined,
  max: number,
): Capped<T> | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const all: T[] = [];
  for (const el of raw) {
    const v = one(el);
    if (v === undefined) {
      return undefined;
    }
    all.push(v);
  }
  return { items: all.slice(0, max), dropped: Math.max(0, all.length - max) };
}

/** A projection's `cut` is absent or exactly `true`; anything else is malformed (undefined). */
function priorCut(v: Record<string, unknown>): boolean | undefined {
  const c = v["cut"];
  if (c === undefined) {
    return false;
  }
  return c === true ? true : undefined;
}

type RowList<T> = { readonly items: T[]; readonly cut: boolean };

/** A per-row list cut at `max`; `cut` is true when this pass dropped items or the input already said so. */
export function rowList<T>(
  v: Record<string, unknown>,
  key: string,
  one: (x: unknown) => T | undefined,
  max: number,
): RowList<T> | undefined {
  const list = capped(v[key], one, max);
  const prior = priorCut(v);
  if (list === undefined || prior === undefined) {
    return undefined;
  }
  return { items: list.items, cut: list.dropped > 0 || prior };
}

export function cutMark(cut: boolean): { readonly cut?: true } {
  return cut ? { cut: true } : {};
}
