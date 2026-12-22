// The canned who-is-on-call run and the incident page it opens on.

import { ONE_DAY_MS } from "./agent-runs.ts";
import type { AgentRunDoneResponse } from "./agent-wire.ts";

// The oncall fixture's clock. The incident opened 12 minutes after the deploy
// below started, so the deploy row reads "12m before the alert".
const ONCALL_OPENED_AT_MS = 1_700_000_000_000;
const ONCALL_DEPLOY_AT_MS = ONCALL_OPENED_AT_MS - 12 * 60_000;

/**
 * `GET /v1/items/resolve` for the oncall e2e's PagerDuty incident page — a
 * resolved incident item, whose `id` is the `incidentId` the lane sends.
 * Answered via `resolveDefault`: the mock's port is ephemeral, so the exact
 * page URL is unknown when the scenario is built (same reason as
 * capture.e2e.ts's `CAPTURED_ITEM_RESOLVE`).
 */
export const ONCALL_INCIDENT_RESOLVE = {
  found: true,
  matchKind: "exact",
  item: {
    id: "pagerduty:PT4KHLK",
    service: "pagerduty",
    type: "incident",
    title: "Checkout latency above SLO",
    url: "https://acme.pagerduty.com/incidents/PT4KHLK",
    modified_at: ONCALL_OPENED_AT_MS,
  },
} as const;

/**
 * `GET /v1/agents/runs/{id}` for an `oncall` invoke — opted into via
 * `Scenario.agentRun`, same reasoning as {@link AGENT_RUN_DONE_CATCHUP}. Shaped
 * to reach the renderer's populated branches: one shift on call, a mapped
 * service with a deploy, its PR and CI run, and FIVE prior incidents. The
 * gateway lists up to ten (fetching eleven, so its count can saturate), so all
 * five are on the wire; the panel shows three, so the section heading reads
 * "· 5" — exact, because the count does not exceed the wire list — and the
 * list ends "(+2 more)".
 */
export const AGENT_RUN_DONE_ONCALL: AgentRunDoneResponse = {
  status: "done",
  brief: "Dana Lee is on call for checkout; the last deploy started 12 minutes before the alert.",
  findings: {
    kind: "oncall",
    agentVersion: 1,
    generatedAt: ONCALL_OPENED_AT_MS + 60_000,
    latencyMs: 280,
    gaps: [],
    query: { sinceMs: ONCALL_OPENED_AT_MS - ONE_DAY_MS, nowMs: ONCALL_OPENED_AT_MS + 60_000 },
    selection: "explicit",
    incident: {
      id: "pagerduty:PT4KHLK",
      title: "Checkout latency above SLO",
      url: "https://acme.pagerduty.com/incidents/PT4KHLK",
      status: "triggered",
      severity: "P1",
      urgency: "high",
      openedAtMs: ONCALL_OPENED_AT_MS,
      pagerdutyServiceId: "PSVC123",
      assigneeEmails: ["dana@acme.example"],
    },
    otherActiveIncidents: [
      { id: "pagerduty:PQ9ZZZZ", title: "Cart errors elevated", openedAtMs: ONCALL_OPENED_AT_MS },
    ],
    syncFreshness: { lastSyncMs: ONCALL_OPENED_AT_MS, ageMs: 120_000, reason: null },
    onCallNow: {
      status: "ok",
      asOfMs: ONCALL_OPENED_AT_MS + 60_000,
      shifts: [
        {
          userName: "Dana Lee",
          scheduleName: "Checkout primary",
          policyName: "Checkout escalation",
          level: 1,
          endMs: null,
          isMe: false,
          source: "pagerduty",
        },
      ],
      next: [],
      sources: [{ source: "pagerduty", oldestFetchedMs: ONCALL_OPENED_AT_MS, stale: false }],
      gaps: [],
    },
    binding: { nimbusServiceId: "checkout", pagerdutyServiceId: "PSVC123" },
    deployment: {
      id: "deploy:github:acme/checkout:9001",
      title: "Deploy checkout to production",
      url: "https://github.com/acme/checkout/deployments/9001",
      provider: "github",
      environment: "production",
      sha: "abc1234def5678",
      ref: "main",
      startedAtMs: ONCALL_DEPLOY_AT_MS,
      finishedAtMs: ONCALL_DEPLOY_AT_MS + 180_000,
      conclusion: "success",
      workflowUrl: "https://github.com/acme/checkout/actions/runs/77",
      ciRunExternalId: "77",
    },
    change: {
      id: "github:acme/checkout#311",
      title: "Raise the checkout connection pool",
      url: "https://github.com/acme/checkout/pull/311",
      service: "checkout",
      mergedAtMs: ONCALL_DEPLOY_AT_MS - 300_000,
      additions: 12,
      deletions: 4,
      changedFiles: 2,
    },
    ciRun: {
      id: "github:acme/checkout:run:77",
      title: "checkout CI",
      url: "https://github.com/acme/checkout/actions/runs/77",
      service: "checkout",
      conclusion: "success",
      atMs: ONCALL_DEPLOY_AT_MS - 60_000,
    },
    messages: [
      {
        id: "slack:C1:1",
        service: "checkout",
        title: "#checkout: is anyone else seeing slow carts?",
        url: null,
        atMs: ONCALL_OPENED_AT_MS - 600_000,
      },
    ],
    priorIncidents: [
      {
        id: "pagerduty:PA1",
        title: "Checkout latency above SLO (earlier)",
        url: "https://acme.pagerduty.com/incidents/PA1",
        openedAtMs: ONCALL_OPENED_AT_MS - 3 * ONE_DAY_MS,
        resolvedAtMs: ONCALL_OPENED_AT_MS - 3 * ONE_DAY_MS + 3_600_000,
        closed: true,
        resolvedByEmail: "dana@acme.example",
      },
      {
        id: "pagerduty:PA2",
        title: "Checkout 5xx spike",
        url: "https://acme.pagerduty.com/incidents/PA2",
        openedAtMs: ONCALL_OPENED_AT_MS - 9 * ONE_DAY_MS,
        resolvedAtMs: null,
        closed: true,
        resolvedByEmail: null,
      },
      {
        id: "pagerduty:PA3",
        title: "Checkout DB failover",
        url: null,
        openedAtMs: ONCALL_OPENED_AT_MS - 20 * ONE_DAY_MS,
        resolvedAtMs: ONCALL_OPENED_AT_MS - 20 * ONE_DAY_MS + 7_200_000,
        closed: true,
        resolvedByEmail: "sam@acme.example",
      },
      {
        id: "pagerduty:PA4",
        title: "Checkout payment provider timeouts",
        url: "https://acme.pagerduty.com/incidents/PA4",
        openedAtMs: ONCALL_OPENED_AT_MS - 34 * ONE_DAY_MS,
        resolvedAtMs: ONCALL_OPENED_AT_MS - 34 * ONE_DAY_MS + 1_800_000,
        closed: true,
        resolvedByEmail: "dana@acme.example",
      },
      {
        id: "pagerduty:PA5",
        title: "Checkout latency above SLO (first seen)",
        url: "https://acme.pagerduty.com/incidents/PA5",
        openedAtMs: ONCALL_OPENED_AT_MS - 61 * ONE_DAY_MS,
        resolvedAtMs: ONCALL_OPENED_AT_MS - 61 * ONE_DAY_MS + 5_400_000,
        closed: true,
        resolvedByEmail: "sam@acme.example",
      },
    ],
    counts: { messages: 1, priorIncidents: 5 },
    truncatedCount: 0,
  },
};
