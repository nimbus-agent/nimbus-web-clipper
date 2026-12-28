/** Guards for the `huddle` lane's answer, and the bounds on what it shows. */

import type { HuddleFindings, HuddleItem, HuddleOmitted } from "../findings.ts";
import { isCount } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isNullableString } from "./values.ts";

// The `huddle` guard rebuilds every object field by field, so a contribution's
// `peerId` - and anything else the wire carries - never reaches the projection,
// and the output parses back to itself for `sanitiseState`. It also BOUNDS the
// answer (see `HuddleFindings`): repeats dropped, each group's newest
// `HUDDLE_GROUP_MAX` kept and the rest counted, snippets shortened. Every step is
// a no-op on its own output, which is what keeps the guard idempotent.

/** Items kept per group (pull requests, tickets, incidents) per teammate. */
export const HUDDLE_GROUP_MAX = 5;
/** A shortened snippet's length in characters, before its ellipsis. */
export const HUDDLE_SNIPPET_MAX = 140;

function shortSnippet(snippet: string): string {
  return snippet.length > HUDDLE_SNIPPET_MAX + 1
    ? `${snippet.slice(0, HUDDLE_SNIPPET_MAX)}…`
    : snippet;
}

/** Repeats out, newest first, at most `HUDDLE_GROUP_MAX` kept; returns what was dropped. */
function boundGroup(items: readonly HuddleItem[]): {
  readonly kept: readonly HuddleItem[];
  readonly dropped: number;
} {
  const seen = new Set<string>();
  const unique: HuddleItem[] = [];
  for (const it of items) {
    const key = JSON.stringify([it.title, it.service, it.modifiedAt]);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(it);
    }
  }
  unique.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return {
    kept: unique.slice(0, HUDDLE_GROUP_MAX),
    dropped: Math.max(0, unique.length - HUDDLE_GROUP_MAX),
  };
}

/** Absent on the wire (nothing omitted yet); present, and validated, on a projection. */
function huddleOmittedFrom(v: unknown): HuddleOmitted | undefined {
  if (v === undefined) {
    return { prs: 0, tickets: 0, incidents: 0 };
  }
  if (!isObject(v) || !isCount(v["prs"]) || !isCount(v["tickets"]) || !isCount(v["incidents"])) {
    return undefined;
  }
  return { prs: v["prs"], tickets: v["tickets"], incidents: v["incidents"] };
}

function huddleItemFrom(v: unknown): HuddleItem | undefined {
  if (
    !isObject(v) ||
    typeof v["title"] !== "string" ||
    typeof v["snippet"] !== "string" ||
    typeof v["service"] !== "string" ||
    typeof v["modifiedAt"] !== "number" ||
    !Number.isFinite(v["modifiedAt"])
  ) {
    return undefined;
  }
  return {
    title: v["title"],
    snippet: shortSnippet(v["snippet"]),
    service: v["service"],
    modifiedAt: v["modifiedAt"],
  };
}

function huddleItemsFrom(v: unknown): readonly HuddleItem[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out: HuddleItem[] = [];
  for (const el of v) {
    const item = huddleItemFrom(el);
    if (item === undefined) {
      return undefined;
    }
    out.push(item);
  }
  return out;
}

type HuddleContributionView = HuddleFindings["contributions"][number];

function huddleContributionFrom(v: unknown): HuddleContributionView | undefined {
  if (!isObject(v) || !isNullableString(v["who"])) {
    return undefined;
  }
  const prs = huddleItemsFrom(v["prs"]);
  const tickets = huddleItemsFrom(v["tickets"]);
  const incidents = huddleItemsFrom(v["incidents"]);
  const omitted = huddleOmittedFrom(v["omitted"]);
  if (
    prs === undefined ||
    tickets === undefined ||
    incidents === undefined ||
    omitted === undefined
  ) {
    return undefined;
  }
  const p = boundGroup(prs);
  const t = boundGroup(tickets);
  const i = boundGroup(incidents);
  return {
    who: v["who"],
    prs: p.kept,
    tickets: t.kept,
    incidents: i.kept,
    omitted: {
      prs: omitted.prs + p.dropped,
      tickets: omitted.tickets + t.dropped,
      incidents: omitted.incidents + i.dropped,
    },
  };
}

export function huddleFindingsFrom(raw: Record<string, unknown>): HuddleFindings | undefined {
  const query = raw["query"];
  if (!isObject(query)) {
    return undefined;
  }
  const sinceMs = query["sinceMs"];
  if (typeof sinceMs !== "number" || !Number.isFinite(sinceMs) || sinceMs <= 0) {
    return undefined;
  }
  if (!Array.isArray(raw["contributions"])) {
    return undefined;
  }
  const contributions: HuddleContributionView[] = [];
  for (const el of raw["contributions"]) {
    const c = huddleContributionFrom(el);
    if (c === undefined) {
      return undefined;
    }
    contributions.push(c);
  }
  return { kind: "huddle", query: { sinceMs }, contributions };
}
