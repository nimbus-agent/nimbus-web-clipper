import { afterEach, describe, expect, test, vi } from "vitest";
import { INCIDENT_RESPONSE } from "../../scripts/screenshots/gateway-fixtures.ts";
import { getIncidentRecord, INCIDENT_TIMEOUT_MS } from "../../src/background/incident-client.ts";

const ORIGIN = "http://127.0.0.1:7777";
const TOKEN = "tok-123";
const PAGE = "https://acme.pagerduty.com/incidents/Q1?x=a&y=b";

function jsonFetch(status: number, body?: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return Object.assign(f, { calls });
}

const get = (f: typeof fetch) => getIncidentRecord(ORIGIN, TOKEN, PAGE, f);

afterEach(() => {
  vi.useRealTimers();
});

describe("getIncidentRecord", () => {
  test("sends an authed GET with the url encoded as a query parameter", async () => {
    const f = jsonFetch(200, INCIDENT_RESPONSE);
    await get(f);
    expect(f.calls[0]?.url).toBe(`${ORIGIN}/v1/incidents?url=${encodeURIComponent(PAGE)}`);
    expect(f.calls[0]?.init?.method).toBe("GET");
    expect(f.calls[0]?.init?.headers).toEqual({ authorization: `Bearer ${TOKEN}` });
    expect(f.calls[0]?.init?.body).toBeUndefined();
  });

  test("200 with a record is ok", async () => {
    const res = await get(jsonFetch(200, INCIDENT_RESPONSE));
    expect(res.ok).toBe(true);
  });

  test("200 with a bad body is malformed", async () => {
    expect(await get(jsonFetch(200, { record: { nope: 1 } }))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  test.each(["not_indexed", "unresolvable_url", "not_a_trigger", "not_assembled"])(
    "404 not_found with reason %s is a miss",
    async (reason) => {
      expect(await get(jsonFetch(404, { error: "not_found", reason }))).toEqual({
        ok: false,
        reason: "miss",
        miss: reason,
      });
    },
  );

  test("404 not_found with an unknown reason is malformed", async () => {
    expect(await get(jsonFetch(404, { error: "not_found", reason: "gone" }))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  test("404 data_disabled is unsupported", async () => {
    expect(await get(jsonFetch(404, { error: "data_disabled" }))).toEqual({
      ok: false,
      reason: "unsupported",
    });
  });

  test("404 without a body is unsupported", async () => {
    expect(await get(jsonFetch(404))).toEqual({ ok: false, reason: "unsupported" });
  });

  test("409 ambiguous is ambiguous", async () => {
    expect(await get(jsonFetch(409, { error: "ambiguous" }))).toEqual({
      ok: false,
      reason: "ambiguous",
    });
  });

  test("409 with any other body is server_error", async () => {
    expect(await get(jsonFetch(409, { error: "other" }))).toEqual({
      ok: false,
      reason: "server_error",
    });
    expect(await get(jsonFetch(409))).toEqual({ ok: false, reason: "server_error" });
  });

  test("400, 405 and 500 are server_error", async () => {
    for (const status of [400, 405, 500]) {
      expect(await get(jsonFetch(status))).toEqual({ ok: false, reason: "server_error" });
    }
  });

  test("429 and 401 map", async () => {
    expect(await get(jsonFetch(429))).toEqual({ ok: false, reason: "rate_limited" });
    expect(await get(jsonFetch(401))).toEqual({ ok: false, reason: "unauthorized" });
  });

  test("403 incidents carries the scope gap", async () => {
    expect(
      await get(jsonFetch(403, { required: "incidents", granted: ["clip", "briefs"] })),
    ).toEqual({
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { required: "incidents", granted: ["clip", "briefs"] },
    });
  });

  test("403 requiring data is unsupported, never a prompt to grant data", async () => {
    expect(await get(jsonFetch(403, { required: "data", granted: ["clip"] }))).toEqual({
      ok: false,
      reason: "unsupported",
    });
  });

  test("403 without a body has no scopeGap", async () => {
    expect(await get(jsonFetch(403))).toEqual({ ok: false, reason: "insufficient_scope" });
  });

  test("a rejected fetch is unreachable", async () => {
    const f = (async () => {
      throw new TypeError("net");
    }) as unknown as typeof fetch;
    expect(await get(f)).toEqual({ ok: false, reason: "unreachable" });
  });
});

describe("getIncidentRecord timeout", () => {
  function stalling(status: number, prefix: string): typeof fetch {
    return (async (_url: string, init?: RequestInit) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(prefix));
            init?.signal?.addEventListener("abort", () => {
              controller.error(new DOMException("aborted", "AbortError"));
            });
          },
        }),
        { status },
      )) as unknown as typeof fetch;
  }

  async function settle(f: typeof fetch): Promise<unknown> {
    vi.useFakeTimers();
    const p = get(f);
    await vi.advanceTimersByTimeAsync(INCIDENT_TIMEOUT_MS + 1);
    return await p;
  }

  test.each([
    [200, '{"record":'],
    [404, '{"error":'],
    [409, '{"error":'],
    [403, '{"required":'],
  ])("a %i whose body never ends is a timeout", async (status, prefix) => {
    expect(await settle(stalling(status, prefix))).toEqual({ ok: false, reason: "timeout" });
  });

  test("headers that never arrive are a timeout", async () => {
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      })) as unknown as typeof fetch;
    expect(await settle(hanging)).toEqual({ ok: false, reason: "timeout" });
  });
});
