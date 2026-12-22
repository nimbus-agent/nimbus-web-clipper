// What handleResolve attaches beside the outcome: offered lanes and connector health.

import { describe, expect, it } from "vitest";
import { handleResolve } from "../../../src/background/handlers.ts";
import { AGENT_LANES } from "../../../src/shared/types.ts";

describe("handleResolve attaches the offered lanes", () => {
  const prResolveDeps = {
    getOrigins: async () => [],
    getConnection: async () => ({ origin: "http://127.0.0.1:8765", token: "t", label: "MacBook" }),
    resolveItem: async () => ({
      ok: true as const,
      outcome: { kind: "not-indexed" as const, fetchable: true },
    }),
    readConnectorHealth: async () => null,
    readAgentRoster: async () => ({ unavailable: true as const }),
    resolveFile: async () => ({ ok: true as const, resolution: { kind: "unsupported" as const } }),
  };

  it("attaches the lanes the gateway can serve", async () => {
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => ({
          origin: "http://127.0.0.1:8765",
          token: "t",
          label: "MacBook",
        }),
        resolveItem: async () => ({ ok: true, outcome: { kind: "not-indexed", fetchable: true } }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
        readConnectorHealth: async () => null,
        readAgentRoster: async () => ({ names: ["why", "impact"], version: "7.6.0" }),
      },
      { kind: "resolve", pageUrl: "https://github.com/acme/web/pull/482" },
    );
    expect(res.ok).toBe(true);
    expect(res.ok === true && res.offeredLanes).toEqual(["impact", "why"]);
  });

  // The roster read failing must leave the panel exactly as it renders without one.
  it("omits the offered lanes when the roster could not be read", async () => {
    const res = await handleResolve(
      { ...prResolveDeps, readAgentRoster: async () => ({ unavailable: true }) },
      { kind: "resolve", pageUrl: "https://github.com/acme/web/pull/482" },
    );
    expect(res.ok === true && "offeredLanes" in res).toBe(false);
  });

  // The gate is computed for the PAGE's own surface, and these two are the only
  // handler-level tests that can tell. The other resolve tests use a GitHub PR or a
  // GitHub dashboard, where the floor never applies — so replacing
  // `recognition.kind` with a literal `"pr"` in `offeredFor`'s call would leave
  // the whole suite green while offering the three item lanes to every gateway
  // below the floor, which is the exact failure this gate exists to prevent.
  const JIRA_ISSUE = "https://acme.atlassian.net/browse/PLAT-91";

  it("floors the item lanes on an issue when the gateway reports no version", async () => {
    const res = await handleResolve(
      {
        ...prResolveDeps,
        readAgentRoster: async () => ({ names: [...AGENT_LANES], version: null }),
      },
      { kind: "resolve", pageUrl: JIRA_ISSUE },
    );
    expect(res.ok).toBe(true);
    const offered = res.ok === true ? res.offeredLanes : undefined;
    expect(offered).toBeDefined();
    expect(offered).not.toContain("why");
    expect(offered).not.toContain("expert");
    expect(offered).not.toContain("ownership");
  });

  it("offers the item lanes on an issue when the gateway is at the floor", async () => {
    const res = await handleResolve(
      {
        ...prResolveDeps,
        readAgentRoster: async () => ({ names: [...AGENT_LANES], version: "7.6.0" }),
      },
      { kind: "resolve", pageUrl: JIRA_ISSUE },
    );
    expect(res.ok).toBe(true);
    const offered = res.ok === true ? res.offeredLanes : undefined;
    expect(offered).toContain("why");
    expect(offered).toContain("expert");
    expect(offered).toContain("ownership");
  });

  // A dashboard gets the list too: the three service lanes are roster-gated like
  // every other lane, on top of the connector-health gate they already have.
  it("attaches the offered lanes on a dashboard", async () => {
    const res = await handleResolve(
      {
        ...prResolveDeps,
        readAgentRoster: async () => ({ names: ["catchup"], version: "7.6.0" }),
      },
      { kind: "resolve", pageUrl: "https://github.com/" },
    );
    expect(res.ok === true && res.offeredLanes).toEqual(["catchup"]);
  });

  // No pairing, no bearer, no roster read — the same rule every gateway call here
  // follows. Assert the CALL never happens, not merely that the field is absent.
  it("does not read the roster when unpaired", async () => {
    let called = false;
    await handleResolve(
      {
        ...prResolveDeps,
        getConnection: async () => null,
        readAgentRoster: async () => {
          called = true;
          return { unavailable: true };
        },
      },
      { kind: "resolve", pageUrl: "https://github.com/acme/web/pull/482" },
    );
    expect(called).toBe(false);
  });
});

