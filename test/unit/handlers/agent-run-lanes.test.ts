// Summoned, resource and service lanes, and which surface may run which lane.

import { describe, expect, it } from "vitest";
import { handleAgentRun, handleAgentState } from "../../../src/background/handlers.ts";

describe("handleAgentRun — a summoned lane takes nothing from the page", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };

  function deps(seen: Array<{ agent: string; params: unknown }>, subjects: unknown[] = []) {
    return {
      getOrigins: async () => {
        throw new Error("a summoned lane must not consult the recogniser's origins");
      },
      getConnection: async () => conn,
      resolveItem: async () => {
        throw new Error("a summoned lane must not resolve the page");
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

  // The throwing deps are the assertion: no origins read, no resolve.
  it("invokes huddle with an empty body on a page no recogniser knows", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const subjects: unknown[] = [];
    const res = await handleAgentRun(deps(seen, subjects), {
      kind: "agent-run",
      lane: "huddle",
      pageUrl: "https://wiki.internal.example/runbooks/deploy",
    });
    expect(res.state).toEqual({ kind: "running", runId: "r1" });
    expect(seen).toEqual([{ agent: "huddle", params: {} }]);
    expect(subjects).toEqual([{ kind: "summoned" }]);
  });

  it("invokes excellence with an empty body on a page no recogniser knows", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const subjects: unknown[] = [];
    const res = await handleAgentRun(deps(seen, subjects), {
      kind: "agent-run",
      lane: "excellence",
      pageUrl: "https://wiki.internal.example/runbooks/deploy",
      itemId: "forged-1",
    });
    expect(res.state).toEqual({ kind: "running", runId: "r1" });
    // Never `service`, `team` or `windowDays`.
    expect(seen).toEqual([{ agent: "excellence", params: {} }]);
    expect(subjects).toEqual([{ kind: "summoned" }]);
  });

  // The page reaches the gateway only as `pageUrl` on the message, which a summoned
  // lane never reads — and a picked item id, were a forged message to carry one,
  // is not forwarded either.
  it("sends none of the message's page fields", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    await handleAgentRun(deps(seen), {
      kind: "agent-run",
      lane: "huddle",
      pageUrl: "https://github.com/a/b/pull/1",
      itemId: "gh-1",
    });
    expect(seen[0]?.params).toEqual({});
  });

  it("still needs a pairing", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const res = await handleAgentRun(
      { ...deps(seen), getConnection: async () => null },
      { kind: "agent-run", lane: "huddle", pageUrl: "https://example.com" },
    );
    expect(res.state).toEqual({ kind: "failed", reason: "not_paired" });
    expect(seen).toEqual([]);
  });

  // One team catch-up, not one per tab: the gateway fans out to every paired
  // teammate, so a run started on page A must be the one page B polls.
  it("shares one run across pages", async () => {
    const stored: { subject: unknown; lane: string; state: unknown }[] = [];
    const runDeps = {
      ...deps([]),
      putRun: async (run: { subject: unknown; lane: string; state: unknown }) => {
        stored.push(run);
      },
    };
    await handleAgentRun(runDeps, {
      kind: "agent-run",
      lane: "huddle",
      pageUrl: "https://a.example/one",
    });
    const res = await handleAgentState(
      {
        ...runDeps,
        getRun: async (subject: unknown, lane: string) =>
          (stored.find(
            (r) => JSON.stringify(r.subject) === JSON.stringify(subject) && r.lane === lane,
          ) ?? null) as never,
      },
      { kind: "agent-state", lane: "huddle", pageUrl: "https://b.example/two" },
    );
    expect(res.state).toEqual({ kind: "running", runId: "r1" });
  });
});

