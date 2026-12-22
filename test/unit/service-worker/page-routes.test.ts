// The message routes that act on the current page: recognise, resolve, fetch and the agent lanes.

import { describe, expect, test, vi } from "vitest";
import {
  AGENT_POLL_ALARM,
  CONNECTION_KEY,
  conn,
  harness,
  installWorkerHooks,
  jsonRes,
  load,
} from "./worker-harness.ts";

installWorkerHooks();

describe("message routing — success shapes", () => {
  test("routes a recognise request and answers with a recognition", async () => {
    await load();
    const res = await harness.emitMessage({
      kind: "recognise",
      pageUrl: "https://github.com/acme/web/pull/482",
    });
    expect(res).toMatchObject({
      kind: "recognition",
      ok: true,
      recognition: { ok: true, kind: "pr" },
    });
  });

  // The catch branch: `getOrigins()` reads chrome.storage.local, and that read
  // can fail (the recogniser itself cannot throw). The response must report the
  // failure honestly rather than fabricate an `{ok:false}` recognition a future
  // navigation watcher could not tell apart from a genuinely unrecognised page.
  test("recognise: a storage read failure answers ok:false, never a fabricated recognition", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("storage unavailable"));

    const res = await harness.emitMessage({
      kind: "recognise",
      pageUrl: "https://github.com/acme/web/pull/482",
    });

    expect(res).toEqual({ kind: "recognition", ok: false, reason: "server_error" });
  });

  // No resolve — an unrecognised page has no item. Paired, the ONE request is the
  // roster read, so a summoned lane can be offered on a page no recogniser knows.
  test("resolve: an unrecognised page reads the roster and nothing else", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ agents: ["huddle", "glossary"], version: "9.0.0" }), {
          status: 200,
        }),
    );

    const res = await harness.emitMessage({
      kind: "resolve",
      pageUrl: "https://example.com/nope",
    });

    expect(res).toEqual({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
      offeredLanes: ["glossary", "huddle"],
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(globalThis.fetch).mock.calls[0]?.[0])).toMatch(/\/v1\/agents$/);
  });

  test("resolve: a recognised page GETs the address-bar URL and returns the outcome", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    // A FRESH Response per call, not one shared instance. `handleResolve` issues
    // the resolve and the `GET /v1/agents` roster read concurrently, and a
    // `Response` body can be consumed exactly once — a single `mockResolvedValue`
    // hands both reads the same object, so whichever lands second reads a used
    // body and the resolve reports a failure it never had.
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async () =>
        jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } }),
      );

    const res = await harness.emitMessage({
      kind: "resolve",
      pageUrl: "https://github.com/acme/web/pull/1/files",
    });

    expect(res).toMatchObject({
      kind: "resolve",
      ok: true,
      outcome: { kind: "found", matchKind: "exact", item: { ...item, modifiedAt: 5 } },
    });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `http://127.0.0.1:8765/v1/items/resolve?url=${encodeURIComponent("https://github.com/acme/web/pull/1/files")}`,
    );
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["authorization"]).toBe("Bearer tok-abc");
  });

  test("resolve: a gateway 404 is unsupported, and the recognition survives", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(404, {}));

    const res = await harness.emitMessage({
      kind: "resolve",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(res).toMatchObject({ kind: "resolve", ok: false, reason: "unsupported" });
    expect((res as { recognition: { ok: boolean } }).recognition.ok).toBe(true);
  });

  test("fetch: an unrecognised page answers without a fetch (the recogniser gate)", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn();

    const res = await harness.emitMessage({
      kind: "fetch",
      pageUrl: "https://example.com/nope",
    });

    expect(res).toEqual({
      kind: "fetch",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "unfetchable" },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("fetch: a recognised page POSTs to /v1/items/fetch and returns the outcome", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { status: "indexed", itemId: "i1" }));

    const res = await harness.emitMessage({
      kind: "fetch",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(res).toMatchObject({
      kind: "fetch",
      ok: true,
      outcome: { kind: "indexed", itemId: "i1" },
    });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://127.0.0.1:8765/v1/items/fetch");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["authorization"]).toBe("Bearer tok-abc");
  });

  test("agent-run: an unrecognised page answers without a fetch (the recogniser gate)", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn();

    const res = await harness.emitMessage({
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://example.com/nope",
    });

    // `not_resolved`, never `unsupported` — this is a condition of the PAGE
    // (nothing recognised), not a claim that the gateway lacks an agents surface.
    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "failed", reason: "not_resolved" },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("agent-state: an unrecognised page answers without a fetch (the recogniser gate)", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn();

    const res = await harness.emitMessage({
      kind: "agent-state",
      lane: "impact",
      pageUrl: "https://example.com/nope",
    });

    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "failed", reason: "not_resolved" },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("agent-run: a resolved page invokes the lane's agent with its params, and persists running", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v1/items/resolve")) {
        return jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } });
      }
      return jsonRes(202, { runId: "run-42" });
    });

    // A successful "running" persist schedules the in-worker poll loop's first
    // tick via a real setTimeout; fake timers here stop that pending timer from
    // leaking into a LATER test (the global afterEach's vi.useRealTimers() drops
    // it unfired) rather than firing mid-suite against a different test's mock.
    vi.useFakeTimers();
    const res = await harness.emitMessage({
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "running", runId: "run-42" },
    });
    const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls as Array<
      [string, RequestInit]
    >;
    const invokeCall = calls.find(([url]) => String(url).includes("/v1/agents/impact"));
    expect(invokeCall?.[0]).toBe("http://127.0.0.1:8765/v1/agents/impact");
    expect(JSON.parse(String(invokeCall?.[1]?.body))).toEqual({
      fileOrPrUrl: "https://github.com/acme/web/pull/1",
    });
  });

  // THE load-bearing eviction-net test: a bare chrome.alarms.create (or a
  // one-shot) would still leave every "resumes polling" test in agent-polling.test.ts green,
  // because those fire the alarm directly via harness.emitAlarm — they don't
  // verify anything actually ARMS it. This is the test that would catch a
  // regression to either. periodInMinutes is asserted explicitly, not just
  // "some alarm was created": a one-shot alarm silently orphans a run that
  // outlives a SECOND eviction, which is exactly what the periodic design
  // exists to prevent (see AGENT_POLL_ALARM's doc comment in service-worker.ts).
  test("agent-run: a successful invoke ensures the poll alarm as PERIODIC, not one-shot", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v1/items/resolve")) {
        return jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } });
      }
      return jsonRes(202, { runId: "run-42" });
    });
    harness.alarmsCreate.mockClear();

    vi.useFakeTimers();
    await harness.emitMessage({
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(harness.alarmsCreate).toHaveBeenCalledWith(AGENT_POLL_ALARM, { periodInMinutes: 1 });
  });

  test("agent-run then agent-state: the persisted running state round-trips through storage", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v1/items/resolve")) {
        return jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } });
      }
      return jsonRes(202, { runId: "run-42" });
    });

    // See the previous test's comment: fake timers only to stop the poll
    // loop's setTimeout from leaking into a later test.
    vi.useFakeTimers();
    await harness.emitMessage({
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://github.com/acme/web/pull/1",
    });
    const res = await harness.emitMessage({
      kind: "agent-state",
      lane: "impact",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "running", runId: "run-42" },
    });
  });
});

