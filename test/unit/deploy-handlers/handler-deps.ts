// Gateway envelopes and fake dependencies for the deploy handlers.

import { vi } from "vitest";
import type { DeployDeps } from "../../../src/background/deploy-handlers.ts";
import type { ServiceBinding } from "../../../src/shared/services.ts";

export const envelope = (over: Record<string, unknown> = {}) => ({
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
});

export const jsonRes = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const CONN = { origin: "http://127.0.0.1:7474", token: "tok", label: "laptop", pairedAt: 1 };

export const deps = (over: Partial<DeployDeps> = {}): DeployDeps => ({
  getConnection: async () => CONN,
  getBindings: async () => [] as ServiceBinding[],
  putBinding: vi.fn(async () => undefined),
  dropBinding: vi.fn(async () => undefined),
  resolveService: async () => ({ ok: false, reason: "unsupported" }),
  doFetch: (async () => jsonRes(envelope())) as unknown as typeof fetch,
  ...over,
});

export const ORIGIN = "https://github.com";
