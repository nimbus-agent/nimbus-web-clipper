// Canned, deterministic responses for the loopback mock gateway used to drive
// deterministic store screenshots. Not shipped in dist/. A unit test re-asserts
// the shape at runtime against the locked /v1/clips/related contract.

export interface PairConfirmResponse {
  readonly token: string;
  readonly label: string;
}

export interface ClipIngestResponse {
  readonly id: string;
  readonly status: "created" | "updated";
}

/**
 * The WIRE shape of a related hit — deliberately NOT `RelatedHit` from
 * `src/shared/types.ts`. That is the CLIENT type, which carries `modifiedAt`
 * (camelCase) because `gateway-client.ts` renames it at the HTTP boundary.
 * The mock stands in for the gateway, so it must speak `modified_at`.
 *
 * Typing this against the client shape was a real defect: both new fields are
 * optional there, so the fixture omitted them and the panel correctly rendered
 * no kind chip and no freshness line — leaving an e2e for those rows asserting
 * nothing at all.
 */
export interface RelatedHitWire {
  readonly id: string;
  readonly title: string;
  readonly service: string;
  readonly type: string;
  readonly snippet: string;
  readonly url: string | null;
  readonly modified_at: number;
}

export interface RelatedResponse {
  readonly items: readonly RelatedHitWire[];
}

/** A clearly-fake token — never a real secret. */
export const PAIR_CONFIRM: PairConfirmResponse = {
  token: "mock-bearer-token-not-a-real-secret",
  label: "Mock Device",
};

export const CLIP_INGEST: ClipIngestResponse = {
  id: "clip_mock_0001",
  status: "created",
};

/** `GET /v1/items/resolve` — the contracted resolve route (Nimbus gateway). */
export const RESOLVE_FIXTURE = {
  found: true,
  matchKind: "exact",
  item: {
    id: "gh-pr-482",
    service: "github",
    type: "pr",
    title: "Cache the readability pass",
    url: "https://github.com/acme/web/pull/482",
    // Fixed, not Date.now(): this fixture is never actually rendered in a
    // screenshot (capture.ts injects the panel at http://127.0.0.1:8765/sample,
    // which `recognise()` classifies as unknown-host, so no resolve call ever
    // fires) — it exists as the wire-shape record `mock-gateway.test.ts` asserts
    // against. A fixed literal keeps that record stable; a live Date.now() would
    // make the asserted fixture drift by a day every day, which is the opposite
    // of what a pinned test fixture should do.
    modified_at: 1_700_000_000_000,
    // The page's own branch (gateway v10.13.0+), which the deploy verdict sends
    // as `target_ref`. Load-bearing for `deploy-bind`, `deploy-verdict` and
    // `deploy-risk` (deploy-readiness.e2e.ts): their PR page resolves to this
    // default answer, and their bindings name no default branch — without it
    // the CI check would be unchecked (`refBasis: "none"`) and no verdict would
    // read "Clear to deploy".
    branch: "main",
  },
} as const;

/**
 * `GET /v1/items/resolve-file` — C7's proposed forge-file probe (not shipped
 * upstream yet; see `GATEWAY_PATHS.resolveFile`'s own doc comment). Mirrors the
 * wire shape `resolveFile` (gateway-client.ts) parses: `{ ok: true, path }` on a
 * hit, `{ ok: false, reason, repo }` on a miss. Never rendered in a screenshot
 * for the same reason RESOLVE_FIXTURE isn't — the sample page's product is
 * unknown-host — so this exists purely as the pinned wire-shape record
 * `mock-gateway.test.ts` asserts against and the default a scenario-free call
 * gets.
 */
export const RESOLVE_FILE_FIXTURE = { ok: true, path: "src/a.ts" } as const;

/**
 * The two miss reasons `FileMissReason` (src/shared/types.ts) closes over, each
 * as its own fixture so a scenario can key either one to a coordinate and make
 * both reachable — the panel renders a different sentence per reason, and a
 * harness that could only ever produce one would leave the other unexercised.
 */
export const RESOLVE_FILE_MISS_UNTRACKED = {
  ok: false,
  reason: "remote_not_tracked",
  repo: "acme/web",
} as const;

export const RESOLVE_FILE_MISS_NOT_INDEXED = {
  ok: false,
  reason: "file_not_indexed",
  repo: "acme/web",
} as const;

/**
 * `POST /v1/items/fetch` — the contracted targeted-fetch route. The mock imitates
 * the gateway's WIRE format here, so `status`/`itemId` are correct — unlike
 * everywhere else in `src/`, which speaks the client's own camelCase vocabulary
 * after `gateway-client.ts` translates it at the boundary.
 *
 * A fixed literal, never generated: this fixture drives reproducible Playwright
 * screenshots, and a live id would make the asserted response drift between runs.
 */
export const FETCH_FIXTURE = {
  status: "indexed",
  itemId: "gh-pr-482",
} as const;

/** `POST /v1/agents/{agent}` — invoke response: a run id to poll. */
export interface AgentInvokeResponse {
  readonly runId: string;
}

// Fixed epoch-ms literals, never Date.now(): same reasoning as RESOLVE_FIXTURE
// above — a live value would make this pinned fixture drift between runs.
const ONE_DAY_MS = 86_400_000;
const ONE_WEEK_MS = 7 * ONE_DAY_MS;

/**
 * Wire shape of the `why` lane's structured brief, exactly as the gateway's
 * `WhyBrief` (`@nimbus-dev/sdk`) sends it — deliberately NOT `WhyFindings`
 * from `src/shared/findings.ts`, same reasoning as `RelatedHitWire` above:
 * this mimics the GATEWAY's shape, which nests `gaps` (and the other
 * `AgentBriefBase` fields) inside the findings object itself, while the
 * client's `WhyFindings` projection deliberately excludes `gaps` — it is
 * stored once as a sibling of `findings` on `LaneState` (see that type's own
 * comment in `src/shared/findings.ts`).
 */
export interface AgentRunWhyFindingsWire {
  readonly kind: "why";
  readonly agentVersion: 1;
  readonly generatedAt: number;
  readonly latencyMs: number;
  readonly gaps: readonly {
    readonly category: string;
    readonly detail: string;
    readonly remediation?: string;
  }[];
  readonly findings: readonly {
    readonly lane: string;
    readonly title: string;
    readonly detail: string;
    readonly url: string | null;
    readonly occurredAt: number | null;
    readonly entityId: string | null;
  }[];
  readonly subject: null;
  readonly changeSubject: {
    readonly itemId: string;
    readonly entityId: string;
    readonly repo: string;
    readonly number: number | null;
    readonly url: string;
    readonly title: string;
    readonly modifiedAt: number | null;
  } | null;
  readonly itemSubject: null;
}

