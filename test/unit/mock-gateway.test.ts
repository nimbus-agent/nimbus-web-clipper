import { describe, expect, it, test } from "vitest";
import {
  CLIP_INGEST,
  DORA_METRICS_FIXTURE,
  PAIR_CONFIRM,
  PREFLIGHT_OK,
  PREFLIGHT_UNKNOWN_SERVICE,
  PREFLIGHT_WARN_CI,
  RELATED,
  RESOLVE_FILE_FIXTURE,
  RESOLVE_FIXTURE,
  type Scenario,
} from "../../scripts/screenshots/gateway-fixtures.ts";
import { handleRequest, newBriefRuns } from "../../scripts/screenshots/mock-gateway.ts";

describe("mock gateway fixtures — locked contract shape", () => {
  test("pair/confirm returns a non-empty token and label", () => {
    expect(typeof PAIR_CONFIRM.token).toBe("string");
    expect(PAIR_CONFIRM.token.length).toBeGreaterThan(0);
    expect(typeof PAIR_CONFIRM.label).toBe("string");
    expect(PAIR_CONFIRM.label.length).toBeGreaterThan(0);
  });

  test("clip ingest returns an id and a created|updated status", () => {
    expect(typeof CLIP_INGEST.id).toBe("string");
    expect(["created", "updated"]).toContain(CLIP_INGEST.status);
  });

  test("related returns RelatedHit items including a url:null hit", () => {
    expect(RELATED.items.length).toBeGreaterThan(0);
    for (const hit of RELATED.items) {
      expect(typeof hit.id).toBe("string");
      expect(typeof hit.title).toBe("string");
      expect(typeof hit.service).toBe("string");
      expect(typeof hit.snippet).toBe("string");
      expect(hit.url === null || typeof hit.url === "string").toBe(true);
    }
    expect(RELATED.items.some((h) => h.url === null)).toBe(true);
  });

  it("serves GET /v1/items/resolve with a found outcome", async () => {
    const res = await handleRequest(
      new Request(
        "http://127.0.0.1:8765/v1/items/resolve?url=https%3A%2F%2Fgithub.com%2Fa%2Fb%2Fpull%2F1",
        {
          method: "GET",
          headers: { authorization: "Bearer test-token" },
        },
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["found"]).toBe(true);
    expect(body["matchKind"]).toBe("exact");
    expect((body["item"] as Record<string, unknown>)["modified_at"]).toEqual(expect.any(Number));
  });

  it("serves GET /v1/items/resolve-file with the default hit fixture", async () => {
    const res = await handleRequest(
      new Request(
        "http://127.0.0.1:8765/v1/items/resolve-file?service=github&repo=acme%2Fweb&refAndPath=main%2Fsrc%2Fa.ts",
        { method: "GET", headers: { authorization: "Bearer test-token" } },
      ),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(RESOLVE_FILE_FIXTURE);
  });

  it("serves POST /v1/items/fetch with an indexed outcome", async () => {
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/items/fetch", {
        method: "POST",
        headers: { authorization: "Bearer test-token", "content-type": "application/json" },
        body: JSON.stringify({ url: "https://github.com/acme/web/pull/482" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "indexed", itemId: expect.any(String) });
  });

  it("serves POST /v1/agents/impact with a run id, and the run as done", async () => {
    const invoke = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/agents/impact", {
        method: "POST",
        headers: { authorization: "Bearer test-token", "content-type": "application/json" },
        body: JSON.stringify({ fileOrPrUrl: "https://github.com/acme/web/pull/482" }),
      }),
    );
    expect(invoke.status).toBe(202);
    const { runId } = (await invoke.json()) as { runId: string };

    const poll = await handleRequest(
      new Request(`http://127.0.0.1:8765/v1/agents/runs/${runId}`, {
        headers: { authorization: "Bearer test-token" },
      }),
    );
    expect(poll.status).toBe(200);
    expect(await poll.json()).toMatchObject({ status: "done" });
  });

  it("serves GET /v1/agents only when a scenario sets agentRoster", async () => {
    const roster = { agents: ["oncall", "why"], version: "7.9.0" };
    const set = await handleRequest(new Request("http://127.0.0.1:8765/v1/agents"), {
      agentRoster: roster,
    });
    expect(set.status).toBe(200);
    expect(await set.json()).toEqual(roster);

    // Unset: no roster — the client reads any non-200 as `unavailable`, which
    // is what every suite written before this route existed relies on.
    const unset = await handleRequest(new Request("http://127.0.0.1:8765/v1/agents"));
    expect(unset.status).not.toBe(200);
  });

  it("serves POST /v1/prereview with the scenario's status and body, and a bare 404 when unset", async () => {
    const post = (scenario?: Scenario) =>
      handleRequest(
        new Request("http://127.0.0.1:8765/v1/prereview", {
          method: "POST",
          headers: { authorization: "Bearer test-token", "content-type": "application/json" },
          body: JSON.stringify({ url: "https://github.com/acme/web/pull/482" }),
        }),
        scenario,
      );

    const gap = { required: "prereview", granted: ["clip", "briefs"] };
    const refused = await post({ prereview: { status: 403, body: gap } });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual(gap);

    // Unset: a plain 404 with no `unresolved` body — an older gateway, which
    // the client reads as `unsupported` and the section renders as nothing.
    const unset = await post();
    expect(unset.status).toBe(404);
    expect(await unset.text()).toBe("");
  });
});

