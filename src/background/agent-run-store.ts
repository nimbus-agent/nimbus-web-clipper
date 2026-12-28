// src/background/agent-run-store.ts
// Persistence for agent-lane runs, so a run outlives the panel: expand a lane,
// close the panel, and the brief is waiting on reopen.
//
// The guarded read and the single-writer lock both come from keyed-store.ts,
// which brief-run-store.ts shares: stored data is external input, to be
// filtered through a guard and never cast; and the SW is single-threaded but
// not single-task, so two `putRun` calls in flight together (both lanes
// expanded on one item; a poll's `done` landing while a fresh lane-start writes
// `running`) would otherwise read the same snapshot and the second write would
// silently clobber the first.
import { storageSet } from "../browser/storage.ts";
import type { ItemUrlMap, LaneFindings } from "../shared/findings.ts";
import {
  gapNotesFrom,
  itemUrlMapFrom,
  laneFindingsFrom,
  synthesisFrom,
} from "../shared/findings-guards.ts";
import { isObject } from "../shared/is-object.ts";
import { isLaneStateWith } from "../shared/messages.ts";
import { AGENT_LANES, type AgentLane, type LaneState } from "../shared/types.ts";
import { createWriteChain, readGuarded } from "./keyed-store.ts";

const STORE_KEY = "agentRuns";

/**
 * Mirrors the gateway's `AGENT_RUN_TTL_MS` (agent-runs/agent-run-store.ts), not a
 * number chosen here. A cached brief must never outlive the run it came from: the
 * gateway drops runs at ten minutes and does NOT refresh on access, so anything we
 * hold past that is unre-pollable.
 */
export const AGENT_RUN_CACHE_TTL_MS = 10 * 60_000;

/**
 * Deliberately the gateway's own `MAX_RETAINED_TERMINAL_AGENT_RUNS`. Holding more
 * would cache briefs the gateway has already evicted; holding fewer would discard
 * ones still live upstream. Two lanes per item spans eight recent items.
 */
export const MAX_STORED_RUNS = 16;

/**
 * How many of `MAX_STORED_RUNS` may be TERM entries at once.
 *
 * The reason is an asymmetry in cardinality, not a worry about bursts. Item and
 * service subjects are bounded by what the user visits — a handful of pull
 * requests, five connectors. A term is bounded only by what can be selected,
 * which is every substring of every page. Terms are the one subject that can
 * grow without limit, so they are the one subject that needs a limit of its own.
 *
 * Without it the unbounded subject evicts the bounded ones, which is backwards:
 * a PR brief is expensive to regenerate and tied to work in progress, while a
 * term lookup is cheap and usually asked once. The TOTAL is unchanged — holding
 * more than the gateway retains would cache briefs it has already evicted.
 */
export const MAX_STORED_TERM_RUNS = 6;

/**
 * What a run is ABOUT.
 *
 * `item` is C2.1's shape: a lane answering about one indexed item. `service` is
 * C2.3's: a lane answering about a whole connector, which has no item to key on.
 * `term` is the glossary lane's: a lane answering about a word the user selected,
 * which belongs to no page and no connector at all.
 *
 * A discriminated union rather than a synthetic string like "service:bitbucket"
 * because upstream item ids are already `${service}:${externalId}`
 * (packages/gateway/src/index/item-key.ts), so a synthetic key would share a
 * namespace SHAPE with real ids — confusable by inspection, and one connector
 * rename away from being ambiguous in fact. The `term` arm is what stops a second
 * term silently replaying the first term's answer, which is precisely the failure
 * the union was built to prevent.
 */
export type RunSubject =
  | { readonly kind: "item"; readonly id: string }
  | { readonly kind: "service"; readonly service: string }
  | { readonly kind: "term"; readonly term: string }
  /**
   * A source file. Keyed by repo AND coordinate, because two files in one
   * repository — and the same path in two repositories — are different subjects,
   * and a key that dropped either would serve one file's run for the other.
   */
  | { readonly kind: "file"; readonly repo: string; readonly refAndPath: string }
  /**
   * A summoned lane (`huddle`, `excellence`). No fields: it takes no input, so the
   * lane in the key is the whole subject — ONE run per lane shared across every
   * page it is asked on, so the gateway's work runs once per TTL, not once per tab.
   */
  | { readonly kind: "summoned" }
  /**
   * A resource id asked about by the `janitor` lane. One run per ref, shared
   * across pages. Like a term it is bounded only by what can be selected, so it
   * shares the term's sub-budget (`MAX_STORED_TERM_RUNS`).
   */
  | { readonly kind: "resource"; readonly ref: string };

