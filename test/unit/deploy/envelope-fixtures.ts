// Builders for a preflight envelope as the gateway sends it.

export const check = (over: Record<string, unknown> = {}) => ({
  count: 0,
  findings: [],
  gap: null,
  ...over,
});

export const envelope = (over: Record<string, unknown> = {}) => ({
  service: "web",
  target_ref: "main",
  computed_at: "2026-09-10T00:00:00.000Z",
  verdict: "ok",
  checks: {
    active_p1_incidents: check(),
    failing_ci_runs: check(),
    merge_conflicts: check(),
  },
  ...over,
});
