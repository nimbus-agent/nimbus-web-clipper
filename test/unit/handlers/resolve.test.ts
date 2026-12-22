// handleResolve: the gateway outcome for the page in the address bar.

import { describe, expect, it, test } from "vitest";
import { handleResolve } from "../../../src/background/handlers.ts";
import { AGENT_LANES, type FileResolution } from "../../../src/shared/types.ts";

describe("handleResolve", () => {
  const conn = {
    origin: "http://127.0.0.1:7474",
    token: "tok",
    label: "MacBook",
    pairedAt: 0,
  };
  const PR = "https://github.com/acme/web/pull/1/files";

  it("passes the recogniser's resolveUrl to the gateway and returns the outcome", async () => {
    const seen: string[] = [];
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => ({
          origin: "http://127.0.0.1:8765",
          token: "t",
          label: "MacBook",
        }),
        resolveItem: async (_o, _t, url) => {
          seen.push(url);
          return { ok: true, outcome: { kind: "not-indexed", fetchable: true } };
        },
        readConnectorHealth: async () => null,
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      // Note: recognise() preserves the query string deliberately — the gateway
      // owns canonicalisation, so the recogniser's resolveUrl (asserted below)
      // matches the raw pageUrl verbatim.
      { kind: "resolve", pageUrl: "https://github.com/a/b/pull/1?files=1" },
    );

    expect(seen).toEqual(["https://github.com/a/b/pull/1?files=1"]);
    expect(res).toEqual({
      kind: "resolve",
      ok: true,
      recognition: expect.objectContaining({ ok: true, label: "GitHub PR" }),
      outcome: { kind: "not-indexed", fetchable: true },
    });
  });

  it("keeps the recognition on an insufficient_scope failure", async () => {
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => ({
          origin: "http://127.0.0.1:8765",
          token: "t",
          label: "MacBook",
        }),
        resolveItem: async () => ({ ok: false, reason: "insufficient_scope" }),
        readConnectorHealth: async () => null,
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/a/b/pull/1" },
    );

    expect(res).toEqual({
      kind: "resolve",
      ok: false,
      recognition: expect.objectContaining({ ok: true, ref: "a/b #1" }),
      reason: "insufficient_scope",
    });
  });

  it("attaches the connection's own label to the scope gap from the 403", async () => {
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => ({
          origin: "http://127.0.0.1:8765",
          token: "t",
          label: "chrome",
        }),
        resolveItem: async () => ({
          ok: false,
          reason: "insufficient_scope",
          scopeGap: { required: "resolve", granted: ["clip", "briefs"] },
        }),
        readConnectorHealth: async () => null,
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/a/b/pull/1" },
    );

    expect(res).toEqual({
      kind: "resolve",
      ok: false,
      recognition: expect.objectContaining({ ok: true, ref: "a/b #1" }),
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "resolve", granted: ["clip", "briefs"] },
    });
  });

  // Unpaired: a token-bearing roster read is impossible, so no request at all and
  // no `offeredLanes` — the response is exactly what it was before summoned lanes.
  it("makes no gateway call for an unrecognised page when unpaired", async () => {
    let called = false;
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => null,
        resolveItem: async () => {
          called = true;
          return { ok: false, reason: "server_error" };
        },
        readConnectorHealth: async () => null,
        readAgentRoster: async () => {
          called = true;
          return { unavailable: true };
        },
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://example.com/whatever" },
    );

    expect(called).toBe(false);
    expect(res).toEqual({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
    });
  });

  // Paired: one roster read, so the palette and panel can offer a summoned lane on
  // a page no recogniser knows — and still no resolve.
  it("reads the roster, and only the roster, for an unrecognised page when paired", async () => {
    let resolves = 0;
    let rosterReads = 0;
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => ({
          origin: "http://127.0.0.1:8765",
          token: "t",
          label: "MacBook",
        }),
        resolveItem: async () => {
          resolves++;
          return { ok: false, reason: "server_error" };
        },
        readConnectorHealth: async () => null,
        readAgentRoster: async (origin, token) => {
          rosterReads++;
          expect([origin, token]).toEqual(["http://127.0.0.1:8765", "t"]);
          return { names: ["huddle", "glossary"], version: null };
        },
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://example.com/whatever" },
    );

    expect(resolves).toBe(0);
    expect(rosterReads).toBe(1);
    expect(res).toEqual({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
      offeredLanes: ["glossary", "huddle"],
    });
  });

  test("not paired short-circuits before the gateway call", async () => {
    let called = false;
    const res = await handleResolve(
      {
        getConnection: async () => null,
        getOrigins: async () => [],
        resolveItem: async () => {
          called = true;
          return { ok: true, outcome: { kind: "not-indexed", fetchable: true } };
        },
        readConnectorHealth: async () => null,
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: PR },
    );
    expect(called).toBe(false);
    expect(res).toMatchObject({ ok: false, reason: "not_paired" });
  });

  test("a configured self-hosted origin is used for recognition", async () => {
    let sent: string | null = null;
    await handleResolve(
      {
        getConnection: async () => conn,
        getOrigins: async () => [{ origin: "https://corp.example/jira", product: "jira" as const }],
        resolveItem: async (_o, _t, url) => {
          sent = url;
          return { ok: true, outcome: { kind: "not-indexed", fetchable: true } };
        },
        readConnectorHealth: async () => null,
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://corp.example/jira/browse/plat-9?x=1" },
    );
    expect(sent).toBe("https://corp.example/jira/browse/PLAT-9?x=1");
  });

  it("answers a home page without calling the gateway", async () => {
    let resolveCalls = 0;
    const deps = {
      getOrigins: async () => [],
      getConnection: async () => ({ origin: "http://127.0.0.1:7777", token: "t", label: "dev" }),
      resolveItem: async () => {
        resolveCalls += 1;
        return { ok: true as const, outcome: { kind: "not-indexed" as const, fetchable: false } };
      },
      readConnectorHealth: async () => null,
      readAgentRoster: async () => ({ unavailable: true as const }),
      resolveFile: async () => ({
        ok: true as const,
        resolution: { kind: "unsupported" as const },
      }),
    };

    const res = await handleResolve(deps, {
      kind: "resolve",
      pageUrl: "https://github.com/",
      title: "GitHub",
    });

    expect(resolveCalls).toBe(0);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.recognition.ok).toBe(true);
    if (!res.recognition.ok) return;
    expect(res.recognition.kind).toBe("home");
  });

  it("reports not_paired on a dashboard when unpaired, without calling resolve", async () => {
    let resolveCalls = 0;
    const deps = {
      getOrigins: async () => [],
      getConnection: async () => null,
      resolveItem: async () => {
        resolveCalls += 1;
        return { ok: true as const, outcome: { kind: "not-indexed" as const, fetchable: false } };
      },
      readConnectorHealth: async () => null,
      readAgentRoster: async () => ({ unavailable: true as const }),
      resolveFile: async () => ({
        ok: true as const,
        resolution: { kind: "unsupported" as const },
      }),
    };

    const res = await handleResolve(deps, {
      kind: "resolve",
      pageUrl: "https://github.com/",
      title: "GitHub",
    });

    expect(resolveCalls).toBe(0);
    expect(res).toMatchObject({ ok: false, reason: "not_paired" });
  });

  describe("a file page", () => {
    const FILE = "https://github.com/acme/web/blob/main/src/index.ts";
    const fileDeps = (resolution: FileResolution) => ({
      getOrigins: async () => [],
      getConnection: async () => conn,
      resolveItem: async () => {
        throw new Error("a file page must never reach the item resolver");
      },
      resolveFile: async () => ({ ok: true as const, resolution }),
      readConnectorHealth: async () => null,
      readAgentRoster: async () => ({ names: [...AGENT_LANES], version: "7.8.1" }),
    });

    it("sends the coordinate and never calls the item resolver", async () => {
      const seen: string[][] = [];
      const res = await handleResolve(
        {
          ...fileDeps({ kind: "found", path: "src/index.ts" }),
          resolveFile: async (_o, _t, service, repo, refAndPath) => {
            seen.push([service, repo, refAndPath]);
            return { ok: true, resolution: { kind: "found", path: "src/index.ts" } };
          },
        },
        { kind: "resolve", pageUrl: FILE },
      );
      expect(seen).toEqual([["github", "acme/web", "main/src/index.ts"]]);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.file).toEqual({ kind: "found", path: "src/index.ts" });
    });

    it.each(["remote_not_tracked", "file_not_indexed"] as const)(
      "carries the %s miss through as a value",
      async (reason) => {
        const res = await handleResolve(fileDeps({ kind: "miss", reason, repo: "acme/web" }), {
          kind: "resolve",
          pageUrl: FILE,
        });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        expect(res.file).toEqual({ kind: "miss", reason, repo: "acme/web" });
      },
    );

    it("reports a 403 through the shipped scope-gap path, with the connection label", async () => {
      // The population that hits this first: LEGACY_SCOPES is ["clip","briefs"], so every
      // browser paired before scopes lacks `resolve`. The label is what `scopeCommand`
      // needs to print `nimbus clip scopes <label> --set resolve`.
      const res = await handleResolve(
        {
          ...fileDeps({ kind: "unsupported" }),
          resolveFile: async () => ({
            ok: false as const,
            reason: "insufficient_scope" as const,
            scopeGap: { required: "resolve", granted: ["clip"] },
          }),
        },
        { kind: "resolve", pageUrl: FILE },
      );
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.reason).toBe("insufficient_scope");
      expect(res.scopeGap).toEqual({
        label: conn.label,
        required: "resolve",
        granted: ["clip"],
      });
    });

    it("reports a 403 with no scope detail with no scopeGap, never a fabricated one", async () => {
      const res = await handleResolve(
        {
          ...fileDeps({ kind: "unsupported" }),
          resolveFile: async () => ({ ok: false as const, reason: "insufficient_scope" as const }),
        },
        { kind: "resolve", pageUrl: FILE },
      );
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.reason).toBe("insufficient_scope");
      expect("scopeGap" in res).toBe(false);
    });

    it("degrades every other probe failure to unsupported, silently", async () => {
      // A gateway that is down is not a gateway that refused. The page stays recognised,
      // the header renders, and nothing is claimed about the file.
      const res = await handleResolve(
        {
          ...fileDeps({ kind: "unsupported" }),
          resolveFile: async () => ({ ok: false as const, reason: "unreachable" as const }),
        },
        { kind: "resolve", pageUrl: FILE },
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.file).toEqual({ kind: "unsupported" });
    });

    it("reads the probe and the roster concurrently", async () => {
      // Serialising them stacks the roster's 10s bound behind the probe's before a
      // header can render — the reason the other two branches already use Promise.all.
      const order: string[] = [];
      await handleResolve(
        {
          ...fileDeps({ kind: "found", path: "src/index.ts" }),
          resolveFile: async () => {
            order.push("probe:start");
            await Promise.resolve();
            order.push("probe:end");
            return { ok: true, resolution: { kind: "found", path: "src/index.ts" } };
          },
          readAgentRoster: async () => {
            order.push("roster:start");
            return { names: [...AGENT_LANES], version: "7.8.1" };
          },
        },
        { kind: "resolve", pageUrl: FILE },
      );
      expect(order.indexOf("roster:start")).toBeLessThan(order.indexOf("probe:end"));
    });
  });
});
