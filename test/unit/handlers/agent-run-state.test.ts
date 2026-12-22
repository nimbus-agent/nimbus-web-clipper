// What an agent run persists, how busy and scope refusals are reported, and handleAgentState.

import { describe, expect, it, vi } from "vitest";
import { handleAgentRun, handleAgentState } from "../../../src/background/handlers.ts";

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

  it("persists a running state under the resolved item's id and lane", async () => {
    const puts: unknown[] = [];
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => ({ ok: true as const, runId: "r9" }),
        getRun: async () => null,
        putRun: async (run) => {
          puts.push(run);
        },
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(puts).toEqual([
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "impact",
        runId: "r9",
        state: { kind: "running", runId: "r9" },
      },
    ]);
    expect(res.state).toEqual({ kind: "running", runId: "r9" });
  });

  // Behaviour 4: on `busy` the handler waits the given `retryAfterMs` and retries
  // exactly once. Fake timers stand in for the real wait so the test stays fast.
  //
  // A DIFFERENT, sharper reason to reach for `vi.useFakeTimers()` lives in
  // test/unit/service-worker/, not here: this file drives `handleAgentRun`
  // directly against injected stub `deps`, so nothing here ever schedules a real
  // timer. But driving the SAME `agent-run` message through the real service
  // worker (test/unit/service-worker/) makes a successful invoke persist a `running`
  // state, and agentRunDeps.putRun's side effect there starts the in-worker poll
  // loop with a genuine `setTimeout`. `vi.resetModules()` between tests does not
  // cancel that pending real timer — leave it unguarded and it can fire during a
  // LATER, unrelated test, hitting whatever `chrome`/`fetch` mock happens to be
  // active then and non-deterministically breaking a `not.toHaveBeenCalled()`
  // assertion there. Any new test under test/unit/service-worker/ that drives a
  // successful `agent-run` must wrap it in `vi.useFakeTimers()` / `vi.useRealTimers()`
  // for that reason — see the existing agent-run tests there for the pattern.
  it("on busy, waits retryAfterMs and retries once, then succeeds if the retry does", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const promise = handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          calls++;
          return calls === 1
            ? { ok: false as const, reason: "busy" as const, retryAfterMs: 1000 }
            : { ok: true as const, runId: "r-retry" };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    await vi.advanceTimersByTimeAsync(1000);
    const res = await promise;
    vi.useRealTimers();

    expect(calls).toBe(2);
    expect(res.state).toEqual({ kind: "running", runId: "r-retry" });
  });

  // A second 429 within the retry window means genuine contention, not something
  // a longer wait would fix — report server_error rather than backing off again.
  it("on a second busy, reports server_error rather than retrying again", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const promise = handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          calls++;
          return { ok: false as const, reason: "busy" as const, retryAfterMs: 1000 };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    await vi.advanceTimersByTimeAsync(1000);
    const res = await promise;
    vi.useRealTimers();

    expect(calls).toBe(2);
    expect(res.state).toEqual({ kind: "failed", reason: "server_error" });
  });

  // Only a SECOND `busy` collapses to `server_error` — any other retry failure is
  // the real answer and must be reported as itself, scope gap included. Collapsing
  // a 403 here would strip the guidance that actually fixes it.
  it("on a first busy then a 403 with a scope gap, reports the 403 (not server_error)", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const promise = handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          calls++;
          return calls === 1
            ? { ok: false as const, reason: "busy" as const, retryAfterMs: 1000 }
            : {
                ok: false as const,
                reason: "insufficient_scope" as const,
                scopeGap: { required: "agents", granted: ["clip", "resolve"] },
              };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    await vi.advanceTimersByTimeAsync(1000);
    const res = await promise;
    vi.useRealTimers();

    expect(calls).toBe(2);
    expect(res.state).toEqual({
      kind: "failed",
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "agents", granted: ["clip", "resolve"] },
    });
  });

  // Same shape, a transport failure instead of a scope failure — e.g. the gateway
  // restarted between the two attempts. Also must not collapse to server_error.
  it("on a first busy then unreachable, reports unreachable (not server_error)", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const promise = handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => {
          calls++;
          return calls === 1
            ? { ok: false as const, reason: "busy" as const, retryAfterMs: 1000 }
            : { ok: false as const, reason: "unreachable" as const };
        },
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    await vi.advanceTimersByTimeAsync(1000);
    const res = await promise;
    vi.useRealTimers();

    expect(calls).toBe(2);
    expect(res.state).toEqual({ kind: "failed", reason: "unreachable" });
  });

  it("attaches the device label to a 403's scope gap from invokeAgent", async () => {
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => ({
          ok: false as const,
          reason: "insufficient_scope" as const,
          scopeGap: { required: "agents", granted: ["clip", "resolve"] },
        }),
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res.state).toEqual({
      kind: "failed",
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "agents", granted: ["clip", "resolve"] },
    });
  });

  it("a 403 with no scope detail produces a failed state with no scopeGap, never a fabricated one", async () => {
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        readAgentRoster: async () => ({ unavailable: true as const }),
        invokeAgent: async () => ({ ok: false as const, reason: "insufficient_scope" as const }),
        getRun: async () => null,
        putRun: async () => undefined,
      },
      { kind: "agent-run", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res.state).toEqual({ kind: "failed", reason: "insufficient_scope" });
    expect("scopeGap" in res.state).toBe(false);
  });

  it("attaches the device label to a 403's scope gap from resolveItem too", async () => {
    const res = await handleAgentRun(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: false as const,
          reason: "insufficient_scope" as const,
          scopeGap: { required: "resolve", granted: ["clip"] },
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
    expect(res.state).toEqual({
      kind: "failed",
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "resolve", granted: ["clip"] },
    });
  });
});

