// resolveItemIds and fetchItem.

import { describe, expect, it, vi } from "vitest";
import {
  fetchItem,
  RESOLVE_IDS_MAX_BATCH,
  resolveItemIds,
} from "../../../src/background/gateway-client.ts";

describe("resolveItemIds", () => {
  const call = (status: number, body: unknown, ids: string[], seen?: string[]) =>
    resolveItemIds("http://127.0.0.1:7474", "tok", ids, (async (url: string) => {
      seen?.push(url);
      return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch);

  it("exposes the route's own cap", () => {
    expect(RESOLVE_IDS_MAX_BATCH).toBe(100);
  });

  it("sends one repeated id= per id, bearer-authed", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const doFetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    await resolveItemIds("http://127.0.0.1:7474", "tok", ["a", "b"], doFetch);
    const seenUrl = calls[0]?.url ?? "";
    const query = new URL(seenUrl).searchParams;
    expect(query.getAll("id")).toEqual(["a", "b"]);
    expect((calls[0]?.init?.headers as Record<string, string> | undefined)?.["authorization"]).toBe(
      "Bearer tok",
    );
    expect(calls[0]?.init?.method).toBe("GET");
  });

  it("parses a 200 with two rows", async () => {
    expect(
      await call(
        200,
        {
          items: [
            {
              id: "i1",
              service: "github",
              type: "pr",
              title: "T1",
              url: "https://x/1",
              modified_at: 1,
            },
            {
              id: "i2",
              service: "github",
              type: "pr",
              title: "T2",
              url: "https://x/2",
              modified_at: 2,
            },
          ],
        },
        ["i1", "i2"],
      ),
    ).toEqual({
      ok: true,
      items: [
        { id: "i1", url: "https://x/1" },
        { id: "i2", url: "https://x/2" },
      ],
    });
  });

  it("survives a null url as null, not dropped", async () => {
    expect(
      await call(
        200,
        { items: [{ id: "i1", service: "s", type: "t", title: "T", url: null, modified_at: 1 }] },
        ["i1"],
      ),
    ).toEqual({
      ok: true,
      items: [{ id: "i1", url: null }],
    });
  });

  it("an unindexed id is simply absent from items, not a null entry", async () => {
    // Asked for two ids, only one comes back.
    expect(
      await call(
        200,
        {
          items: [
            { id: "i1", service: "s", type: "t", title: "T", url: "https://x/1", modified_at: 1 },
          ],
        },
        ["i1", "i2"],
      ),
    ).toEqual({
      ok: true,
      items: [{ id: "i1", url: "https://x/1" }],
    });
  });

  it("treats 404 resolve_disabled as the route-absent capability signal, not a throw", async () => {
    expect(await call(404, { error: "resolve_disabled" }, ["i1"])).toEqual({
      ok: false,
      reason: "unsupported",
    });
  });

  it("treats 403 as forbidden, distinct from a transient failure — permanent for this token", async () => {
    expect(
      await call(403, { error: "insufficient_scope", required: "resolve", granted: ["clip"] }, [
        "i1",
      ]),
    ).toEqual({
      ok: false,
      reason: "forbidden",
    });
  });

  it("treats 400 too_many_ids as a non-throwing failure", async () => {
    expect(await call(400, { error: "too_many_ids" }, ["i1"])).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("yields no rows for a malformed body, rather than throwing", async () => {
    expect(await call(200, { items: "not-an-array" }, ["i1"])).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(await call(200, { items: [{ service: "s" }] }, ["i1"])).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(await call(200, "not-an-object", ["i1"])).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("catches a network error", async () => {
    const doFetch = async () => {
      throw new Error("net");
    };
    expect(await resolveItemIds("http://127.0.0.1:7474", "tok", ["i1"], doFetch)).toEqual({
      ok: false,
      reason: "failed",
    });
  });
});

describe("fetchItem", () => {
  function jsonRes(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  it("POSTs the url with a bearer header and no url in the query string", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const doFetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return jsonRes({ status: "indexed", itemId: "i1" });
    };
    await fetchItem("http://127.0.0.1:8765", "tok", "https://github.com/a/b/pull/1", doFetch);

    const call = calls[0];
    expect(call?.url).toBe("http://127.0.0.1:8765/v1/items/fetch");
    expect(call?.init?.method).toBe("POST");
    expect(JSON.parse(String(call?.init?.body))).toEqual({ url: "https://github.com/a/b/pull/1" });
    expect((call?.init?.headers as Record<string, string> | undefined)?.["authorization"]).toBe(
      "Bearer tok",
    );
    // The token belongs in the header and nowhere else.
    expect(call?.url).not.toContain("tok");
    expect(String(call?.init?.body)).not.toContain("tok");
  });

  it("maps indexed with its itemId", async () => {
    const doFetch = async () => jsonRes({ status: "indexed", itemId: "gh-482" });
    expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: true,
      outcome: { kind: "indexed", itemId: "gh-482" },
    });
  });

  it("collapses the three no-action arms into unfetchable", async () => {
    for (const status of ["not_found", "unsupported_url", "no_targeted_fetch"]) {
      const doFetch = async () => jsonRes({ status, service: "github" });
      const r = await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch);
      expect(r).toEqual({ ok: true, outcome: { kind: "unfetchable" } });
    }
  });

  it("keeps not_configured distinct — the user can act on it", async () => {
    const doFetch = async () => jsonRes({ status: "not_configured" });
    expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: true,
      outcome: { kind: "not-configured" },
    });
  });

  it("maps rate_limited", async () => {
    const doFetch = async () => jsonRes({ status: "rate_limited" });
    expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: true,
      outcome: { kind: "rate-limited" },
    });
  });

  it("rejects indexed without an itemId rather than inventing one", async () => {
    const doFetch = async () => jsonRes({ status: "indexed" });
    expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: false,
      reason: "server_error",
    });
  });

  it("treats an unknown status as server_error, never as a miss", async () => {
    for (const body of [null, {}, { status: "vibes" }]) {
      const doFetch = async () => jsonRes(body);
      expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
        ok: false,
        reason: "server_error",
      });
    }
  });

  it("maps 403 to insufficient_scope and keeps the scope detail", async () => {
    const doFetch = async () =>
      jsonRes(
        { error: "insufficient_scope", required: "fetch", granted: ["clip", "resolve"] },
        403,
      );
    expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { required: "fetch", granted: ["clip", "resolve"] },
    });
  });

  it("maps 401 / 404 / 400 / 500", async () => {
    const cases: Array<[unknown, number, string]> = [
      [{ error: "unauthorized" }, 401, "unauthorized"],
      [{ error: "fetch_disabled" }, 404, "unsupported"],
      [{ error: "missing_url" }, 400, "server_error"],
      [{}, 500, "server_error"],
    ];
    for (const [body, status, reason] of cases) {
      const doFetch = async () => jsonRes(body, status);
      expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
        ok: false,
        reason,
      });
    }
  });

  // THE test for this task. These two must not collapse: one means the gateway may
  // still be working, the other means nothing was sent.
  it("maps our own timeout to `timeout`, NOT to `unreachable`", async () => {
    const abort = async () => {
      throw Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
    };
    expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", abort)).toEqual({
      ok: false,
      reason: "timeout",
    });
  });

  it("maps a transport failure to `unreachable`, NOT to `timeout`", async () => {
    const refused = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await fetchItem("http://127.0.0.1:8765", "t", "https://x.test/", refused)).toEqual({
      ok: false,
      reason: "unreachable",
    });
  });

  // FIX 5: the test above fabricates an `AbortError`-named Error directly, so it
  // proves `isAbortError`'s predicate matches its own fixture — not that a REAL
  // AbortController timeout produces the same shape. This test honours
  // `init.signal` the way a real `fetch` would (rejecting with the signal's own
  // DOMException reason on abort) and drives the actual postJson timeout path.
  it("maps a genuine AbortController timeout (not a fabricated error) to `timeout`", async () => {
    vi.useFakeTimers();
    try {
      const p = fetchItem(
        "http://127.0.0.1:8765",
        "t",
        "https://x.test/",
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
          }),
      );
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await p).toEqual({ ok: false, reason: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });
});
