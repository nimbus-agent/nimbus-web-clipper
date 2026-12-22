// Pairing, posting clips, related lookups, Retry-After and the request timeout.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  confirmPair,
  parseRetryAfterMs,
  postClip,
  postRelated,
  resolveItem,
} from "../../../src/background/gateway-client.ts";
import type { ClipPayload } from "../../../src/shared/clip.ts";
import type { RelatedQuery } from "../../../src/shared/related.ts";
import { jsonRes } from "./gateway-fixtures.ts";

const ORIGIN = "http://127.0.0.1:8765";

describe("confirmPair", () => {
  test("200 → ok with token + label; posts code to the confirm path", async () => {
    let seenUrl = "";
    let seenBody: unknown;
    const out = await confirmPair(ORIGIN, "429173", async (url, init) => {
      seenUrl = url;
      seenBody = JSON.parse(String(init?.body));
      return jsonRes(200, { token: "tok-abc", label: "chrome" });
    });
    expect(seenUrl).toBe("http://127.0.0.1:8765/v1/clips/pair/confirm");
    expect(seenBody).toEqual({ code: "429173" });
    expect(out).toEqual({ ok: true, token: "tok-abc", label: "chrome" });
  });
  test("403 → pairing_failed", async () => {
    expect(
      await confirmPair(ORIGIN, "x", async () => jsonRes(403, { error: "pairing_failed" })),
    ).toEqual({
      ok: false,
      reason: "pairing_failed",
    });
  });
  test("fetch throw → unreachable", async () => {
    expect(
      await confirmPair(ORIGIN, "x", async () => {
        throw new Error("net");
      }),
    ).toEqual({
      ok: false,
      reason: "unreachable",
    });
  });
  test("5xx → server_error", async () => {
    expect(
      await confirmPair(ORIGIN, "x", async () => jsonRes(500, { error: "internal_error" })),
    ).toEqual({
      ok: false,
      reason: "server_error",
    });
  });
  // A 200 is not a pairing on its own: a body without BOTH strings mints no
  // token, rather than storing `undefined` as one.
  test.each([
    ["no label", { token: "tok-abc" }],
    ["a non-string token", { token: 7, label: "chrome" }],
    ["a non-object body", "tok-abc"],
  ])("200 with %s → server_error, never a half-formed connection", async (_why, body) => {
    expect(await confirmPair(ORIGIN, "x", async () => jsonRes(200, body))).toEqual({
      ok: false,
      reason: "server_error",
    });
  });
});

