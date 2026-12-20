import { existsSync } from "node:fs";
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
  RESOLVE_FILE_MISS_NOT_INDEXED,
  RESOLVE_FILE_MISS_UNTRACKED,
  RESOLVE_FIXTURE,
  type Scenario,
} from "../../scripts/screenshots/gateway-fixtures.ts";
import {
  type BriefRuns,
  HARD_PAGE_PARTS,
  HARD_PAGES,
  handleRequest,
  newBriefRuns,
} from "../../scripts/screenshots/mock-gateway.ts";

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

describe("GET /v1/incidents", () => {
  const get = (scenario?: Scenario) =>
    handleRequest(
      new Request(
        "http://127.0.0.1:8765/v1/incidents?url=https%3A%2F%2Fx.pagerduty.com%2Fincidents%2FQ1",
        {
          method: "GET",
          headers: { authorization: "Bearer test-token" },
        },
      ),
      scenario,
    );

  it("serves the scenario's status and body, and a bare 404 (not a 405) when unset", async () => {
    const gap = { required: "incidents", granted: ["clip", "briefs"] };
    const refused = await get({ incident: { status: 403, body: gap } });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual(gap);

    const unset = await get();
    expect(unset.status).toBe(404);
    expect(await unset.text()).toBe("");
  });
});

describe("GET /hard/<slug> — the hard-pages corpus", () => {
  const get = (path: string) =>
    handleRequest(new Request(`http://127.0.0.1:8765${path}`, { method: "GET" }));

  it("serves a corpus fixture as HTML", async () => {
    const res = await get("/hard/app-shell");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain('<meta name="nimbus-expect" content="main" />');
  });

  it("404s a slug outside the fixed list", async () => {
    expect((await get("/hard/not-a-fixture")).status).toBe(404);
  });

  it("404s a path that tries to leave the fixture directory", async () => {
    // Encoded, `../` reaches the route and fails the slug pattern.
    expect((await get("/hard/..%2F..%2Fpackage.json")).status).toBe(404);
    expect((await get("/hard/..%2fapp-shell")).status).toBe(404);
    // A platform-behaviour pin, not a route test: bare, `new URL` resolves `../`
    // before any routing, so such a request never names /hard/ at all.
    expect(new URL("http://127.0.0.1:8765/hard/../../package.json").pathname).toBe("/package.json");
  });

  it("serves every frame part, which the suite does not run", async () => {
    for (const slug of HARD_PAGE_PARTS) {
      expect((await get(`/hard/${slug}`)).status).toBe(200);
      expect(HARD_PAGES).not.toContain(slug);
    }
  });

  it("has a fixture file for every slug of both lists", () => {
    for (const slug of [...HARD_PAGES, ...HARD_PAGE_PARTS]) {
      const file = new URL(`../e2e/fixtures/hard-pages/${slug}.html`, import.meta.url);
      expect(existsSync(file), slug).toBe(true);
    }
  });
});

describe("the four egress-ledger reads", () => {
  const get = (path: string, scenario?: Parameters<typeof handleRequest>[1]) =>
    handleRequest(
      new Request(`http://127.0.0.1:8765${path}`, {
        method: "GET",
        headers: { authorization: "Bearer test-token" },
      }),
      scenario,
    );

  it("serves a window newest-first, with totals counted over the whole window", async () => {
    const res = await get("/v1/egress");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: { id: number }[]; rowsTotal: number };
    expect(body.rows.map((r) => r.id)).toEqual([5, 4, 3, 2, 1]);
    // Not derived from `rows` — the whole reason the route returns it.
    expect(body.rowsTotal).toBe(5);
  });

  it("covers every row shape the page has to tell apart", async () => {
    const body = (await (await get("/v1/egress")).json()) as {
      rows: { sourceType: string; sourceId: string | null; method: string }[];
    };
    const shapes = body.rows.map((r) => `${r.sourceType}:${r.method}:${r.sourceId ?? "null"}`);
    // The outcome marker leads, because it carries a HIGHER id than the fetch it
    // describes and the read is newest-first — the ordering the page must cope with.
    expect(shapes).toEqual([
      `outcome:items.fetch.outcome:${"c3".repeat(32)}`,
      "sync:sync.run:null",
      "sync:items.fetch:null",
      "http:agents.impact:nimbus-editor",
      "http:agents.why:Mock Device",
    ]);
  });

  it("serves head, verify and prove in the gateway's own vocabulary", async () => {
    const head = (await (await get("/v1/egress/head")).json()) as Record<string, unknown>;
    expect(head["count"]).toBe(5);

    // `ok` / `verifiedRows`, not a client-side re-spelling of them.
    const verify = (await (await get("/v1/egress/verify")).json()) as Record<string, unknown>;
    expect(verify["ok"]).toBe(true);
    expect(verify["verifiedRows"]).toBe(5);

    const prove = (await (await get("/v1/egress/prove")).json()) as Record<string, unknown>;
    expect(prove["digest"]).toEqual(expect.any(String));
    expect(prove["sigB64"]).toEqual(expect.any(String));
    expect(prove["pubkeyB64"]).toEqual(expect.any(String));
  });

  it("honours the before cursor and the limit", async () => {
    // A mock that ignored the cursor would answer every page with the same rows,
    // so a paging test could pass against a client that never sent one.
    const page = (await (await get("/v1/egress?before=3")).json()) as { rows: { id: number }[] };
    expect(page.rows.map((r) => r.id)).toEqual([2, 1]);

    const limited = (await (await get("/v1/egress?limit=2")).json()) as {
      rows: { id: number }[];
      rowsTotal: number;
      rowsTruncated: boolean;
    };
    expect(limited.rows.map((r) => r.id)).toEqual([5, 4]);
    expect(limited.rowsTotal).toBe(5);
    expect(limited.rowsTruncated).toBe(true);
  });

  it("honours a status override, so a suite can force 403 and 404", async () => {
    // 404 is the too-old gateway; 403 is the ungranted `egress` scope. Both are
    // states the page must render distinctly, so both must be forceable.
    expect((await get("/v1/egress", { status: { "/v1/egress": 404 } })).status).toBe(404);
    expect((await get("/v1/egress", { status: { "/v1/egress": 403 } })).status).toBe(403);
  });
});

