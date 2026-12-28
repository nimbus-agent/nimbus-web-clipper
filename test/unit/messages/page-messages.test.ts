// Guards for the recognise, resolve and fetch messages.

import { describe, expect, it, test } from "vitest";
import {
  isFetchResponse,
  isRecogniseRequest,
  isRecognitionResponse,
  isResolveRequest,
  isResolveResponse,
} from "../../../src/shared/messages.ts";
import { MAX_BRANCH_LEN } from "../../../src/shared/services.ts";

describe("recognise message guards", () => {
  it("accepts a well-formed request and rejects a malformed one", () => {
    expect(isRecogniseRequest({ kind: "recognise", pageUrl: "https://x.test/" })).toBe(true);
    expect(isRecogniseRequest({ kind: "recognise" })).toBe(false);
    expect(isRecogniseRequest({ kind: "recognise", pageUrl: 42 })).toBe(false);
    expect(isRecogniseRequest({ kind: "resolve", pageUrl: "https://x.test/" })).toBe(false);
  });

  it("accepts an ok:true response carrying either arm of the recognition", () => {
    expect(
      isRecognitionResponse({
        kind: "recognition",
        ok: true,
        recognition: {
          ok: true,
          product: "github",
          kind: "pr",
          label: "GitHub PR",
          ref: "acme/web #482",
          resolveUrl: "https://github.com/acme/web/pull/482",
        },
      }),
    ).toBe(true);
    expect(
      isRecognitionResponse({
        kind: "recognition",
        ok: true,
        recognition: { ok: false, reason: "unknown-host" },
      }),
    ).toBe(true);
  });

  it("accepts the ok:false storage-failure arm", () => {
    expect(isRecognitionResponse({ kind: "recognition", ok: false, reason: "server_error" })).toBe(
      true,
    );
  });

  it("rejects a malformed response on either arm", () => {
    expect(isRecognitionResponse({ kind: "recognition" })).toBe(false);
    // ok:true with a malformed (or missing) recognition.
    expect(
      isRecognitionResponse({ kind: "recognition", ok: true, recognition: { ok: true } }),
    ).toBe(false);
    expect(isRecognitionResponse({ kind: "recognition", ok: true })).toBe(false);
    // ok:false with no reason.
    expect(isRecognitionResponse({ kind: "recognition", ok: false })).toBe(false);
    expect(
      isRecognitionResponse({
        kind: "resolve",
        ok: true,
        recognition: { ok: false, reason: "x" },
      }),
    ).toBe(false);
  });

  it("rejects a forgeFile whose fields are not strings", () => {
    const base = {
      ok: true,
      product: "github",
      kind: "file",
      label: "GitHub file",
      ref: "index.ts",
      resolveUrl: "https://github.com/a/b/blob/main/index.ts",
    };
    const wrap = (recognition: unknown) =>
      isRecognitionResponse({ kind: "recognition", ok: true, recognition });

    expect(wrap({ ...base })).toBe(true);
    expect(wrap({ ...base, forgeFile: { repo: "a/b", refAndPath: "main/index.ts" } })).toBe(true);
    expect(wrap({ ...base, forgeFile: { repo: 1, refAndPath: "main/index.ts" } })).toBe(false);
    expect(wrap({ ...base, forgeFile: { repo: "a/b" } })).toBe(false);
    expect(wrap({ ...base, forgeFile: "a/b" })).toBe(false);
  });

  // `origin` is optional but, when present, must be a string — the same
  // "type narrow, runtime wide" class as `scope` immediately above it. A
  // numeric origin passing this guard would reach `DeployCtx.origin`
  // (typed `string`) as a number.
  it("rejects a non-string origin, accepts a string one or none at all", () => {
    const base = {
      ok: true,
      product: "github",
      kind: "pr",
      label: "GitHub PR",
      ref: "acme/web #482",
      resolveUrl: "https://github.com/acme/web/pull/482",
    };
    const wrap = (recognition: unknown) =>
      isRecognitionResponse({ kind: "recognition", ok: true, recognition });

    expect(wrap({ ...base, origin: "https://github.com" })).toBe(true);
    expect(wrap({ ...base })).toBe(true);
    expect(wrap({ ...base, origin: 42 })).toBe(false);
  });
});