describe("handleAgentRun — a resource lane sends the ref and nothing else", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };
  const REF = "arn:aws:s3:::legacy-reports";

  function deps(seen: Array<{ agent: string; params: unknown }>, subjects: unknown[] = []) {
    return {
      getOrigins: async () => {
        throw new Error("a resource lane must not consult the recogniser's origins");
      },
      getConnection: async () => conn,
      resolveItem: async () => {
        throw new Error("a resource lane must not resolve the page");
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

  it("invokes janitor with exactly the ref, on a page no recogniser knows", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const subjects: unknown[] = [];
    const res = await handleAgentRun(deps(seen, subjects), {
      kind: "agent-run",
      lane: "janitor",
      pageUrl: "https://console.aws.example/s3/buckets",
      resourceRef: REF,
    });
    expect(res.state).toEqual({ kind: "running", runId: "r1" });
    expect(seen).toEqual([{ agent: "janitor", params: { resourceRef: REF } }]);
    expect(subjects).toEqual([{ kind: "resource", ref: REF }]);
  });

  it("forwards none of the message's other inputs", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    await handleAgentRun(deps(seen), {
      kind: "agent-run",
      lane: "janitor",
      pageUrl: "https://github.com/a/b/pull/1",
      resourceRef: REF,
      itemId: "gh-1",
      term: "canary",
    });
    expect(seen[0]?.params).toEqual({ resourceRef: REF });
  });

  it("still needs a pairing", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const res = await handleAgentRun(
      { ...deps(seen), getConnection: async () => null },
      { kind: "agent-run", lane: "janitor", pageUrl: "https://example.com", resourceRef: REF },
    );
    expect(res.state).toEqual({ kind: "failed", reason: "not_paired" });
    expect(seen).toEqual([]);
  });

  // Like `no_term`: the missing input is named first, even unpaired.
  it("reports no_resource for a forged message without a ref, before pairing", async () => {
    const seen: Array<{ agent: string; params: unknown }> = [];
    const res = await handleAgentRun(
      { ...deps(seen), getConnection: async () => null },
      { kind: "agent-run", lane: "janitor", pageUrl: "https://example.com" },
    );
    expect(res.state).toEqual({ kind: "failed", reason: "no_resource" });
    expect(seen).toEqual([]);
  });

  it("keeps two refs apart in the cache", async () => {
    const subjects: unknown[] = [];
    for (const ref of ["i-0aaa111", "i-0bbb222"]) {
      await handleAgentRun(deps([], subjects), {
        kind: "agent-run",
        lane: "janitor",
        pageUrl: "https://example.com",
        resourceRef: ref,
      });
    }
    expect(subjects).toEqual([
      { kind: "resource", ref: "i-0aaa111" },
      { kind: "resource", ref: "i-0bbb222" },
    ]);
  });

  it("shares one ref's run across pages", async () => {
    const stored: { subject: unknown; lane: string; state: unknown }[] = [];
    const runDeps = {
      ...deps([]),
      putRun: async (run: { subject: unknown; lane: string; state: unknown }) => {
        stored.push(run);
      },
    };
    await handleAgentRun(runDeps, {
      kind: "agent-run",
      lane: "janitor",
      pageUrl: "https://a.example/one",
      resourceRef: REF,
    });
    const res = await handleAgentState(
      {
        ...runDeps,
        getRun: async (subject: unknown, lane: string) =>
          (stored.find(
            (r) => JSON.stringify(r.subject) === JSON.stringify(subject) && r.lane === lane,
          ) ?? null) as never,
      },
      { kind: "agent-state", lane: "janitor", pageUrl: "https://b.example/two", resourceRef: REF },
    );
    expect(res.state).toEqual({ kind: "running", runId: "r1" });
  });
});

