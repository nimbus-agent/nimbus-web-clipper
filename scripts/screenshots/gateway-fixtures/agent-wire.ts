// The wire shapes of an agent run: the envelope and each agent's findings.

/** `POST /v1/agents/{agent}` — invoke response: a run id to poll. */
export interface AgentInvokeResponse {
  readonly runId: string;
}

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
 *  inside it (see `terminalLaneState`, service-worker/agent-polls.ts). */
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
