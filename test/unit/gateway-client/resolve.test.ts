// resolveItem and resolveFile.

import { describe, expect, it, test } from "vitest";
import { resolveFile, resolveItem } from "../../../src/background/gateway-client.ts";
import { MAX_BRANCH_LEN } from "../../../src/shared/services.ts";
import { jsonRes } from "./gateway-fixtures.ts";

describe("resolveItem", () => {
  test("GETs /v1/items/resolve with the url as a query param and a bearer header", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const doFetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return jsonRes(200, { found: false, reason: "not_indexed", service: null, fetchable: false });
    };
    await resolveItem("http://127.0.0.1:8765", "tok", "https://github.com/a/b/pull/1?w=1", doFetch);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.init?.method).toBe("GET");
    // The URL is a query PARAM, so it must be percent-encoded, not concatenated raw.
    expect(call?.url).toBe(
      "http://127.0.0.1:8765/v1/items/resolve?url=" +
        encodeURIComponent("https://github.com/a/b/pull/1?w=1"),
    );
    expect((call?.init?.headers as Record<string, string> | undefined)?.["authorization"]).toBe(
      "Bearer tok",
    );
    // A GET carries no body and must not advertise one.
    expect(call?.init?.body).toBeUndefined();
  });

  test("maps a hit, renaming modified_at to modifiedAt", async () => {
    const doFetch = async () =>
      jsonRes(200, {
        found: true,
        matchKind: "exact",
        item: {
          id: "i1",
          service: "github",
          type: "pr",
          title: "Fix it",
          url: "https://github.com/a/b/pull/1",
          modified_at: 1_700_000_000_000,
        },
      });
    const r = await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch);

    expect(r).toEqual({
      ok: true,
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "i1",
          service: "github",
          type: "pr",
          title: "Fix it",
          url: "https://github.com/a/b/pull/1",
          modifiedAt: 1_700_000_000_000,
        },
      },
    });
  });

  // `item.branch` (gateway v10.13.0+) is the page's own branch — what the deploy
  // verdict sends as `target_ref`. Optional on the wire, so a bad one is dropped,
  // never a reason to refuse the whole resolve answer.
  test("a saved clip's tags are kept, and a malformed one is dropped with the item still read", async () => {
    const clipFrom = async (clip: unknown) => {
      const doFetch = async () =>
        jsonRes(200, {
          found: true,
          matchKind: "exact",
          item: { id: "i", service: "s", type: "t", title: "T", url: null, modified_at: 1, clip },
        });
      const r = await resolveItem("http://127.0.0.1:8765", "tok", "https://x.example/", doFetch);
      expect(r.ok && r.outcome.kind).toBe("found");
      return r.ok && r.outcome.kind === "found" ? r.outcome.item.clip : null;
    };
    expect(await clipFrom({ mode: "article", tags: ["a"] })).toEqual({
      mode: "article",
      tags: ["a"],
    });
    for (const bad of [undefined, { mode: "page", tags: [] }, { mode: "article", tags: [7] }]) {
      expect(await clipFrom(bad)).toBeUndefined();
    }
  });

  describe("item.branch", () => {
    const resolveWith = async (branch: unknown) => {
      const doFetch = async () =>
        jsonRes(200, {
          found: true,
          matchKind: "exact",
          item: { id: "i", service: "s", type: "t", title: "T", url: null, modified_at: 1, branch },
        });
      return await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch);
    };

    test("a branch is kept", async () => {
      const r = await resolveWith("feat/x");
      expect(r.ok && r.outcome.kind === "found" && r.outcome.item.branch).toBe("feat/x");
    });

    test("a branch of exactly MAX_BRANCH_LEN is kept", async () => {
      const r = await resolveWith("b".repeat(MAX_BRANCH_LEN));
      expect(r.ok && r.outcome.kind === "found" && r.outcome.item.branch).toBe(
        "b".repeat(MAX_BRANCH_LEN),
      );
    });

    test.each([
      ["an empty string", ""],
      ["an over-long string", "b".repeat(MAX_BRANCH_LEN + 1)],
      ["a number", 5],
      ["null", null],
    ])("%s is dropped and the item still parses", async (_label, branch) => {
      const r = await resolveWith(branch);
      expect(r.ok && r.outcome.kind === "found").toBe(true);
      if (r.ok && r.outcome.kind === "found") {
        expect(r.outcome.item).not.toHaveProperty("branch");
        expect(r.outcome.item.id).toBe("i");
      }
    });
  });

  test("accepts every matchKind the ladder can return", async () => {
    for (const kind of ["exact", "query_stripped", "path_trimmed"] as const) {
      const doFetch = async () =>
        jsonRes(200, {
          found: true,
          matchKind: kind,
          item: { id: "i", service: "s", type: "t", title: "T", url: null, modified_at: 1 },
        });
      const r = await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch);
      expect(r.ok && r.outcome.kind === "found" && r.outcome.matchKind).toBe(kind);
    }
  });

  test("rejects an unknown matchKind rather than widening the union", async () => {
    const doFetch = async () =>
      jsonRes(200, {
        found: true,
        matchKind: "vibes",
        item: { id: "i", service: "s", type: "t", title: "T", url: null, modified_at: 1 },
      });
    expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: false,
      reason: "server_error",
    });
  });

  test("maps not_indexed and carries fetchable through for C3.1", async () => {
    const doFetch = async () =>
      jsonRes(200, { found: false, reason: "not_indexed", service: null, fetchable: true });
    expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: true,
      outcome: { kind: "not-indexed", fetchable: true },
    });
  });

  test("maps unresolvable_url", async () => {
    const doFetch = async () =>
      jsonRes(200, { found: false, reason: "unresolvable_url", service: null, fetchable: false });
    expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: true,
      outcome: { kind: "unresolvable", fetchable: false },
    });
  });

  test("maps ambiguous with its candidates", async () => {
    const doFetch = async () =>
      jsonRes(200, {
        found: false,
        reason: "ambiguous",
        service: "jira",
        fetchable: false,
        truncated: false,
        candidates: [
          { id: "a", service: "jira", type: "issue", title: "One", url: "https://j.test/a" },
          { id: "b", service: "jira", type: "issue", title: "Two", url: null },
        ],
      });
    const r = await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch);
    expect(r).toEqual({
      ok: true,
      outcome: {
        kind: "ambiguous",
        fetchable: false,
        truncated: false,
        candidates: [
          { id: "a", service: "jira", type: "issue", title: "One", url: "https://j.test/a" },
          { id: "b", service: "jira", type: "issue", title: "Two", url: null },
        ],
      },
    });
  });

  test("keeps a truncated ambiguous list EMPTY — upstream sends no list, and a sliced one would lie", async () => {
    const doFetch = async () =>
      jsonRes(200, {
        found: false,
        reason: "ambiguous",
        service: "jira",
        fetchable: false,
        truncated: true,
        candidates: [],
      });
    const r = await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch);
    expect(r.ok && r.outcome.kind === "ambiguous" && r.outcome.truncated).toBe(true);
    expect(r.ok && r.outcome.kind === "ambiguous" && r.outcome.candidates).toEqual([]);
  });

  test("ignores a service field on the ambiguous arm — it is no longer modelled", async () => {
    const doFetch = async () =>
      jsonRes(200, {
        found: false,
        reason: "ambiguous",
        service: "jira",
        fetchable: false,
        truncated: true,
        candidates: [],
      });
    const r = await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch);
    expect(r.ok && r.outcome.kind === "ambiguous").toBe(true);
    expect(r.ok && r.outcome).not.toHaveProperty("service");
  });

  test("maps 403 to insufficient_scope, NOT server_error — it is the every-existing-pairing case", async () => {
    const doFetch = async () =>
      jsonRes(403, {
        error: "insufficient_scope",
        required: "resolve",
        granted: ["clip", "briefs"],
      });
    expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { required: "resolve", granted: ["clip", "briefs"] },
    });
  });

  test("403 with no parseable scope detail carries no scopeGap", async () => {
    for (const body of [{}, { required: "resolve" }, { granted: ["clip"] }, null]) {
      const doFetch = async () => jsonRes(403, body);
      expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
        ok: false,
        reason: "insufficient_scope",
      });
    }
  });

  test("maps 401 / 404 / 500 / transport failure", async () => {
    const cases: Array<[() => Promise<Response>, string]> = [
      [async () => jsonRes(401, { error: "unauthorized" }), "unauthorized"],
      [async () => jsonRes(404, { error: "resolve_disabled" }), "unsupported"],
      [async () => jsonRes(400, { error: "missing_url" }), "server_error"],
      [async () => jsonRes(500, {}), "server_error"],
    ];
    for (const [doFetch, reason] of cases) {
      expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
        ok: false,
        reason,
      });
    }
    const boom = async () => {
      throw new Error("offline");
    };
    expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", boom)).toEqual({
      ok: false,
      reason: "unreachable",
    });
  });

  test("treats a malformed 200 as a server error rather than a silent miss", async () => {
    for (const body of [null, {}, { found: true }, { found: false, reason: "nope" }]) {
      const doFetch = async () => jsonRes(200, body);
      expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
        ok: false,
        reason: "server_error",
      });
    }
  });

  // Each body is well-formed up to ONE clause of the ambiguous arm, so every
  // case can only be refused by the rung it names — `fetchable` is a boolean
  // throughout, which the `{found:false, reason:"nope"}` case above never was.
  test.each([
    ["an unknown miss reason", { found: false, fetchable: false, reason: "nope" }],
    [
      "an ambiguous answer with no truncated flag",
      { found: false, fetchable: false, reason: "ambiguous", candidates: [] },
    ],
    [
      "an ambiguous answer whose candidates is not an array",
      { found: false, fetchable: true, reason: "ambiguous", truncated: false, candidates: {} },
    ],
    [
      "an ambiguous answer with ONE malformed candidate among good ones",
      {
        found: false,
        fetchable: false,
        reason: "ambiguous",
        truncated: false,
        candidates: [
          { id: "a", service: "jira", type: "issue", title: "One", url: null },
          { id: "b", service: "jira", type: "issue", title: 2, url: null },
        ],
      },
    ],
  ])("refuses %s as server_error rather than a partial list", async (_why, body) => {
    const doFetch = async () => jsonRes(200, body);
    expect(await resolveItem("http://127.0.0.1:8765", "t", "https://x.test/", doFetch)).toEqual({
      ok: false,
      reason: "server_error",
    });
  });
});

