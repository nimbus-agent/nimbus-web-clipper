// handleAgentRun: which agent parameters each page and lane produces, and when it calls at all.

import { describe, expect, it } from "vitest";
import { handleAgentRun } from "../../../src/background/handlers.ts";

describe("handleAgentRun", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };
  const item = {
    id: "gh-1",
    service: "github",
    type: "pr",
    title: "Cache it",
    url: "https://github.com/a/b/pull/1",
    modifiedAt: 1,
  };

  it("makes NO gateway call for an unrecognised page", async () => {
    let called = false;
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          called = true;
          return { ok: false as const, reason: "server_error" as const };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://example.com/x" },
    );
    expect(called).toBe(false);
    expect(res).toMatchObject({ kind: "agent-state", lane: "impact" });
    // `not_resolved`, never `unsupported`: a page condition, not a gateway one —
    // a weaker `toMatchObject({kind:"failed"})` alone would pass either way.
    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
  });

  // The roster read is one extra loopback GET per lane expansion. Its failure is
  // `unavailable`, never a throw: the lane must still run, on the arm it would
  // use for a gateway whose version is unknown (`topicOrFile` for expert on a PR).
  it("a roster read that REJECTS still runs expert on a PR, on topicOrFile", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => {
          throw new Error("ECONNRESET");
        },
        invokeAgent: async (_o: string, _t: string, agent: string, params: unknown) => {
          seen.push({ agent, params });
          return { ok: true as const, runId: "r9" };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "expert", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(seen).toEqual([{ agent: "expert", params: { topicOrFile: "Cache it" } }]);
    expect(res).toEqual({
      kind: "agent-state",
      lane: "expert",
      state: { kind: "running", runId: "r9" },
    });
  });

  it("sends impact the page URL and expert the item title", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    // The brief's parameter is unused inside the factory itself — each caller
    // below passes the matching `req.lane`, so it's kept for readability at the
    // call sites and prefixed to satisfy noUnusedFunctionParameters.
    const deps = (_lane: "impact" | "expert") => ({
      getOrigins: async () => [],
      getConnection: async () => conn,
      resolveItem: async () => ({
        ok: true as const,
        outcome: { kind: "found" as const, item, matchKind: "exact" as const },
      }),
      readAgentRoster: async () => ({ unavailable: true as const }),
      invokeAgent: async (_o: string, _t: string, agent: string, params: unknown) => {
        seen.push({ agent, params });
        return { ok: true as const, runId: "r1" };
      },
      getRun: async () => null,
      putRun: async () => undefined,
    });
    await handleAgentRun(deps("impact"), {
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://github.com/a/b/pull/1",
    });
    await handleAgentRun(deps("expert"), {
      kind: "agent-run",
      lane: "expert",
      pageUrl: "https://github.com/a/b/pull/1",
    });

    expect(seen[0]).toEqual({
      agent: "impact",
      params: { fileOrPrUrl: "https://github.com/a/b/pull/1" },
    });
    expect(seen[1]).toEqual({ agent: "expert", params: { topicOrFile: "Cache it" } });
  });

  // The three item lanes on an issue. Each sends the page URL under `itemUrl` —
  // upstream's arm name, mutually exclusive with prUrl / topicOrFile / service.
  //
  // A local deps factory rather than a file-level fixture, and the URL is one
  // the `recognise/` tests pin: a URL the recogniser rejects would make every one of
  // these pass for the wrong reason, failing at `not_resolved` before any param is
  // built.
  //
  // The Jira page is deliberately NOT already canonical. Its key is lower-cased
  // and it carries a query string, so `recognise` upper-cases the key on its way
  // to `resolveUrl` (`jira.ts`) and the two strings differ — which is the only
  // reason this case can tell `resolveUrl` from the raw `pageUrl` at all. Spec
  // §2.1 requires the byte-identical `resolveUrl`, and with three already-canonical
  // URLs every one of these would pass for a build that sent either. The
  // neighbouring `why`-on-a-PR test carries a sub-tab segment and a query for
  // exactly the same reason. (Note what Jira does NOT do: the query survives —
  // canonicalisation is the gateway's job — so the case difference is the whole
  // signal here.)
  const ITEM_PAGES = [
    [
      "a Jira issue",
      "https://acme.atlassian.net/browse/plat-91?filter=1",
      "https://acme.atlassian.net/browse/PLAT-91?filter=1",
    ],
    [
      "a Linear issue",
      "https://linear.app/acme/issue/ENG-123/fix-the-thing",
      "https://linear.app/acme/issue/ENG-123/fix-the-thing",
    ],
    [
      "a PagerDuty incident",
      "https://acmeco.pagerduty.com/incidents/PT4KHLK",
      "https://acmeco.pagerduty.com/incidents/PT4KHLK",
    ],
  ] as const;

  const itemLaneCases = (["why", "expert", "ownership"] as const).flatMap((lane) =>
    ITEM_PAGES.map(([where, pageUrl, itemUrl]) => ({ lane, where, pageUrl, itemUrl })),
  );

  it.each(itemLaneCases)("sends $lane an itemUrl on $where", async ({ lane, pageUrl, itemUrl }) => {
    const invoked: unknown[] = [];
    await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async (_o: string, _t: string, _agent: string, params: unknown) => {
          invoked.push(params);
          return { ok: true as const, runId: "r1" };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane, pageUrl },
    );
    expect(invoked).toEqual([{ itemUrl }]);
  });

  // §4.3: a page that resolves to nothing is a condition of the PAGE, and it is
  // already spelled. The item lanes reuse `not_resolved` rather than inventing a
  // second vocabulary for the same fact.
  it("reports not_resolved for an item lane on an unindexed issue", async () => {
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "not-indexed" as const, fetchable: true },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          throw new Error("must not invoke for a page that resolves to nothing");
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "why", pageUrl: "https://acme.atlassian.net/browse/PLAT-91" },
    );
    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
  });

  // Unchanged, and the point of carrying the surface: same lane, same `item`
  // scope, different arm — a PR page has served `prUrl` for releases, so widening
  // the table must not move it. `impact`'s and `expert`'s PR arms are pinned by
  // "sends impact the page URL and expert the item title" above, and `why`'s by
  // the test below.
  it("still sends ownership a service on a dashboard, not an itemUrl", async () => {
    const invoked: Array<{ agent: string; params: unknown }> = [];
    await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => {
          throw new Error("must not resolve on a dashboard");
        },
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async (_o: string, _t: string, agent: string, params: unknown) => {
          invoked.push({ agent, params });
          return { ok: true as const, runId: "r1" };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "ownership", pageUrl: "https://github.com/" },
    );
    expect(invoked).toEqual([{ agent: "ownership", params: { service: "github" } }]);
  });

  // A file page has no indexed item to resolve to — `resolveForAgent` takes the
  // `forgeFile` branch and never calls `resolveItem` at all. Pins the forge params
  // `invokeAgent` actually receives (a swapped repo/refAndPath or a dropped service
  // would still pass a test that only checked `resolveCalls`) and the cache
  // subject the run is stored under, so a regression that quietly fell back to
  // resolving the file as an item — or sent the wrong forge coordinate — fails here.
  it("never resolves a file page as an indexed item", async () => {
    let resolveCalls = 0;
    const invoked: Array<{ agent: string; params: unknown }> = [];
    const puts: unknown[] = [];
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => {
          resolveCalls += 1;
          return { ok: true as const, outcome: { kind: "not-indexed" as const, fetchable: false } };
        },
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async (_o: string, _t: string, agent: string, params: unknown) => {
          invoked.push({ agent, params });
          return { ok: true as const, runId: "r1" };
        },
        getRun: async () => null,
        putRun: async (run) => {
          puts.push(run);
        },
      },
      {
        kind: "agent-run",
        lane: "impact",
        pageUrl: "https://github.com/acme/web/blob/main/src/index.ts",
      },
    );
    expect(resolveCalls).toBe(0);
    expect(res.state.kind).not.toBe("failed");
    expect(invoked).toEqual([
      {
        agent: "impact",
        params: { service: "github", repo: "acme/web", refAndPath: "main/src/index.ts" },
      },
    ]);
    expect(puts).toEqual([
      {
        subject: { kind: "file", repo: "acme/web", refAndPath: "main/src/index.ts" },
        lane: "impact",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
      },
    ]);
  });

  it("the why lane is asked with the page's PR URL, not the item title, and unnormalised", async () => {
    // Same URL impact receives. Sending `topicOrFile` here would be the
    // wrong-question-wrong-input bug LANE_RULES exists to prevent, one layer
    // down. The sub-tab segment and query string are deliberate, not
    // incidental: `resolveUrl` must arrive at the gateway byte-identical to
    // what recognise() produced (spec §2.1) — a pageUrl that already happened
    // to be canonical would let a trimming or query-stripping implementation
    // pass this test by accident.
    const seen: Array<{ agent: string; params: unknown }> = [];
    await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async (_o: string, _t: string, agent: string, params: unknown) => {
          seen.push({ agent, params });
          return { ok: true as const, runId: "r1" };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      {
        kind: "agent-run",
        lane: "why",
        pageUrl: "https://github.com/a/b/pull/1/files?w=1",
      },
    );

    expect(seen[0]).toEqual({
      agent: "why",
      params: { prUrl: "https://github.com/a/b/pull/1/files?w=1" },
    });
  });

  it("does not re-invoke when a cached done run exists", async () => {
    let called = false;
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          called = true;
          return { ok: true as const, runId: "r2" };
        },
        getRun: async () => ({
          subject: { kind: "item" as const, id: "gh-1" },
          lane: "impact" as const,
          runId: "r1",
          state: { kind: "done" as const, brief: "b" },
          expiresAtMs: 9e15,
        }),
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(called).toBe(false);
    expect(res.state).toEqual({ kind: "done", brief: "b" });
  });

  // A cached `failed` must NOT short-circuit — unlike `done`/`running` above —
  // or the Re-run button `AgentError`'s doc comment promises ("one state, one
  // Re-run") would be inert until the 10-minute TTL expires.
  it("DOES re-invoke when a cached failed run exists (Re-run must stay live)", async () => {
    let called = false;
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          called = true;
          return { ok: true as const, runId: "r-rerun" };
        },
        getRun: async () => ({
          subject: { kind: "item" as const, id: "gh-1" },
          lane: "impact" as const,
          runId: "r1",
          state: { kind: "failed" as const, reason: "stale" as const },
          expiresAtMs: 9e15,
        }),
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(called).toBe(true);
    expect(res.state).toEqual({ kind: "running", runId: "r-rerun" });
  });

  it("refuses when the page resolves to a miss — there is no item to ask about", async () => {
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "not-indexed" as const, fetchable: true },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          throw new Error("must not be called");
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res.state).toMatchObject({ kind: "failed" });
    // A resolve miss is a page condition, not a gateway one — `not_resolved`.
    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
  });

  it("short-circuits before resolving when not paired", async () => {
    let resolveCalled = false;
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => null,
        resolveItem: async () => {
          resolveCalled = true;
          return { ok: true as const, outcome: { kind: "not-indexed" as const, fetchable: true } };
        },
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          throw new Error("must not be called");
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(resolveCalled).toBe(false);
    expect(res.state).toEqual({ kind: "failed", reason: "not_paired" });
  });
});