/**
 * Wire shape of the `glossary` lane's structured brief, exactly as the
 * gateway's own glossary brief type sends it (`glossary-types.ts`, Nimbus
 * repo). `@nimbus-dev/sdk` 2.0.0 publishes this brief and its entry types
 * (`GlossaryEntry`, `GlossarySourceRef`) — `src/shared/findings.ts` imports
 * them rather than hand-declaring a mirror — but this fixture still
 * hand-declares its own wire-shape interface here, because it drives the mock
 * gateway's raw HTTP response body, not the client's already-parsed type.
 * `gaps` nests inside `findings` here, same as `AgentRunWhyFindingsWire`
 * above — `gapsOfBrief` (findings-guards.ts) reads it off the raw findings
 * object for every agent, not just `why`.
 */
export interface AgentRunGlossaryFindingsWire {
  readonly kind: "glossary";
  readonly agentVersion: 1;
  readonly generatedAt: number;
  readonly latencyMs: number;
  readonly gaps: readonly {
    readonly category: string;
    readonly detail: string;
    readonly remediation?: string;
  }[];
  readonly mode: "list" | "term" | "miss";
  readonly matchedVia: "exact" | "synonym" | null;
  readonly entries: readonly {
    readonly term: string;
    readonly definition: string | null;
    readonly definitionSource: "llm" | "snippet" | "manual" | null;
    readonly docFreq: number;
    readonly score: number;
    readonly serviceSpread: number;
    readonly firstSeenAt: number;
    readonly lastSeenAt: number;
    readonly topSources: readonly {
      readonly itemId: string;
      readonly title: string;
      readonly url: string | null;
      readonly service: string;
      readonly modifiedAt: number;
    }[];
    readonly synonyms: readonly string[];
    readonly nearMisses: readonly string[];
  }[];
  readonly suggestions: readonly string[];
}

/**
 * Wire shape of the `decisions` lane's structured brief, exactly as the
 * gateway's own decisions brief type sends it (`decisions-types.ts`, Nimbus
 * repo). `@nimbus-dev/sdk` 2.0.0 publishes this brief and its evidence type
 * (`DecisionEvidence`) — `src/shared/findings.ts` imports it rather than
 * hand-declaring a mirror — but this fixture still hand-declares its own
 * wire-shape interface here, same reasoning as `AgentRunGlossaryFindingsWire`
 * above: it drives the mock gateway's raw HTTP response body, not the
 * client's already-parsed type. `stats` NESTS `truncatedSources` here, exactly as
 * `decisionsFindingsFrom` (findings-guards.ts) expects on the wire — the
 * client's own projection flattens it onto the top level instead, which is
 * the distinction that guard's idempotence test exists to pin.
 */
export interface AgentRunDecisionsFindingsWire {
  readonly kind: "decisions";
  readonly agentVersion: number;
  readonly generatedAt: number;
  readonly latencyMs: number;
  readonly gaps: readonly {
    readonly category: string;
    readonly detail: string;
    readonly remediation?: string;
  }[];
  readonly entries: readonly {
    readonly id: string;
    readonly statement: string;
    readonly rationale: string | null;
    readonly alternatives: readonly string[];
    readonly confidence: number;
    readonly decidedAt: number;
    readonly hasAdr: boolean;
    readonly extractionSource: "llm" | "snippet" | null;
    readonly evidence: readonly {
      readonly kind: "source" | "pr" | "commit" | "migration" | "iac" | "adr";
      readonly entityId: string | null;
      readonly itemId: string | null;
      readonly label: string;
      readonly url: string | null;
      readonly occurredAt: number | null;
    }[];
  }[];
  readonly stats: {
    readonly truncatedSources: number;
  };
}

/**
 * Wire shape of the `catchup` lane's structured brief, exactly as the
 * gateway's own catchup brief type sends it (`@nimbus-dev/sdk` — one of the
 * four lanes C8.3 imports rather than mirrors). `involvement` and each
 * `sections[]` entry are nested exactly as `catchupFindingsFrom`
 * (findings-guards.ts) expects on the wire, and — unlike
 * `AgentRunDecisionsFindingsWire`'s `stats.truncatedSources` — the client's
 * own `CatchupFindings` projection keeps both nested objects VERBATIM rather
 * than flattening either, which is exactly what keeps this shape and the
 * projection's shape identical and the guard idempotent over its own output
 * (see `docs/architecture.md`'s "The `sanitiseState` idempotence invariant").
 */
export interface AgentRunCatchupFindingsWire {
  readonly kind: "catchup";
  readonly agentVersion: number;
  readonly generatedAt: number;
  readonly latencyMs: number;
  readonly gaps: readonly {
    readonly category: string;
    readonly detail: string;
    readonly remediation?: string;
  }[];
  readonly selfPersonId: string | null;
  readonly involvement: {
    readonly ownedServices: readonly string[];
    readonly activeRepos: readonly string[];
    readonly incidentServices: readonly string[];
    readonly collaboratorPersonIds: readonly string[];
  };
  readonly sections: readonly {
    readonly serviceId: string;
    readonly totalItemsInWindow: number;
    readonly items: readonly {
      readonly itemId: string;
      readonly title: string;
      readonly modifiedAt: number;
      readonly relevanceScore: number;
      readonly relevanceReasons: readonly string[];
    }[];
  }[];
}

/** Wire shape of `synthesis` — a sibling field of `findings`, never nested
 *  inside it (see `terminalLaneState`, service-worker.ts). */
export interface AgentRunSynthesisWire {
  readonly attempted: true;
  readonly used: true;
  readonly model: string;
  readonly remote: boolean;
}

/**
 * `GET /v1/agents/runs/{id}` — the mock reports every run as `done` immediately,
 * with a fixed brief, so a lane never sits in `running` long enough to make a
 * screenshot flaky. A fixed literal, never generated: same reasoning as
 * `FETCH_FIXTURE`'s id above — a live id/brief would make the asserted fixture
 * drift between runs, which is the opposite of what a pinned screenshot needs.
 *
 * `findings`/`synthesis` are shaped as a realistic `why` answer — `kind` is
 * checked against the invoking lane (`laneFindingsFrom`, findings-guards.ts),
 * so only a `why` invoke ever parses this as structured; the other six lanes
 * fall back to `brief` exactly as before. This is what lets
 * `development.md`'s agent-lane manual step describe a real timeline instead
 * of only the flattened paragraph.
 */
