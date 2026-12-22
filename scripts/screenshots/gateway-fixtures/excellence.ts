// The canned engineering-excellence run.

import type { AgentRunDoneResponse } from "./agent-wire.ts";

/**
 * `GET /v1/agents/runs/{id}` for an `excellence` invoke — opted into via
 * `Scenario.agentRun`. Reaches every union arm once: change rows `active` (with
 * and without a gap), `quiet` and `not_measurable`; DORA with a null value and
 * a gap; flags `counts`; incidents `count`, `no_bindings`, `no_data` and
 * `unsynced`.
 */
export const AGENT_RUN_DONE_EXCELLENCE: AgentRunDoneResponse = {
  status: "done",
  brief: "Four services in scope; checkout has the most recent change.",
  findings: {
    kind: "excellence",
    agentVersion: 1,
    generatedAt: 1_700_000_000_000,
    latencyMs: 410,
    gaps: [],
    query: { service: null, team: null, windowDays: 30 },
    services: [
      {
        id: "checkout",
        declared: true,
        owners: [{ value: "team-payments", source: "nimbus.toml" }],
      },
      { id: "search", declared: true, owners: [] },
      { id: "ledger", declared: false, owners: [] },
      { id: "mailer", declared: true, owners: [{ value: "team-comms", source: "backstage" }] },
    ],
    change: {
      ok: true,
      value: {
        rows: [
          { id: "search", kind: "quiet" },
          {
            id: "checkout",
            kind: "active",
            prs: 7,
            prGap: null,
            deploys: 12,
            deployGap: null,
            total: 19,
          },
          {
            id: "mailer",
            kind: "active",
            prs: 2,
            prGap: null,
            deploys: null,
            deployGap: "no_deploy_source",
            total: 2,
          },
          { id: "ledger", kind: "not_measurable", gaps: ["no_repo_binding"] },
        ],
        top: ["checkout", "mailer"],
      },
    },
    dora: {
      ok: true,
      value: [
        {
          id: "checkout",
          metrics: [
            { name: "deployment frequency", value: 1.5, unit: "deploys_per_day", gap: null },
            { name: "lead time", value: 5400, unit: "seconds_median", gap: null },
            { name: "change failure rate", value: null, unit: "ratio", gap: "no_incident_source" },
            { name: "time to restore", value: 1800, unit: "seconds_median", gap: null },
          ],
        },
      ],
    },
    flags: {
      ok: true,
      value: {
        kind: "counts",
        stale: 3,
        fresh: 11,
        notJudged: 2,
        archived: 1,
        notApplicable: 0,
        staleKeys: ["new-checkout-flow"],
        unsynced: [],
        zeroRows: [],
        emptyBindings: [],
        unboundServices: ["mailer"],
      },
    },
    incidents: {
      ok: true,
      value: [
        { id: "checkout", kind: "count", open: 2, capped: false, unknown: 0, unsynced: [] },
        { id: "search", kind: "no_bindings" },
        { id: "ledger", kind: "no_data", unsynced: ["pagerduty"] },
        { id: "mailer", kind: "unsynced", sources: ["pagerduty"] },
      ],
    },
  },
};
