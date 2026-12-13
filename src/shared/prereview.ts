// src/shared/prereview.ts
// The gateway's `pr_prereview` brief (N8.1) — the second hand-mirrored gateway
// type, after `oncall` (findings-guards.ts). Source of truth, in the Nimbus
// monorepo: `packages/gateway/src/agents/_lib/prreview-types.ts`. Mirrored here
// because @nimbus-dev/sdk 2.3.0 publishes no such type. Field-for-field; the
// only change is `gaps: readonly GapNote[]`, whose `GapNote` comes type-only
// through `./findings.ts` (the single SDK import site).
//
// `parsePrereviewBrief` is the runtime guard: it REBUILDS the brief from
// validated fields and never hands its input back, so what it returns is
// exactly the declared shape and nothing the caller smuggled in.
import type { GapNote } from "./findings.ts";
import { gapNotesFrom } from "./findings-guards.ts";
import { isObject } from "./is-object.ts";

export type PrereviewPrRef = {
  readonly itemId: string;
  readonly title: string;
  readonly url: string | null;
  /** `merged_at` of the PR, epoch ms, or null when the index does not hold it. */
  readonly mergedAtMs: number | null;
};

export type PrereviewCoChange = {
  readonly area: string;
  readonly companion: string;
  readonly companionKind: "file" | "directory";
  readonly count: number;
  readonly cohort: number;
  readonly examples: readonly PrereviewPrRef[];
};

export type PrereviewReviewNote = {
  readonly pr: PrereviewPrRef;
  /** The review state as indexed, upper-cased (`CHANGES_REQUESTED` or `COMMENTED`). */
  readonly state: string;
  readonly reviewedAtMs: number;
  readonly body: string;
};

export type PrereviewTerm = { readonly term: string; readonly reviews: number };

export type PrereviewSize = {
  readonly total: number;
  readonly cohortMedian: number;
  /** Share of comparable PRs strictly smaller than this one, 0 to 100. */
  readonly percentile: number;
  readonly comparable: number;
};

export type PrereviewTarget = {
  readonly itemId: string;
  readonly service: string;
  readonly repo: string;
  readonly number: number | null;
  readonly title: string;
  readonly url: string | null;
  readonly state: string | null;
  readonly files: readonly string[];
  readonly filesCovered: boolean;
  readonly filesTruncated: boolean;
  readonly apiFileCount: number | null;
};

export type PrereviewCounts = {
  readonly historyUsed: number;
  readonly historyNoCoverage: number;
  readonly historyTruncated: number;
  readonly areasTotal: number;
  readonly areasCut: number;
  readonly areasThinHistory: number;
  readonly findingsCut: number;
  readonly reviewsMatched: number;
};

export type PrereviewBrief = {
  readonly kind: "pr_prereview";
  readonly agentVersion: 1;
  readonly generatedAt: number;
  readonly latencyMs: number;
  readonly gaps: readonly GapNote[];
  readonly target: PrereviewTarget;
  readonly coChanges: readonly PrereviewCoChange[];
  /** null when the service indexes no reviews (anything but GitHub). */
  readonly reviewNotes: readonly PrereviewReviewNote[] | null;
  readonly reviewTerms: readonly PrereviewTerm[];
  readonly size: PrereviewSize | null;
  readonly counts: PrereviewCounts;
};

export const PREREVIEW_MISS_REASONS = [
  "not_indexed",
  "ambiguous",
  "not_a_pr",
  "unresolvable_url",
] as const;

export type PrereviewMissReason = (typeof PREREVIEW_MISS_REASONS)[number];

export function isPrereviewMissReason(v: unknown): v is PrereviewMissReason {
  return typeof v === "string" && (PREREVIEW_MISS_REASONS as readonly string[]).includes(v);
}

function str(v: unknown): v is string {
  return typeof v === "string";
}