export interface AgentRunDoneResponse {
  readonly status: "done";
  readonly brief: string;
  readonly findings?:
    | AgentRunWhyFindingsWire
    | AgentRunGlossaryFindingsWire
    | AgentRunDecisionsFindingsWire
    | AgentRunCatchupFindingsWire
    | AgentRunOncallFindingsWire
    | AgentRunExcellenceFindingsWire;
  readonly synthesis?: AgentRunSynthesisWire;
}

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

/** One on-call shift, `OncallNowShift` upstream. */
export interface OncallShiftWire {
  readonly userName: string;
  readonly scheduleName: string | null;
  readonly policyName: string | null;
  readonly level: number | null;
  readonly endMs: number | null;
  readonly isMe: boolean;
  readonly source: "pagerduty" | "jsm";
}

/**
 * Wire shape of the `oncall` lane's structured brief, exactly as the gateway's
 * `OncallBrief` sends it (`packages/gateway/src/agents/_lib/oncall-types.ts`,
 * Nimbus repo). `@nimbus-dev/sdk` carries no `OncallBrief`, so — like the
 * client's own guard (`oncallFindingsFrom`, findings-guards.ts) — this mirrors
 * the gateway file by hand. The WHOLE wire object, not the client's
 * `OncallFindings` projection: fields the projection drops (`selection`,
 * `otherActiveIncidents`, the incident's title/status, the deploy's sha, …) are
 * here on purpose, so the e2e proves the guard narrows a real payload rather
 * than one pre-shaped to pass it.
 */
export interface AgentRunOncallFindingsWire {
  readonly kind: "oncall";
  readonly agentVersion: 1;
  readonly generatedAt: number;
  readonly latencyMs: number;
  readonly gaps: readonly {
    readonly category: string;
    readonly detail: string;
    readonly remediation?: string;
  }[];
  readonly query: { readonly sinceMs: number; readonly nowMs: number };
  readonly selection: "explicit" | "auto_assigned" | "auto_service";
  readonly incident: {
    readonly id: string;
    readonly title: string;
    readonly url: string | null;
    readonly status: string | null;
    readonly severity: string | null;
    readonly urgency: string | null;
    readonly openedAtMs: number | null;
    readonly pagerdutyServiceId: string | null;
    readonly assigneeEmails: readonly string[];
  };
  readonly otherActiveIncidents: readonly {
    readonly id: string;
    readonly title: string;
    readonly openedAtMs: number | null;
  }[];
  readonly syncFreshness: {
    readonly lastSyncMs: number | null;
    readonly ageMs: number | null;
    readonly reason: "no_sync_record" | "never_synced" | null;
  };
  readonly onCallNow: {
    readonly status: "ok" | "none_on_call" | "no_match" | "no_data";
    readonly asOfMs: number;
    readonly shifts: readonly OncallShiftWire[];
    readonly next: readonly OncallShiftWire[];
    readonly sources: readonly {
      readonly source: "pagerduty" | "jsm";
      readonly oldestFetchedMs: number | null;
      readonly stale: boolean;
    }[];
    readonly gaps: readonly string[];
  } | null;
  readonly binding: {
    readonly nimbusServiceId: string | null;
    readonly pagerdutyServiceId: string | null;
  };
  readonly deployment: {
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
    readonly workflowUrl: string | null;
    readonly ciRunExternalId: string | null;
  } | null;
  readonly change: {
    readonly id: string;
    readonly title: string;
    readonly url: string | null;
    readonly service: string;
    readonly mergedAtMs: number | null;
    readonly additions: number | null;
    readonly deletions: number | null;
    readonly changedFiles: number | null;
  } | null;
  readonly ciRun: {
    readonly id: string;
    readonly title: string;
    readonly url: string | null;
    readonly service: string;
    readonly conclusion: string | null;
    readonly atMs: number;
  } | null;
  readonly messages: readonly {
    readonly id: string;
    readonly service: string;
    readonly title: string;
    readonly url: string | null;
    readonly atMs: number;
  }[];
  readonly priorIncidents: readonly {
    readonly id: string;
    readonly title: string;
    readonly url: string | null;
    readonly openedAtMs: number | null;
    readonly resolvedAtMs: number | null;
    readonly closed: boolean;
    readonly resolvedByEmail: string | null;
  }[];
  readonly counts: { readonly messages: number; readonly priorIncidents: number };
  readonly truncatedCount: number;
}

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

/**
 * Wire shape of the `excellence` lane's brief (`ExcellenceBrief`, Nimbus
 * `packages/gateway/src/agents/_lib/excellence-types.ts`), hand-mirrored like
 * {@link AgentRunOncallFindingsWire}. The WHOLE wire object: `agentVersion`,
 * `latencyMs`, `gaps` and `query.service` / `query.team` are fields the client's
 * projection (`excellenceFindingsFrom`) drops, here so the e2e proves the guard
 * narrows a real payload. Each lane is `{ok:true,value}` or `{ok:false,reason}`.
 */
export interface AgentRunExcellenceFindingsWire {
  readonly kind: "excellence";
  readonly agentVersion: 1;
  readonly generatedAt: number;
  readonly latencyMs: number;
  readonly gaps: readonly unknown[];
  readonly query: {
    readonly service: string | null;
    readonly team: string | null;
    readonly windowDays: number;
  };
  readonly services: readonly {
    readonly id: string;
    readonly declared: boolean;
    readonly owners: readonly { readonly value: string; readonly source: string }[];
  }[];
  readonly change: ExcellenceLaneWire<{
    readonly rows: readonly Record<string, unknown>[];
    readonly top: readonly string[];
  }>;
  readonly dora: ExcellenceLaneWire<readonly Record<string, unknown>[]>;
  readonly flags: ExcellenceLaneWire<Record<string, unknown>>;
  readonly incidents: ExcellenceLaneWire<readonly Record<string, unknown>[]>;
}

type ExcellenceLaneWire<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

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

/**
 * `GET /v1/items/resolve-ids` row — the wire shape `resolveItemIds`
 * (gateway-client.ts) parses. That client reads `id` and `url` only and
 * ignores the rest, but this fixture carries every field the real route
 * sends (`service`, `type`, `title`, `modified_at`) so it stays a faithful
 * stand-in rather than a client-shaped mock.
 */
