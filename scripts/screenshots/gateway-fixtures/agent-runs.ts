// Canned agent runs: why, glossary, decisions and catchup.

import type { AgentInvokeResponse, AgentRunDoneResponse } from "./agent-wire.ts";

// Fixed epoch-ms literals, never Date.now(): same reasoning as RESOLVE_FIXTURE
// above — a live value would make this pinned fixture drift between runs.
export const ONE_DAY_MS = 86_400_000;
export const ONE_WEEK_MS = 7 * ONE_DAY_MS;

export const AGENT_INVOKE: AgentInvokeResponse = {
  runId: "run_mock_0001",
};

export const AGENT_RUN_DONE: AgentRunDoneResponse = {
  status: "done",
  brief:
    "This change touches only the readability cache path; no other module calls " +
    "into it. Low blast radius — safe to land once tests are green.",
  findings: {
    kind: "why",
    agentVersion: 1,
    generatedAt: 1_700_000_000_000,
    latencyMs: 420,
    gaps: [
      {
        category: "missing_connector",
        detail: "No chat connector is indexed, so discussion around this change is not searchable.",
        remediation: "Run `nimbus index add --connector slack` to index chat history.",
      },
    ],
    findings: [
      {
        lane: "authorship",
        title: "Asaf Golombek",
        detail: "Wrote the original readability cache in this file.",
        url: null,
        occurredAt: 1_700_000_000_000 - ONE_WEEK_MS,
        entityId: "person:asaf",
      },
      {
        lane: "pull_request",
        title: "Cache the readability pass",
        detail: "Introduced the cache this change touches.",
        url: "https://github.com/acme/web/pull/482",
        occurredAt: 1_700_000_000_000 - ONE_DAY_MS,
        entityId: "gh-pr-482",
      },
      {
        lane: "ticket",
        title: "Clipper is slow on large articles",
        detail: "The ticket this change was written to close.",
        url: "https://acme.atlassian.net/browse/PLAT-91",
        occurredAt: 1_700_000_000_000 - 2 * ONE_DAY_MS,
        entityId: "jira:PLAT-91",
      },
    ],
    subject: null,
    changeSubject: {
      itemId: "github:acme/web#482",
      entityId: "gh-pr-482",
      repo: "acme/web",
      number: 482,
      url: "https://github.com/acme/web/pull/482",
      title: "Cache the readability pass",
      modifiedAt: 1_700_000_000_000 - ONE_DAY_MS,
    },
    itemSubject: null,
  },
  synthesis: {
    attempted: true,
    used: true,
    model: "local-fixture",
    remote: false,
  },
};

/**
 * `GET /v1/agents/runs/{id}` for a `glossary` invoke — a second done response,
 * not a variant of {@link AGENT_RUN_DONE}: the mock answers every agent with
 * the same fixture by default (mock-gateway.ts), so a test that wants the
 * glossary lane's STRUCTURED render has to opt in via `Scenario.agentRun` (see
 * input-lanes.e2e.ts). One entry, shaped to satisfy `glossaryFindingsFrom`
 * (findings-guards.ts) with the field combination that exercises the
 * renderer's two real branches: a `definitionSource` (so the badge renders),
 * two `topSources` — one with a `url` (`findingLink` emits an `<a>`) and one
 * with `url: null` (it emits a plain `<span>` instead) — and a non-empty
 * `synonyms` list.
 */
export const AGENT_RUN_DONE_GLOSSARY: AgentRunDoneResponse = {
  status: "done",
  brief: "“cache” is defined below, with its two source mentions.",
  findings: {
    kind: "glossary",
    agentVersion: 1,
    generatedAt: 1_700_000_000_000,
    latencyMs: 180,
    gaps: [],
    mode: "term",
    matchedVia: "exact",
    entries: [
      {
        term: "cache",
        definition:
          "A layer that stores a computed result so a later call can reuse it instead of recomputing.",
        definitionSource: "llm",
        docFreq: 4,
        score: 0.82,
        serviceSpread: 2,
        firstSeenAt: 1_700_000_000_000 - ONE_WEEK_MS,
        lastSeenAt: 1_700_000_000_000 - ONE_DAY_MS,
        topSources: [
          {
            itemId: "gh-pr-482",
            title: "Cache the readability pass",
            url: "https://github.com/acme/web/pull/482",
            service: "github",
            modifiedAt: 1_700_000_000_000 - ONE_DAY_MS,
          },
          {
            itemId: "note_cache_001",
            title: "Note — caching strategy tradeoffs",
            url: null,
            service: "note",
            modifiedAt: 1_700_000_000_000 - 2 * ONE_DAY_MS,
          },
        ],
        synonyms: ["memoization"],
        nearMisses: [],
      },
    ],
    suggestions: [],
  },
  synthesis: {
    attempted: true,
    used: true,
    model: "local-fixture",
    remote: false,
  },
};

