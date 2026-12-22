// A wire-shaped excellence answer and row builders.

import { type ExcellenceFindings, excellenceFindingsFrom } from "../../../src/shared/excellence.ts";

export type Raw = Record<string, unknown>;

export function wire(over: Raw = {}): Raw {
  return {
    kind: "excellence",
    agentVersion: 1,
    generatedAt: 1_700_000_000_000,
    latencyMs: 12,
    gaps: [],
    query: { service: null, team: null, windowDays: 30 },
    services: [
      { id: "pay", declared: true, owners: [{ value: "team-a", source: "backstage" }] },
      { id: "ledger", declared: false, owners: [] },
    ],
    change: {
      ok: true,
      value: {
        rows: [
          {
            id: "pay",
            kind: "active",
            prs: 4,
            prGap: null,
            deploys: null,
            deployGap: "no-deploys",
            total: 4,
          },
          { id: "ledger", kind: "quiet" },
          { id: "old", kind: "not_measurable", gaps: ["no-repo"] },
        ],
        top: ["pay"],
      },
    },
    dora: {
      ok: true,
      value: [
        {
          id: "pay",
          metrics: [
            { name: "deploy_frequency", value: 1.5, unit: "per-day", gap: null },
            { name: "mttr", value: null, unit: "hours", gap: "no-data" },
          ],
        },
      ],
    },
    flags: {
      ok: true,
      value: {
        kind: "counts",
        stale: 1,
        fresh: 2,
        notJudged: 3,
        archived: 4,
        notApplicable: 5,
        staleKeys: ["old-flag"],
        unsynced: ["launchdarkly"],
        zeroRows: ["unleash"],
        emptyBindings: ["pay: flags/x matches none"],
        unboundServices: ["ledger"],
      },
    },
    incidents: {
      ok: true,
      value: [
        { id: "pay", kind: "count", open: 0, capped: false, unknown: 0, unsynced: [] },
        { id: "ledger", kind: "no_bindings" },
        { id: "a", kind: "no_data", unsynced: ["pagerduty"] },
        { id: "b", kind: "unsynced", sources: ["pagerduty"] },
      ],
    },
    ...over,
  };
}

export function parse(raw: Raw): ExcellenceFindings {
  const out = excellenceFindingsFrom(raw);
  if (out === undefined) {
    throw new Error("guard rejected");
  }
  return out;
}

export const okChange = (rows: unknown[], top: string[] = []): Raw => ({
  change: { ok: true, value: { rows, top } },
});
export const incidentsOf = (rows: unknown[]): Raw => ({ incidents: { ok: true, value: rows } });
