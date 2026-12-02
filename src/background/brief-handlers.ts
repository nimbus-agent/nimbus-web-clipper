// src/background/brief-handlers.ts
// The staged brief protocol, as pure orchestration over injected deps.
//
// A SUB-ROUTER's worth of work, kept out of service-worker.ts on purpose: that
// router already carries many branches, split across seven order-preserving
// slices to stay under Sonar's cognitive-complexity cap (S3776, 15), having
// earlier needed `openPanelForCue` extracted for the same reason. Six more
// message kinds routed inline would break the gate. The worker gains one branch
// that delegates here.
import type { CandidateTab, TabCandidates } from "../browser/tabs.ts";
import { BRIEF_CAPS, buildCreateBody, buildSourceBody, suggestQuestions } from "../shared/brief.ts";
import type { BriefLogEntry } from "../shared/brief-log.ts";
import { type BriefReport, countIndexHits } from "../shared/brief-report.ts";
import type { BriefPick, BriefStartRequest } from "../shared/messages.ts";
import type { Passage, PassageGroup } from "../shared/passage.ts";
import { groupCapturedAt, groupKey, groupPassages, stitch } from "../shared/passage.ts";
import { recognise } from "../shared/recognise/index.ts";
import type { ConfiguredOrigin, Recognition } from "../shared/types.ts";
import type * as briefClient from "./brief-client.ts";
import { BRIEF_RUN_TTL_MS, type StoredBrief } from "./brief-run-store.ts";
import type { CaptureOutcome } from "./capture-tab.ts";

/** One page that could not be read, and the reason in the client's vocabulary. */
export type SkippedSource = { readonly title: string; readonly reason: string };

/**
 * The passages of one page that were actually STITCHED INTO a fed source —
 * named individually, by the instant each was captured.
 *
 * By identity, never by page, because the collection is read once at the top of
 * `handleBriefStart` and the feed that follows is sequential: up to twenty
 * loopback POSTs, each tab source a `scripting.executeScript` round trip. A
 * passage the user collects in that window never reached the gateway, so
 * clearing its page would destroy hand-made text that never left — decision 8's
 * refuse-never-evict and decision 9's "clear what left", broken at once.
 */
export type FedPassages = { readonly url: string; readonly ats: readonly number[] };

/** The page-facing view of a run. Never carries source text. */
export type BriefState =
  | { readonly kind: "idle" }
  | {
      readonly kind: "feeding";
      readonly id: string;
      readonly received: number;
      readonly expected: number;
    }
  | { readonly kind: "running"; readonly id: string }
  | {
      readonly kind: "done";
      readonly id: string;
      readonly report: BriefReport;
      readonly skipped: readonly SkippedSource[];
      readonly truncated: readonly string[];
      readonly savedItemId?: string;
      /**
       * A failed Save, reported WITHOUT discarding the report.
       *
       * This is why a save failure is not a `failed` state: the page clears
       * before drawing, so transitioning to `failed` would erase the brief the
       * user was reading because a save they attempted afterwards didn't land.
       */
      readonly saveError?: string;
    }
  | {
      readonly kind: "failed";
      readonly id?: string;
      readonly reason: string;
      readonly hint?: string;
      /**
       * On `no_sources_captured`: each source that could not be read, and why —
       * so the user is told which page failed rather than only that all did.
       */
      readonly skipped?: readonly SkippedSource[];
    }
  /**
   * Save failed. Carries no report, because the handler may no longer hold one —
   * the page merges this into the `done` state it is already showing.
   */
  | { readonly kind: "save-failed"; readonly id: string; readonly reason: string };