export interface StoredRun {
  readonly subject: RunSubject;
  readonly lane: AgentLane;
  readonly runId: string;
  readonly state: LaneState;
  readonly expiresAtMs: number;
}

// Keyed by `${kind}\u0000${value}\u0000${lane}` and a separator that cannot occur
// in any of the three parts, so neither an item id that looks like a lane name
// nor a service id equal to some item id can collide. UNCHANGED from the
// pre-subject store: keep the escape sequence, never a literal control
// character typed into source.
const KEY_SEP = "\u0000";

function subjectValue(subject: RunSubject): string {
  if (subject.kind === "summoned") {
    return "";
  }
  if (subject.kind === "resource") {
    return subject.ref;
  }
  if (subject.kind === "item") {
    return subject.id;
  }
  if (subject.kind === "service") {
    return subject.service;
  }
  // Both halves, joined by the same separator the key uses: a repo alone would
  // collide every file in it, and a coordinate alone would collide the same path
  // across repositories.
  return subject.kind === "file" ? `${subject.repo}${KEY_SEP}${subject.refAndPath}` : subject.term;
}

/** A subject bounded only by what the user can select: a term or a resource ref. */
function isSelectionKeyed(subject: RunSubject): boolean {
  return subject.kind === "term" || subject.kind === "resource";
}

function makeKey(subject: RunSubject, lane: AgentLane): string {
  return `${subject.kind}${KEY_SEP}${subjectValue(subject)}${KEY_SEP}${lane}`;
}

/**
 * What a stored subject of each kind must hold. A record over every kind, so a kind added to
 * `RunSubject` does not compile without its check: every run of a kind missing here would be
 * dropped as it is read.
 */
const SUBJECT_CHECKS: Record<RunSubject["kind"], (v: Record<string, unknown>) => boolean> = {
  summoned: () => true,
  resource: (v) => typeof v["ref"] === "string",
  item: (v) => typeof v["id"] === "string",
  term: (v) => typeof v["term"] === "string",
  // Both halves, matching `subjectValue`'s key: a row missing either would key
  // differently on write than it validates on read.
  file: (v) => typeof v["repo"] === "string" && typeof v["refAndPath"] === "string",
  service: (v) => typeof v["service"] === "string",
};

function isSubjectKind(v: unknown): v is RunSubject["kind"] {
  return typeof v === "string" && Object.hasOwn(SUBJECT_CHECKS, v);
}

function isRunSubject(v: unknown): v is RunSubject {
  return isObject(v) && isSubjectKind(v["kind"]) && SUBJECT_CHECKS[v["kind"]](v);
}

function isAgentLane(v: unknown): v is AgentLane {
  return typeof v === "string" && (AGENT_LANES as readonly string[]).includes(v);
}

/**
 * Every arm but `done` is the SW→panel boundary's own (`isLaneStateWith`): a
 * `failed` run's `reason` is required and its `scopeGap` and `detail` must be
 * well-formed when present — storage is external input (a hand-edited or
 * partially-written value), exactly like that boundary. One predicate, not a
 * second hand-rolled copy: the predicate-vs-type drift class that already
 * shipped once as `isResolvedItem`.
 */
function isLaneState(v: unknown): v is LaneState {
  // `done` deliberately checks `brief` ONLY. `readGuarded` DISCARDS an entry
  // whose guard returns false, so validating `findings` here would evict the
  // whole run — brief included — because one optional field was malformed. That
  // is the opposite of the degradation this phase promises. Validation moves to
  // `sanitiseState` below, which is a projection rather than a gate.
  return isLaneStateWith(v, (done) => typeof done["brief"] === "string");
}