export interface ResolveIdsRowWire {
  readonly id: string;
  readonly service: string;
  readonly type: string;
  readonly title: string;
  readonly url: string | null;
  readonly modified_at: number;
}

/**
 * Resolves ONLY the `github:acme/web#482` id — the billing-service item
 * {@link AGENT_RUN_DONE_CATCHUP} carries. The checkout-service item's id
 * (`jira:PLAT-91`) is deliberately ABSENT, not present with a `null` url: an
 * unindexed id and an indexed item with no url are different facts upstream
 * and both mean "no link" here (design spec §4), and this fixture proves both
 * read correctly off the SAME response — one item becomes a link, its sibling
 * stays plain text — rather than each needing its own scenario.
 */
export const RESOLVE_IDS_CATCHUP_HIT: readonly ResolveIdsRowWire[] = [
  {
    id: "github:acme/web#482",
    service: "github",
    type: "pull_request",
    title: "Cache the readability pass",
    url: "https://github.com/acme/web/pull/482",
    modified_at: 1_700_000_000_000 - ONE_DAY_MS,
  },
];

export const RELATED: RelatedResponse = {
  items: [
    {
      id: "n_001",
      title: "Designing local-first software",
      service: "web",
      type: "page",
      snippet: "Seven ideas for software that keeps your data on your own machine…",
      url: "https://www.inkandswitch.com/local-first/",
      modified_at: 1_700_000_000_000,
    },
    {
      id: "n_002",
      title: "Note — hybrid retrieval tradeoffs",
      service: "note",
      type: "note",
      snippet: "When re-ranking dense + keyword results beats either alone…",
      url: null,
      modified_at: 1_700_000_000_000 - ONE_DAY_MS,
    },
    {
      id: "n_003",
      title: "Readability.js internals",
      service: "web",
      type: "page",
      snippet: "How the article extractor scores DOM nodes to find the main content…",
      url: "https://github.com/mozilla/readability",
      modified_at: 1_700_000_000_000 - ONE_WEEK_MS,
    },
  ],
};

/** One source `POST /v1/briefs/{id}/sources` received — the wire body a real
 *  feed sends, so a test asserting on it is asserting on the bytes that left
 *  the extension, not on the extension's own idea of what it sent. */
export interface FedBriefSource {
  readonly url: string;
  readonly title: string;
  readonly body: string;
  readonly capturedAt: number;
  readonly truncated: boolean;
}

/**
 * A minimal done report: one finding citing the first source.
 *
 * Shaped against `isBriefReport` (src/shared/brief-report.ts), not against a
 * looser sketch — that guard is what decides whether a report is accepted, and
 * a fixture missing a field (`citations[].kind`, notably) would make the page
 * render a failure for a reason that has nothing to do with what the e2e is
 * actually testing.
 */
export const BRIEF_REPORT = {
  summary: "Both sources describe the same change.",
  findings: [
    {
      text: "The sources agree on the approach.",
      citations: [{ kind: "source", url: "", title: "Source 1" }],
    },
  ],
  conflicts: [],
  gaps: [],
  synthesis: { remote: false, model: "local-fixture" },
} as const;

/**
 * The done report for a run that asked to also search the index (`useIndex:
 * true` on create) — same shape as {@link BRIEF_REPORT} plus one more finding
 * whose citations are indexed hits, not sources the caller declared.
 *
 * Two different `itemType` values, deliberately: `web_clip` is a type this
 * client's `itemTypeLabel` (`src/brief/brief-view.ts`) has always rendered,
 * and `slack_message` is one it has never heard of — connectors ship on the
 * gateway's own schedule, so the label function degrades ANY snake_case type
 * to spaced words rather than special-casing a known list, and this fixture
 * is what an e2e can hold that claim against. Only the `web_clip` citation
 * carries a `clipId`: the wire contract reserves that field for a citation
 * that is also an ingested clip, and a Slack message is not one.
 */
export const INDEX_BRIEF_REPORT = {
  summary: "Both sources describe the same change, and your index adds more.",
  findings: [
    {
      text: "The sources agree on the approach.",
      citations: [{ kind: "source", url: "", title: "Source 1" }],
    },
    {
      text: "Your index has related material on this too.",
      citations: [
        {
          kind: "clip",
          title: "Local-first sync notes",
          url: "https://example.com/notes",
          clipId: "clip_idx_001",
          itemId: "item_idx_001",
          itemType: "web_clip",
        },
        {
          kind: "clip",
          title: "#eng-platform — deploy freeze thread",
          itemId: "item_idx_002",
          itemType: "slack_message",
        },
      ],
    },
  ],
  conflicts: [],
  gaps: [],
  synthesis: { remote: false, model: "local-fixture" },
} as const;

/**
 * Per-test overrides for the mock. Every field is optional and falls back to the
 * canned fixture, so the screenshot script needs no scenario at all.
 *
 * A plain object passed at construction — NOT a control endpoint mutating a
 * running server. A control endpoint would make each test's meaning depend on
 * what ran before it, which is the standard way a browser suite becomes flaky.
 */
/**
 * A ledger window as `GET /v1/egress` returns it: newest first, with the totals
 * counted over the whole window rather than derived from this page.
 *
 * The four rows are deliberately one of each shape the Activity page has to
 * tell apart — an agent run this browser caused, an agent run another client
 * caused, a targeted fetch nothing can attribute yet (the gateway hardcodes
 * `sourceId: null` for those), and a scheduled background sync nobody asked for.
 */