describe("service lanes on a home page", () => {
  it("invokes with the service and never calls resolve", async () => {
    let resolveCalls = 0;
    const invoked: Array<{ agent: string; params: unknown }> = [];
    const deps = {
      getOrigins: async () => [
        { origin: "https://jenkins.corp.example", product: "jenkins" as const },
      ],
      getConnection: async () => ({ origin: "http://127.0.0.1:7777", token: "t", label: "dev" }),
      resolveItem: async () => {
        resolveCalls += 1;
        throw new Error("resolve must not be called on a home page");
      },
      readAgentRoster: async () => ({ unavailable: true as const }),
      invokeAgent: async (_o: string, _t: string, agent: string, params: unknown) => {
        invoked.push({ agent, params });
        return { ok: true as const, runId: "run_1" };
      },
      getRun: async () => null,
      putRun: async () => undefined,
    };

    const res = await handleAgentRun(deps, {
      kind: "agent-run",
      lane: "catchup",
      pageUrl: "https://jenkins.corp.example/",
    });

    expect(resolveCalls).toBe(0);
    expect(invoked).toEqual([{ agent: "catchup", params: { service: "jenkins" } }]);
    expect(res.state).toEqual({ kind: "running", runId: "run_1" });
  });

  it("caches a service run under the service, not a page", async () => {
    const puts: unknown[] = [];
    const deps = {
      getOrigins: async () => [],
      getConnection: async () => ({ origin: "http://127.0.0.1:7777", token: "t", label: "dev" }),
      resolveItem: async () => {
        throw new Error("unused");
      },
      readAgentRoster: async () => ({ unavailable: true as const }),
      invokeAgent: async () => ({ ok: true as const, runId: "run_2" }),
      getRun: async () => null,
      putRun: async (r: unknown) => {
        puts.push(r);
      },
    };

    await handleAgentRun(deps, {
      kind: "agent-run",
      lane: "decisions",
      pageUrl: "https://github.com/",
    });

    expect(puts).toEqual([
      {
        subject: { kind: "service", service: "github" },
        lane: "decisions",
        runId: "run_2",
        state: { kind: "running", runId: "run_2" },
      },
    ]);
  });

  it("replays a cached service answer without a second invoke", async () => {
    let invokes = 0;
    const deps = {
      getOrigins: async () => [],
      getConnection: async () => ({ origin: "http://127.0.0.1:7777", token: "t", label: "dev" }),
      resolveItem: async () => {
        throw new Error("unused");
      },
      readAgentRoster: async () => ({ unavailable: true as const }),
      invokeAgent: async () => {
        invokes += 1;
        return { ok: true as const, runId: "run_3" };
      },
      getRun: async () => ({
        subject: { kind: "service" as const, service: "github" },
        lane: "catchup" as const,
        runId: "run_old",
        state: { kind: "done" as const, brief: "Yesterday: 3 merges." },
        expiresAtMs: Number.MAX_SAFE_INTEGER,
      }),
      putRun: async () => undefined,
    };

    const res = await handleAgentRun(deps, {
      kind: "agent-run",
      lane: "catchup",
      pageUrl: "https://github.com/",
    });

    expect(invokes).toBe(0);
    expect(res.state).toEqual({ kind: "done", brief: "Yesterday: 3 merges." });
  });

  it("refuses a service lane when the page is not recognised", async () => {
    const deps = {
      getOrigins: async () => [],
      getConnection: async () => ({ origin: "http://127.0.0.1:7777", token: "t", label: "dev" }),
      resolveItem: async () => {
        throw new Error("unused");
      },
      readAgentRoster: async () => ({ unavailable: true as const }),
      invokeAgent: async () => {
        throw new Error("must not invoke");
      },
      getRun: async () => null,
      putRun: async () => undefined,
    };

    const res = await handleAgentRun(deps, {
      kind: "agent-run",
      lane: "catchup",
      pageUrl: "https://example.com/whatever",
    });

    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
  });
});

describe("lane/surface pairing enforcement", () => {
  // `LANE_SURFACES` gates which lanes the panel ever renders per surface — the
  // panel would never send this pair. But `agent-run` arrives from a content
  // script, and `isAgentRunRequest` validates only that `lane` is an `AgentLane`
  // and `pageUrl` a string, never the pairing between them — so the handler must
  // enforce it itself. `invokeAgent` (and `getConnection`/`resolveItem`) throw
  // below so a leak past the gate cannot pass silently.

  it("refuses impact requested on a dashboard, never invoking", async () => {
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => {
          throw new Error("must not read the connection");
        },
        resolveItem: async () => {
          throw new Error("must not resolve");
        },
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          throw new Error("must not invoke");
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/" },
    );

    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
  });

  it("refuses catchup requested on a resolved pull-request URL, never invoking", async () => {
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => {
          throw new Error("must not read the connection");
        },
        resolveItem: async () => {
          throw new Error("must not resolve");
        },
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          throw new Error("must not invoke");
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "catchup", pageUrl: "https://github.com/a/b/pull/1" },
    );

    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
  });
});
