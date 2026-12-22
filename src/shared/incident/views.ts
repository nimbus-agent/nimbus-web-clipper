/** The parts of the gateway's incident record the panel renders. */

import type { GapNote } from "../findings.ts";

export type TriggerStatus = "open" | "closed" | "unknown";
export type TimeBasis = "provider" | "observed" | "none";

export type TimeValue = { readonly ms: number | null; readonly basis: TimeBasis };

/** The gateway's `TriggerBlock` minus `providerId`, `statusRaw`, `severityRaw`,
 *  `firstObservedMs`, `assigneeCount` and `slaStatus`. */
export type IncidentTrigger = {
  readonly itemId: string;
  /** Upstream `TriggerService` (`pagerduty`, `jira`, …), widened — see the header. */
  readonly service: string;
  readonly type: string;
  readonly title: string;
  readonly url: string | null;
  readonly status: TriggerStatus;
  /** The normalised severity label (Bigeye: null). */
  readonly severity: string | null;
  readonly opened: TimeValue;
  readonly closed: TimeValue;
};

/** The gateway's `BindingBlock` minus `via`. */
export type IncidentBinding = {
  readonly bound: boolean;
  readonly service: string | null;
  readonly unboundReason: "excluded" | "unknown" | "metadata_unreadable" | null;
};

export type DeploymentView = {
  readonly id: string;
  readonly title: string;
  readonly url: string | null;
  readonly provider: string;
  readonly environment: string;
  readonly sha: string;
  readonly ref: string;
  readonly startedAtMs: number;
  readonly finishedAtMs: number | null;
  readonly conclusion: string;
  readonly minutesBeforeOpen: number;
};

export type PrView = {
  readonly id: string;
  readonly title: string;
  readonly url: string | null;
  readonly service: string;
  readonly mergedAtMs: number | null;
  readonly additions: number | null;
  readonly deletions: number | null;
  readonly changedFiles: number | null;
};

export type CiView = {
  readonly id: string;
  readonly title: string;
  readonly url: string | null;
  readonly service: string;
  readonly conclusion: string | null;
  readonly atMs: number;
};

export type IncidentChangeLane = {
  /** Why the lane did not run, null when it ran. */
  readonly skipped: "unbound" | "no_open_time" | null;
  readonly deployment: DeploymentView | null;
  /** A `correlates_with` edge from the deployment to the trigger exists. */
  readonly graphCorrelated: boolean | null;
  readonly pr: PrView | null;
  readonly ci: CiView | null;
};

export type IncidentConcurrentView = {
  readonly recordId: string;
  readonly triggerItemId: string;
  readonly source: string;
  readonly severity: string | null;
  readonly service: string | null;
  readonly openedAtMs: number;
};

export type IncidentConcurrentLane = {
  readonly skipped: "no_open_time" | null;
  readonly total: number;
  readonly records: readonly IncidentConcurrentView[];
};

export type IncidentPriorView = {
  readonly id: string;
  readonly service: string;
  readonly type: string;
  readonly title: string;
  readonly url: string | null;
  readonly openedAtMs: number | null;
  readonly status: TriggerStatus;
  readonly closedAtMs: number | null;
  readonly closedBasis: TimeBasis;
  /** How many remediation proposals Nimbus executed for that incident. */
  readonly actions: number;
};

export type IncidentPriorLane = {
  readonly skipped: "unbound" | "no_open_time" | null;
  readonly total: number;
  readonly incidents: readonly IncidentPriorView[];
};

export type IncidentFreshnessRow = {
  readonly service: string;
  readonly connected: boolean;
  readonly lastSyncMs: number | null;
};

/** The gateway's `Freshness` minus `onCallStale`. */
export type IncidentFreshness = {
  readonly rows: readonly IncidentFreshnessRow[];
  readonly chatToMs: number | null;
};

export type IncidentView = {
  readonly status: TriggerStatus;
  readonly version: number;
  readonly assembledAtMs: number;
  readonly trigger: IncidentTrigger;
  readonly binding: IncidentBinding;
  readonly change: IncidentChangeLane;
  readonly concurrent: IncidentConcurrentLane;
  readonly prior: IncidentPriorLane;
  readonly gaps: readonly GapNote[];
  readonly freshness: IncidentFreshness;
};