export const EGRESS_WINDOW = {
  rows: [
    {
      // The outcome marker for the targeted fetch below. Higher id, so a
      // newest-first read hands it over BEFORE the row it describes — which is
      // exactly the ordering the page has to cope with.
      id: 5,
      timestamp: 1_755_600_500_000,
      sourceType: "outcome",
      sourceId: "c3".repeat(32),
      destination: "github",
      method: "items.fetch.outcome",
      payloadSummary: '{"status":"indexed","itemId":"github:acme/web#482"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "e5".repeat(32),
      prevHash: "d4".repeat(32),
    },
    {
      id: 4,
      timestamp: 1_755_600_000_000,
      sourceType: "sync",
      sourceId: null,
      destination: "slack",
      method: "sync.run",
      payloadSummary: '{"method":"sync.run"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "d4".repeat(32),
      prevHash: "c3".repeat(32),
    },
    {
      id: 3,
      timestamp: 1_755_599_000_000,
      sourceType: "sync",
      sourceId: null,
      destination: "github",
      method: "items.fetch",
      payloadSummary: '{"method":"items.fetch"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "c3".repeat(32),
      prevHash: "b2".repeat(32),
    },
    {
      id: 2,
      timestamp: 1_755_598_000_000,
      sourceType: "http",
      sourceId: "nimbus-editor",
      destination: "jira",
      method: "agents.impact",
      payloadSummary: '{"agent":"impact"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "b2".repeat(32),
      prevHash: "a1".repeat(32),
    },
    {
      id: 1,
      timestamp: 1_755_597_000_000,
      sourceType: "http",
      // The SAME label the harness pairs with, not a second hardcoded string:
      // `partitionRows` matches on exact label, so a fixture that invented its
      // own would put every row in "other clients" and quietly prove nothing.
      sourceId: PAIR_CONFIRM.label,
      destination: "github",
      method: "agents.why",
      payloadSummary: '{"agent":"why"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "a1".repeat(32),
      prevHash: "00".repeat(32),
    },
  ],
  rowsTotal: 5,
  rowsTruncated: false,
} as const;

export const EGRESS_HEAD = { head: "e5".repeat(32), count: 5 } as const;

/** The gateway's own verdict vocabulary — `ok`/`verifiedRows`, not a re-spelling. */
export const EGRESS_VERIFY = { ok: true, verifiedRows: 5 } as const;

export const EGRESS_PROVE = {
  digest: "ab".repeat(32),
  sigB64: "c2lnbmF0dXJl",
  pubkeyB64: "cHVibGlja2V5",
  rowsTotal: 5,
  rowsTruncated: false,
} as const;

/**
 * `GET /v1/preflight/deploy` (C10). The wire shape here is `DeployPreflightResult`
 * (src/shared/deploy.ts) itself, not a re-spelling of it: that file's own header
 * notes the type IS the wire shape, transcribed verbatim from the gateway —
 * unlike `RelatedHitWire` and friends above, which stand in for a client
 * projection that renames fields at the HTTP boundary. Hand-declared here rather
 * than imported anyway, same reasoning as `AgentRunDoneResponse`: this file
 * drives the mock's raw HTTP body and ships with no dependency on `src/`.
 *
 * A clean verdict: every check evaluated, nothing to look at.
 */
export const PREFLIGHT_OK = {
  service: "web-app",
  target_ref: "main",
  computed_at: "2026-09-10T09:30:00.000Z",
  verdict: "ok",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: null },
    failing_ci_runs: { count: 0, findings: [], gap: null },
    merge_conflicts: { count: 0, findings: [], gap: null },
  },
} as const;

/**
 * A `warn` verdict carrying one real problem: a failing CI run with a `url`, so
 * the section's link-rendering path (design spec §4.5) has something to click.
 * The other two checks report clean (`count: 0`, `gap: null`) — this fixture is
 * "some checks clean, one carrying a finding", deliberately distinct from
 * {@link PREFLIGHT_UNKNOWN_SERVICE} below, which is `count: 0` **with a gap
 * everywhere** — the "could not evaluate" case §4.4 exists to keep the section
 * from rendering as "all clear".
 */
export const PREFLIGHT_WARN_CI = {
  service: "web-app",
  target_ref: "main",
  computed_at: "2026-09-10T09:30:00.000Z",
  verdict: "warn",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: null },
    failing_ci_runs: {
      count: 1,
      findings: [
        {
          id: "ci-1",
          title: "build",
          conclusion: "failure",
          modified_at_ms: 1_700_000_000_000,
          branch: "main",
          head_sha: "deadbeef",
          url: "https://github.com/acme/web/actions/runs/1",
        },
      ],
      gap: null,
    },
    merge_conflicts: { count: 0, findings: [], gap: null },
  },
} as const;

/**
 * A clean verdict carrying the advisory `risk` block (C11.1), wire-shaped as
 * `packages/gateway/src/preflight/deploy-risk.ts` builds it: four factors in
 * the gateway's order, one of them NOT evaluated (`known: false`) so the
 * section's "not enough data" wording has something to show, and one
 * evidence string carrying a URL, which must render as text, never a link. `fail_at: null`,
 * so the risk cannot change the verdict and the verdict still reads clear.
 */
export const PREFLIGHT_OK_RISK = {
  ...PREFLIGHT_OK,
  // The id the e2e binds, so the verdict names the service the test asked about.
  service: "web-risk",
  risk: {
    level: "elevated",
    why: "Elevated risk, driven by oncall_coverage: nobody is on call now. Not evaluated: time_of_week.",
    factors: [
      {
        id: "system_state",
        level: "low",
        evidence: "PagerDuty and JSM are fresh; nothing is open",
        known: true,
      },
      {
        id: "change_velocity",
        level: "low",
        evidence: "1 deploy in 24 hours, within the usual pattern",
        known: true,
      },
      {
        id: "oncall_coverage",
        level: "elevated",
        evidence: "nobody is on call now; see https://status.example/oncall",
        known: true,
      },
      { id: "time_of_week", level: "unknown", evidence: "no time zone configured", known: false },
    ],
    advisory: true,
    fail_at: null,
    verdict_escalated: false,
  },
} as const;

/**
 * The escalation case: every check clean, but the owner set `[preflight.risk]
 * fail_at = "high"` and the risk reached it, so the gateway turned `ok` into
 * `warn` (`preflight.ts`). The verdict line must name risk as the reason — the
 * pre-C11.1 client rendered this as "0 things to look at".
 */
export const PREFLIGHT_ESCALATED = {
  ...PREFLIGHT_OK,
  service: "web-escalated",
  verdict: "warn",
  risk: {
    level: "high",
    why: "High risk, driven by change_velocity: 6 deploys in 24 hours against a baseline of 1.0 a day.",
    factors: [
      {
        id: "system_state",
        level: "low",
        evidence: "PagerDuty and JSM are fresh; nothing is open",
        known: true,
      },
      {
        id: "change_velocity",
        level: "high",
        evidence: "6 deploys in 24 hours against a baseline of 1.0 a day",
        known: true,
      },
      { id: "oncall_coverage", level: "low", evidence: "2 people on call now", known: true },
      {
        id: "time_of_week",
        level: "low",
        evidence: "Tuesday 10:00, outside every quiet window",
        known: true,
      },
    ],
    advisory: true,
    fail_at: "high",
    verdict_escalated: true,
  },
} as const;

