/** The picked sources: choosing them, reading each one's text and feeding it to the run. */

import type { CandidateTab } from "../../browser/tabs.ts";
import { buildSourceBody, suggestQuestions } from "../../shared/brief.ts";
import type { BriefPick } from "../../shared/messages.ts";
import {
  groupCapturedAt,
  groupKey,
  groupPassages,
  type PassageGroup,
  stitch,
} from "../../shared/passage.ts";
import { recognise } from "../../shared/recognise/index.ts";
import type { Recognition } from "../../shared/types.ts";
import { type BriefDeps, emit, type FedPassages, type SkippedSource } from "./protocol.ts";

export interface BriefTabsResult {
  readonly named: readonly CandidateTab[];
  readonly hiddenCount: number;
  readonly enumerationFailed: boolean;
  readonly questions: readonly string[];
  readonly recognitions: readonly Recognition[];
  /** The collection, grouped one row per page — see the spec's decision 5. */
  readonly passages: readonly PassageGroup[];
}

export async function handleBriefTabs(deps: BriefDeps): Promise<BriefTabsResult> {
  const tabs = await deps.listTabs();
  const origins = await deps.origins();
  const recognitions = tabs.named.map((t) => recognise(t.url, origins));
  return {
    named: tabs.named,
    hiddenCount: tabs.hiddenCount,
    enumerationFailed: tabs.enumerationFailed,
    // The suggested questions come from the tab recognitions only: a passage
    // group carries no `Recognition`, and manufacturing one from its url would
    // claim a recognition the client never ran.
    questions: suggestQuestions(recognitions),
    recognitions,
    passages: groupPassages(await deps.passages()),
  };
}

/**
 * One source the composer picked, resolved against state the background
 * already holds: a tab against `listTabs`, a url against the passage
 * collection.
 */
type PickedSource =
  | { readonly kind: "tab"; readonly tab: CandidateTab }
  | { readonly kind: "passages"; readonly group: PassageGroup };

/** The url/title a source declares — identical for the created brief and the
 *  stored run, because both come from this one function. */
export function declare(source: PickedSource): { url: string; title: string } {
  return source.kind === "tab"
    ? { url: source.tab.url, title: source.tab.title }
    : { url: source.group.url, title: source.group.title };
}

/** The PAGE this source is, fragment stripped — what "declared once" is counted
 *  in. Not `declare().url`, which keeps a tab's fragment because that is the
 *  address the user is actually looking at. */
function pageKey(source: PickedSource): string {
  return source.kind === "tab" ? groupKey(source.tab.url) : source.group.url;
}

/**
 * One pick, against state the background already holds — a tab id against
 * `listTabs`, a url against the collection. `null` is "nothing here any more",
 * and the caller drops it.
 */
function resolvePick(
  pick: BriefPick,
  named: readonly CandidateTab[],
  groups: readonly PassageGroup[],
): PickedSource | null {
  if (pick.kind === "tab") {
    const tab = named.find((t) => t.id === pick.id);
    // A pick that names its url (the panel's) is dropped once the tab has moved
    // on: reading it would answer about a page the user did not ask about.
    if (tab === undefined || (pick.url !== undefined && tab.url !== pick.url)) {
      return null;
    }
    return { kind: "tab", tab };
  }
  const group = groups.find((g) => g.url === groupKey(pick.url));
  return group === undefined ? null : { kind: "passages", group };
}

export interface FeedResult {
  readonly accepted: number;
  readonly skipped: readonly SkippedSource[];
  readonly truncated: readonly string[];
  /** The passages the gateway ACCEPTED, per page. Only these are forgotten. */
  readonly fedPassages: readonly FedPassages[];
}

/** The text of one source, or the reason there is none. */
type SourceText =
  | { readonly ok: true; readonly text: string; readonly capturedAt: number }
  | { readonly ok: false; readonly reason: string };

/** Read one source's text: a tab is captured, a passage group is stitched. */
async function readSourceText(deps: BriefDeps, source: PickedSource): Promise<SourceText> {
  if (source.kind === "tab") {
    const outcome = await deps.capture(source.tab.id, source.tab.url);
    if (!outcome.ok) {
      return { ok: false, reason: outcome.reason };
    }
    return { ok: true, text: outcome.capture.body, capturedAt: deps.now() };
  }
  // No capture, and no way to fail one: the text was captured when the user
  // highlighted it. `capturedAt` is the group's OLDEST passage — a stitched
  // body is only as fresh as its oldest text.
  return { ok: true, text: stitch(source.group), capturedAt: groupCapturedAt(source.group) };
}

/**
 * The passages this accepted feed may forget, or `null` when none may be.
 *
 * What was STITCHED, captured at the moment the feed was accepted — not the
 * page, whose collection may have grown since the read.
 *
 * A truncated body forgets NOTHING, because a cut body means part of the group
 * never left, and "clear what left" has exactly one reading for that: keep it
 * all. `addPassage` refuses any add that would push a page's stitched body past
 * the same cap, so a collection THIS client built cannot get here — but
 * `isPassage` bounds a stored passage's shape, not its size, so a corrupted,
 * hand-edited or migrated store still can. The cut is still reported by the
 * caller; only the forgetting is withheld.
 */