// Stored alongside each run so eviction can order by actual write time rather
// than lean on plain-object key insertion order as a proxy for it.
interface StoredEntry extends StoredRun {
  readonly writtenAtMs: number;
}

function isStoredEntry(v: unknown): v is StoredEntry {
  return (
    isObject(v) &&
    isRunSubject(v["subject"]) &&
    isAgentLane(v["lane"]) &&
    typeof v["runId"] === "string" &&
    isLaneState(v["state"]) &&
    typeof v["expiresAtMs"] === "number" &&
    typeof v["writtenAtMs"] === "number"
  );
}

/** Read the whole store, discarding anything that fails the guard. */
function readAll(): Promise<Record<string, StoredEntry>> {
  return readGuarded(STORE_KEY, isStoredEntry);
}

/**
 * Drop structured fields that do not survive their guards, keeping the run.
 *
 * Storage is external input — a hand-edited value, a partial write, or a payload
 * written by an older build whose shapes have since moved. Any of those costs
 * the structured view and nothing else.
 */
function sanitiseState(state: LaneState, lane: AgentLane): LaneState {
  if (state.kind !== "done") {
    return state;
  }
  const gaps = state.gaps === undefined ? undefined : gapNotesFrom(state.gaps);
  const synthesis = state.synthesis === undefined ? undefined : synthesisFrom(state.synthesis);
  const findings =
    state.findings === undefined ? undefined : laneFindingsFrom(lane, state.findings);
  const itemUrls = state.itemUrls === undefined ? undefined : itemUrlMapFrom(state.itemUrls);
  return {
    kind: "done",
    brief: state.brief,
    ...(gaps === undefined ? {} : { gaps }),
    ...(findings === undefined ? {} : { findings }),
    ...(synthesis === undefined ? {} : { synthesis }),
    ...(itemUrls === undefined ? {} : { itemUrls }),
  };
}

/** Strip the internal `writtenAtMs` bookkeeping field before it crosses the
 *  public `StoredRun` boundary — callers (soon: a message to the panel) must
 *  never see it. */
function toStoredRun(entry: StoredEntry): StoredRun {
  const { subject, lane, runId, state, expiresAtMs } = entry;
  return { subject, lane, runId, state: sanitiseState(state, lane), expiresAtMs };
}

export async function getRun(
  subject: RunSubject,
  lane: AgentLane,
  nowMs: number,
): Promise<StoredRun | null> {
  const all = await readAll();
  const found = all[makeKey(subject, lane)];
  if (found === undefined || found.expiresAtMs <= nowMs) {
    return null;
  }
  return toStoredRun(found);
}

// Single-writer lock — see keyed-store.ts for the pattern and the reasoning.
const exclusively = createWriteChain();

/**
 * The most findings — PLUS the resolved `itemUrls` map (see
 * `docs/architecture/lane-answers.md`, "What can be linked, and what cannot" — the
 * phase's design spec was pruned once C9 shipped and lives on in git
 * history) — we will persist for one run, in UTF-8 BYTES.
 *
 * Bytes, not `String.length` — that counts UTF-16 code units, undercounts every
 * non-ASCII title, and would disagree with how every other cap in this repo is
 * stated (`BRIEF_CAPS.extractionCapBytes` is 200 KB UTF-8).
 *
 * Sized against the store's own limits rather than picked: 16 runs at 16 KB is a
 * 256 KB worst case, which sits alongside the clip queue and the passage
 * collection without crowding them. Over the bound we DROP findings and keep the
 * run — the opposite of the passage store's refuse-never-evict rule, and
 * deliberately so: a passage was put there by hand and exists in exactly one
 * place, while findings are a cache of something the gateway will re-derive.
 * Refusing the write here would lose the brief too. NOT raised for `itemUrls`:
 * the spec is explicit that the map shares this budget rather than getting a
 * larger one of its own.
 */
export const MAX_FINDINGS_BYTES = 16 * 1024;

