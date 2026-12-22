// One valid findings object per lane, shared by the guard suites.

export const validWhy = {
  kind: "why",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { ref: "r", line: null },
  subject: null,
  findings: [
    {
      lane: "ticket",
      title: "T",
      detail: "D",
      url: "https://x.test/1",
      occurredAt: 5,
      entityId: null,
    },
  ],
};

export const validSource = {
  itemId: "github:acme/web#1",
  title: "Auth rewrite",
  url: "https://example.test/pr/1",
  service: "github",
  modifiedAt: 1_700_000_000_000,
};

export const validGlossary = {
  kind: "glossary",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { term: "peek", limit: 5 },
  mode: "term",
  matchedVia: "exact",
  suggestions: [],
  stats: { total: 1, pending: 0, vetoed: 0, manual: 0, lastPassAt: null, truncatedSources: 0 },
  entries: [
    {
      term: "peek",
      definition: "A read that does not consume.",
      definitionSource: "snippet",
      docFreq: 6,
      score: 0.82,
      serviceSpread: 2,
      firstSeenAt: 1_600_000_000_000,
      lastSeenAt: 1_700_000_000_000,
      topSources: [validSource],
      synonyms: ["peeking"],
      nearMisses: ["peak"],
    },
  ],
};

export const validEvidence = {
  kind: "pr",
  entityId: "e1",
  itemId: "github:acme/web#7",
  label: "Adopt SQLite WAL",
  url: "https://example.test/pr/7",
  occurredAt: 1_700_000_000_000,
};

export const validDecisions = {
  kind: "decisions",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { sinceMs: 1, service: "github", minConfidence: 0.5, explain: false },
  stats: { total: 1, pending: 0, extracted: 1, vetoed: 0, lastPassAt: null, truncatedSources: 2 },
  entries: [
    {
      id: "d1",
      statement: "Use WAL mode for the index database.",
      rationale: "Concurrent readers during a sync pass.",
      alternatives: ["Rollback journal"],
      confidence: 0.9,
      decidedAt: 1_700_000_000_000,
      hasAdr: true,
      extractionSource: "snippet",
      evidence: [validEvidence],
      explain: [],
      matchedVia: "repo",
    },
  ],
};

export const validEvidenceItem = {
  itemId: "github:acme/web#7",
  type: "pr_authored",
  serviceId: "github",
  title: "Adopt SQLite WAL",
  modifiedAt: 1_700_000_000_000,
  weight: 0.6,
};

export const validExpert = {
  kind: "expert",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { topicOrFile: "src/index.ts", itemUrl: null },
  ranked: [
    {
      personId: "person:1",
      displayName: "Ada Lovelace",
      evidence: [validEvidenceItem],
      score: 0.91,
      confidence: "high",
    },
  ],
};

export const validImpactFinding = {
  // `affectedItemId` is a `graph_entity.id`, not an item id - see findings.ts.
  // It is still accepted here (the field exists on the wire), just never
  // projected or rendered.
  category: "service",
  affectedItemId: "entity:456",
  affectedTitle: "billing-service",
  serviceId: "billing",
  hops: 1,
  pathSummary: "billing-service depends directly on payments-api",
};

export const validImpact = {
  kind: "impact",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { fileOrPrUrl: "https://github.com/acme/web/pull/42" },
  startEntityId: "entity:123",
  affected: [validImpactFinding],
};

export const validCatchupItem = {
  itemId: "github:acme/web#9",
  title: "Cut the release branch",
  modifiedAt: 1_700_000_000_000,
  relevanceScore: 0.7,
  relevanceReasons: ["you own billing-service"],
};

export const validCatchupSection = {
  serviceId: "billing-service",
  totalItemsInWindow: 1,
  items: [validCatchupItem],
};

export const validCatchup = {
  kind: "catchup",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { sinceMs: 1_600_000_000_000 },
  selfPersonId: "person:1",
  involvement: {
    ownedServices: ["billing-service"],
    activeRepos: ["acme/web"],
    incidentServices: [],
    collaboratorPersonIds: ["person:2"],
  },
  sections: [validCatchupSection],
};

export const validOwnershipOwner = {
  externalId: "person:1",
  label: "Ada Lovelace",
  share: 0.6,
  resolved: true,
};

export const validOwnershipTarget = {
  kind: "source_file",
  displayPath: "src/index.ts",
  owners: [validOwnershipOwner],
  ownerCount: 3,
  ownersAboveFloor: 1,
  truncated: false,
};

export const validOwnershipCoverage = {
  lastPassAt: 1_700_000_000_000,
  lastDurationMs: 4200,
  rootsTotal: 3,
  rootsCovered: 3,
  rootsWithRemote: 2,
  filesCovered: 120,
  filesExcluded: 4,
  servicesBound: 2,
  ownersEmitted: 9,
  entitiesReaped: 1,
};

export const validOwnership = {
  kind: "ownership",
  agentVersion: 1,
  generatedAt: 1,
  latencyMs: 1,
  gaps: [],
  query: { path: "src/index.ts", service: null, itemUrl: null },
  target: validOwnershipTarget,
  parentDirectory: null,
  service: null,
  coverage: validOwnershipCoverage,
};
