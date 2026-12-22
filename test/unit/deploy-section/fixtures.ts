// The page context and preflight answer the deploy section is mounted with.

export const okEnvelope = {
  service: "web",
  target_ref: "main",
  computed_at: "2026-09-10T00:00:00.000Z",
  verdict: "ok",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: null },
    failing_ci_runs: { count: 0, findings: [], gap: null },
    merge_conflicts: { count: 0, findings: [], gap: null },
  },
};

export const ctx = {
  product: "github",
  origin: "https://github.com",
  scope: "acme/web",
  targetRef: "feat/x",
} as const;
export const flush = () => new Promise((r) => setTimeout(r, 0));