/**
 * The budget for a SUMMONED run (`huddle`, `excellence`): one answer about a whole team or
 * scope, where every other lane answers about one page. Raising it is bounded by construction —
 * `{kind:"summoned"}` has no fields, so ONE such run exists per lane — two lanes, so at
 * most 96 KB (2 x 48 KB over the base budget) added to the store's 256 KB worst case.
 * The projections bound the answer too (`huddleFindingsFrom`, `excellenceFindingsFrom`); this
 * is what lets a team of ten keep its grouped view.
 */
export const MAX_SUMMONED_FINDINGS_BYTES = 64 * 1024;

function findingsBudget(subject: RunSubject): number {
  return subject.kind === "summoned" ? MAX_SUMMONED_FINDINGS_BYTES : MAX_FINDINGS_BYTES;
}

/** `findings` plus `itemUrls`, measured together — the map is counted in the
 *  SAME budget `findings` alone used to be measured against, never a bound of
 *  its own. `itemUrls` is `undefined` on every lane but `expert`/`catchup`
 *  and on a run this client's gateway could not resolve, in which case it
 *  contributes nothing. `findings` is ALSO accepted as `undefined` — a state
 *  `putRun` already stripped `findings` from — and contributes nothing either:
 *  callers must measure `itemUrls` against the cap even when there is no
 *  `findings` left to measure alongside it, never skip the check because the
 *  other half of the pair is already gone. */
function findingsAndUrlsBytes(
  findings: LaneFindings | undefined,
  itemUrls: ItemUrlMap | undefined,
): number {
  const encoder = new TextEncoder();
  const findingsBytes =
    findings === undefined ? 0 : encoder.encode(JSON.stringify(findings)).length;
  const urlsBytes = itemUrls === undefined ? 0 : encoder.encode(JSON.stringify(itemUrls)).length;
  return findingsBytes + urlsBytes;
}

type DoneState = Extract<LaneState, { kind: "done" }>;

/**
 * Strip `findings` AND `itemUrls` from a state, keeping everything else.
 *
 * `itemUrls` drops alongside `findings`, not independently: every id in the
 * map keys an element INSIDE `findings` (an evidence row, a catchup item), so
 * a map surviving without the findings it annotates would link nothing the
 * reader can see. Rebuilt explicitly rather than by rest-destructuring off
 * `findings`/`itemUrls`: biome's `noUnusedVariables` is set to "error" here,
 * and the discarded bindings are exactly the shape that rule exists to catch.
 * Spelling the survivors out also makes it obvious that `gaps` and
 * `synthesis` are deliberately kept.
 */
function withoutFindings(state: DoneState): DoneState {
  return {
    kind: "done",
    brief: state.brief,
    ...(state.gaps === undefined ? {} : { gaps: state.gaps }),
    ...(state.synthesis === undefined ? {} : { synthesis: state.synthesis }),
  };
}

/**
 * The cap is enforced on WRITE, not only on read: `putRun` evicts before
 * writing, so the store can never exceed MAX_STORED_RUNS entries at any moment.
 * That is what makes a startup cleanup sweep unnecessary — the worst resting
 * state is MAX_STORED_RUNS stale entries, each dropped the moment it is read.
 */
export function putRun(run: StoredRun, nowMs: number): Promise<void> {
  const bounded =
    run.state.kind === "done" &&
    run.state.findings !== undefined &&
    findingsAndUrlsBytes(run.state.findings, run.state.itemUrls) > findingsBudget(run.subject)
      ? { ...run, state: withoutFindings(run.state) }
      : run;
  return exclusively(async () => {
    const all = await readAll();
    const key = makeKey(bounded.subject, bounded.lane);
    const entries = Object.entries(all).filter(([k]) => k !== key);
    entries.push([key, { ...bounded, writtenAtMs: nowMs }]);
    // Oldest write survives longest against the cap; evict by writtenAtMs, not
    // by incidental object-key insertion order.
    entries.sort(([, a], [, b]) => a.writtenAtMs - b.writtenAtMs);
    // Selection-keyed subjects (terms and resource refs) are evicted against their
    // OWN budget first, before the global cap is consulted at all — see
    // MAX_STORED_TERM_RUNS. Doing it in this order is the whole point: an
    // over-budget selection must displace the oldest selection, never the oldest
    // item, however recently it was written.
    let termCount = entries.filter(([, e]) => isSelectionKeyed(e.subject)).length;
    while (termCount > MAX_STORED_TERM_RUNS) {
      const oldestTerm = entries.findIndex(([, e]) => isSelectionKeyed(e.subject));
      entries.splice(oldestTerm, 1);
      termCount -= 1;
    }
    while (entries.length > MAX_STORED_RUNS) {
      entries.shift();
    }
    await storageSet(STORE_KEY, Object.fromEntries(entries));
  });
}

