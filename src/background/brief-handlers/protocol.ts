/** The brief's states and the deps the protocol runs over. */

import type { TabCandidates } from "../../browser/tabs.ts";
import type { BriefLogEntry } from "../../shared/brief-log.ts";
import type { BriefReport } from "../../shared/brief-report.ts";
import type { Passage } from "../../shared/passage.ts";
import type { ConfiguredOrigin } from "../../shared/types.ts";
import type * as briefClient from "../brief-client.ts";
import type { StoredBrief } from "../brief-run-store.ts";
import type { CaptureOutcome } from "../capture-tab.ts";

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

export function emit(deps: BriefDeps, state: BriefState): BriefState {
  deps.onState(state);
  return state;
}

export async function putPhase(
  deps: BriefDeps,
  id: string,
  phase: StoredBrief["phase"],
): Promise<void> {
  const nowMs = deps.now();
  const existing = await deps.store.get(id, nowMs);
  if (existing === null) {
    return;
  }
  await deps.store.put({ ...existing, phase }, nowMs);
}