/**
 * `GET /v1/agents/runs/{id}` for a `decisions` invoke — a third done response,
 * same reasoning as {@link AGENT_RUN_DONE_GLOSSARY}: the mock answers every
 * agent with {@link AGENT_RUN_DONE} by default, so a test that wants the
 * `decisions` lane's STRUCTURED render opts in via `Scenario.agentRun`. Two
 * entries, shaped to satisfy `decisionsFindingsFrom` (findings-guards.ts) with
 * the field combination that exercises the renderer's real branches: an ADR
 * badge on one entry and not the other, a rationale and alternatives on one
 * and neither on the other, one evidence row with a `url` (`findingLink`
 * emits an `<a>`) and one with `url: null` (a plain `<span>` instead), and a
 * non-zero `stats.truncatedSources` so the per-window caveat line renders.
 */
export const AGENT_RUN_DONE_DECISIONS: AgentRunDoneResponse = {
  status: "done",
  brief: "Two decisions were extracted from this connector's indexed history.",
  findings: {
    kind: "decisions",
    agentVersion: 1,
    generatedAt: 1_700_000_000_000,
    latencyMs: 260,
    gaps: [],
    entries: [
      {
        id: "d1",
        statement: "Use WAL mode for the index database.",
        rationale: "Concurrent readers during a sync pass need to keep reading.",
        alternatives: ["Rollback journal"],
        confidence: 0.9,
        decidedAt: 1_700_000_000_000 - ONE_DAY_MS,
        hasAdr: true,
        extractionSource: "snippet",
        evidence: [
          {
            kind: "pr",
            entityId: "gh-pr-482",
            itemId: "github:acme/web#482",
            label: "Cache the readability pass",
            url: "https://github.com/acme/web/pull/482",
            occurredAt: 1_700_000_000_000 - ONE_DAY_MS,
          },
        ],
      },
      {
        id: "d2",
        statement: "Retry a failed egress append at most once.",
        rationale: null,
        alternatives: [],
        confidence: 0.6,
        decidedAt: 1_700_000_000_000 - ONE_WEEK_MS,
        hasAdr: false,
        extractionSource: "llm",
        evidence: [
          {
            kind: "commit",
            entityId: null,
            itemId: null,
            label: "Note — retry policy discussion",
            url: null,
            occurredAt: 1_700_000_000_000 - ONE_WEEK_MS,
          },
        ],
      },
    ],
    stats: { truncatedSources: 2 },
  },
  synthesis: {
    attempted: true,
    used: true,
    model: "local-fixture",
    remote: false,
  },
};

/**
 * `GET /v1/agents/runs/{id}` for a `catchup` invoke — a fourth done response,
 * same reasoning as {@link AGENT_RUN_DONE_DECISIONS}: the mock answers every
 * agent with {@link AGENT_RUN_DONE} by default, so a test that wants the
 * `catchup` lane's STRUCTURED render opts in via `Scenario.agentRun`. Shaped to
 * exercise the renderer's real branches: `involvement` carries all FOUR arrays
 * non-empty — including `incidentServices`, which the render spec originally
 * omitted and this fixture now pins as part of the involvement line — one
 * section whose `items.length` equals `totalItemsInWindow` (no truncation
 * count) and a second that is truncated (renders the "N of M" count), so both
 * of `renderCatchupFindings`'s branches for that line are covered by one
 * fixture.
 */
export const AGENT_RUN_DONE_CATCHUP: AgentRunDoneResponse = {
  status: "done",
  brief: "Three items moved across two services while you were away.",
  findings: {
    kind: "catchup",
    agentVersion: 1,
    generatedAt: 1_700_000_000_000,
    latencyMs: 310,
    gaps: [],
    selfPersonId: "person:asaf",
    involvement: {
      ownedServices: ["billing-service"],
      activeRepos: ["acme/web"],
      incidentServices: ["checkout-service"],
      collaboratorPersonIds: ["person:2", "person:3"],
    },
    sections: [
      {
        serviceId: "billing-service",
        totalItemsInWindow: 1,
        items: [
          {
            itemId: "github:acme/web#482",
            title: "Cache the readability pass",
            modifiedAt: 1_700_000_000_000 - ONE_DAY_MS,
            relevanceScore: 0.9,
            relevanceReasons: ["you own billing-service"],
          },
        ],
      },
      {
        serviceId: "checkout-service",
        totalItemsInWindow: 3,
        items: [
          {
            itemId: "jira:PLAT-91",
            title: "Clipper is slow on large articles",
            modifiedAt: 1_700_000_000_000 - 2 * ONE_DAY_MS,
            relevanceScore: 0.6,
            relevanceReasons: ["active in checkout-service"],
          },
        ],
      },
    ],
  },
  synthesis: {
    attempted: true,
    used: true,
    model: "local-fixture",
    remote: false,
  },
};