export interface BriefDeps {
  readonly now: () => number;
  readonly listTabs: () => Promise<TabCandidates>;
  readonly origins: () => Promise<readonly ConfiguredOrigin[]>;
  readonly capture: (tabId: number, expectedUrl: string) => Promise<CaptureOutcome>;
  /** The passage collection, as stored. Grouped here, not by the caller. */
  readonly passages: () => Promise<readonly Passage[]>;
  /** Drop exactly these passages. Called once, after `/run`. */
  readonly forgetPassages: (fed: readonly FedPassages[]) => Promise<void>;
  readonly connection: () => Promise<{ origin: string; token: string } | null>;
  readonly client: {
    readonly createBrief: typeof briefClient.createBrief;
    readonly feedBriefSource: typeof briefClient.feedBriefSource;
    readonly runBrief: typeof briefClient.runBrief;
    readonly getBrief: typeof briefClient.getBrief;
    readonly saveBrief: typeof briefClient.saveBrief;
  };
  readonly store: {
    readonly get: (id: string, nowMs: number) => Promise<StoredBrief | null>;
    readonly put: (run: StoredBrief, nowMs: number) => Promise<void>;
  };
  readonly log: {
    readonly append: (entry: BriefLogEntry) => Promise<void>;
    readonly update: (runId: string, patch: Partial<BriefLogEntry>) => Promise<void>;
  };
  readonly onState: (state: BriefState) => void;
  /**
   * The worker's pairing generation, bumped by every pair and unpair. A start
   * captures it before its first request and re-checks it after each await that
   * talks to the gateway: once it has moved, the run belongs to a pairing the
   * browser has left, so nothing more is sent, stored or emitted for it.
   */
  readonly pairingGeneration: () => number;
}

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

