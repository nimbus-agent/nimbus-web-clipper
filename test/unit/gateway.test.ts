import { describe, expect, it, test } from "vitest";
import { endpointUrl, GATEWAY_PATHS, isLoopbackOrigin } from "../../src/shared/gateway.ts";

describe("GATEWAY_PATHS", () => {
  it("is the twenty-three contracted gateway paths", () => {
    expect(GATEWAY_PATHS).toEqual({
      ingest: "/v1/clips",
      pairConfirm: "/v1/clips/pair/confirm",
      related: "/v1/clips/related",
      resolve: "/v1/items/resolve",
      resolveFile: "/v1/items/resolve-file",
      resolveIds: "/v1/items/resolve-ids",
      itemsFetch: "/v1/items/fetch",
      health: "/v1/health",
      agents: "/v1/agents",
      agentRuns: "/v1/agents/runs",
      briefs: "/v1/briefs",
      egress: "/v1/egress",
      egressHead: "/v1/egress/head",
      egressVerify: "/v1/egress/verify",
      egressProve: "/v1/egress/prove",
      connectors: "/v1/connectors",
      preflightDeploy: "/v1/preflight/deploy",
      metricsDora: "/v1/metrics/dora",
      metricsStats: "/v1/metrics/stats",
      servicesResolve: "/v1/services/resolve",
      prereview: "/v1/prereview",
      incidents: "/v1/incidents",
      clipsPdf: "/v1/clips/pdf",
    });
  });

  it("builds the four brief sub-paths from the one base", () => {
    // `briefs` is a BASE like `agents`: create posts to it directly, and the
    // other four routes append the run id plus an action. Asserted here so the
    // single-home rule holds — a second path map is what the resolve slice's
    // Task 1 existed to delete.
    const base = endpointUrl("http://127.0.0.1:8765/", "briefs");
    expect(base).toBe("http://127.0.0.1:8765/v1/briefs");
    expect(`${base}/b1/sources`).toBe("http://127.0.0.1:8765/v1/briefs/b1/sources");
    expect(`${base}/b1/run`).toBe("http://127.0.0.1:8765/v1/briefs/b1/run");
    expect(`${base}/b1/save`).toBe("http://127.0.0.1:8765/v1/briefs/b1/save");
  });

  test("builds a resolve URL under a trailing-slash origin", () => {
    expect(endpointUrl("http://127.0.0.1:8765/", "resolve")).toBe(
      "http://127.0.0.1:8765/v1/items/resolve",
    );
  });

  it("builds an agent invoke URL from the base plus the agent name", () => {
    expect(`${endpointUrl("http://127.0.0.1:8765/", "agents")}/impact`).toBe(
      "http://127.0.0.1:8765/v1/agents/impact",
    );
  });

  it("builds a run-poll URL from the base plus the run id", () => {
    expect(`${endpointUrl("http://127.0.0.1:8765", "agentRuns")}/abc123`).toBe(
      "http://127.0.0.1:8765/v1/agents/runs/abc123",
    );
  });
});

describe("isLoopbackOrigin", () => {
  test("accepts http loopback hosts", () => {
    for (const o of [
      "http://127.0.0.1:8765",
      "http://127.0.0.5",
      "http://localhost:3000",
      "http://[::1]:8765",
    ]) {
      expect(isLoopbackOrigin(o)).toBe(true);
    }
  });
  test("rejects non-loopback, https, lookalikes, and garbage", () => {
    for (const o of [
      "http://example.com",
      "https://127.0.0.1:8765", // https excluded (gateway is http-only)
      "http://127.0.0.1.attacker.com", // distinct host, not loopback
      "http://localhost.attacker.com",
      "http://10.0.0.1",
      "not a url",
    ]) {
      expect(isLoopbackOrigin(o)).toBe(false);
    }
  });
});

describe("health endpoint", () => {
  test("health is a contracted path", () => {
    expect(endpointUrl("http://127.0.0.1:7474", "health")).toBe("http://127.0.0.1:7474/v1/health");
  });
});

test("servicesResolve is a contracted path and joins onto an origin", () => {
  expect(GATEWAY_PATHS.servicesResolve).toBe("/v1/services/resolve");
  expect(endpointUrl("http://127.0.0.1:8787", "servicesResolve")).toBe(
    "http://127.0.0.1:8787/v1/services/resolve",
  );
});
