// Guards for the agent-run and agent-state messages and the lane state inside them.

import { describe, expect, it, test, vi } from "vitest";
import {
  isAgentRunRequest,
  isAgentStateRequest,
  isAgentStateResponse,
  isLaneStateWith,
} from "../../../src/shared/messages.ts";
import { AGENT_LANES } from "../../../src/shared/types.ts";

describe("agent-lane guards", () => {
  // Like `term`, the ref must arrive already normalised: the boundary refuses,
  // never repairs.
  test("isAgentRunRequest and isAgentStateRequest accept only a normalised resourceRef", () => {
    const run = (resourceRef: unknown) => ({
      kind: "agent-run",
      lane: "janitor",
      pageUrl: "https://x/y",
      resourceRef,
    });
    expect(isAgentRunRequest(run("i-0abc123"))).toBe(true);
    expect(isAgentRunRequest(run(" i-0abc123"))).toBe(false);
    expect(isAgentRunRequest(run("abc"))).toBe(false);
    expect(isAgentRunRequest(run(42))).toBe(false);
    expect(isAgentStateRequest({ ...run("i-0abc123"), kind: "agent-state" })).toBe(true);
    expect(isAgentStateRequest({ ...run("my bucket"), kind: "agent-state" })).toBe(false);
  });

  test("isAgentRunRequest accepts a well-formed request", () => {
    expect(isAgentRunRequest({ kind: "agent-run", lane: "impact", pageUrl: "https://x/y" })).toBe(
      true,
    );
  });
  test("isAgentRunRequest rejects an unknown lane", () => {
    expect(
      isAgentRunRequest({ kind: "agent-run", lane: "not-a-lane", pageUrl: "https://x/y" }),
    ).toBe(false);
  });
  test("isAgentRunRequest rejects a missing pageUrl", () => {
    expect(isAgentRunRequest({ kind: "agent-run", lane: "expert" })).toBe(false);
  });
  // The guard reads `AGENT_LANES` at runtime rather than a hand-rolled list
  // (see `isAgentLane`, messages.ts), so it widens automatically the moment a
  // lane is added to that table — this pins the property, rather than one
  // member's name, so the next lane's fixture cannot rot silently the way
  // `"why"` briefly did as this suite's stand-in for an UNKNOWN lane.
  test("isAgentRunRequest accepts every AGENT_LANES member", () => {
    for (const lane of AGENT_LANES) {
      expect(isAgentRunRequest({ kind: "agent-run", lane, pageUrl: "https://x/y" })).toBe(true);
    }
  });

  test("isAgentStateRequest accepts a well-formed request", () => {
    expect(
      isAgentStateRequest({ kind: "agent-state", lane: "expert", pageUrl: "https://x/y" }),
    ).toBe(true);
  });
  test("isAgentStateRequest rejects an unknown lane", () => {
    expect(
      isAgentStateRequest({ kind: "agent-state", lane: "not-a-lane", pageUrl: "https://x/y" }),
    ).toBe(false);
  });
  test("isAgentStateRequest accepts every AGENT_LANES member", () => {
    for (const lane of AGENT_LANES) {
      expect(isAgentStateRequest({ kind: "agent-state", lane, pageUrl: "https://x/y" })).toBe(true);
    }
  });

  describe("the optional lane inputs", () => {
    const base = { kind: "agent-run", lane: "impact", pageUrl: "https://x/y" };

    test("accepts a picked item id", () => {
      expect(isAgentRunRequest({ ...base, itemId: "github:42" })).toBe(true);
    });

    // An empty id can only be a bug: it would key a cache entry under nothing.
    test("rejects an empty or non-string item id", () => {
      expect(isAgentRunRequest({ ...base, itemId: "" })).toBe(false);
      expect(isAgentRunRequest({ ...base, itemId: 42 })).toBe(false);
      expect(isAgentRunRequest({ ...base, itemId: null })).toBe(false);
    });

    test("accepts a normalised term", () => {
      expect(isAgentRunRequest({ ...base, lane: "glossary", term: "blast radius" })).toBe(true);
      expect(
        isAgentStateRequest({ kind: "agent-state", lane: "glossary", pageUrl: "u", term: "x" }),
      ).toBe(true);
    });

    // The boundary validates; it must not quietly repair. A guard that accepted
    // a ragged term would be claiming the sender sent something it did not.
    test("rejects a term that is not already in normal form", () => {
      expect(isAgentRunRequest({ ...base, term: "  padded  " })).toBe(false);
      expect(isAgentRunRequest({ ...base, term: "two\nlines" })).toBe(false);
      expect(isAgentRunRequest({ ...base, term: "" })).toBe(false);
    });

    // Refused, not truncated — see shared/term.ts.
    test("rejects a passage", () => {
      expect(isAgentRunRequest({ ...base, term: "x".repeat(129) })).toBe(false);
      expect(isAgentRunRequest({ ...base, term: "x".repeat(128) })).toBe(true);
    });

    // The run and the poll key ONE cache entry, so the poll's guard has to hold
    // the request to exactly the same standard the run's does.
    test("holds agent-state to the same rules as agent-run", () => {
      const poll = { kind: "agent-state", lane: "glossary", pageUrl: "https://x/y" };
      expect(isAgentStateRequest({ ...poll, term: "  padded  " })).toBe(false);
      expect(isAgentStateRequest({ ...poll, itemId: "" })).toBe(false);
    });
  });

  describe("isAgentStateResponse", () => {
    it("accepts every LaneState arm", () => {
      const states = [
        { kind: "collapsed" },
        { kind: "running", runId: "r1" },
        { kind: "done", brief: "b" },
        { kind: "failed", reason: "stale" },
      ];
      for (const state of states) {
        expect(isAgentStateResponse({ kind: "agent-state", lane: "impact", state })).toBe(true);
      }
    });

    it("rejects a running/done state missing its required field", () => {
      for (const state of [{ kind: "running" }, { kind: "done" }]) {
        expect(isAgentStateResponse({ kind: "agent-state", lane: "impact", state })).toBe(false);
      }
    });

    it("rejects an unknown lane or an unknown state kind", () => {
      expect(
        isAgentStateResponse({
          kind: "agent-state",
          lane: "not-a-lane",
          state: { kind: "collapsed" },
        }),
      ).toBe(false);
      expect(
        isAgentStateResponse({
          kind: "agent-state",
          lane: "impact",
          state: { kind: "elsewhere" },
        }),
      ).toBe(false);
    });

    it("accepts a failed state carrying a well-formed scopeGap", () => {
      expect(
        isAgentStateResponse({
          kind: "agent-state",
          lane: "impact",
          state: {
            kind: "failed",
            reason: "insufficient_scope",
            scopeGap: { label: "chrome", required: "agents", granted: ["clip", "resolve"] },
          },
        }),
      ).toBe(true);
    });

    it("rejects a failed state carrying a malformed scopeGap", () => {
      for (const scopeGap of [
        { label: "chrome", required: "agents" }, // missing granted
        { label: "chrome", required: "agents", granted: [1, 2] }, // non-string granted
        { required: "agents", granted: [] }, // missing label
        "chrome",
      ]) {
        expect(
          isAgentStateResponse({
            kind: "agent-state",
            lane: "impact",
            state: { kind: "failed", reason: "insufficient_scope", scopeGap },
          }),
        ).toBe(false);
      }
    });

    it("accepts an agent_failed state carrying a string detail, and one with no detail at all", () => {
      expect(
        isAgentStateResponse({
          kind: "agent-state",
          lane: "impact",
          state: { kind: "failed", reason: "agent_failed", detail: "no LLM configured" },
        }),
      ).toBe(true);
      expect(
        isAgentStateResponse({
          kind: "agent-state",
          lane: "impact",
          state: { kind: "failed", reason: "agent_failed" },
        }),
      ).toBe(true);
    });

    it("rejects a failed state carrying a non-string detail", () => {
      expect(
        isAgentStateResponse({
          kind: "agent-state",
          lane: "impact",
          state: { kind: "failed", reason: "agent_failed", detail: 42 },
        }),
      ).toBe(false);
    });

    // Review finding (round 1, IMPORTANT): this guard used to accept ANY
    // string as `reason`, not just a member of `AGENT_ERRORS` — so a reason
    // outside the union could pass validation, fall through every branch of
    // `renderLaneBody`'s `AgentError` if-chain, and hit its exhaustiveness
    // backstop, which returned the raw string where an `HTMLElement` was
    // promised. `isAgentError` closes that — reached through
    // `isLaneStateWith`, which `agent-run-store.ts`'s own storage guard calls
    // too, so there is exactly one copy of this check.
    it("rejects a failed state whose reason is not a known AgentError", () => {
      expect(
        isAgentStateResponse({
          kind: "agent-state",
          lane: "impact",
          state: { kind: "failed", reason: "not_a_real_reason" },
        }),
      ).toBe(false);
    });
  });

  // The arms both lane-state guards share — this boundary's and the run store's —
  // pinned directly, so a change to them is caught here and not as a mystery in
  // whichever of the two callers happens to be tested first.
  describe("isLaneStateWith", () => {
    const anyDone = (): boolean => true;

    it("hands ONLY the done arm to the caller's rule, with the state itself", () => {
      const isDone = vi.fn(() => false);
      const done = { kind: "done", brief: "b" };
      expect(isLaneStateWith(done, isDone)).toBe(false);
      expect(isDone).toHaveBeenCalledTimes(1);
      expect(isDone).toHaveBeenCalledWith(done);

      for (const state of [
        { kind: "collapsed" },
        { kind: "running", runId: "r1" },
        { kind: "failed", reason: "stale" },
      ]) {
        expect(isLaneStateWith(state, isDone)).toBe(true);
      }
      expect(isDone).toHaveBeenCalledTimes(1);
    });

    it("accepts a failed state carrying a well-formed scopeGap or a string detail", () => {
      expect(
        isLaneStateWith(
          {
            kind: "failed",
            reason: "insufficient_scope",
            scopeGap: { label: "chrome", required: "agents", granted: ["clip"] },
          },
          anyDone,
        ),
      ).toBe(true);
      expect(
        isLaneStateWith({ kind: "failed", reason: "agent_failed", detail: "no LLM" }, anyDone),
      ).toBe(true);
    });

    it.each([
      ["a non-object", "failed"],
      ["a running state without its runId", { kind: "running" }],
      ["an unknown kind", { kind: "elsewhere" }],
      ["an unknown reason", { kind: "failed", reason: "not_a_real_reason" }],
      ["a missing reason", { kind: "failed" }],
      [
        "a scopeGap without its label",
        { kind: "failed", reason: "insufficient_scope", scopeGap: { required: "a", granted: [] } },
      ],
      ["a non-string detail", { kind: "failed", reason: "agent_failed", detail: 42 }],
    ])("rejects %s", (_name, state) => {
      expect(isLaneStateWith(state, anyDone)).toBe(false);
    });
  });
});