function forgettablePassages(
  source: PickedSource,
  url: string,
  truncated: boolean,
): FedPassages | null {
  if (source.kind !== "passages" || truncated) {
    return null;
  }
  return { url, ats: source.group.passages.map((p) => p.at) };
}

/** What one feed attempt tells the loop to do. */
type FeedStep =
  | { readonly kind: "skipped"; readonly entry: SkippedSource }
  /** The run is full — the loop stops, it does not merely skip this source. */
  | { readonly kind: "stop"; readonly entry: SkippedSource }
  | {
      readonly kind: "accepted";
      readonly received: number;
      /** The title to report as cut, or `null` when the body went whole. */
      readonly truncatedTitle: string | null;
      readonly fed: FedPassages | null;
    };

/** Capture and feed ONE declared source. */
async function feedOne(
  deps: BriefDeps,
  conn: { origin: string; token: string },
  id: string,
  source: PickedSource,
): Promise<FeedStep> {
  const declared = declare(source);
  const read = await readSourceText(deps, source);
  if (!read.ok) {
    return { kind: "skipped", entry: { title: declared.title, reason: read.reason } };
  }
  const body = buildSourceBody({
    url: declared.url,
    title: declared.title,
    body: read.text,
    capturedAt: read.capturedAt,
  });
  const res = await deps.client.feedBriefSource(conn.origin, conn.token, id, body);
  if (!res.ok) {
    if (res.reason === "refused" && res.detail === "run_capacity") {
      // The run is full. Every remaining source would be refused too, and the
      // sources already accepted still produce a report whose `gaps` name the
      // shortfall. Stopping is the correct answer, not an error.
      return { kind: "stop", entry: { title: declared.title, reason: "run_capacity" } };
    }
    return { kind: "skipped", entry: { title: declared.title, reason: res.reason } };
  }
  return {
    kind: "accepted",
    received: res.received,
    truncatedTitle: body.truncated ? declared.title : null,
    fed: forgettablePassages(source, declared.url, body.truncated),
  };
}

/**
 * Capture and feed each declared source, in order.
 *
 * Sequential, and not because of the rate limit — `brief-src` is a 60/min bucket
 * sized upstream so twenty back-to-back feeds cannot starve clipping. It is
 * sequential because every feed goes to `127.0.0.1` (there is no round-trip
 * latency to hide), because `run_capacity` attribution must be deterministic,
 * and because `received`/`expected` should be a monotonic count the page can
 * render honestly.
 */
export async function feedAll(
  deps: BriefDeps,
  conn: { origin: string; token: string },
  id: string,
  picked: readonly PickedSource[],
  expected: number,
  unpaired: () => boolean,
): Promise<FeedResult> {
  const skipped: SkippedSource[] = [];
  const truncated: string[] = [];
  const fedPassages: FedPassages[] = [];
  let accepted = 0;
  for (const source of picked) {
    if (unpaired()) {
      break;
    }
    const step = await feedOne(deps, conn, id, source);
    if (step.kind === "skipped") {
      skipped.push(step.entry);
      continue;
    }
    if (step.kind === "stop") {
      skipped.push(step.entry);
      break;
    }
    accepted += 1;
    if (step.truncatedTitle !== null) {
      truncated.push(step.truncatedTitle);
    }
    if (step.fed !== null) {
      fedPassages.push(step.fed);
    }
    emit(deps, { kind: "feeding", id, received: step.received, expected });
  }
  return { accepted, skipped, truncated, fedPassages };
}

/**
 * The picks that became sources, deduplicated by page, in pick order.
 *
 * Every pick is resolved against state the background already holds — a tab id
 * against listTabs, a url against the collection — and an unmatched pick is
 * DROPPED, exactly as an unmatched tabId always was. A url the collection
 * never held cannot become a source, so the guard in messages.ts is the outer
 * fence, not the load-bearing one. Same rule C2.5 applies to a supplied itemId.
 *
 * A page is claimed at most ONCE, in whichever mode named it first. This is
 * the spec's "a URL is declared exactly once, in exactly one mode", enforced
 * at the layer that declares: the composer renders one row per page key, but
 * the composer is UI and the guard checks shape, not uniqueness. Without this
 * a tab pick and a passage pick naming the same page — or two passage picks
 * differing only by fragment — would each become a source, and the gateway
 * canonicalises them to one identity.
 */
export function pickSources(
  picks: readonly BriefPick[],
  named: readonly CandidateTab[],
  groups: readonly PassageGroup[],
): PickedSource[] {
  const picked: PickedSource[] = [];
  const claimed = new Set<string>();
  for (const pick of picks) {
    const source = resolvePick(pick, named, groups);
    if (source === null) {
      continue;
    }
    const key = pageKey(source);
    if (claimed.has(key)) {
      continue;
    }
    claimed.add(key);
    picked.push(source);
  }
  return picked;
}