/**
 * Attach a resolved `itemUrls` map to an already-terminal run — the read, the
 * freshness check and the write all inside ONE `exclusively` critical
 * section, unlike a caller doing its own `getRun` then `putRun`.
 *
 * That distinction is the whole point. A plain `getRun` followed later by a
 * `putRun` reads OUTSIDE the single-writer lock, so a concurrent write for
 * the same subject+lane (a Re-run's fresh terminal answer) can land in the
 * gap between the two and be silently overwritten by the stale state the
 * outside read captured — the write itself never fails, so nothing tells the
 * reader their fresh answer just lost to a stale one. Doing the read and the
 * write inside the SAME critical section closes that gap: every `putRun`
 * goes through this module's one `exclusively` chain too, so a concurrent
 * Re-run's write either finishes entirely before this one starts (and this
 * one sees it — and bails on the `runId` mismatch below) or entirely after
 * (and simply replaces whatever this one wrote) — never in between.
 *
 * Writes nothing when the run this resolve was for is no longer the one in
 * the store: gone, expired, past a Re-run to a different `runId`, or no
 * longer `done` (e.g. `running` again). Every one of those means there is
 * nothing left to attach this map to, and attaching it anyway would either
 * write to the wrong run or resurrect a stale one — exactly the failure this
 * function exists to prevent.
 */
export function putItemUrls(
  subject: RunSubject,
  lane: AgentLane,
  runId: string,
  itemUrls: ItemUrlMap,
  nowMs: number,
): Promise<void> {
  return exclusively(async () => {
    const all = await readAll();
    const key = makeKey(subject, lane);
    const found = all[key];
    if (
      found === undefined ||
      found.expiresAtMs <= nowMs ||
      found.runId !== runId ||
      found.state.kind !== "done"
    ) {
      return;
    }
    const merged: DoneState = { ...found.state, itemUrls };
    // Mirrors `putRun`'s own bound: the map shares `findings`' byte budget
    // rather than getting one of its own (design spec §5), so re-check it
    // here too — attaching the map is the one write this function makes,
    // and it must not sneak the combined size back over the cap. Checked
    // UNCONDITIONALLY, not gated on `found.state.findings !== undefined`:
    // `putRun` may already have stripped `findings` for being oversized on
    // its own, and `itemUrls` alone can still exceed the cap in that case —
    // `findingsAndUrlsBytes` treats a missing `findings` as zero bytes, so
    // the map is measured on its own merit rather than skipped because its
    // usual companion is already gone.
    const bounded =
      findingsAndUrlsBytes(found.state.findings, itemUrls) > findingsBudget(found.subject)
        ? withoutFindings(merged)
        : merged;
    await storageSet(STORE_KEY, {
      ...all,
      [key]: { ...found, state: bounded, writtenAtMs: nowMs },
    });
  });
}

/**
 * Drop every cached run. Called on unpair: a cached brief is an answer from ONE
 * gateway, and the next pairing may be a different one. A service subject makes
 * this sharp — `{kind:"service", service:"github"}` is identical on every
 * gateway, so without this a lane could replay another gateway's answer for the
 * rest of the TTL.
 */
export function clearRuns(): Promise<void> {
  return exclusively(async () => {
    await storageSet(STORE_KEY, {});
  });
}

export async function listRunning(nowMs: number): Promise<StoredRun[]> {
  const all = await readAll();
  return Object.values(all)
    .filter((run) => run.state.kind === "running" && run.expiresAtMs > nowMs)
    .map(toStoredRun);
}