describe("resolve and fetch routes — the remaining arms", () => {
  // The worker binds the connector-health store to its own clock and to the
  // public `/v1/connectors` read; a dashboard is the one surface that reads it.
  test("resolve: a dashboard reports its connector's health from /v1/connectors", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const seen: string[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      seen.push(u);
      if (u.includes("/v1/connectors")) {
        return jsonRes(200, { data: [{ connectorId: "github", state: "degraded" }] });
      }
      return jsonRes(404, {});
    });

    const res = await harness.emitMessage({ kind: "resolve", pageUrl: "https://github.com/" });

    expect(seen.some((u) => u.startsWith("http://127.0.0.1:8765/v1/connectors"))).toBe(true);
    expect(res).toMatchObject({
      kind: "resolve",
      ok: true,
      recognition: { ok: true, kind: "home", product: "github" },
      connector: { state: "degraded" },
    });
  });

  // `handleResolve`/`handleFetch` reject only when a storage read underneath
  // them fails. The reply must still be a well-formed failure — the panel waits
  // on it — carrying the synthesised unknown-host recognition.
  test.each(["resolve", "fetch"] as const)(
    "%s: a storage read failure answers server_error, never silence",
    async (kind) => {
      await load();
      harness.storageGet.mockRejectedValueOnce(new Error("storage unavailable"));
      expect(
        await harness.emitMessage({ kind, pageUrl: "https://github.com/acme/web/pull/1" }),
      ).toEqual({
        kind,
        ok: false,
        recognition: { ok: false, reason: "unknown-host" },
        reason: "server_error",
      });
    },
  );
});