function emit(deps: BriefDeps, state: BriefState): BriefState {
  deps.onState(state);
  return state;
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
function declare(source: PickedSource): { url: string; title: string } {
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

interface FeedResult {
  readonly accepted: number;
  readonly skipped: readonly SkippedSource[];
  readonly truncated: readonly string[];
  /** The passages the gateway ACCEPTED, per page. Only these are forgotten. */
  readonly fedPassages: readonly FedPassages[];
}

async function putPhase(deps: BriefDeps, id: string, phase: StoredBrief["phase"]): Promise<void> {
  const nowMs = deps.now();
  const existing = await deps.store.get(id, nowMs);
  if (existing === null) {
    return;
  }
  await deps.store.put({ ...existing, phase }, nowMs);
}

/**
 * The `running` write, carrying what was shortened to fit — ONE write, so the
 * worker's later poll (which has no `fed` of its own) can still report it.
 */
async function putRunning(
  deps: BriefDeps,
  id: string,
  truncated: readonly string[],
): Promise<void> {
  const nowMs = deps.now();
  const existing = await deps.store.get(id, nowMs);
  if (existing === null) {
    return;
  }
  await deps.store.put(
    {
      ...existing,
      phase: { kind: "running" },
      ...(truncated.length === 0 ? {} : { truncated }),
    },
    nowMs,
  );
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
async function feedAll(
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
 * Poll once and interpret the result.
 *
 * The cadence itself belongs to the caller in the service worker — one poller,
 * and it is never in the page.
 */
async function settleRun(
  deps: BriefDeps,
  conn: { origin: string; token: string },
  id: string,
  fed: FeedResult,
): Promise<BriefState> {
  const res = await deps.client.getBrief(conn.origin, conn.token, id);
  if (!res.ok) {
    await putPhase(deps, id, { kind: "failed", reason: res.reason });
    return emit(deps, { kind: "failed", id, reason: res.reason });
  }
  if (res.status === "failed") {
    await deps.log.update(id, { failed: true });
    const reason = res.failureReason ?? "synthesis_failed";
    await putPhase(deps, id, { kind: "failed", reason });
    return emit(deps, { kind: "failed", id, reason });
  }
  // Narrowed positively rather than by exclusion: `collecting | running` is one
  // arm with a union-typed discriminant, which does not narrow away cleanly.
  if (res.status === "done") {
    const report = res.report;
    // The egress record is completed here, at the one moment it can be: the
    // count of indexed items is a property of the REPORT, and the entry was
    // written back when `/run` was accepted, long before one existed.
    // `countIndexHits` counts DISTINCT items, not citations — see its comment.
    await deps.log.update(id, {
      model: report.synthesis.model,
      remote: report.synthesis.remote,
      indexHits: countIndexHits(report),
    });
    await putPhase(deps, id, { kind: "done", report });
    return emit(deps, {
      kind: "done",
      id,
      report,
      skipped: fed.skipped,
      truncated: fed.truncated,
    });
  }
  return emit(deps, { kind: "running", id });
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
function pickSources(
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

/**
 * The `hint` a create failure may carry, as a spreadable part.
 *
 * Absent rather than `undefined` when there is none: `BriefState` declares
 * `hint` optional, and `exactOptionalPropertyTypes` treats a present-but-
 * undefined key as a different thing from a missing one.
 */
function hintPart(created: { readonly reason: string; readonly hint?: string }): { hint?: string } {
  return created.hint === undefined ? {} : { hint: created.hint };
}

/**
 * Drop the passages this run actually sent, never failing the run over it.
 *
 * `try`/`catch`, not `.catch()`: a storage failure here must never turn a
 * live run into a reported failure, and `.catch()` alone only covers a
 * rejected promise — not a dep that throws synchronously.
 */
async function forgetFed(deps: BriefDeps, fed: FeedResult): Promise<void> {
  if (fed.fedPassages.length === 0) {
    return;
  }
  try {
    await deps.forgetPassages(fed.fedPassages);
  } catch {
    // Swallowed deliberately: see above.
  }
}

/**
 * Create → capture → feed → run → poll.
 *
 * The order matters: every picked source is DECLARED at create even though a
 * tab may fail to capture, because `BriefRun.declared` is fixed at create and
 * the gateway reports the shortfall in the report's `gaps` ("2 of 3").
 * Capturing first and declaring only the survivors would hide it.
 */
export async function handleBriefStart(
  deps: BriefDeps,
  req: BriefStartRequest,
): Promise<BriefState> {
  const generation = deps.pairingGeneration();
  const unpaired = (): boolean => deps.pairingGeneration() !== generation;
  // Returned, never emitted: the caller's own reply carries it, and a broadcast
  // would describe a pairing the browser has already left.
  const leftPairing: BriefState = { kind: "failed", reason: "not_paired" };
  const conn = await deps.connection();
  if (conn === null) {
    return emit(deps, { kind: "failed", reason: "not_paired" });
  }
  const tabs = await deps.listTabs();
  const groups = groupPassages(await deps.passages());
  const picked = pickSources(req.picks, tabs.named, groups);
  const sources = picked.slice(0, BRIEF_CAPS.maxSources);
  if (sources.length === 0) {
    return emit(deps, { kind: "failed", reason: "no_sources" });
  }

  const created = await deps.client.createBrief(
    conn.origin,
    conn.token,
    buildCreateBody(req.question, sources.map(declare), req.useIndex),
  );
  if (unpaired()) {
    return leftPairing;
  }
  if (!created.ok) {
    return emit(deps, {
      kind: "failed",
      reason: created.reason,
      ...hintPart(created),
    });
  }

  const id = created.id;
  const nowMs = deps.now();
  await deps.store.put(
    {
      id,
      question: req.question,
      declared: sources.map(declare),
      phase: { kind: "feeding", received: 0, expected: created.expected },
      expiresAtMs: nowMs + BRIEF_RUN_TTL_MS,
    },
    nowMs,
  );
  emit(deps, { kind: "feeding", id, received: 0, expected: created.expected });

  const fed = await feedAll(deps, conn, id, sources, created.expected, unpaired);
  if (unpaired()) {
    return leftPairing;
  }
  if (fed.accepted === 0) {
    await putPhase(deps, id, { kind: "failed", reason: "no_sources_captured" });
    return emit(deps, {
      kind: "failed",
      id,
      reason: "no_sources_captured",
      ...(fed.skipped.length === 0 ? {} : { skipped: fed.skipped }),
    });
  }

  const started = await deps.client.runBrief(conn.origin, conn.token, id);
  if (!started.ok) {
    await putPhase(deps, id, { kind: "failed", reason: started.reason });
    return emit(deps, { kind: "failed", id, reason: started.reason });
  }

  // The log entry is written HERE — when `/run` is accepted, which is the moment
  // of egress — not when the report arrives. A run that fails during synthesis
  // still sent its source text, so it still gets an entry.
  await deps.log.append({
    runId: id,
    at: deps.now(),
    question: req.question,
    sourceCount: fed.accepted,
    truncatedCount: fed.truncated.length,
    usedIndex: req.useIndex,
  });
  // Cleared HERE, not on the report: this is the moment the text left. Leaving
  // them would mean the next brief silently re-sends text already sent. A run
  // that failed before this line keeps everything, because nothing left.
  await forgetFed(deps, fed);
  // After the log and the forget — the text left either way — but before the
  // run is stored or polled: that would be a run of a pairing already left.
  if (unpaired()) {
    return leftPairing;
  }
  await putRunning(deps, id, fed.truncated);
  emit(deps, { kind: "running", id });

  return settleRun(deps, conn, id, fed);
}

/**
 * Poll a run once and settle it if it has finished.
 *
 * The worker's loop calls this; the cadence lives there, never here and never in
 * the page. Reached both by the live `setTimeout` loop and by the eviction-net
 * alarm after a worker death.
 *
 * `truncated` is recovered from the store, where `handleBriefStart` wrote it
 * with the `running` phase. `skipped` still is not: it is per-attempt
 * knowledge held by `handleBriefStart`'s call frame, which a resumed poll does
 * not have. The gateway's own `gaps` still carries the authoritative "2 of 3
 * sources" account, so a resumed run reports that shortfall from the report
 * rather than losing it — it just cannot re-name which local tab failed and why.
 */
export async function handleBriefPoll(deps: BriefDeps, id: string): Promise<BriefState> {
  const conn = await deps.connection();
  if (conn === null) {
    return { kind: "failed", id, reason: "not_paired" };
  }
  const stored = await deps.store.get(id, deps.now());
  if (stored === null) {
    // Expired or cleared under us. Emit nothing: there is no run to report on,
    // and a `failed` broadcast here would overwrite whatever the page is
    // legitimately showing.
    return { kind: "idle" };
  }
  return settleRun(deps, conn, id, {
    accepted: 0,
    skipped: [],
    truncated: stored.truncated ?? [],
    fedPassages: [],
  });
}

/**
 * Save on the user's explicit click.
 *
 * EVERY failure path here is `save-failed`, never `failed`. A brief the user is
 * reading must not vanish because the save they tried afterwards was refused —
 * and refusal is a real state, not a theoretical one: the gateway retains only
 * `MAX_RETAINED_TERMINAL_RUNS` finished runs and does not refresh the TTL on
 * access, so a brief left open for half an hour is genuinely no longer saveable.
 */
export async function handleBriefSave(deps: BriefDeps, id: string): Promise<BriefState> {
  const conn = await deps.connection();
  if (conn === null) {
    return emit(deps, { kind: "save-failed", id, reason: "not_paired" });
  }
  const nowMs = deps.now();
  const stored = await deps.store.get(id, nowMs);
  if (stored?.phase.kind !== "done") {
    return emit(deps, { kind: "save-failed", id, reason: "expired" });
  }
  const saved = await deps.client.saveBrief(conn.origin, conn.token, id);
  if (!saved.ok) {
    return emit(deps, { kind: "save-failed", id, reason: saved.reason });
  }
  await deps.log.update(id, { savedItemId: saved.itemId });
  const phase = stored.phase;
  await deps.store.put({ ...stored, phase: { ...phase, savedItemId: saved.itemId } }, nowMs);
  return emit(deps, {
    kind: "done",
    id,
    report: phase.report,
    skipped: [],
    truncated: stored.truncated ?? [],
    savedItemId: saved.itemId,
  });
}