describe("postClip", () => {
  const payload: ClipPayload = {
    url: "https://ex.com/p",
    title: "T",
    mode: "article",
    body: "b",
    tags: [],
    capturedAt: 1,
  };
  test("200 created → ok; sends Bearer header + payload to the ingest path", async () => {
    let seenUrl = "";
    let auth: string | null = null;
    let seenBody: unknown;
    const out = await postClip(ORIGIN, "tok-abc", payload, async (url, init) => {
      seenUrl = url;
      auth = new Headers(init?.headers).get("authorization");
      seenBody = JSON.parse(String(init?.body));
      return jsonRes(200, { id: "nimbus:clip:1", status: "created" });
    });
    expect(seenUrl).toBe("http://127.0.0.1:8765/v1/clips");
    expect(auth).toBe("Bearer tok-abc");
    expect(seenBody).toEqual(payload);
    expect(out).toEqual({ ok: true, status: "created" });
  });
  test("200 updated → ok updated", async () => {
    expect(
      await postClip(ORIGIN, "t", payload, async () =>
        jsonRes(200, { id: "x", status: "updated" }),
      ),
    ).toEqual({
      ok: true,
      status: "updated",
    });
  });
  test("401 → unauthorized", async () => {
    expect(
      await postClip(ORIGIN, "t", payload, async () => jsonRes(401, { error: "unauthorized" })),
    ).toEqual({
      ok: false,
      reason: "unauthorized",
    });
  });
  test("400 → invalid_request", async () => {
    expect(
      await postClip(ORIGIN, "t", payload, async () => jsonRes(400, { error: "invalid_request" })),
    ).toEqual({
      ok: false,
      reason: "invalid_request",
    });
  });
  test("413 → payload_too_large", async () => {
    expect(
      await postClip(ORIGIN, "t", payload, async () =>
        jsonRes(413, { error: "payload_too_large" }),
      ),
    ).toEqual({
      ok: false,
      reason: "payload_too_large",
    });
  });
  test("fetch throw → unreachable", async () => {
    expect(
      await postClip(ORIGIN, "t", payload, async () => {
        throw new Error("net");
      }),
    ).toEqual({
      ok: false,
      reason: "unreachable",
    });
  });
  test("429 → rate_limited with Retry-After parsed to ms", async () => {
    const res = new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": "45" },
    });
    expect(await postClip(ORIGIN, "tok", payload, async () => res)).toEqual({
      ok: false,
      reason: "rate_limited",
      retryAfterMs: 45_000,
    });
  });

  test("429 without Retry-After → the full 60s window", async () => {
    const res = new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 });
    expect(await postClip(ORIGIN, "tok", payload, async () => res)).toEqual({
      ok: false,
      reason: "rate_limited",
      retryAfterMs: 60_000,
    });
  });

  test("200 whose status is neither created nor updated → server_error", async () => {
    expect(
      await postClip(ORIGIN, "t", payload, async () => jsonRes(200, { id: "x", status: "queued" })),
    ).toEqual({ ok: false, reason: "server_error" });
  });

  test("an unmapped status (500, 503) → server_error, not one of the mapped reasons", async () => {
    for (const status of [500, 503]) {
      expect(
        await postClip(ORIGIN, "t", payload, async () => jsonRes(status, { error: "boom" })),
      ).toEqual({ ok: false, reason: "server_error" });
    }
  });

  // A null-body status (204/205/304) must still reach the status ladder as
  // `server_error`, not get swallowed as `unreachable` by bufferBody throwing
  // on `new Response(text, { status: 204 })` — the Response constructor
  // refuses a body on these statuses even when that body is "".
  test("204 → server_error, not unreachable (bufferBody must not throw)", async () => {
    expect(
      await postClip(ORIGIN, "t", payload, async () => new Response(null, { status: 204 })),
    ).toEqual({ ok: false, reason: "server_error" });
  });
});

describe("parseRetryAfterMs", () => {
  test("plain delta-seconds", () => {
    expect(parseRetryAfterMs("45")).toBe(45_000);
    expect(parseRetryAfterMs(" 45 ")).toBe(45_000);
    expect(parseRetryAfterMs("0")).toBe(0);
  });

  // The gateway is loopback-only and emits String(Math.ceil(seconds)); anything
  // else is untrustworthy, so fall back rather than guess. An HTTP-date would also
  // reintroduce the clock skew this design deliberately avoids.
  test("missing, non-numeric, or negative → the 60s default", () => {
    expect(parseRetryAfterMs(null)).toBe(60_000);
    expect(parseRetryAfterMs("")).toBe(60_000);
    expect(parseRetryAfterMs("soon")).toBe(60_000);
    expect(parseRetryAfterMs("Wed, 21 Oct 2015 07:28:00 GMT")).toBe(60_000);
    expect(parseRetryAfterMs("-5")).toBe(60_000);
    expect(parseRetryAfterMs("45abc")).toBe(60_000);
  });

  test("an absurd value is clamped so it cannot wedge the queue", () => {
    expect(parseRetryAfterMs("999999")).toBe(120_000);
  });
});

describe("timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("confirmPair aborts after its timeout → unreachable", async () => {
    const doFetch = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const p = confirmPair(ORIGIN, "429173", doFetch);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await p).toEqual({ ok: false, reason: "unreachable" });
  });

  test("postClip aborts after its timeout → unreachable", async () => {
    const payload = {
      url: "https://ex.com/p",
      title: "T",
      mode: "article" as const,
      body: "b",
      tags: [],
      capturedAt: 1,
    };
    const doFetch = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const p = postClip(ORIGIN, "tok", payload, doFetch);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toEqual({ ok: false, reason: "unreachable" });
  });

  // The GET core's half of the same rule: every bearer read the panel waits on
  // (resolve, resolve-file, a run poll) goes through it. Checked as "settled by
  // then", not by awaiting, so a read that ignored its signal fails here rather
  // than hanging until the test runner's own timeout.
  test("resolveItem aborts after its timeout → unreachable", async () => {
    const doFetch = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const p = resolveItem(ORIGIN, "tok", "https://github.com/a/b/pull/1", doFetch);
    let settled = false;
    void p.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(7_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect(await p).toEqual({ ok: false, reason: "unreachable" });
  });
});

