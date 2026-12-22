// Invoking agents, reading their runs, the health probe and connector health.

import { describe, expect, it, test, vi } from "vitest";
import {
  getAgentRun,
  getConnectors,
  invokeAgent,
  probeHealth,
} from "../../../src/background/gateway-client.ts";

describe("invokeAgent", () => {
  function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  }

  it("POSTs to /v1/agents/<agent> with the params verbatim and a bearer header", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const doFetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return jsonRes({ runId: "r1" }, 202);
    };
    await invokeAgent(
      "http://127.0.0.1:8765",
      "tok",
      "impact",
      { fileOrPrUrl: "https://github.com/a/b/pull/1" },
      doFetch,
    );

    const call = calls[0];
    expect(call?.url).toBe("http://127.0.0.1:8765/v1/agents/impact");
    expect(call?.init?.method).toBe("POST");
    // Verbatim: the gateway owns validation, so we must not reshape the body.
    expect(JSON.parse(String(call?.init?.body))).toEqual({
      fileOrPrUrl: "https://github.com/a/b/pull/1",
    });
    expect((call?.init?.headers as Record<string, string> | undefined)?.["authorization"]).toBe(
      "Bearer tok",
    );
    expect(call?.url).not.toContain("tok");
    expect(String(call?.init?.body)).not.toContain("tok");
  });

  it("maps 202 to the run id", async () => {
    const doFetch = async () => jsonRes({ runId: "run-42" }, 202);
    expect(await invokeAgent("http://127.0.0.1:8765", "t", "expert", {}, doFetch)).toEqual({
      ok: true,
      runId: "run-42",
    });
  });

  it("rejects a 202 with no runId rather than inventing one", async () => {
    const doFetch = async () => jsonRes({}, 202);
    expect(await invokeAgent("http://127.0.0.1:8765", "t", "expert", {}, doFetch)).toEqual({
      ok: false,
      reason: "server_error",
    });
  });

  it("maps 429 to busy and parses Retry-After", async () => {
    const doFetch = async () => jsonRes({ error: "busy" }, 429, { "retry-after": "1" });
    expect(await invokeAgent("http://127.0.0.1:8765", "t", "impact", {}, doFetch)).toEqual({
      ok: false,
      reason: "busy",
      retryAfterMs: 1000,
    });
  });

  it("maps 404 / 401 / 403 / 500", async () => {
    const cases: Array<[unknown, number, string]> = [
      [{ error: "unknown_agent" }, 404, "unsupported"],
      [{ error: "unauthorized" }, 401, "unauthorized"],
      [{}, 500, "server_error"],
    ];
    for (const [body, status, reason] of cases) {
      const doFetch = async () => jsonRes(body, status);
      expect(await invokeAgent("http://127.0.0.1:8765", "t", "impact", {}, doFetch)).toMatchObject({
        ok: false,
        reason,
      });
    }
    const scoped = async () =>
      jsonRes({ error: "insufficient_scope", required: "agents", granted: ["clip"] }, 403);
    expect(await invokeAgent("http://127.0.0.1:8765", "t", "impact", {}, scoped)).toEqual({
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { required: "agents", granted: ["clip"] },
    });
  });

  it("maps a transport failure to unreachable, not to busy or server_error", async () => {
    const boom = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(await invokeAgent("http://127.0.0.1:8765", "t", "impact", {}, boom)).toEqual({
      ok: false,
      reason: "unreachable",
    });
  });
});