describe("isLaneState guards the done arm's structured fields", () => {
  const base = { kind: "done", brief: "b" };

  test("accepts a done state with no structured fields", () => {
    expect(isAgentStateResponse({ kind: "agent-state", lane: "why", state: base })).toBe(true);
  });

  test("accepts well-formed gaps, findings, synthesis and itemUrls", () => {
    const state = {
      ...base,
      gaps: [{ category: "empty_index", detail: "d" }],
      findings: {
        kind: "why",
        findings: [],
        subject: null,
        changeSubject: null,
        itemSubject: null,
      },
      synthesis: { attempted: true, used: true, model: "m", remote: false },
      itemUrls: { "github:acme/web#1": "https://github.com/acme/web/pull/1" },
    };
    expect(isAgentStateResponse({ kind: "agent-state", lane: "why", state })).toBe(true);
  });

  test("rejects malformed structured fields rather than passing them through", () => {
    // The boundary guard is the last place a bad shape can be stopped before a
    // renderer reads it as a typed value.
    for (const bad of [
      { ...base, gaps: [null] },
      { ...base, findings: { kind: "why", findings: [42] } },
      { ...base, synthesis: { attempted: true, used: true, model: "m" } },
      // A fourth optional field on the done arm — `itemUrls` — must be
      // checked exactly like the other three, not trusted through. A stored
      // or hand-edited map with a non-string value is the shape a guard is
      // for; `safeHttpUrl` gating every render is a second layer, not a
      // reason to skip this one.
      { ...base, itemUrls: { "github:acme/web#1": 42 } },
    ]) {
      expect(isAgentStateResponse({ kind: "agent-state", lane: "why", state: bad })).toBe(false);
    }
  });
});