/**
 * The `unconfiguredEnvelope` shape upstream sends for a service id it has never
 * heard of (`preflight-rpc.ts`): `verdict: "warn"`, `count: 0` on every check,
 * `gap: "unknown_service"` on all three — what `isUnknownService`
 * (src/shared/deploy.ts) detects, and what the bind flow's validate-by-asking
 * (design spec §3.2) refuses to save.
 */
export const PREFLIGHT_UNKNOWN_SERVICE = {
  service: "unknown",
  target_ref: "HEAD",
  computed_at: "2026-09-10T09:30:00.000Z",
  verdict: "warn",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: "unknown_service" },
    failing_ci_runs: { count: 0, findings: [], gap: "unknown_service" },
    merge_conflicts: { count: 0, findings: [], gap: "unknown_service" },
  },
} as const;

/**
 * `GET /v1/metrics/dora` (C10). The DORA page (C10.2) reads it. Units are the
 * ones the gateway really sends; `mttr` carries a gap so the page's "—" and
 * its reason are exercised.
 */
export const DORA_METRICS_FIXTURE = {
  service: "web-app",
  since_ms: 1_700_000_000_000 - ONE_WEEK_MS,
  computed_at: "2026-09-10T09:30:00.000Z",
  metrics: {
    deployment_frequency: { value: 1.4, unit: "deploys_per_day", sample: 42, gap: null },
    lead_time_for_changes: { value: 15_120, unit: "seconds_median", sample: 38, gap: null },
    change_failure_rate: { value: 0.095, unit: "ratio", sample: 42, gap: null },
    mttr: { value: null, unit: "seconds_median", sample: 0, gap: "no_pagerduty_mapping" },
  },
} as const;

const STATS_UNIT: Record<string, string> = {
  "deployment-frequency": "deploys_per_day",
  "lead-time": "seconds_median",
  "change-failure-rate": "ratio",
  mttr: "seconds_median",
  "pr-merges": "merges",
  "incidents-opened": "incidents",
};

/**
 * `GET /v1/metrics/stats` (C10.2): a deterministic series for any metric,
 * echoing the requested service and bucket shape so the client's parser —
 * which rejects a body for any other service or metric — accepts it.
 * `mttr` and `incidents-opened` come back all-`no_pagerduty_mapping`, every
 * fourth `pr-merges` bucket is `low_sample`, matching the headline fixture.
 */
export function statsFixture(
  service: string,
  metric: string,
  windowMs: number,
  bucketMs: number,
): unknown {
  const until = 1_760_000_000_000;
  const n = Math.max(1, Math.floor(windowMs / bucketMs));
  const unit = STATS_UNIT[metric] ?? "count";
  const noMapping = metric === "mttr" || metric === "incidents-opened";
  const points = Array.from({ length: n }, (_, i) => {
    const start = until - (n - i) * bucketMs;
    if (noMapping) {
      return {
        start_ms: start,
        end_ms: start + bucketMs,
        value: null,
        unit,
        sample: 0,
        gap: "no_pagerduty_mapping",
      };
    }
    if (metric === "pr-merges" && i % 4 === 3) {
      return {
        start_ms: start,
        end_ms: start + bucketMs,
        value: null,
        unit,
        sample: 0,
        gap: "low_sample",
      };
    }
    const value =
      unit === "ratio"
        ? 0.05 + (i % 3) * 0.02
        : unit === "seconds_median"
          ? 10_800 + i * 600
          : 1 + (i % 4);
    return { start_ms: start, end_ms: start + bucketMs, value, unit, sample: 5, gap: null };
  });
  return {
    metric,
    service,
    window: { since_ms: until - windowMs, until_ms: until },
    bucket_ms: bucketMs,
    points,
  };
}