describe("brief run routes — method-checked per action", () => {
  // One shared `runs` map per test, threaded through every call — the default
  // parameter on `handleRequest` mints a FRESH one per call, so a run created
  // in one call is invisible to the next unless the same map is passed along.
  async function createRun(runs: BriefRuns): Promise<string> {
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/briefs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ brief: "q", sources: [{ url: "http://h/a", title: "A" }] }),
      }),
      {},
      runs,
    );
    const { id } = (await res.json()) as { id: string };
    return id;
  }

  test("a GET to .../sources is refused, not answered by the POST default", async () => {
    const runs = newBriefRuns();
    const id = await createRun(runs);
    const res = await handleRequest(
      new Request(`http://127.0.0.1:8765/v1/briefs/${id}/sources`),
      {},
      runs,
    );
    expect(res.status).toBe(405);
  });

  test("a GET to .../run is refused, not the cheerful running default", async () => {
    const runs = newBriefRuns();
    const id = await createRun(runs);
    const res = await handleRequest(
      new Request(`http://127.0.0.1:8765/v1/briefs/${id}/run`),
      {},
      runs,
    );
    expect(res.status).toBe(405);
  });

  test("a GET to .../save is refused, not the cheerful itemId default", async () => {
    const runs = newBriefRuns();
    const id = await createRun(runs);
    const res = await handleRequest(
      new Request(`http://127.0.0.1:8765/v1/briefs/${id}/save`),
      {},
      runs,
    );
    expect(res.status).toBe(405);
  });

  test("a POST to the bare poll route is refused, not answered as done", async () => {
    const runs = newBriefRuns();
    const id = await createRun(runs);
    const res = await handleRequest(
      new Request(`http://127.0.0.1:8765/v1/briefs/${id}`, { method: "POST" }),
      {},
      runs,
    );
    expect(res.status).toBe(405);
  });

  test("the poll route still answers GET as before", async () => {
    const runs = newBriefRuns();
    const id = await createRun(runs);
    const res = await handleRequest(new Request(`http://127.0.0.1:8765/v1/briefs/${id}`), {}, runs);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "done" });
  });

  test("two runs from one server never share an id", async () => {
    const runs = newBriefRuns();
    const first = await createRun(runs);
    const second = await createRun(runs);
    expect(first).not.toBe(second);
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

describe("GET /v1/services/resolve (C10.3)", () => {
  const scenario: Scenario = {};

  test("services/resolve answers each fixture shape", async () => {
    const call = (repo: string, auth = "Bearer test-token") =>
      handleRequest(
        new Request(`http://127.0.0.1:8787/v1/services/resolve?repo=${encodeURIComponent(repo)}`, {
          headers: { authorization: auth },
        }),
        scenario,
      );

    expect(await (await call("github:acme/payments-service")).json()).toEqual({
      service: "payments",
      ambiguous: false,
      candidates: ["payments"],
    });
    expect(await (await call("github:acme/monorepo")).json()).toEqual({
      service: "checkout",
      ambiguous: true,
      candidates: ["checkout", "cart"],
    });
    expect(await (await call("github:acme/unconfigured")).json()).toEqual({
      service: null,
      ambiguous: false,
      candidates: [],
    });
    expect((await call("github:acme/anything-else")).status).toBe(404);
    expect((await call("github:acme/payments-service", "Bearer no-resolve-scope")).status).toBe(
      403,
    );
  });

  test("the 403 carries a real scope gap, so the pasteable command is exercised end to end", async () => {
    const res = await handleRequest(
      new Request(
        "http://127.0.0.1:8787/v1/services/resolve?repo=github%3Aacme%2Fpayments-service",
        { headers: { authorization: "Bearer no-resolve-scope" } },
      ),
      scenario,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ required: "resolve", granted: ["clip", "briefs"] });
  });
});

describe("scenarios", () => {
  test("no scenario returns today's fixtures (the screenshot path)", async () => {
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/clips/related", { method: "POST" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(RELATED);
  });

  test("a related override replaces the fixture", async () => {
    const related = { items: [] };
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/clips/related", { method: "POST" }),
      { related },
    );
    expect(await res.json()).toEqual(related);
  });

  test("resolve is keyed off the url query param", async () => {
    const scenario: Scenario = {
      resolve: { "https://github.com/acme/web/pull/482": RESOLVE_FIXTURE },
      resolveDefault: { found: false, reason: "not_indexed", service: null, fetchable: false },
    };
    const hit = await handleRequest(
      new Request(
        "http://127.0.0.1:8765/v1/items/resolve?url=https%3A%2F%2Fgithub.com%2Facme%2Fweb%2Fpull%2F482",
      ),
      scenario,
    );
    expect(await hit.json()).toEqual(RESOLVE_FIXTURE);

    const miss = await handleRequest(
      new Request(
        "http://127.0.0.1:8765/v1/items/resolve?url=https%3A%2F%2Fwiki.internal%2Frunbook",
      ),
      scenario,
    );
    expect((await miss.json()).found).toBe(false);
  });

  test("resolve-file is keyed off service:repo:refAndPath, and both miss reasons are reachable", async () => {
    const scenario: Scenario = {
      resolveFile: {
        "github:acme/web:main/src/untracked.ts": RESOLVE_FILE_MISS_UNTRACKED,
        "github:acme/web:main/src/not-indexed.ts": RESOLVE_FILE_MISS_NOT_INDEXED,
      },
    };
    const get = (refAndPath: string) =>
      handleRequest(
        new Request(
          `http://127.0.0.1:8765/v1/items/resolve-file?service=github&repo=acme%2Fweb&refAndPath=${encodeURIComponent(refAndPath)}`,
        ),
        scenario,
      );

    // Absent from the scenario's map: falls back to the default hit fixture,
    // same as `resolve`'s `resolveDefault` fallback above.
    expect(await (await get("main/src/a.ts")).json()).toEqual(RESOLVE_FILE_FIXTURE);
    expect(await (await get("main/src/untracked.ts")).json()).toEqual(RESOLVE_FILE_MISS_UNTRACKED);
    expect(await (await get("main/src/not-indexed.ts")).json()).toEqual(
      RESOLVE_FILE_MISS_NOT_INDEXED,
    );
  });

  test("a status override wins over the body (rate limiting)", async () => {
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/clips", { method: "POST" }),
      { status: { "/v1/clips": 429 } },
    );
    expect(res.status).toBe(429);
  });

  test("the related fixture carries the wire's type and modified_at", () => {
    // Guards the defect this task fixes: typed against the CLIENT shape, the
    // fixture silently omitted both fields and no e2e could assert the chip
    // or the freshness line.
    for (const item of RELATED.items) {
      expect(typeof item.type).toBe("string");
      expect(typeof item.modified_at).toBe("number");
    }
  });

  test("a delayMs route takes measurably longer than one without", async () => {
    // Not a tight timing assertion — a real timer on a shared CI runner can
    // overshoot by a lot. The claim this guards is just "delayMs held the
    // response open at all", so the bar is generous and one-sided.
    const scenario: Scenario = { delayMs: { "/v1/clips": 200 } };

    const undelayedStart = performance.now();
    await handleRequest(new Request("http://127.0.0.1:8765/v1/clips", { method: "POST" }));
    const undelayedMs = performance.now() - undelayedStart;

    const delayedStart = performance.now();
    await handleRequest(
      new Request("http://127.0.0.1:8765/v1/clips", { method: "POST" }),
      scenario,
    );
    const delayedMs = performance.now() - delayedStart;

    expect(delayedMs).toBeGreaterThanOrEqual(150);
    expect(delayedMs).toBeGreaterThan(undelayedMs);
  });

  test("delayMs is keyed by path — a route absent from the map is unaffected", async () => {
    // Not a wall-clock upper bound (the earlier version asserted
    // `toBeLessThan(150)`, which a single GC stall under v8 coverage
    // instrumentation can blow past, reddening the unit run that feeds
    // SonarCloud's coverage gate for a route with no delay configured at
    // all). The claim this guards is relative: a route absent from `delayMs`
    // settles faster than one the SAME scenario deliberately holds open —
    // see the companion test above for the symmetric lower-bound claim on
    // the delayed route itself.
    const scenario: Scenario = { delayMs: { "/v1/clips": 200 } };

    const unaffectedStart = performance.now();
    const res = await handleRequest(
      new Request("http://127.0.0.1:8765/v1/clips/related", { method: "POST" }),
      scenario,
    );
    const unaffectedMs = performance.now() - unaffectedStart;

    const delayedStart = performance.now();
    await handleRequest(
      new Request("http://127.0.0.1:8765/v1/clips", { method: "POST" }),
      scenario,
    );
    const delayedMs = performance.now() - delayedStart;

    expect(unaffectedMs).toBeLessThan(delayedMs);
    expect(await res.json()).toEqual(RELATED);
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
