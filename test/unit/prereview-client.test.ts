import { afterEach, describe, expect, test, vi } from "vitest";
import { PREREVIEW_BRIEF } from "../../scripts/screenshots/gateway-fixtures.ts";
import { PREREVIEW_TIMEOUT_MS, postPrereview } from "../../src/background/prereview-client.ts";

const ORIGIN = "http://127.0.0.1:7777";
const TOKEN = "tok-123";
const PR = "https://github.com/acme/web/pull/7";

function jsonFetch(status: number, body?: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return Object.assign(f, { calls });
}

const post = (f: typeof fetch) => postPrereview(ORIGIN, TOKEN, PR, f);

afterEach(() => {
  vi.useRealTimers();
});

describe("postPrereview", () => {
  test("sends an authed JSON POST to /v1/prereview", async () => {
    const f = jsonFetch(200, { markdown: "m", brief: PREREVIEW_BRIEF });
    await post(f);
    expect(f.calls[0]?.url).toBe(`${ORIGIN}/v1/prereview`);
    expect(f.calls[0]?.init?.method).toBe("POST");
    expect(f.calls[0]?.init?.headers).toEqual({
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    });
    expect(f.calls[0]?.init?.body).toBe(JSON.stringify({ url: PR }));
  });

  test("200 with a brief is ok", async () => {
    const res = await post(jsonFetch(200, { markdown: "m", brief: PREREVIEW_BRIEF }));
    expect(res.ok).toBe(true);
  });

  test("200 with a bad brief is malformed", async () => {
    expect(await post(jsonFetch(200, { markdown: "m", brief: { nope: 1 } }))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  test.each([
    ["a list", []],
    ["a bare string", "brief"],
    ["null", null],
  ])("200 whose body is %s is malformed", async (_name, body) => {
    expect(await post(jsonFetch(200, body))).toEqual({ ok: false, reason: "malformed" });
  });

  test.each([404, 409, 422, 400])("%i with an unresolved body is a miss", async (status) => {
    expect(
      await post(jsonFetch(status, { error: "unresolved", reason: "not_indexed", detail: "x" })),
    ).toEqual({ ok: false, reason: "unresolved", miss: "not_indexed" });
  });

  test("404 without a body is unsupported", async () => {
    expect(await post(jsonFetch(404))).toEqual({ ok: false, reason: "unsupported" });
  });

  test("an unresolved body with an unknown reason is malformed", async () => {
    expect(await post(jsonFetch(404, { error: "unresolved", reason: "gone" }))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  test("400 invalid_request is server_error", async () => {
    expect(await post(jsonFetch(400, { error: "invalid_request" }))).toEqual({
      ok: false,
      reason: "server_error",
    });
  });

  test("403 carries the scope gap", async () => {
    expect(
      await post(jsonFetch(403, { required: "prereview", granted: ["clip", "briefs"] })),
    ).toEqual({
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { required: "prereview", granted: ["clip", "briefs"] },
    });
  });

  test("403 without a body has no scopeGap", async () => {
    expect(await post(jsonFetch(403))).toEqual({ ok: false, reason: "insufficient_scope" });
  });

  test("status mapping: 401, 429, 500", async () => {
    expect(await post(jsonFetch(401))).toEqual({ ok: false, reason: "unauthorized" });
    expect(await post(jsonFetch(429))).toEqual({ ok: false, reason: "rate_limited" });
    expect(await post(jsonFetch(500))).toEqual({ ok: false, reason: "server_error" });
  });

  test("a rejected fetch is unreachable", async () => {
    const f = (async () => {
      throw new TypeError("net");
    }) as unknown as typeof fetch;
    expect(await post(f)).toEqual({ ok: false, reason: "unreachable" });
  });
});

describe("postPrereview timeout", () => {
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
    const p = post(f);
    await vi.advanceTimersByTimeAsync(PREREVIEW_TIMEOUT_MS + 1);
    return await p;
  }

  test("a 200 whose body never ends is a timeout", async () => {
    expect(await settle(stalling(200, '{"brief":'))).toEqual({ ok: false, reason: "timeout" });
  });

  test("a 404 whose body never ends is a timeout", async () => {
    expect(await settle(stalling(404, '{"error":'))).toEqual({ ok: false, reason: "timeout" });
  });

  test("a 403 whose body never ends is a timeout, not a gap-less refusal", async () => {
    expect(await settle(stalling(403, '{"required":'))).toEqual({ ok: false, reason: "timeout" });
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