describe("handleAgentState", () => {
  const conn = { origin: "http://127.0.0.1:8765", token: "t", label: "chrome", pairedAt: 0 };
  const item = {
    id: "gh-1",
    service: "github",
    type: "pr",
    title: "Cache it",
    url: "https://github.com/a/b/pull/1",
    modifiedAt: 1,
  };

  it("is read-only: never calls invokeAgent-shaped behaviour, just reads the cache", async () => {
    const res = await handleAgentState(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        getRun: async () => ({
          subject: { kind: "item" as const, id: "gh-1" },
          lane: "impact" as const,
          runId: "r1",
          state: { kind: "running" as const, runId: "r1" },
          expiresAtMs: 9e15,
        }),
      },
      { kind: "agent-state", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "running", runId: "r1" },
    });
  });

  it("reports collapsed when no run has ever started", async () => {
    const res = await handleAgentState(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: true as const,
          outcome: { kind: "found" as const, item, matchKind: "exact" as const },
        }),
        getRun: async () => null,
      },
      { kind: "agent-state", lane: "expert", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res).toEqual({ kind: "agent-state", lane: "expert", state: { kind: "collapsed" } });
  });

  it("makes NO gateway call for an unrecognised page", async () => {
    let getRunCalled = false;
    const res = await handleAgentState(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => {
          throw new Error("must not be called");
        },
        getRun: async () => {
          getRunCalled = true;
          return null;
        },
      },
      { kind: "agent-state", lane: "impact", pageUrl: "https://example.com/x" },
    );
    expect(getRunCalled).toBe(false);
    expect(res.state).toEqual({ kind: "failed", reason: "not_resolved" });
  });

  it("attaches the device label to a resolve 403's scope gap", async () => {
    const res = await handleAgentState(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({
          ok: false as const,
          reason: "insufficient_scope" as const,
          scopeGap: { required: "resolve", granted: [] },
        }),
        getRun: async () => null,
      },
      { kind: "agent-state", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res.state).toEqual({
      kind: "failed",
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "resolve", granted: [] },
    });
  });

  it("a resolve 403 with no scope detail fails with no scopeGap, never a fabricated one", async () => {
    const res = await handleAgentState(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: async () => ({ ok: false as const, reason: "insufficient_scope" as const }),
        getRun: async () => null,
      },
      { kind: "agent-state", lane: "impact", pageUrl: "https://github.com/a/b/pull/1" },
    );
    expect(res.state).toEqual({ kind: "failed", reason: "insufficient_scope" });
    expect("scopeGap" in res.state).toBe(false);
  });
});
