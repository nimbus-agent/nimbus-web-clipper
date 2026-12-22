// Runs whose subject is not just the page: a PR's expert, a picked candidate, an incident, a term.

import { describe, expect, it } from "vitest";
import { type AgentRunDeps, handleAgentRun } from "../../../src/background/handlers.ts";
import { AGENT_LANES } from "../../../src/shared/types.ts";

// `expert`/`pr` is `item-preferred` (`itemArmPolicy`, agents-capability.ts): never
// withheld, but sharpened to `itemUrl` once the roster proves the gateway meets
// `ITEM_ARM_FLOOR`. The `handleAgentRun` tests in the other agent-run files inject a
// `readAgentRoster` that answers `unavailable` (the pre-existing, honest default),
// so none of them exercise this fork — it needs its own fixture with a title that
// differs from every other lane's, so a wrong-arm assertion cannot pass by
// coincidence with a shared fixture.
describe("expert on a pull request", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };
  const item = {
    id: "gh-1",
    service: "github",
    type: "pr",
    title: "Add retry to the client",
    url: "https://github.com/acme/web/pull/1",
    modifiedAt: 1,
  };
  const PR = "https://github.com/acme/web/pull/1";

  // Not a pre-existing helper — built on the `handleAgentRun` harness for
  // this task, capturing what the injected `invokeAgent` dep received.
  async function runAndCaptureParams(opts: {
    lane: "expert";
    pageUrl: string;
    rosterVersion: string | null;
  }): Promise<unknown> {
    const seen: unknown[] = [];
    await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        invokeAgent: async (_o: string, _t: string, _agent: string, params: unknown) => {
          seen.push(params);
          return { ok: true as const, runId: "r1" };
        },
        // A roster that answers WITH a version, not `unavailable` — 7.5.0 and
        // 7.6.0 both serve the roster and simply say nothing about themselves.
        readAgentRoster: async () => ({ names: [...AGENT_LANES], version: opts.rosterVersion }),
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: opts.lane, pageUrl: opts.pageUrl },
    );
    return seen[0];
  }

  it("sends the item arm when the gateway meets the floor", async () => {
    const params = await runAndCaptureParams({
      lane: "expert",
      pageUrl: PR,
      rosterVersion: "7.8.1",
    });
    expect(params).toEqual({ itemUrl: "https://github.com/acme/web/pull/1" });
  });

  it("keeps the title arm below the floor, rather than withholding the lane", async () => {
    // 7.5.0 and 7.6.0 HAVE the arm and report no version, so they fail closed. A
    // straight switch would withhold a working, shipped lane from all of them.
    const params = await runAndCaptureParams({
      lane: "expert",
      pageUrl: PR,
      rosterVersion: null,
    });
    expect(params).toEqual({ topicOrFile: "Add retry to the client" });
  });
});

describe("handleAgentRun — a candidate the user picked (C2.5)", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };
  const candidates = [
    { id: "gh-1", service: "github", type: "pr", title: "One", url: null },
    { id: "gh-2", service: "github", type: "pr", title: "Two", url: null },
  ];
  const ambiguous = {
    ok: true as const,
    outcome: { kind: "ambiguous" as const, candidates, fetchable: false, truncated: false },
  };

  function deps(seen: Array<{ params: unknown }>, subjects: Array<unknown> = []) {
    return {
      getOrigins: async () => [],
      getConnection: async () => conn,
      resolveItem: async () => ambiguous,
      readAgentRoster: async () => ({ unavailable: true as const }),
      invokeAgent: async (_o: string, _t: string, _agent: string, params: unknown) => {
        seen.push({ params });
        return { ok: true as const, runId: "r1" };
      },
      getRun: async () => null,
      putRun: async (run: { subject: unknown }) => {
        subjects.push(run.subject);
      },
    };
  }

  it("answers about the picked candidate instead of refusing the ambiguity", async () => {
    const seen: Array<{ params: unknown }> = [];
    const subjects: unknown[] = [];
    const res = await handleAgentRun(deps(seen, subjects), {
      kind: "agent-run",
      lane: "expert",
      pageUrl: "https://github.com/a/b/pull/1",
      itemId: "gh-2",
    });
    expect(res.state).toEqual({ kind: "running", runId: "r1" });
    // The PICKED candidate's title, not the first one's — the whole point.
    expect(seen[0]?.params).toEqual({ topicOrFile: "Two" });
    // And it caches under that item, so the answer cannot leak to its sibling.
    expect(subjects[0]).toEqual({ kind: "item", id: "gh-2" });
  });

  // The id comes from a content script. An id the gateway never offered is
  // refused exactly like any other unverified cross-boundary value.
  it("refuses an id that is not among the candidates this resolve produced", async () => {
    const seen: Array<{ params: unknown }> = [];
    const res = await handleAgentRun(deps(seen), {
      kind: "agent-run",
      lane: "expert",
      pageUrl: "https://github.com/a/b/pull/1",
      itemId: "gh-999",
    });
    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
    expect(seen).toEqual([]);
  });

  it("still refuses an ambiguous page when no candidate was picked", async () => {
    const seen: Array<{ params: unknown }> = [];
    const res = await handleAgentRun(deps(seen), {
      kind: "agent-run",
      lane: "expert",
      pageUrl: "https://github.com/a/b/pull/1",
    });
    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
    expect(seen).toEqual([]);
  });
});