describe("postRelated", () => {
  const query: RelatedQuery = {
    title: "T",
    canonicalUrl: "https://ex.com/p",
    selection: "s",
    limit: 10,
  };
  const hit = {
    id: "nimbus:1",
    title: "Doc",
    service: "drive",
    snippet: "…",
    url: "https://ex.com/d",
  };

  test("200 → ok with items; sends Bearer + query to the related path", async () => {
    let seenUrl = "";
    let auth: string | null = null;
    let seenBody: unknown;
    const out = await postRelated("http://127.0.0.1:8765", "tok-abc", query, async (url, init) => {
      seenUrl = url;
      auth = new Headers(init?.headers).get("authorization");
      seenBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ items: [hit] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    expect(seenUrl).toBe("http://127.0.0.1:8765/v1/clips/related");
    expect(auth).toBe("Bearer tok-abc");
    expect(seenBody).toEqual(query);
    expect(out).toEqual({ ok: true, items: [hit] });
  });
  test("200 with a malformed item → server_error", async () => {
    const out = await postRelated(
      "http://127.0.0.1:8765",
      "t",
      query,
      async () =>
        new Response(JSON.stringify({ items: [{ id: 1 }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    expect(out).toEqual({ ok: false, reason: "server_error" });
  });
  test("200 whose items is not an array → server_error, never an empty success", async () => {
    for (const body of [{ items: { 0: hit } }, {}, null]) {
      const out = await postRelated("http://127.0.0.1:8765", "t", query, async () =>
        jsonRes(200, body),
      );
      expect(out).toEqual({ ok: false, reason: "server_error" });
    }
  });
  test("401 → unauthorized", async () => {
    expect(
      await postRelated(
        "http://127.0.0.1:8765",
        "t",
        query,
        async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
      ),
    ).toEqual({ ok: false, reason: "unauthorized" });
  });
  test("400/500 → server_error", async () => {
    expect(
      await postRelated(
        "http://127.0.0.1:8765",
        "t",
        query,
        async () => new Response(JSON.stringify({ error: "invalid_json" }), { status: 400 }),
      ),
    ).toEqual({ ok: false, reason: "server_error" });
  });
  test("fetch throw → unreachable", async () => {
    expect(
      await postRelated("http://127.0.0.1:8765", "t", query, async () => {
        throw new Error("net");
      }),
    ).toEqual({ ok: false, reason: "unreachable" });
  });
  test("aborts and returns unreachable after the timeout fires", async () => {
    vi.useFakeTimers();
    try {
      const result = postRelated(
        "http://127.0.0.1:8765",
        "t",
        query,
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      );
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await result).toEqual({ ok: false, reason: "unreachable" });
    } finally {
      vi.useRealTimers();
    }
  });

  test("200 → modified_at is renamed to modifiedAt at the boundary", async () => {
    const out = await postRelated(
      "http://127.0.0.1:8765",
      "t",
      query,
      async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                id: "gh:1",
                title: "T",
                service: "github",
                snippet: "s",
                url: null,
                type: "pr",
                modified_at: 1_700_000_000_000,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    expect(out).toEqual({
      ok: true,
      items: [
        {
          id: "gh:1",
          title: "T",
          service: "github",
          snippet: "s",
          url: null,
          type: "pr",
          modifiedAt: 1_700_000_000_000,
        },
      ],
    });
  });

  test("200 → a hit from a gateway with neither new field still parses", async () => {
    const out = await postRelated(
      "http://127.0.0.1:8765",
      "t",
      query,
      async () =>
        new Response(
          JSON.stringify({
            items: [{ id: "gh:2", title: "T", service: "github", snippet: "s", url: null }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    expect(out).toEqual({
      ok: true,
      items: [{ id: "gh:2", title: "T", service: "github", snippet: "s", url: null }],
    });
  });
});