export interface Scenario {
  /** Keyed by the exact `url` query param `GET /v1/items/resolve` receives. */
  readonly resolve?: Readonly<Record<string, unknown>>;
  /** Answer for any url absent from `resolve`. Defaults to RESOLVE_FIXTURE. */
  readonly resolveDefault?: unknown;
  /**
   * Keyed by `service:repo:refAndPath`, joined in that order from the three
   * query params `GET /v1/items/resolve-file` receives — the same
   * keyed-by-exact-request shape as `resolve` above, so a scenario can put a
   * miss (either reason) on one coordinate while every other coordinate keeps
   * getting the default hit.
   */
  readonly resolveFile?: Readonly<Record<string, unknown>>;
  /** Answer for any coordinate absent from `resolveFile`. Defaults to RESOLVE_FILE_FIXTURE. */
  readonly resolveFileDefault?: unknown;
  /**
   * Rows `GET /v1/items/resolve-ids` answers with, filtered by the mock to
   * only the ids the request actually asked for — mirroring the real route,
   * where an id absent from the response is an id that was never resolved,
   * not evidence about ids nobody asked about. Defaults to `[]`: an ordinary
   * 200 with nothing resolved, genuinely different from an older gateway
   * (use `scenario.status` with a 404 on `GATEWAY_PATHS.resolveIds` for that
   * — the capability-signal path, pinned at the unit level already).
   */
  readonly resolveIds?: readonly ResolveIdsRowWire[];
  readonly related?: unknown;
  readonly ingest?: unknown;
  readonly itemsFetch?: unknown;
  readonly agentRun?: unknown;
  /** Called with every `POST /v1/agents/{agent}` — the agent name and the body
   *  as it arrived (`undefined` for an empty one): what a lane actually sent,
   *  which no unit test of the client can say. */
  readonly onAgentInvoke?: (agent: string, body: unknown) => void;
  /**
   * `GET /v1/agents` — the roster (`{ agents, version? }`) C6 reads to decide
   * which lanes to offer. UNSET keeps the route answering exactly what it did
   * before this field existed, so the client reads the roster as `unavailable`
   * — what every pre-existing suite was written against. Only a suite that
   * opts in sees a roster at all.
   */
  readonly agentRoster?: unknown;
  readonly egress?: unknown;
  readonly egressHead?: unknown;
  readonly egressVerify?: unknown;
  readonly egressProve?: unknown;
  /**
   * Keyed by the exact `service` query param `GET /v1/preflight/deploy`
   * receives — the same keyed-by-exact-request shape as `resolve` above. A
   * `service=unknown` request is hardcoded to {@link PREFLIGHT_UNKNOWN_SERVICE}
   * regardless of this map, mirroring the real gateway's `unconfiguredEnvelope`
   * for any id it does not know; key a DIFFERENT service to unknown-service
   * behaviour by putting {@link PREFLIGHT_UNKNOWN_SERVICE} in this map instead.
   */
  readonly preflight?: Readonly<Record<string, unknown>>;
  /** Answer for any service absent from `preflight`. Defaults to PREFLIGHT_OK. */
  readonly preflightDefault?: unknown;
  /** `GET /v1/metrics/stats` (C10.2), keyed by metric id. Absent → `statsFixture`. */
  readonly stats?: Readonly<Record<string, unknown>>;
  /** `GET /v1/metrics/dora` (C10). Defaults to DORA_METRICS_FIXTURE. */
  readonly doraMetrics?: unknown;
  /**
   * `POST /v1/prereview` (N8.1) — the status AND the JSON body to answer with.
   * Its own field rather than `status` because the 403 scope gap and the
   * `unresolved` misses are statuses that carry a body, and the generic
   * `status` override answers a null one. UNSET answers a plain 404 with no
   * body, like a gateway older than the route — which the client reads as
   * `unsupported` and the panel renders as nothing — so every existing suite is
   * unaffected.
   */
  readonly prereview?: { readonly status: number; readonly body: unknown };
  /**
   * `GET /v1/incidents` (N8.2) — the status AND the JSON body to answer with,
   * for the same reason as `prereview`: the `incidents` scope gap and the
   * `data` gap of a gateway older than the scope are statuses that carry a
   * body. UNSET answers a plain 404 with no body — an older gateway without the
   * route — so every existing PagerDuty suite sees nothing, not a 405.
   */
  readonly incident?: { readonly status: number; readonly body: unknown };
  /** Path → HTTP status, applied before the body is chosen. */
  readonly status?: Readonly<Record<string, number>>;
  /**
   * Path → milliseconds to hold the response open before it is written.
   * Optional and defaulted OFF (no existing caller, including the screenshot
   * script, is affected by omitting it).
   *
   * Exists because a loopback round trip can settle in well under a
   * millisecond — too fast for an e2e suite to ever observe a genuinely
   * in-flight UI state (a "Saving to Nimbus…" status line, say) without
   * either an arbitrary sleep in the TEST or a real reason the response is
   * slow. This gives the second one: the mock deliberately takes its time on
   * one route, and the suite asserts the in-flight state with an ordinary
   * auto-retrying `expect(locator)` — no sleep in the test itself. Reused by
   * later phases that need a slow (rate-limit pause) or hanging (offline
   * queue) gateway, not just this one.
   */
  readonly delayMs?: Readonly<Record<string, number>>;
  /**
   * Called with every request's pathname, before routing. Exists for the same
   * reason `delayMs` does — some claims this harness needs to make ("no second
   * run started", "the cached brief replayed instead of invoking again") are
   * about a request NOT happening, and the project's own no-arbitrary-sleep
   * rule (a claim about the future is proven by waiting, which this repo
   * treats as undeterminable, not as "wait long enough") rules out proving a
   * negative by timing a response instead. A plain counter the calling TEST
   * owns is a value to assert on, same as a locator — never a mutable control
   * endpoint the server exposes to itself, which is what would make one test's
   * meaning depend on another's.
   *
   * `search` (the raw query string, `?` included, or `""`) is for the claims
   * about WHAT was asked rather than whether — the deploy verdict's
   * `target_ref`, say. A pathname-only caller simply ignores it.
   */
  readonly onRequest?: (pathname: string, search: string) => void;
  /** Called with every `POST /v1/briefs/{id}/sources` body — the assertion no
   *  unit test can make: what a feed actually put on the wire. */
  readonly onBriefSource?: (source: FedBriefSource) => void;
  /** Called with every `POST /v1/briefs` (create) body — the assertion no unit
   *  test can make: whether `useIndex` actually left the browser, rather than
   *  the client's own idea of what it sent. */
  readonly onBriefCreate?: (body: FedBriefCreate) => void;
  /** How many polls of each brief run answer `running` before it reports
   *  `done`. Absent (0): done on the first poll, as before. */
  readonly briefRunningPolls?: number;
  /** Called with every `POST /v1/clips` body — the assertion no unit test and
   *  no preview check can make: whether `canonicalUrl` actually left the
   *  browser. A regression could hide the preview's Canonical URL row while
   *  still putting the refused address on the wire, where it decides identity. */
  readonly onClipIngest?: (body: FedClip) => void;
}

/** One `POST /v1/clips` body received, as it arrived. Only the field whose
 *  presence is the whole point is named; the rest of the clip is not this
 *  fixture's business. */
export interface FedClip {
  readonly url?: unknown;
  readonly canonicalUrl?: unknown;
  readonly source?: unknown;
  readonly mode?: unknown;
  readonly body?: unknown;
  readonly shape?: unknown;
}

/** One create body `POST /v1/briefs` received — the wire shape, unknown
 *  `sources` entries included, since this fixture cares only about `useIndex`
 *  actually arriving, not about re-validating the source declarations. */
export interface FedBriefCreate {
  readonly brief?: unknown;
  readonly sources?: unknown;
  readonly useIndex?: unknown;
}

/** A `pr_prereview` brief as `POST /v1/prereview` answers it (N8.1). */
export const PREREVIEW_BRIEF = {
  kind: "pr_prereview",
  agentVersion: 1,
  generatedAt: 1_760_000_000_000,
  latencyMs: 42,
  gaps: [
    {
      category: "missing_connector",
      detail: "No review history is indexed for this repository.",
      remediation: "Connect GitHub reviews.",
    },
  ],
  target: {
    itemId: "item-pr-1",
    service: "github",
    repo: "acme/widgets",
    number: 42,
    title: "Add widget cache",
    url: "https://github.com/acme/widgets/pull/42",
    state: "open",
    files: ["src/cache.ts", "src/index.ts"],
    filesCovered: true,
    filesTruncated: false,
    apiFileCount: 2,
  },
  coChanges: [
    {
      area: ".",
      companion: "docs",
      companionKind: "directory",
      count: 4,
      cohort: 6,
      examples: [
        {
          itemId: "item-pr-9",
          title: "Rework docs",
          url: "https://github.com/acme/widgets/pull/9",
          mergedAtMs: 1_750_000_000_000,
        },
      ],
    },
  ],
  reviewNotes: [
    {
      pr: {
        itemId: "item-pr-7",
        title: "Add widget loader",
        url: "https://github.com/acme/widgets/pull/7",
        mergedAtMs: 1_740_000_000_000,
      },
      state: "CHANGES_REQUESTED",
      reviewedAtMs: 1_739_000_000_000,
      body: "Please rename this helper.",
    },
    {
      pr: {
        itemId: "item-pr-8",
        title: "Add widget tests",
        url: null,
        mergedAtMs: null,
      },
      state: "COMMENTED",
      reviewedAtMs: 1_741_000_000_000,
      body: "Could use a test for the empty case.",
    },
  ],
  reviewTerms: [
    { term: "naming", reviews: 3 },
    { term: "tests", reviews: 2 },
  ],
  size: { total: 120, cohortMedian: 80, percentile: 70, comparable: 30 },
  counts: {
    historyUsed: 6,
    historyNoCoverage: 0,
    historyTruncated: 0,
    areasTotal: 1,
    areasCut: 0,
    areasThinHistory: 0,
    findingsCut: 0,
    reviewsMatched: 5,
  },
} as const;

