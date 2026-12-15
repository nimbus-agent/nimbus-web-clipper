import { afterEach, describe, expect, test, vi } from "vitest";
import { PDF_CLIP_TIMEOUT_MS, postClipPdf } from "../../src/background/pdf-client.ts";

const ORIGIN = "http://127.0.0.1:7777";
const TOKEN = "tok-123";
const URL_ = "https://example.com/a.pdf";

function jsonFetch(status: number, body?: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return Object.assign(f, { calls });
}

const post = (f: typeof fetch, extra: { tags?: string[]; title?: string } = {}) =>
  postClipPdf(ORIGIN, TOKEN, { url: URL_, capturedAt: 1700000000000, ...extra }, f);

afterEach(() => {
  vi.useRealTimers();
});

describe("postClipPdf request", () => {
  test("sends an authed JSON POST to /v1/clips/pdf", async () => {
    const f = jsonFetch(200, { id: "i", status: "created", pages: 1, truncated: false });
    await post(f);
    expect(f.calls[0]?.url).toBe(`${ORIGIN}/v1/clips/pdf`);
    expect(f.calls[0]?.init?.method).toBe("POST");
    expect(f.calls[0]?.init?.headers).toEqual({
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    });
  });

  test("omits absent tags and title", async () => {
    const f = jsonFetch(200, { id: "i", status: "created", pages: 1, truncated: false });
    await post(f);
    expect(JSON.parse(String(f.calls[0]?.init?.body))).toEqual({
      url: URL_,
      capturedAt: 1700000000000,
    });
  });

  test("includes tags and title when present", async () => {
    const f = jsonFetch(200, { id: "i", status: "created", pages: 1, truncated: false });
    await post(f, { tags: ["a"], title: "T" });
    expect(JSON.parse(String(f.calls[0]?.init?.body))).toEqual({
      url: URL_,
      capturedAt: 1700000000000,
      tags: ["a"],
      title: "T",
    });
  });
});

describe("postClipPdf replies", () => {
  test("200 returns the success without the id", async () => {
    const res = await post(
      jsonFetch(200, { id: "item-1", status: "updated", pages: 3, truncated: true, extra: 1 }),
    );
    expect(res).toEqual({ ok: true, value: { status: "updated", pages: 3, truncated: true } });
  });

  test("200 with a bad body is server_error", async () => {
    expect(await post(jsonFetch(200, { status: "created", pages: 1, truncated: false }))).toEqual({
      ok: false,
      reason: "server_error",
    });
  });

  test("200 with an unparseable body is server_error", async () => {
    expect(await post(jsonFetch(200))).toEqual({ ok: false, reason: "server_error" });
  });

  test("401 is unauthorized", async () => {
    expect(await post(jsonFetch(401))).toEqual({ ok: false, reason: "unauthorized" });
  });

  test("403 host_not_allowed", async () => {
    expect(await post(jsonFetch(403, { error: "host_not_allowed" }))).toEqual({
      ok: false,
      reason: "host_not_allowed",
    });
  });

  test("403 scope gap carries the body's required/granted (single read)", async () => {
    expect(await post(jsonFetch(403, { required: "pdf", granted: ["clip"] }))).toEqual({
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { required: "pdf", granted: ["clip"] },
    });
  });

  test("403 without a parseable gap is insufficient_scope with no gap", async () => {
    const res = await post(jsonFetch(403, { nope: 1 }));
    expect(res).toEqual({ ok: false, reason: "insufficient_scope" });
  });

  test("404 is unsupported", async () => {
    expect(await post(jsonFetch(404))).toEqual({ ok: false, reason: "unsupported" });
  });

  test("413 too_large only for that error", async () => {
    expect(await post(jsonFetch(413, { error: "too_large" }))).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(await post(jsonFetch(413, { error: "other" }))).toEqual({
      ok: false,
      reason: "server_error",
    });
    expect(await post(jsonFetch(413))).toEqual({ ok: false, reason: "server_error" });
  });

  test.each([
    ["not_pdf", "not_pdf"],
    ["no_text", "no_text"],
    ["extract_failed", "extract_failed"],
    ["whatever", "extract_failed"],
  ])("422 %s -> %s", async (error, reason) => {
    expect(await post(jsonFetch(422, { error }))).toEqual({ ok: false, reason });
  });

  test("429 busy vs rate_limited", async () => {
    expect(await post(jsonFetch(429, { error: "busy" }))).toEqual({ ok: false, reason: "busy" });
    expect(await post(jsonFetch(429, { error: "rate_limited" }))).toEqual({
      ok: false,
      reason: "rate_limited",
    });
    expect(await post(jsonFetch(429))).toEqual({ ok: false, reason: "rate_limited" });
  });

  test("502 auth_required vs fetch_failed", async () => {
    expect(await post(jsonFetch(502, { error: "auth_required" }))).toEqual({
      ok: false,
      reason: "auth_required",
    });
    expect(await post(jsonFetch(502, { error: "fetch_failed" }))).toEqual({
      ok: false,
      reason: "fetch_failed",
    });
    expect(await post(jsonFetch(502))).toEqual({ ok: false, reason: "fetch_failed" });
  });

  test("503 proxy_configured vs extract_unavailable", async () => {
    expect(await post(jsonFetch(503, { error: "proxy_configured" }))).toEqual({
      ok: false,
      reason: "proxy_configured",
    });
    expect(await post(jsonFetch(503, { error: "extract_unavailable" }))).toEqual({
      ok: false,
      reason: "extract_unavailable",
    });
    expect(await post(jsonFetch(503))).toEqual({ ok: false, reason: "extract_unavailable" });
  });

  test("any other status is server_error", async () => {
    expect(await post(jsonFetch(500))).toEqual({ ok: false, reason: "server_error" });
    expect(await post(jsonFetch(418))).toEqual({ ok: false, reason: "server_error" });
  });

  test("a fetch rejection is unreachable", async () => {
    const f = (async () => {
      throw new TypeError("failed");
    }) as unknown as typeof fetch;
    expect(await post(f)).toEqual({ ok: false, reason: "unreachable" });
  });
});

describe("postClipPdf timeout", () => {
  const stalling = ((_url: string, init?: RequestInit) =>
    Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"id":'));
            init?.signal?.addEventListener("abort", () => {
              controller.error(new DOMException("aborted", "AbortError"));
            });
          },
        }),
        { status: 200 },
      ),
    )) as unknown as typeof fetch;

  test("a body that never ends is a timeout after 25 s", async () => {
    vi.useFakeTimers();
    const p = post(stalling);
    await vi.advanceTimersByTimeAsync(PDF_CLIP_TIMEOUT_MS + 1);
    expect(await p).toEqual({ ok: false, reason: "timeout" });
  });

  test("a fetch that rejects once aborted is a timeout", async () => {
    vi.useFakeTimers();
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("a", "AbortError")));
      })) as unknown as typeof fetch;
    const p = post(hanging);
    await vi.advanceTimersByTimeAsync(PDF_CLIP_TIMEOUT_MS + 1);
    expect(await p).toEqual({ ok: false, reason: "timeout" });
  });

  test("the timeout is 25 s, under Chrome's 30 s worker fetch limit", () => {
    expect(PDF_CLIP_TIMEOUT_MS).toBe(25_000);
  });
});