describe("resolveFile", () => {
  const call = (status: number, body: unknown, seen?: string[]) =>
    resolveFile("http://127.0.0.1:7474", "tok", "github", "acme/web", "main/src/a.ts", (async (
      url: string,
    ) => {
      seen?.push(url);
      return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch);

  it("percent-encodes the coordinate into the query", async () => {
    const seen: string[] = [];
    await call(200, { ok: true, path: "src/a.ts" }, seen);
    // A branch name legitimately contains slashes and may contain anything else a
    // ref allows; the shared getJson helper builds this with URLSearchParams.
    expect(seen[0]).toContain("service=github");
    expect(seen[0]).toContain("repo=acme%2Fweb");
    expect(seen[0]).toContain("refAndPath=main%2Fsrc%2Fa.ts");
  });

  it("reads a hit", async () => {
    expect(await call(200, { ok: true, path: "src/a.ts" })).toEqual({
      ok: true,
      resolution: { kind: "found", path: "src/a.ts" },
    });
  });

  it.each(["remote_not_tracked", "file_not_indexed"] as const)(
    "reads the %s miss as a value, never as prose",
    async (reason) => {
      expect(await call(200, { ok: false, reason, repo: "acme/web" })).toEqual({
        ok: true,
        resolution: { kind: "miss", reason, repo: "acme/web" },
      });
    },
  );

  it("rejects a miss reason outside the closed set", async () => {
    // Fails closed: an unknown reason has no sentence, and inventing one would
    // put words in the gateway's mouth.
    expect(await call(200, { ok: false, reason: "banana", repo: "a/b" })).toEqual({
      ok: false,
      reason: "server_error",
    });
  });

  it("treats 404 as a gateway older than the route", async () => {
    expect(await call(404, { error: "not_found" })).toEqual({
      ok: true,
      resolution: { kind: "unsupported" },
    });
  });

  it("maps 403 to insufficient_scope with its gap", async () => {
    // LEGACY_SCOPES is ["clip","briefs"], so every pre-scopes pairing lands here first.
    expect(
      await call(403, { error: "insufficient_scope", required: "resolve", granted: ["clip"] }),
    ).toEqual({
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { required: "resolve", granted: ["clip"] },
    });
  });

  // A 200 the client cannot read is a server error, never a confident "found"
  // or "not indexed" — the panel would otherwise render a sentence the gateway
  // never said.
  it.each([
    ["a non-object body", "src/a.ts"],
    ["a hit with no path", { ok: true }],
    ["a hit whose path is not a string", { ok: true, path: 7 }],
    ["an `ok` that is neither true nor false", { ok: "yes", path: "src/a.ts" }],
    ["a miss with no repo", { ok: false, reason: "file_not_indexed" }],
    ["a miss with a non-string reason", { ok: false, reason: 1, repo: "acme/web" }],
  ])("refuses %s as server_error", async (_why, body) => {
    expect(await call(200, body)).toEqual({ ok: false, reason: "server_error" });
  });

  it("maps a transport failure to unreachable, before any status is read", async () => {
    const boom = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(
      await resolveFile("http://127.0.0.1:7474", "tok", "github", "acme/web", "main/a.ts", boom),
    ).toEqual({ ok: false, reason: "unreachable" });
  });
});