// C11.2. `POST /v1/agents/oncall` takes the incident's ITEM ID under `incidentId`
// (`requireOncallParams` upstream) — not its URL, and nothing alongside it.
describe("handleAgentRun — the oncall lane names its incident", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };
  const pageUrl = "https://acmeco.pagerduty.com/incidents/PT4KHLK";
  const incident = {
    id: "pd-PT4KHLK",
    service: "pagerduty",
    type: "incident",
    title: "db down",
    url: pageUrl,
    modifiedAt: 1,
  };

  function deps(
    resolveItem: AgentRunDeps["resolveItem"],
    seen: Array<{ agent: string; params: unknown }>,
  ) {
    return {
      getOrigins: async () => [],
      getConnection: async () => conn,
      resolveItem,
      readAgentRoster: async () => ({ names: ["oncall"], version: null }),
      invokeAgent: async (_o: string, _t: string, agent: string, params: unknown) => {
        seen.push({ agent, params });
        return { ok: true as const, runId: "r1" };
      },
      getRun: async () => null,
      putRun: async () => undefined,
    };
  }

  it("oncall on an incident sends exactly { incidentId }", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    await handleAgentRun(
      deps(
        async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item: incident, matchKind: "exact" as const },
        }),
        seen,
      ),
      { kind: "agent-run", lane: "oncall", pageUrl },
    );
    expect(seen).toEqual([{ agent: "oncall", params: { incidentId: "pd-PT4KHLK" } }]);
  });

  it("oncall on an ambiguous incident sends the picked candidate's id", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const candidates = [
      { id: "pd-A", service: "pagerduty", type: "incident", title: "One", url: null },
      { id: "pd-B", service: "pagerduty", type: "incident", title: "Two", url: null },
    ];
    await handleAgentRun(
      deps(
        async () => ({
          ok: true as const,
          outcome: { kind: "ambiguous" as const, candidates, fetchable: false, truncated: false },
        }),
        seen,
      ),
      { kind: "agent-run", lane: "oncall", pageUrl, itemId: "pd-B" },
    );
    expect(seen).toEqual([{ agent: "oncall", params: { incidentId: "pd-B" } }]);
  });
});

describe("handleAgentRun — the glossary lane takes a term", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };

  function deps(seen: Array<{ agent: string; params: unknown }>, subjects: unknown[] = []) {
    return {
      getOrigins: async () => {
        throw new Error("a term lane must not consult the recogniser's origins");
      },
      getConnection: async () => conn,
      resolveItem: async () => {
        throw new Error("a term lane must not resolve the page");
      },
      readAgentRoster: async () => ({ unavailable: true as const }),
      invokeAgent: async (_o: string, _t: string, agent: string, params: unknown) => {
        seen.push({ agent, params });
        return { ok: true as const, runId: "r1" };
      },
      getRun: async () => null,
      putRun: async (run: { subject: unknown }) => {
        subjects.push(run.subject);
      },
    };
  }

  // The decision this lane turns on: `POST /v1/agents/glossary` takes `{term}`
  // and no URL, so the recogniser gate — which exists to decide which page URLs
  // may reach the gateway — has nothing to gate. Both throwing deps above are
  // the assertion; reaching either would fail the test.
  it("answers on a page the recogniser would reject, with no resolve call", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const subjects: unknown[] = [];
    const res = await handleAgentRun(deps(seen, subjects), {
      kind: "agent-run",
      lane: "glossary",
      pageUrl: "https://wiki.internal.example/runbooks/deploy",
      term: "blast radius",
    });
    expect(res.state).toEqual({ kind: "running", runId: "r1" });
    expect(seen[0]).toEqual({ agent: "glossary", params: { term: "blast radius" } });
    expect(subjects[0]).toEqual({ kind: "term", term: "blast radius" });
  });

  it("still needs a pairing", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const res = await handleAgentRun(
      { ...deps(seen), getConnection: async () => null },
      { kind: "agent-run", lane: "glossary", pageUrl: "https://example.com", term: "canary" },
    );
    expect(res.state).toEqual({ kind: "failed", reason: "not_paired" });
    expect(seen).toEqual([]);
  });

  // Unreachable from the shipped UI — the panel materialises the lane only once
  // a term exists — so this is the answer to a forged message. `no_term` and not
  // `not_resolved`: the page is not what is missing.
  it("reports no_term when a forged message omits the term", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const res = await handleAgentRun(deps(seen), {
      kind: "agent-run",
      lane: "glossary",
      pageUrl: "https://example.com",
    });
    expect(res.state).toEqual({ kind: "failed", reason: "no_term" });
    expect(seen).toEqual([]);
  });

  it("keeps two terms apart in the cache", async () => {
    const subjects: unknown[] = [];
    const seen: Array<{ agent: string; params: unknown }> = [];
    await handleAgentRun(deps(seen, subjects), {
      kind: "agent-run",
      lane: "glossary",
      pageUrl: "https://example.com",
      term: "canary",
    });
    await handleAgentRun(deps(seen, subjects), {
      kind: "agent-run",
      lane: "glossary",
      pageUrl: "https://example.com",
      term: "blast radius",
    });
    expect(subjects).toEqual([
      { kind: "term", term: "canary" },
      { kind: "term", term: "blast radius" },
    ]);
  });
});
