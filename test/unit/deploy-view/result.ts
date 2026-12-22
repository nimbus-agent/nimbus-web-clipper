// The preflight result the deploy view tests render.

import type { DeployPreflightResult } from "../../../src/shared/deploy.ts";

export const result = (over: Partial<DeployPreflightResult> = {}): DeployPreflightResult =>
  ({
    service: "web",
    target_ref: "main",
    computed_at: "2026-09-10T00:00:00.000Z",
    verdict: "ok",
    checks: {
      active_p1_incidents: { count: 0, findings: [], gap: null },
      failing_ci_runs: { count: 0, findings: [], gap: null },
      merge_conflicts: { count: 0, findings: [], gap: null },
    },
    ...over,
  }) as DeployPreflightResult;