describe("getAgentRun", () => {
  function jsonRes(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  it("GETs /v1/agents/runs/<id>", async () => {
    const calls: string[] = [];
    const doFetch = async (url: string) => {
      calls.push(url);
      return jsonRes({ status: "running" });
    };
    await getAgentRun("http://127.0.0.1:8765", "t", "run-42", doFetch);
    expect(calls[0]).toBe("http://127.0.0.1:8765/v1/agents/runs/run-42");
  });

  it("maps running, done and failed", async () => {
    const running = async () => jsonRes({ status: "running", brief: null });
    expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", running)).toEqual({
      ok: true,
      status: "running",
    });

    const done = async () => jsonRes({ status: "done", brief: "## Impact\n\nthings" });
    expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", done)).toEqual({
      ok: true,
      status: "done",
      brief: "## Impact\n\nthings",
    });

    const failed = async () => jsonRes({ status: "failed", failureReason: "no index" });
    expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", failed)).toEqual({
      ok: true,
      status: "failed",
      failureReason: "no index",
    });
  });

  // Closes a documented gap: upstream builds the body as
  // `...(run.error === null ? {} : { failureReason: run.error })`, so an ABSENT
  // failureReason is well-formed ("failed, no explanation given"), while a
  // PRESENT-but-non-string one is malformed and still falls through to
  // server_error — the two must not be conflated.
  it("maps failed with no failureReason at all (well-formed, not malformed)", async () => {
    const doFetch = async () => jsonRes({ status: "failed" });
    expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", doFetch)).toEqual({
      ok: true,
      status: "failed",
    });
  });

  it("rejects failed with a non-string failureReason", async () => {
    const doFetch = async () => jsonRes({ status: "failed", failureReason: 42 });
    expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", doFetch)).toEqual({
      ok: false,
      reason: "server_error",
    });
  });

  it("rejects done with no brief — a done run without one is malformed", async () => {
    const doFetch = async () => jsonRes({ status: "done", brief: null });
    expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", doFetch)).toEqual({
      ok: false,
      reason: "server_error",
    });
  });

  // THE collapse for this task: upstream distinguishes these two, and says the
  // client's answer to both is to re-issue. One state, one affordance.
  it("collapses poll 404 and 410 into `stale`", async () => {
    for (const [body, status] of [
      [{ error: "not_found" }, 404],
      [{ error: "expired" }, 410],
    ] as Array<[unknown, number]>) {
      const doFetch = async () => jsonRes(body, status);
      expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", doFetch)).toEqual({
        ok: false,
        reason: "stale",
      });
    }
  });

  it("treats an unknown status as server_error, never as a terminal answer", async () => {
    for (const body of [null, {}, { status: "vibes" }]) {
      const doFetch = async () => jsonRes(body);
      expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", doFetch)).toEqual({
        ok: false,
        reason: "server_error",
      });
    }
  });

  // Every status the poll does not give a meaning of its own goes through the
  // shared scoped-route ladder — a narrowed token's 403 included, gap and all.
  it("maps 401, 403 (with its scope gap) and 500 through the shared ladder", async () => {
    const cases: Array<[number, unknown, unknown]> = [
      [401, {}, { ok: false, reason: "unauthorized" }],
      [
        403,
        { required: "agents", granted: ["clip"] },
        {
          ok: false,
          reason: "insufficient_scope",
          scopeGap: { required: "agents", granted: ["clip"] },
        },
      ],
      [500, {}, { ok: false, reason: "server_error" }],
    ];
    for (const [status, body, expected] of cases) {
      const doFetch = async () => jsonRes(body, status);
      expect(await getAgentRun("http://127.0.0.1:8765", "t", "r", doFetch)).toEqual(expected);
    }
  });

  it("carries findings and synthesis through untouched", async () => {
    const body = {
      status: "done",
      brief: "text",
      findings: { kind: "why", findings: [] },
      synthesis: { attempted: false, reason: "disabled" },
    };
    const doFetch = async () => jsonRes(body);
    expect(await getAgentRun("http://127.0.0.1:8765", "t", "run-1", doFetch)).toEqual({
      ok: true,
      status: "done",
      brief: "text",
      findings: { kind: "why", findings: [] },
      synthesis: { attempted: false, reason: "disabled" },
    });
  });

  it("omits findings and synthesis entirely when the body carries neither", async () => {
    const doFetch = async () => jsonRes({ status: "done", brief: "b" });
    expect(await getAgentRun("http://127.0.0.1:8765", "t", "run-1", doFetch)).toEqual({
      ok: true,
      status: "done",
      brief: "b",
    });
  });
});

