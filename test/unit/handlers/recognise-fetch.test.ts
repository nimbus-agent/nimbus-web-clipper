// handleRecognise and handleFetch.

import { describe, expect, it, vi } from "vitest";
import { handleFetch, handleRecognise } from "../../../src/background/handlers.ts";

describe("handleRecognise", () => {
  it("classifies a built-in origin", async () => {
    const res = await handleRecognise(
      { getOrigins: async () => [] },
      { kind: "recognise", pageUrl: "https://github.com/acme/web/pull/482" },
    );
    expect(res).toEqual({
      kind: "recognition",
      ok: true,
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "acme/web #482",
        resolveUrl: "https://github.com/acme/web/pull/482",
        scope: "acme/web",
        origin: "https://github.com",
      },
    });
  });

  it("classifies a configured self-hosted origin", async () => {
    const res = await handleRecognise(
      { getOrigins: async () => [{ origin: "https://corp.example/jira", product: "jira" }] },
      { kind: "recognise", pageUrl: "https://corp.example/jira/browse/abc-12" },
    );
    expect(res).toMatchObject({
      ok: true,
      recognition: { ok: true, product: "jira", ref: "ABC-12" },
    });
  });

  it("reports an unrecognised page as a miss, not an error", async () => {
    const res = await handleRecognise(
      { getOrigins: async () => [] },
      { kind: "recognise", pageUrl: "https://example.com/whatever" },
    );
    expect(res).toEqual({
      kind: "recognition",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
    });
  });

  // This route exists so the panel can ask "same item?" on every navigation. If it
  // ever touched the gateway or the token it would be a per-navigation network
  // call under a client whose whole story is that nothing leaves without asking.
  it("never reads a connection and never calls the gateway", async () => {
    const getConnection = vi.fn();
    const resolveItem = vi.fn();
    await handleRecognise(
      { getOrigins: async () => [], ...({ getConnection, resolveItem } as object) },
      { kind: "recognise", pageUrl: "https://github.com/acme/web/pull/482" },
    );
    expect(getConnection).not.toHaveBeenCalled();
    expect(resolveItem).not.toHaveBeenCalled();
  });
});

describe("handleFetch", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };

  it("makes NO gateway call for an unrecognised page", async () => {
    let called = false;
    const res = await handleFetch(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        fetchItem: async () => {
          called = true;
          return { ok: false as const, reason: "server_error" as const };
        },
      },
      { kind: "fetch", pageUrl: "https://example.com/whatever" },
    );

    // This is the security boundary: a fetch is an OUTBOUND request under the
    // user's stored credential, so an unrecognised URL must never reach it.
    expect(called).toBe(false);
    // A settled "can't fetch this", not a gateway error — mirrors
    // handleResolve's equivalent branch (recognition rides on the `ok: true` arm).
    expect(res).toEqual({
      kind: "fetch",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "unfetchable" },
    });
  });

  it("passes the recogniser's resolveUrl and carries the outcome", async () => {
    const seen: string[] = [];
    const res = await handleFetch(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        fetchItem: async (_o, _t, url) => {
          seen.push(url);
          return { ok: true as const, outcome: { kind: "indexed" as const, itemId: "i1" } };
        },
      },
      { kind: "fetch", pageUrl: "https://github.com/a/b/pull/1" },
    );

    expect(seen).toEqual(["https://github.com/a/b/pull/1"]);
    expect(res).toEqual({
      kind: "fetch",
      ok: true,
      recognition: expect.objectContaining({ ok: true, label: "GitHub PR" }),
      outcome: { kind: "indexed", itemId: "i1" },
    });
  });

  it("attaches the device label to a scope gap", async () => {
    const res = await handleFetch(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        fetchItem: async () => ({
          ok: false as const,
          reason: "insufficient_scope" as const,
          scopeGap: { required: "fetch", granted: ["clip", "briefs"] },
        }),
      },
      { kind: "fetch", pageUrl: "https://github.com/a/b/pull/1" },
    );

    expect(res).toMatchObject({
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "fetch", granted: ["clip", "briefs"] },
    });
  });

  it("short-circuits when not paired", async () => {
    const res = await handleFetch(
      {
        getOrigins: async () => [],
        getConnection: async () => null,
        fetchItem: async () => {
          throw new Error("must not be called");
        },
      },
      { kind: "fetch", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res).toMatchObject({ ok: false, reason: "not_paired" });
  });

  // Defence in depth on an OUTBOUND path: a dashboard is recognised, but it is
  // not a fetch candidate, so it must settle before the connection is even read.
  it("refuses a recognised DASHBOARD without reading the connection or fetching", async () => {
    let connectionReads = 0;
    let fetched = false;
    const res = await handleFetch(
      {
        getOrigins: async () => [],
        getConnection: async () => {
          connectionReads += 1;
          return conn;
        },
        fetchItem: async () => {
          fetched = true;
          return { ok: true as const, outcome: { kind: "indexed" as const, itemId: "i1" } };
        },
      },
      { kind: "fetch", pageUrl: "https://github.com/" },
    );
    expect(fetched).toBe(false);
    expect(connectionReads).toBe(0);
    expect(res).toEqual({
      kind: "fetch",
      ok: true,
      recognition: expect.objectContaining({ ok: true, kind: "home", product: "github" }),
      outcome: { kind: "unfetchable" },
    });
  });

  it("passes a failure without a scope gap through with NO scopeGap key", async () => {
    const res = await handleFetch(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        fetchItem: async () => ({ ok: false as const, reason: "unreachable" as const }),
      },
      { kind: "fetch", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res).toEqual({
      kind: "fetch",
      ok: false,
      recognition: expect.objectContaining({ ok: true, label: "GitHub PR" }),
      reason: "unreachable",
    });
    expect("scopeGap" in res).toBe(false);
  });
});