/**
 * A `GET /v1/incidents?url=…` 200 envelope (N8.2): the row's own `id`,
 * `version`, `status`, `assembledAtMs`, the full `IncidentRecordV1` and its
 * markdown. The record carries the lanes the panel never renders (`chat`,
 * `data`, `onCall`, `history`, `counts`, `binding.via`) so a test can pin that
 * the parsed view drops them.
 */
export const INCIDENT_RESPONSE = {
  id: "rec-1",
  version: 3,
  status: "open",
  assembledAtMs: 1_760_000_600_000,
  record: {
    schema: 1,
    engine: 2,
    trigger: {
      itemId: "item-pd-1",
      service: "pagerduty",
      type: "incident",
      providerId: "Q1ABC",
      title: "checkout latency above SLO",
      url: "https://acme.pagerduty.com/incidents/Q1ABC",
      status: "open",
      statusRaw: "triggered",
      severity: "P1",
      severityRaw: "P1",
      opened: { ms: 1_760_000_000_000, basis: "provider" },
      closed: { ms: null, basis: "none" },
      firstObservedMs: 1_760_000_060_000,
      assigneeCount: 1,
      slaStatus: null,
    },
    binding: {
      bound: true,
      service: "checkout",
      via: "pagerduty_service",
      unboundReason: null,
    },
    change: {
      skipped: null,
      deployment: {
        id: "item-deploy-1",
        title: "Deploy checkout 1.4.2",
        url: "https://github.com/acme/checkout/deployments/1",
        provider: "github",
        environment: "production",
        sha: "a1b2c3d",
        ref: "main",
        startedAtMs: 1_759_999_000_000,
        finishedAtMs: 1_759_999_100_000,
        conclusion: "success",
        minutesBeforeOpen: 15,
        rule: "last_deployment_before_open",
      },
      graphCorrelated: true,
      pr: {
        id: "item-pr-12",
        title: "Cache cart totals",
        url: "https://github.com/acme/checkout/pull/12",
        service: "github",
        mergedAtMs: 1_759_998_000_000,
        additions: 120,
        deletions: 30,
        changedFiles: 4,
        rule: "graph:deployed+merged_as",
      },
      ci: {
        id: "item-ci-7",
        title: "build #7",
        url: null,
        service: "github",
        conclusion: "success",
        atMs: 1_759_998_500_000,
        rule: "graph:built_by",
      },
    },
    chat: {
      skipped: null,
      fromMs: 1_759_913_600_000,
      terms: ["checkout"],
      termsSource: "derived",
      total: 1,
      messages: [
        {
          id: "item-chat-1",
          service: "slack",
          title: "checkout is slow again",
          url: null,
          atMs: 1_760_000_100_000,
          rule: "chat_phrase:checkout",
        },
      ],
    },
    prior: {
      skipped: null,
      total: 3,
      incidents: [
        {
          id: "item-pd-0",
          service: "pagerduty",
          type: "incident",
          title: "checkout 5xx spike",
          url: "https://acme.pagerduty.com/incidents/Q0XYZ",
          openedAtMs: 1_750_000_000_000,
          status: "closed",
          closedAtMs: 1_750_003_600_000,
          closedBasis: "observed",
          actions: 2,
          rule: "same_service_prior",
        },
        {
          id: "item-pd-00",
          service: "pagerduty",
          type: "incident",
          title: "checkout timeouts",
          url: null,
          openedAtMs: null,
          status: "unknown",
          closedAtMs: null,
          closedBasis: "none",
          actions: 0,
          rule: "same_service_prior",
        },
      ],
    },
    concurrent: {
      skipped: null,
      total: 1,
      records: [
        {
          recordId: "rec-2",
          triggerItemId: "item-sentry-1",
          source: "sentry",
          severity: null,
          service: "checkout",
          openedAtMs: 1_760_000_300_000,
          rule: "concurrent_30m",
        },
      ],
    },
    data: null,
    onCall: {
      status: "ok",
      resolvedVia: "service_id",
      youAreOnCall: false,
      current: [
        {
          userName: "Dana",
          scheduleName: "Checkout primary",
          level: 1,
          startMs: 1_759_900_000_000,
          endMs: 1_760_500_000_000,
          isMe: false,
        },
      ],
      next: [],
      rule: "on_call_now",
    },
    history: {
      startsMs: 1_740_000_000_000,
      total: 1,
      truncated: 0,
      rows: [
        {
          key: "status",
          from: null,
          to: "triggered",
          observedAtMs: 1_760_000_060_000,
          sourceAtMs: 1_760_000_000_000,
        },
      ],
    },
    gaps: [
      {
        category: "missing_connector",
        detail: "No chat source is connected.",
        remediation: "Connect Slack.",
      },
    ],
    counts: {
      chat: 1,
      prior: 3,
      concurrent: 1,
      history: 1,
      dataLineage: 0,
      dataOrchestration: 0,
      dataPrs: 0,
    },
    version: 3,
    assembledAtMs: 1_760_000_600_000,
    freshness: {
      rows: [
        { service: "pagerduty", connected: true, lastSyncMs: 1_760_000_500_000 },
        { service: "github", connected: true, lastSyncMs: null },
        { service: "slack", connected: false, lastSyncMs: null },
      ],
      chatToMs: 1_760_000_600_000,
      onCallStale: false,
    },
  },
  markdown: "# Incident: checkout latency above SLO\n",
} as const;