describe("probeHealth", () => {
  test("200 with status ok → reachable", async () => {
    const doFetch = async (): Promise<Response> =>
      new Response(JSON.stringify({ status: "ok", gateway: "read_only_http" }), {
        status: 200,
      });
    expect(await probeHealth("http://127.0.0.1:7474", doFetch)).toBe(true);
  });

  test("a non-200 is not reachable", async () => {
    const doFetch = async (): Promise<Response> => new Response("nope", { status: 404 });
    expect(await probeHealth("http://127.0.0.1:7474", doFetch)).toBe(false);
  });

  test("a 200 that is not this gateway's health shape is not reachable", async () => {
    const doFetch = async (): Promise<Response> =>
      new Response(JSON.stringify({ hello: "world" }), { status: 200 });
    expect(await probeHealth("http://127.0.0.1:7474", doFetch)).toBe(false);
  });

  test("a thrown fetch (connection refused, abort) is not reachable", async () => {
    const doFetch = async (): Promise<Response> => {
      throw new Error("ECONNREFUSED");
    };
    expect(await probeHealth("http://127.0.0.1:7474", doFetch)).toBe(false);
  });

  test("a non-loopback origin is refused WITHOUT a request (I6)", async () => {
    let called = false;
    const doFetch = async (): Promise<Response> => {
      called = true;
      return new Response("{}", { status: 200 });
    };
    expect(await probeHealth("https://evil.example", doFetch)).toBe(false);
    expect(called).toBe(false);
  });

  test("a loopback lookalike host is refused without a request", async () => {
    let called = false;
    const doFetch = async (): Promise<Response> => {
      called = true;
      return new Response("{}", { status: 200 });
    };
    expect(await probeHealth("http://127.0.0.1.attacker.com", doFetch)).toBe(false);
    expect(called).toBe(false);
  });
});

describe("getConnectors", () => {
  it("returns the parsed map on 200", async () => {
    const doFetch = async () =>
      new Response(JSON.stringify({ data: [{ connectorId: "github", state: "healthy" }] }), {
        status: 200,
      });
    const map = await getConnectors("http://127.0.0.1:7777", doFetch);
    expect(map?.get("github")?.state).toBe("healthy");
  });

  it("sends no Authorization header — the route is public upstream", async () => {
    let seen: HeadersInit | undefined;
    const doFetch = async (_url: string, init?: RequestInit) => {
      seen = init?.headers;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    };
    await getConnectors("http://127.0.0.1:7777", doFetch);
    expect(JSON.stringify(seen ?? {})).not.toContain("Bearer");
  });

  it("returns null on 404 — a gateway too old to serve the route", async () => {
    const doFetch = async () => new Response("", { status: 404 });
    expect(await getConnectors("http://127.0.0.1:7777", doFetch)).toBeNull();
  });

  it("returns null when the gateway is unreachable", async () => {
    const doFetch = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(await getConnectors("http://127.0.0.1:7777", doFetch)).toBeNull();
  });

  it("returns null on a body the guard rejects", async () => {
    const doFetch = async () => new Response(JSON.stringify({ nope: true }), { status: 200 });
    expect(await getConnectors("http://127.0.0.1:7777", doFetch)).toBeNull();
  });

  // "every failure is the same failure" (see getConnectors' doc comment) must
  // include a gateway that answers 200 and then hangs its body: that is a
  // timeout like any other, not a promise the dashboard branch waits on forever.
  it("reaches its null fallback when the body hangs past CONNECTORS_TIMEOUT_MS, not just on headers timing out", async () => {
    vi.useFakeTimers();
    try {
      const doFetch = (_url: string, init?: RequestInit): Promise<Response> =>
        Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('{"data":'));
                init?.signal?.addEventListener("abort", () => {
                  controller.error(new DOMException("aborted", "AbortError"));
                });
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      let outcome: unknown = "pending";
      void getConnectors("http://127.0.0.1:7777", doFetch).then((v) => {
        outcome = v;
      });
      // CONNECTORS_TIMEOUT_MS is 2_000; well past it, the body read must have
      // been cut off and resolved to the documented null fallback.
      await vi.advanceTimersByTimeAsync(2_000);
      expect(outcome).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