describe("handleResolve attaches connector health on a dashboard", () => {
  const conn = { origin: "http://127.0.0.1:7777", token: "t", label: "dev" };
  const okOutcome = async () => ({
    ok: true as const,
    outcome: { kind: "not-indexed" as const, fetchable: false },
  });

  it("reports the health of the recognised product's connector", async () => {
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: okOutcome,
        readConnectorHealth: async () => new Map([["github", { state: "healthy" as const }]]),
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/" },
    );
    expect(res.ok && res.connector?.state).toBe("healthy");
  });

  it("reports unknown when the read failed — never a state it did not see", async () => {
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: okOutcome,
        readConnectorHealth: async () => null,
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/" },
    );
    expect(res.ok && res.connector?.state).toBe("unknown");
  });

  it("reports not_configured when the gateway listed no row for this connector", async () => {
    // `getAllConnectorHealth` selects FROM sync_state, whose only production insert is
    // inside `transitionHealth` — so a connector the scheduler never touched has no row
    // and is simply omitted. That is the ordinary never-configured connector this gate
    // exists for, NOT an unreadable answer, and upstream's own single-connector
    // accessor answers `not_configured` for the same missing row.
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: okOutcome,
        readConnectorHealth: async () => new Map(),
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/" },
    );
    expect(res.ok && res.connector?.state).toBe("not_configured");
  });

  it("keeps a failed read and an absent row distinct", async () => {
    // The whole point of the pair above: `unknown` must mean "could not ask" and
    // nothing else, because `unknown` is the only state that renders the ungated
    // panel. If these two ever collapse, either every older gateway starts
    // withholding lanes, or every unconfigured connector goes back to answering
    // three times with nothing.
    const absent = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: okOutcome,
        readConnectorHealth: async () => new Map(),
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/" },
    );
    const failed = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: okOutcome,
        readConnectorHealth: async () => null,
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/" },
    );
    expect(absent.ok && absent.connector?.state).not.toBe(
      failed.ok ? failed.connector?.state : undefined,
    );
  });

  it("still reports the connector's own state when the gateway did list it", async () => {
    // The absent-row rule must not swallow a real answer.
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: okOutcome,
        readConnectorHealth: async () => new Map([["github", { state: "degraded" as const }]]),
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/" },
    );
    expect(res.ok && res.connector?.state).toBe("degraded");
  });

  it("makes no health read on a non-dashboard page", async () => {
    let calls = 0;
    await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => conn,
        resolveItem: okOutcome,
        readConnectorHealth: async () => {
          calls++;
          return null;
        },
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/acme/web/pull/1" },
    );
    expect(calls).toBe(0);
  });

  it("makes no health read when unpaired", async () => {
    // Pairing is the consent moment; an unpaired extension makes no gateway reads.
    let calls = 0;
    const res = await handleResolve(
      {
        getOrigins: async () => [],
        getConnection: async () => null,
        resolveItem: okOutcome,
        readConnectorHealth: async () => {
          calls++;
          return null;
        },
        readAgentRoster: async () => ({ unavailable: true }),
        resolveFile: async () => ({
          ok: true as const,
          resolution: { kind: "unsupported" as const },
        }),
      },
      { kind: "resolve", pageUrl: "https://github.com/" },
    );
    expect(res.ok).toBe(false);
    expect(calls).toBe(0);
  });
});