describe("deploy readiness routes (C10)", () => {
  it("serves GET /v1/preflight/deploy with the default clean verdict", async () => {
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/preflight/deploy?service=web-app&target_ref=main"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(PREFLIGHT_OK);
  });

  it("keys the answer off the exact service param, same as resolve", async () => {
    const scenario: Scenario = { preflight: { "web-ci": PREFLIGHT_WARN_CI } };
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/preflight/deploy?service=web-ci&target_ref=main"),
      scenario,
    );
    expect(await res.json()).toEqual(PREFLIGHT_WARN_CI);

    // A service absent from the scenario's map falls back to the default —
    // same fallback shape resolve/resolveDefault and resolveFile/resolveFileDefault use.
    const other = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/preflight/deploy?service=other&target_ref=main"),
      scenario,
    );
    expect(await other.json()).toEqual(PREFLIGHT_OK);
  });

  it("service=unknown always answers the all-unknown_service envelope, regardless of scenario", async () => {
    const scenario: Scenario = { preflight: { unknown: PREFLIGHT_OK } };
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/preflight/deploy?service=unknown&target_ref=HEAD"),
      scenario,
    );
    expect(await res.json()).toEqual(PREFLIGHT_UNKNOWN_SERVICE);
  });

  it("serves GET /v1/metrics/dora with a plain envelope", async () => {
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/metrics/dora?service=web-app"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(DORA_METRICS_FIXTURE);
  });

  // The deploy verdict's page branch comes from resolve's `item.branch`
  // (gateway v10.13.0+). `deploy-bind` and `deploy-risk` depend on it reaching
  // `main` from the default resolve answer, with no scenario of their own.
  it("carries the page's branch on the default resolve answer", () => {
    expect(RESOLVE_FIXTURE.item.branch).toBe("main");
  });

  // The tokenless `GET /v1/items/{id}` branch read is gone from the client, so
  // the mock no longer pretends the gateway answers it without a token.
  it("does not serve GET /v1/items/{id}", async () => {
    const res = await handleRequest(new Request("http://127.0.0.1:8765/v1/items/x"));
    expect(res.status).not.toBe(200);
  });
});

test("GET /v1/metrics/stats answers a series the client parser accepts", async () => {
  const { parseStatsSeries, RANGES } = await import("../../src/shared/dora.ts");
  const r = RANGES["13w"];
  const res = await handleRequest(
    new Request(
      `http://127.0.0.1/v1/metrics/stats?service=web&metric=pr-merges&window_ms=${r.windowMs}&bucket_ms=${r.bucketMs}`,
    ),
    {},
    newBriefRuns(),
  );
  const parsed = parseStatsSeries(await res.json(), "web", "pr-merges");
  expect(parsed?.points).toHaveLength(13);
  expect(parsed?.points.some((p) => p.gap === "low_sample")).toBe(true);
});

test("GET /v1/metrics/stats answers mttr as an all-gap series, matching the headline fixture", async () => {
  const { parseStatsSeries, RANGES } = await import("../../src/shared/dora.ts");
  const r = RANGES["13w"];
  const res = await handleRequest(
    new Request(
      `http://127.0.0.1/v1/metrics/stats?service=web&metric=mttr&window_ms=${r.windowMs}&bucket_ms=${r.bucketMs}`,
    ),
    {},
    newBriefRuns(),
  );
  const parsed = parseStatsSeries(await res.json(), "web", "mttr");
  expect(parsed?.points).toHaveLength(13);
  expect(parsed?.points.every((p) => p.value === null && p.gap === "no_pagerduty_mapping")).toBe(
    true,
  );
});

test("GET /v1/metrics/dora echoes the requested service", async () => {
  const res = await handleRequest(
    new Request("http://127.0.0.1/v1/metrics/dora?service=api&since=91d"),
    {},
    newBriefRuns(),
  );
  expect(((await res.json()) as { service: string }).service).toBe("api");
});
