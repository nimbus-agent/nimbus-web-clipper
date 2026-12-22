// The canned pre-review brief.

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
