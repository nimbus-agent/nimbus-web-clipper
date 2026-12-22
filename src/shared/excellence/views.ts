/** The shapes the panel renders an `excellence` answer from. */

export type LaneResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

export type ExcellenceOwnerView = { readonly value: string; readonly source: string };

export type ExcellenceServiceView = {
  readonly id: string;
  readonly declared: boolean;
  readonly owners: readonly ExcellenceOwnerView[];
  /** Set when the guard dropped owners from this row. */
  readonly cut?: true;
};

export type ChangeRowView =
  | {
      readonly id: string;
      readonly kind: "active";
      readonly prs: number | null;
      readonly prGap: string | null;
      readonly deploys: number | null;
      readonly deployGap: string | null;
      readonly total: number;
    }
  | { readonly id: string; readonly kind: "quiet" }
  | {
      readonly id: string;
      readonly kind: "not_measurable";
      readonly gaps: readonly string[];
      readonly cut?: true;
    };

export type DoraMetricView = {
  readonly name: string;
  readonly value: number | null;
  readonly unit: string;
  readonly gap: string | null;
};

export type DoraServiceView = { readonly id: string; readonly metrics: readonly DoraMetricView[] };

export type FlagsView =
  | { readonly kind: "unbound" }
  | {
      readonly kind: "counts";
      readonly stale: number;
      readonly fresh: number;
      readonly notJudged: number;
      readonly archived: number;
      readonly notApplicable: number;
      readonly staleKeys: readonly string[];
      readonly unsynced: readonly string[];
      readonly zeroRows: readonly string[];
      readonly emptyBindings: readonly string[];
      readonly unboundServices: readonly string[];
    };

export type IncidentRowView =
  | {
      readonly id: string;
      readonly kind: "count";
      readonly open: number;
      readonly capped: boolean;
      readonly unknown: number;
      readonly unsynced: readonly string[];
      readonly cut?: true;
    }
  | { readonly id: string; readonly kind: "no_bindings" }
  | {
      readonly id: string;
      readonly kind: "no_data";
      readonly unsynced: readonly string[];
      readonly cut?: true;
    }
  | {
      readonly id: string;
      readonly kind: "unsynced";
      readonly sources: readonly string[];
      readonly cut?: true;
    };

/** What the guard dropped, by list. `top` and metrics are not counted: the gateway already bounds them for display. */
export type ExcellenceOmitted = {
  readonly services: number;
  readonly changeRows: number;
  readonly incidents: number;
  readonly staleKeys: number;
  readonly flagLines: number;
};

export type ExcellenceFindings = {
  readonly kind: "excellence";
  readonly generatedAt: number;
  readonly query: { readonly windowDays: number };
  readonly services: readonly ExcellenceServiceView[];
  readonly change: LaneResult<{
    readonly rows: readonly ChangeRowView[];
    readonly top: readonly string[];
  }>;
  readonly dora: LaneResult<readonly DoraServiceView[]>;
  readonly flags: LaneResult<FlagsView>;
  readonly incidents: LaneResult<readonly IncidentRowView[]>;
  readonly omitted: ExcellenceOmitted;
};