describe("resolve guards", () => {
  test("isResolveRequest accepts a well-formed request", () => {
    expect(isResolveRequest({ kind: "resolve", pageUrl: "https://x/y" })).toBe(true);
  });
  test("isResolveRequest rejects a missing pageUrl", () => {
    expect(isResolveRequest({ kind: "resolve" })).toBe(false);
  });
});

describe("isResolveResponse", () => {
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "a/b #1",
    resolveUrl: "https://github.com/a/b/pull/1",
  };

  it("accepts a found outcome", () => {
    expect(
      isResolveResponse({
        kind: "resolve",
        ok: true,
        recognition,
        outcome: {
          kind: "found",
          matchKind: "path_trimmed",
          item: { id: "i", service: "s", type: "t", title: "T", url: null, modifiedAt: 5 },
        },
      }),
    ).toBe(true);
  });

  it("accepts every non-found outcome", () => {
    const outcomes = [
      { kind: "not-indexed", fetchable: true },
      { kind: "unresolvable", fetchable: false },
      {
        kind: "ambiguous",
        fetchable: false,
        truncated: false,
        candidates: [{ id: "a", service: "jira", type: "issue", title: "One", url: null }],
      },
    ];
    for (const outcome of outcomes) {
      expect(isResolveResponse({ kind: "resolve", ok: true, recognition, outcome })).toBe(true);
    }
  });

  it("accepts a failure arm and keeps the recognition", () => {
    expect(
      isResolveResponse({
        kind: "resolve",
        ok: false,
        recognition,
        reason: "insufficient_scope",
      }),
    ).toBe(true);
  });

  it("accepts a failure arm carrying a well-formed scopeGap", () => {
    expect(
      isResolveResponse({
        kind: "resolve",
        ok: false,
        recognition,
        reason: "insufficient_scope",
        scopeGap: { label: "chrome", required: "resolve", granted: ["clip", "briefs"] },
      }),
    ).toBe(true);
  });

  it("rejects a failure arm carrying a malformed scopeGap", () => {
    for (const scopeGap of [
      { label: "chrome", required: "resolve" }, // missing granted
      { label: "chrome", required: "resolve", granted: [1, 2] }, // non-string granted
      { required: "resolve", granted: [] }, // missing label
      "chrome",
    ]) {
      expect(
        isResolveResponse({
          kind: "resolve",
          ok: false,
          recognition,
          reason: "insufficient_scope",
          scopeGap,
        }),
      ).toBe(false);
    }
  });

  describe("a found item's optional branch", () => {
    const withItem = (extra: Record<string, unknown>) => ({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: { id: "i", service: "s", type: "t", title: "T", url: null, modifiedAt: 5, ...extra },
      },
    });

    it("accepts an item with a valid branch, and one without", () => {
      expect(isResolveResponse(withItem({ branch: "feat/x" }))).toBe(true);
      expect(isResolveResponse(withItem({ branch: "b".repeat(MAX_BRANCH_LEN) }))).toBe(true);
      expect(isResolveResponse(withItem({}))).toBe(true);
    });

    it.each([
      ["a number", 5],
      ["an empty string", ""],
      ["an over-long string", "b".repeat(MAX_BRANCH_LEN + 1)],
    ])("rejects %s", (_label, branch) => {
      expect(isResolveResponse(withItem({ branch }))).toBe(false);
    });
  });

  it.each([
    ["no title", { title: undefined }],
    ["a numeric id", { id: 7 }],
    ["a numeric url", { url: 7 }],
  ])("rejects a found item with %s, even with a good modifiedAt", (_label, broken) => {
    const item = { id: "i", service: "s", type: "t", title: "T", url: null, modifiedAt: 5 };
    const outcome = { kind: "found", matchKind: "exact", item: { ...item, ...broken } };
    expect(isResolveResponse({ kind: "resolve", ok: true, recognition, outcome })).toBe(false);
  });

  it("rejects an item missing modifiedAt, an unknown outcome kind, and a bad candidate", () => {
    for (const outcome of [
      {
        kind: "found",
        matchKind: "exact",
        item: { id: "i", service: "s", type: "t", title: "T", url: null },
      },
      {
        kind: "found",
        matchKind: "guessed",
        item: { id: "i", service: "s", type: "t", title: "T", url: null, modifiedAt: 5 },
      },
      { kind: "elsewhere", fetchable: true },
      {
        kind: "ambiguous",
        fetchable: false,
        truncated: false,
        candidates: [{ id: "a" }],
      },
    ]) {
      expect(isResolveResponse({ kind: "resolve", ok: true, recognition, outcome })).toBe(false);
    }
  });

  it("accepts an ok arm with no connector at all — every non-dashboard response omits it", () => {
    const outcome = { kind: "not-indexed", fetchable: true };
    expect(isResolveResponse({ kind: "resolve", ok: true, recognition, outcome })).toBe(true);
  });

  it("accepts a well-formed connector, including the client's own 'unknown' state", () => {
    const outcome = { kind: "not-indexed", fetchable: true };
    expect(
      isResolveResponse({
        kind: "resolve",
        ok: true,
        recognition,
        outcome,
        connector: { state: "healthy" },
      }),
    ).toBe(true);
    // `unknown` is a state this client itself produces (a failed read, or a
    // gateway too old to list a row for the connector) — a guard that rejected
    // it would break the exact case it exists to report.
    expect(
      isResolveResponse({
        kind: "resolve",
        ok: true,
        recognition,
        outcome,
        connector: { state: "unknown" },
      }),
    ).toBe(true);
  });

  it("rejects a connector whose state is outside CONNECTOR_STATES, or that is not an object", () => {
    const outcome = { kind: "not-indexed", fetchable: true };
    for (const connector of [{ state: "not-a-real-state" }, "healthy", null, {}]) {
      expect(
        isResolveResponse({ kind: "resolve", ok: true, recognition, outcome, connector }),
      ).toBe(false);
    }
  });

  it("rejects a connector whose lastSuccessfulSyncMs is not finite", () => {
    // `typeof NaN === "number"`, and so is `Infinity`/`-Infinity` — a guard that
    // only checked `typeof` would let all three through to `formatAge` in the
    // panel, rendering a nonsense or misleading sync age.
    const outcome = { kind: "not-indexed", fetchable: true };
    for (const lastSuccessfulSyncMs of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(
        isResolveResponse({
          kind: "resolve",
          ok: true,
          recognition,
          outcome,
          connector: { state: "healthy", lastSuccessfulSyncMs },
        }),
      ).toBe(false);
    }
  });

  it("accepts a resolve response carrying the offered lanes", () => {
    expect(
      isResolveResponse({
        kind: "resolve",
        ok: true,
        recognition,
        outcome: { kind: "not-indexed", fetchable: false },
        offeredLanes: ["why", "expert"],
      }),
    ).toBe(true);
  });

  // Cross-boundary data. A lane name this build does not know is not a lane it can
  // render, and passing it through would put an unknown id into the panel's state map.
  it("rejects a resolve response whose offered lanes are not lanes", () => {
    expect(
      isResolveResponse({
        kind: "resolve",
        ok: true,
        recognition,
        outcome: { kind: "not-indexed", fetchable: false },
        offeredLanes: ["why", "notALane"],
      }),
    ).toBe(false);
  });

  it("accepts a resolve response with no offered lanes at all", () => {
    expect(
      isResolveResponse({
        kind: "resolve",
        ok: true,
        recognition,
        outcome: { kind: "not-indexed", fetchable: false },
      }),
    ).toBe(true);
  });
});

describe("isFetchResponse", () => {
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "a/b #1",
    resolveUrl: "https://github.com/a/b/pull/1",
  };

  it("accepts each outcome", () => {
    for (const outcome of [
      { kind: "indexed", itemId: "i1" },
      { kind: "unfetchable" },
      { kind: "not-configured" },
      { kind: "rate-limited" },
    ]) {
      expect(isFetchResponse({ kind: "fetch", ok: true, recognition, outcome })).toBe(true);
    }
  });

  it("rejects indexed without an itemId and an unknown kind", () => {
    for (const outcome of [{ kind: "indexed" }, { kind: "elsewhere" }]) {
      expect(isFetchResponse({ kind: "fetch", ok: true, recognition, outcome })).toBe(false);
    }
  });

  it("accepts a failure arm with a scope gap", () => {
    expect(
      isFetchResponse({
        kind: "fetch",
        ok: false,
        recognition,
        reason: "insufficient_scope",
        scopeGap: { label: "chrome", required: "fetch", granted: ["clip"] },
      }),
    ).toBe(true);
  });
});