function num(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function bool(v: unknown): v is boolean {
  return typeof v === "boolean";
}

function nullable<T>(v: unknown, ok: (x: unknown) => x is T): v is T | null {
  return v === null || ok(v);
}

/** All-or-nothing: one bad element rejects the array (undefined). */
function mapAll<T>(raw: unknown, one: (x: unknown) => T | null): T[] | undefined {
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

function parsePrRef(v: unknown): PrereviewPrRef | null {
  if (
    !isObject(v) ||
    !str(v["itemId"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !nullable(v["mergedAtMs"], num)
  ) {
    return null;
  }
  return { itemId: v["itemId"], title: v["title"], url: v["url"], mergedAtMs: v["mergedAtMs"] };
}

function parseCoChange(v: unknown): PrereviewCoChange | null {
  if (
    !isObject(v) ||
    !str(v["area"]) ||
    !str(v["companion"]) ||
    (v["companionKind"] !== "file" && v["companionKind"] !== "directory") ||
    !num(v["count"]) ||
    !num(v["cohort"])
  ) {
    return null;
  }
  const examples = mapAll(v["examples"], parsePrRef);
  if (examples === undefined) {
    return null;
  }
  return {
    area: v["area"],
    companion: v["companion"],
    companionKind: v["companionKind"],
    count: v["count"],
    cohort: v["cohort"],
    examples,
  };
}

function parseReviewNote(v: unknown): PrereviewReviewNote | null {
  if (!isObject(v) || !str(v["state"]) || !num(v["reviewedAtMs"]) || !str(v["body"])) {
    return null;
  }
  const pr = parsePrRef(v["pr"]);
  if (pr === null) {
    return null;
  }
  return { pr, state: v["state"], reviewedAtMs: v["reviewedAtMs"], body: v["body"] };
}

function parseTerm(v: unknown): PrereviewTerm | null {
  if (!isObject(v) || !str(v["term"]) || !num(v["reviews"])) {
    return null;
  }
  return { term: v["term"], reviews: v["reviews"] };
}

function parseSize(v: unknown): PrereviewSize | null {
  if (
    !isObject(v) ||
    !num(v["total"]) ||
    !num(v["cohortMedian"]) ||
    !num(v["percentile"]) ||
    !num(v["comparable"])
  ) {
    return null;
  }
  return {
    total: v["total"],
    cohortMedian: v["cohortMedian"],
    percentile: v["percentile"],
    comparable: v["comparable"],
  };
}

function parseTarget(v: unknown): PrereviewTarget | null {
  if (
    !isObject(v) ||
    !str(v["itemId"]) ||
    !str(v["service"]) ||
    !str(v["repo"]) ||
    !nullable(v["number"], num) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !nullable(v["state"], str) ||
    !bool(v["filesCovered"]) ||
    !bool(v["filesTruncated"]) ||
    !nullable(v["apiFileCount"], num)
  ) {
    return null;
  }
  const files = mapAll(v["files"], (f) => (str(f) ? f : null));
  if (files === undefined) {
    return null;
  }
  return {
    itemId: v["itemId"],
    service: v["service"],
    repo: v["repo"],
    number: v["number"],
    title: v["title"],
    url: v["url"],
    state: v["state"],
    files,
    filesCovered: v["filesCovered"],
    filesTruncated: v["filesTruncated"],
    apiFileCount: v["apiFileCount"],
  };
}

const COUNT_KEYS = [
  "historyUsed",
  "historyNoCoverage",
  "historyTruncated",
  "areasTotal",
  "areasCut",
  "areasThinHistory",
  "findingsCut",
  "reviewsMatched",
] as const satisfies readonly (keyof PrereviewCounts)[];

type CountKey = (typeof COUNT_KEYS)[number];

function hasCounts(
  v: Record<string, unknown>,
): v is Record<string, unknown> & Record<CountKey, number> {
  return COUNT_KEYS.every((key) => num(v[key]));
}

/**
 * Rebuilt as an explicit literal — never the caller's object — so the compiler
 * holds both directions: the literal must name every `PrereviewCounts` key, and
 * a key read here is a `number` only if `COUNT_KEYS` lists (and so checks) it.
 */
function parseCounts(v: unknown): PrereviewCounts | null {
  if (!isObject(v) || !hasCounts(v)) {
    return null;
  }
  return {
    historyUsed: v.historyUsed,
    historyNoCoverage: v.historyNoCoverage,
    historyTruncated: v.historyTruncated,
    areasTotal: v.areasTotal,
    areasCut: v.areasCut,
    areasThinHistory: v.areasThinHistory,
    findingsCut: v.findingsCut,
    reviewsMatched: v.reviewsMatched,
  };
}

/** Validate and rebuild a `pr_prereview` brief; null when anything is off. */
export function parsePrereviewBrief(v: unknown): PrereviewBrief | null {
  if (
    !isObject(v) ||
    v["kind"] !== "pr_prereview" ||
    v["agentVersion"] !== 1 ||
    !num(v["generatedAt"]) ||
    !num(v["latencyMs"])
  ) {
    return null;
  }
  const gapNotes = gapNotesFrom(v["gaps"]);
  const target = parseTarget(v["target"]);
  const coChanges = mapAll(v["coChanges"], parseCoChange);
  const reviewTerms = mapAll(v["reviewTerms"], parseTerm);
  const counts = parseCounts(v["counts"]);
  if (
    gapNotes === undefined ||
    target === null ||
    coChanges === undefined ||
    reviewTerms === undefined ||
    counts === null
  ) {
    return null;
  }
  let reviewNotes: PrereviewReviewNote[] | null = null;
  if (v["reviewNotes"] !== null) {
    const parsed = mapAll(v["reviewNotes"], parseReviewNote);
    if (parsed === undefined) {
      return null;
    }
    reviewNotes = parsed;
  }
  let size: PrereviewSize | null = null;
  if (v["size"] !== null) {
    size = parseSize(v["size"]);
    if (size === null) {
      return null;
    }
  }
  return {
    kind: "pr_prereview",
    agentVersion: 1,
    generatedAt: v["generatedAt"],
    latencyMs: v["latencyMs"],
    gaps: gapNotes.map((g) => ({ ...g })),
    target,
    coChanges,
    reviewNotes,
    reviewTerms,
    size,
    counts,
  };
}
