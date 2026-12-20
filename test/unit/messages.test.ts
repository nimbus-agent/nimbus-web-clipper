import { describe, expect, it, test, vi } from "vitest";
import { INCIDENT_RESPONSE, PREREVIEW_BRIEF } from "../../scripts/screenshots/gateway-fixtures.ts";
import { BRIEF_CAPS } from "../../src/shared/brief.ts";
import { DORA_RANGES, STATS_METRIC_IDS } from "../../src/shared/dora.ts";
import { parseIncidentResponseBody } from "../../src/shared/incident.ts";
import type { CueOpenRequest } from "../../src/shared/messages.ts";
import {
  isAgentRunRequest,
  isAgentStateRequest,
  isAgentStateResponse,
  isAskPageRequest,
  isBriefPanelLatestRequest,
  isBriefPanelStartRequest,
  isBriefStartRequest,
  isCaptureRequest,
  isCaptureResponse,
  isCaptureResult,
  isClipLookupRequest,
  isClipLookupResponse,
  isClipPdfPageRequest,
  isClipPdfRequest,
  isClipPdfResponse,
  isClipRequest,
  isClipResponse,
  isConnectionResponse,
  isConnectionStatusRequest,
  isCueOpenRequest,
  isDeployPreflightRequest,
  isDeployPreflightResponse,
  isDoraMetricsRequest,
  isDoraMetricsResponse,
  isEgressProveRequest,
  isEgressVerifyRequest,
  isEgressWindowRequest,
  isEgressWindowSuccess,
  isFetchResponse,
  isIncidentRequest,
  isIncidentResponse,
  isIncidentsHintDismissRequest,
  isIncidentsHintDismissResponse,
  isLaneStateWith,
  isMetricsStatsRequest,
  isMetricsStatsResponse,
  isOpenDoraRequest,
  isPairRequest,
  isPaletteIntentRequest,
  isPassageClearRequest,
  isPassageDropRequest,
  isPingMessage,
  isPrereviewDismissRequest,
  isPrereviewDismissResponse,
  isPrereviewRequest,
  isPrereviewResponse,
  isQueueListRequest,
  isQueueRemoveRequest,
  isQueueResponse,
  isQueueRetryRequest,
  isQuickClipRequest,
  isRecogniseRequest,
  isRecognitionResponse,
  isRelatedRequest,
  isRelatedResponse,
  isResolveRequest,
  isResolveResponse,
  isServiceBindingsCheckResponse,
  isServiceBindingsListResponse,
  isServiceBindRequest,
  isServiceBindResponse,
  isServiceUnbindRequest,
  isTagHistoryClearRequest,
  isTagHistoryClearResponse,
  isUnpairRequest,
  MAX_INTENT_TEXT,
  rebuildClipPdfPageRequest,
} from "../../src/shared/messages.ts";
import { MAX_BRANCH_LEN, MAX_SERVICE_ID_LEN } from "../../src/shared/services.ts";
import { AGENT_LANES, LANE_RULES } from "../../src/shared/types.ts";

describe("isPingMessage", () => {
  test("accepts a well-formed ping", () => {
    expect(isPingMessage({ kind: "ping" })).toBe(true);
  });

  test("rejects other shapes and non-objects", () => {
    expect(isPingMessage({ kind: "clip" })).toBe(false);
    expect(isPingMessage(null)).toBe(false);
    expect(isPingMessage("ping")).toBe(false);
    expect(isPingMessage(undefined)).toBe(false);
  });
});

describe("isCaptureRequest", () => {
  test("isCaptureRequest accepts a pageUrl and rejects a missing or non-string one", () => {
    expect(isCaptureRequest({ kind: "capture", pageUrl: "https://x.test/a" })).toBe(true);
    expect(isCaptureRequest({ kind: "capture" })).toBe(false);
    expect(isCaptureRequest({ kind: "capture", pageUrl: 7 })).toBe(false);
    expect(isCaptureRequest({ kind: "clip", pageUrl: "https://x.test/a" })).toBe(false);
  });
});

describe("isCaptureResponse", () => {
  test("isCaptureResponse accepts both arms and a null preview", () => {
    const capture = {
      url: "https://x.test/a",
      title: "T",
      mode: "article",
      body: "b",
      readableFound: true,
    };
    expect(isCaptureResponse({ kind: "capture", ok: true, capture, preview: null })).toBe(true);
    expect(
      isCaptureResponse({
        kind: "capture",
        ok: true,
        capture,
        preview: { fields: [], excerpt: "b", bodyLength: 1, truncated: false },
      }),
    ).toBe(true);
    expect(isCaptureResponse({ kind: "capture", ok: false, reason: "url-changed" })).toBe(true);
  });

  test("isCaptureResponse rejects a failure reason outside CaptureError", () => {
    expect(isCaptureResponse({ kind: "capture", ok: false, reason: "bogus" })).toBe(false);
    expect(isCaptureResponse({ kind: "capture", ok: false, reason: 7 })).toBe(false);
  });

  test("isCaptureResponse validates a preview's notices and keepsChars", () => {
    const capture = {
      url: "https://x.test/a",
      title: "T",
      mode: "article",
      body: "b",
      readableFound: true,
    };
    const base = { fields: [], excerpt: "b", bodyLength: 1, truncated: false };
    const ok = (preview: unknown) =>
      isCaptureResponse({ kind: "capture", ok: true, capture, preview });
    expect(ok({ ...base, notices: ["a", "b"], keepsChars: 16384 })).toBe(true);
    expect(ok({ ...base, notices: [] })).toBe(true);
    expect(ok({ ...base, notices: ["a", 1] })).toBe(false);
    expect(ok({ ...base, notices: "a" })).toBe(false);
    expect(ok({ ...base, keepsChars: 0 })).toBe(false);
    expect(ok({ ...base, keepsChars: 1.5 })).toBe(false);
    expect(ok({ ...base, keepsChars: "16384" })).toBe(false);
  });

  test("isCaptureResponse rejects a success arm with no capture", () => {
    expect(isCaptureResponse({ kind: "capture", ok: true, preview: null })).toBe(false);
  });
});

describe("isCaptureResult", () => {
  const capture = {
    url: "https://x.test/a",
    title: "T",
    mode: "article",
    body: "b",
    readableFound: true,
  };
  test("accepts shape absent or one of the two values", () => {
    expect(isCaptureResult(capture)).toBe(true);
    expect(isCaptureResult({ ...capture, shape: "readable" })).toBe(true);
    expect(isCaptureResult({ ...capture, shape: "full" })).toBe(true);
  });
  test("refuses a shape outside the closed set", () => {
    expect(isCaptureResult({ ...capture, shape: "page" })).toBe(false);
  });
  test("accepts transcript absent or one of the two values", () => {
    expect(isCaptureResult({ ...capture, transcript: "youtube" })).toBe(true);
    expect(isCaptureResult({ ...capture, transcript: "track" })).toBe(true);
  });
  test("refuses a transcript outside the closed set", () => {
    expect(isCaptureResult({ ...capture, transcript: "x" })).toBe(false);
    expect(isCaptureResult({ ...capture, transcript: 1 })).toBe(false);
  });
  test("accepts fallback absent, main or page", () => {
    expect(isCaptureResult({ ...capture, fallback: "main" })).toBe(true);
    expect(isCaptureResult({ ...capture, fallback: "page" })).toBe(true);
  });
  test("refuses a fallback outside the closed set", () => {
    expect(isCaptureResult({ ...capture, fallback: "body" })).toBe(false);
    expect(isCaptureResult({ ...capture, fallback: 1 })).toBe(false);
  });
  test("refuses a result carrying both a fallback and a transcript", () => {
    expect(isCaptureResult({ ...capture, fallback: "main", transcript: "track" })).toBe(false);
    expect(isCaptureResult({ ...capture, fallback: "page", transcript: "youtube" })).toBe(false);
  });
  test("refuses a non-object", () => {
    expect(isCaptureResult(null)).toBe(false);
    expect(isCaptureResult("capture")).toBe(false);
  });
});

describe("isPairRequest", () => {
  test("accepts a well-formed pair request", () => {
    expect(isPairRequest({ kind: "pair", origin: "http://127.0.0.1:8765", code: "429173" })).toBe(
      true,
    );
  });
  test("rejects wrong kind / missing fields / non-object", () => {
    expect(isPairRequest({ kind: "clip" })).toBe(false);
    expect(isPairRequest({ kind: "pair", origin: "x" })).toBe(false);
    expect(isPairRequest(null)).toBe(false);
  });
});

describe("isClipRequest", () => {
  const capture = {
    url: "https://ex.com",
    title: "T",
    mode: "article",
    body: "b",
    readableFound: true,
  };
  test("accepts a well-formed clip request", () => {
    expect(isClipRequest({ kind: "clip", capture, tags: ["a"] })).toBe(true);
  });
  test("rejects bad tags / missing capture / non-object", () => {
    expect(isClipRequest({ kind: "clip", capture, tags: "a" })).toBe(false);
    expect(isClipRequest({ kind: "clip", tags: [] })).toBe(false);
    expect(isClipRequest("clip")).toBe(false);
  });
  test("accepts a capture carrying source", () => {
    const source = { author: "Ada", publishedAt: 1_710_149_400_000 };
    expect(isClipRequest({ kind: "clip", capture: { ...capture, source }, tags: [] })).toBe(true);
  });
  // Deliberately shallow: buildClipSource rebuilds this object from the five
  // known fields before anything is sent, so failing the whole capture over a
  // malformed byline would cost the user the clip for nothing.
  test("accepts a capture whose source has an odd member", () => {
    const source = { author: 42, junk: "x" };
    expect(isClipRequest({ kind: "clip", capture: { ...capture, source }, tags: [] })).toBe(true);
  });
  test("rejects a source that is not an object at all", () => {
    for (const source of ["Ada", 42, null, ["Ada"]]) {
      expect(isClipRequest({ kind: "clip", capture: { ...capture, source }, tags: [] })).toBe(
        false,
      );
    }
  });
  test("rejects a capture whose optional canonicalUrl is present but not a string", () => {
    expect(
      isClipRequest({ kind: "clip", capture: { ...capture, canonicalUrl: 123 }, tags: [] }),
    ).toBe(false);
  });
  test("a capture carrying a canonical rejection still round-trips the guard", () => {
    expect(
      isClipRequest({
        kind: "clip",
        capture: {
          url: "https://example.com/blog/post-5",
          title: "Post 5",
          mode: "article",
          body: "text",
          readableFound: true,
          canonicalRejected: "root-collapse",
        },
        tags: [],
      }),
    ).toBe(true);
  });
  test("a non-string canonicalRejected is refused", () => {
    expect(
      isClipRequest({
        kind: "clip",
        capture: {
          url: "https://example.com/p",
          title: "P",
          mode: "article",
          body: "text",
          readableFound: true,
          canonicalRejected: 7,
        },
        tags: [],
      }),
    ).toBe(false);
  });
  test("a capture carrying either shape passes; any other shape is refused", () => {
    for (const shape of ["readable", "full"]) {
      expect(isClipRequest({ kind: "clip", capture: { ...capture, shape }, tags: [] })).toBe(true);
    }
    for (const shape of ["FULL", "", 1, null]) {
      expect(isClipRequest({ kind: "clip", capture: { ...capture, shape }, tags: [] })).toBe(false);
    }
  });
  test("a string canonicalRejected that isn't a valid reason is refused", () => {
    expect(
      isClipRequest({
        kind: "clip",
        capture: {
          url: "https://example.com/p",
          title: "P",
          mode: "article",
          body: "text",
          readableFound: true,
          canonicalRejected: "nonsense",
        },
        tags: [],
      }),
    ).toBe(false);
  });
});

describe("isRelatedRequest", () => {
  test("accepts a related request with all/optional fields", () => {
    expect(
      isRelatedRequest({ kind: "related", title: "T", canonicalUrl: "u", selection: "s" }),
    ).toBe(true);
    expect(isRelatedRequest({ kind: "related" })).toBe(true);
  });
  test("rejects wrong kind, non-string fields, and non-objects", () => {
    expect(isRelatedRequest({ kind: "clip" })).toBe(false);
    expect(isRelatedRequest({ kind: "related", title: 1 })).toBe(false);
    expect(isRelatedRequest(null)).toBe(false);
  });
  test("isRelatedRequest accepts an itemId and rejects a non-string one", () => {
    expect(isRelatedRequest({ kind: "related", itemId: "gh:1" })).toBe(true);
    expect(isRelatedRequest({ kind: "related" })).toBe(true);
    expect(isRelatedRequest({ kind: "related", itemId: 7 })).toBe(false);
  });
});

describe("isRelatedResponse", () => {
  const hit = { id: "1", title: "T", service: "gmail", snippet: "s", url: null };
  test("accepts ok with a RelatedHit[] and a failure with a reason", () => {
    expect(isRelatedResponse({ kind: "related", ok: true, items: [hit] })).toBe(true);
    expect(isRelatedResponse({ kind: "related", ok: false, reason: "not_paired" })).toBe(true);
  });
  test("rejects malformed items, wrong kind, and missing ok", () => {
    expect(isRelatedResponse({ kind: "related", ok: true, items: [{ id: 1 }] })).toBe(false);
    expect(isRelatedResponse({ kind: "clip", ok: true, items: [] })).toBe(false);
    expect(isRelatedResponse({ kind: "related" })).toBe(false);
  });
});

describe("queue request guards", () => {
  test("accept their kinds and the optional/required url", () => {
    expect(isQueueListRequest({ kind: "queue-list" })).toBe(true);
    expect(isQueueRetryRequest({ kind: "queue-retry" })).toBe(true);
    expect(isQueueRetryRequest({ kind: "queue-retry", url: "u" })).toBe(true);
    expect(isQueueRemoveRequest({ kind: "queue-remove", url: "u" })).toBe(true);
  });
  test("reject wrong kinds, bad url types, and a remove without a url", () => {
    expect(isQueueListRequest({ kind: "clip" })).toBe(false);
    expect(isQueueRetryRequest({ kind: "queue-retry", url: 1 })).toBe(false);
    expect(isQueueRemoveRequest({ kind: "queue-remove" })).toBe(false);
  });
});

describe("isQueueResponse", () => {
  const view = { url: "u", title: "T", queuedAt: 1, attempts: 0 };
  test("accepts a well-formed view list", () => {
    expect(isQueueResponse({ kind: "queue", items: [view] })).toBe(true);
    expect(isQueueResponse({ kind: "queue", items: [] })).toBe(true);
  });
  test("rejects malformed items and the wrong kind", () => {
    expect(isQueueResponse({ kind: "queue", items: [{ url: 1 }] })).toBe(false);
    expect(isQueueResponse({ kind: "clip", items: [] })).toBe(false);
  });
});

describe("connection request guards", () => {
  test("accept their kinds", () => {
    expect(isConnectionStatusRequest({ kind: "connection-status" })).toBe(true);
    expect(isUnpairRequest({ kind: "unpair" })).toBe(true);
  });
  test("reject wrong kinds and non-objects", () => {
    expect(isConnectionStatusRequest({ kind: "unpair" })).toBe(false);
    expect(isUnpairRequest({ kind: "connection-status" })).toBe(false);
    expect(isConnectionStatusRequest(null)).toBe(false);
  });
});

describe("isConnectionResponse", () => {
  test("accepts not-paired and a well-formed paired response", () => {
    expect(isConnectionResponse({ kind: "connection", paired: false })).toBe(true);
    expect(
      isConnectionResponse({
        kind: "connection",
        paired: true,
        label: "chrome",
        origin: "http://127.0.0.1:8765",
        pairedAt: 1,
        queueDepth: 0,
        reachable: true,
        stale: false,
      }),
    ).toBe(true);
  });
  test("rejects a paired response missing fields, the wrong kind, and a missing paired flag", () => {
    expect(isConnectionResponse({ kind: "connection", paired: true, label: "c" })).toBe(false);
    expect(isConnectionResponse({ kind: "clip", paired: false })).toBe(false);
    expect(isConnectionResponse({ kind: "connection" })).toBe(false);
  });
});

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

describe("isCueOpenRequest", () => {
  test("accepts the envelope the cue sends", () => {
    expect(isCueOpenRequest({ kind: "cue-open" })).toBe(true);
  });

  test("rejects other kinds, non-objects and null", () => {
    expect(isCueOpenRequest({ kind: "resolve", pageUrl: "https://x/" })).toBe(false);
    expect(isCueOpenRequest("cue-open")).toBe(false);
    expect(isCueOpenRequest(null)).toBe(false);
    expect(isCueOpenRequest(undefined)).toBe(false);
  });

  test("carries no page-supplied payload — there is nothing for a hostile page to forge", () => {
    expect(Object.keys({ kind: "cue-open" } satisfies CueOpenRequest)).toEqual(["kind"]);
  });
});

describe("ConnectionResponse health fields", () => {
  test("a full paired response is accepted", () => {
    expect(
      isConnectionResponse({
        kind: "connection",
        paired: true,
        label: "chrome",
        origin: "http://127.0.0.1:7474",
        pairedAt: 1,
        lastClipAt: 2,
        queueDepth: 3,
        reachable: true,
        stale: false,
      }),
    ).toBe(true);
  });

  test("lastClipAt is optional — a fresh pairing has never clipped", () => {
    expect(
      isConnectionResponse({
        kind: "connection",
        paired: true,
        label: "chrome",
        origin: "http://127.0.0.1:7474",
        pairedAt: 1,
        queueDepth: 0,
        reachable: true,
        stale: false,
      }),
    ).toBe(true);
  });

  test("a paired response missing queueDepth is rejected", () => {
    expect(
      isConnectionResponse({
        kind: "connection",
        paired: true,
        label: "chrome",
        origin: "http://127.0.0.1:7474",
        pairedAt: 1,
        reachable: true,
        stale: false,
      }),
    ).toBe(false);
  });

  test("the unpaired arm is unchanged", () => {
    expect(isConnectionResponse({ kind: "connection", paired: false })).toBe(true);
  });
});

describe("isBriefStartRequest", () => {
  it("accepts a well-formed request", () => {
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "q",
        picks: [
          { kind: "tab", id: 1 },
          { kind: "tab", id: 2 },
        ],
        useIndex: false,
      }),
    ).toBe(true);
  });

  it("rejects a non-array picks", () => {
    expect(isBriefStartRequest({ kind: "brief-start", question: "q", picks: 1 })).toBe(false);
  });

  it("rejects an empty picks — a brief needs at least one source", () => {
    expect(isBriefStartRequest({ kind: "brief-start", question: "q", picks: [] })).toBe(false);
  });

  it("rejects a blank question", () => {
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "   ",
        picks: [{ kind: "tab", id: 1 }],
      }),
    ).toBe(false);
  });

  it("rejects the wrong kind", () => {
    expect(
      isBriefStartRequest({ kind: "clip", question: "q", picks: [{ kind: "tab", id: 1 }] }),
    ).toBe(false);
  });

  it("rejects non-objects", () => {
    expect(isBriefStartRequest(null)).toBe(false);
    expect(isBriefStartRequest("brief-start")).toBe(false);
  });

  it("accepts a brief-start carrying useIndex", () => {
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "q",
        picks: [{ kind: "tab", id: 1 }],
        useIndex: true,
      }),
    ).toBe(true);
  });

  it("rejects a brief-start whose useIndex is missing or not a boolean", () => {
    const base = { kind: "brief-start", question: "q", picks: [{ kind: "tab", id: 1 }] };
    expect(isBriefStartRequest(base)).toBe(false);
    expect(isBriefStartRequest({ ...base, useIndex: "true" })).toBe(false);
    expect(isBriefStartRequest({ ...base, useIndex: 1 })).toBe(false);
  });

  it("the guard's caps match shared/brief.ts, which is the source of truth", () => {
    // Two literals for one rule drift silently; this is the assertion that stops
    // it. The guard cannot import BRIEF_CAPS without dragging types.ts into the
    // narrowing boundary, so the agreement is checked here instead.
    const tooMany = Array.from({ length: BRIEF_CAPS.maxSources + 1 }, () => ({
      kind: "tab" as const,
      id: 1,
    }));
    const atCap = Array.from({ length: BRIEF_CAPS.maxSources }, () => ({
      kind: "tab" as const,
      id: 1,
    }));
    expect(isBriefStartRequest({ kind: "brief-start", question: "q", picks: tooMany })).toBe(false);
    expect(
      isBriefStartRequest({ kind: "brief-start", question: "q", picks: atCap, useIndex: false }),
    ).toBe(true);
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "q".repeat(BRIEF_CAPS.maxQuestionChars),
        picks: [{ kind: "tab", id: 1 }],
        useIndex: false,
      }),
    ).toBe(true);
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "q".repeat(BRIEF_CAPS.maxQuestionChars + 1),
        picks: [{ kind: "tab", id: 1 }],
      }),
    ).toBe(false);
  });
});

describe("isBriefStartRequest picks", () => {
  const base = { kind: "brief-start", question: "q", useIndex: false };

  test("accepts a mixed, ordered pick list", () => {
    expect(
      isBriefStartRequest({
        ...base,
        picks: [
          { kind: "tab", id: 3 },
          { kind: "passages", url: "http://h/a" },
        ],
      }),
    ).toBe(true);
  });

  test("rejects an empty or over-long list", () => {
    expect(isBriefStartRequest({ ...base, picks: [] })).toBe(false);
    expect(
      isBriefStartRequest({
        ...base,
        picks: Array.from({ length: 21 }, () => ({ kind: "tab", id: 1 })),
      }),
    ).toBe(false);
  });

  test("rejects a kind outside the union", () => {
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "clip", id: 1 }] })).toBe(false);
  });

  test("rejects a non-integer or negative tab id, as tabIds did", () => {
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "tab", id: 1.5 }] })).toBe(false);
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "tab", id: -1 }] })).toBe(false);
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "tab", id: "1" }] })).toBe(false);
  });

  test("rejects a url safeHttpUrl rejects, not merely a non-string", () => {
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "passages", url: 5 }] })).toBe(false);
    expect(
      isBriefStartRequest({ ...base, picks: [{ kind: "passages", url: "javascript:alert(1)" }] }),
    ).toBe(false);
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "passages", url: "not a url" }] })).toBe(
      false,
    );
  });

  test("still rejects a missing or over-long question", () => {
    expect(isBriefStartRequest({ kind: "brief-start", picks: [{ kind: "tab", id: 1 }] })).toBe(
      false,
    );
    expect(
      isBriefStartRequest({
        ...base,
        question: "q".repeat(BRIEF_CAPS.maxQuestionChars + 1),
        picks: [{ kind: "tab", id: 1 }],
      }),
    ).toBe(false);
  });

  // Before `picks`, a request named its tabs as `{tabIds: number[]}`. `picks` is
  // absent from that shape, so it reads as `undefined` and fails the
  // `Array.isArray` check — the old shape is rejected, not silently accepted.
  test("rejects the old {tabIds} shape", () => {
    expect(isBriefStartRequest({ kind: "brief-start", question: "q", tabIds: [1, 2] })).toBe(false);
  });
});

describe("isPassageDropRequest", () => {
  test("accepts a whole-page drop, which carries no `at`", () => {
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a" })).toBe(true);
  });

  test("accepts one passage, named by its capture instant", () => {
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a", at: 100 })).toBe(true);
  });

  test("rejects a url safeHttpUrl rejects, not merely a non-string", () => {
    expect(isPassageDropRequest({ kind: "passage-drop", url: 5 })).toBe(false);
    expect(isPassageDropRequest({ kind: "passage-drop", url: "javascript:alert(1)" })).toBe(false);
    expect(isPassageDropRequest({ kind: "passage-drop", url: "not a url" })).toBe(false);
  });

  test("rejects a non-integer `at` rather than letting it match nothing", () => {
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a", at: 1.5 })).toBe(false);
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a", at: "100" })).toBe(
      false,
    );
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a", at: null })).toBe(false);
  });

  test("rejects the wrong kind and non-objects", () => {
    expect(isPassageDropRequest({ kind: "passage-clear", url: "http://h/a" })).toBe(false);
    expect(isPassageDropRequest(null)).toBe(false);
    expect(isPassageDropRequest("passage-drop")).toBe(false);
  });
});

describe("isPassageClearRequest", () => {
  test("accepts the bare message and rejects everything else", () => {
    expect(isPassageClearRequest({ kind: "passage-clear" })).toBe(true);
    expect(isPassageClearRequest({ kind: "passage-drop", url: "http://h/a" })).toBe(false);
    expect(isPassageClearRequest(null)).toBe(false);
  });
});

describe("tag-history-clear guards", () => {
  test("the request is the bare kind", () => {
    expect(isTagHistoryClearRequest({ kind: "tag-history-clear" })).toBe(true);
    expect(isTagHistoryClearRequest({ kind: "passage-clear" })).toBe(false);
    expect(isTagHistoryClearRequest(null)).toBe(false);
  });

  test("the response needs a boolean ok", () => {
    expect(isTagHistoryClearResponse({ kind: "tag-history-clear", ok: true })).toBe(true);
    expect(isTagHistoryClearResponse({ kind: "tag-history-clear", ok: false })).toBe(true);
    expect(isTagHistoryClearResponse({ ok: true })).toBe(false);
    expect(isTagHistoryClearResponse({ kind: "passage-clear", ok: true })).toBe(false);
    expect(isTagHistoryClearResponse({ kind: "tag-history-clear", ok: "yes" })).toBe(false);
    expect(isTagHistoryClearResponse({})).toBe(false);
    expect(isTagHistoryClearResponse(undefined)).toBe(false);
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

describe("C10 deploy messages", () => {
  const ORIGIN = "https://github.com";

  test("a well-formed preflight request is accepted", () => {
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
      }),
    ).toBe(true);
  });
  test("a missing or empty origin is rejected — it is part of the binding identity", () => {
    expect(
      isDeployPreflightRequest({ kind: "deploy-preflight", product: "github", scope: "acme/web" }),
    ).toBe(false);
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "github",
        origin: "",
        scope: "acme/web",
      }),
    ).toBe(false);
  });
  test("an over-long targetRef still passes — the handler, not the guard, falls it back", () => {
    const req = (targetRef: string) => ({
      kind: "deploy-preflight",
      product: "github",
      origin: ORIGIN,
      scope: "acme/web",
      targetRef,
    });
    expect(isDeployPreflightRequest(req("b".repeat(MAX_BRANCH_LEN)))).toBe(true);
    expect(isDeployPreflightRequest(req("b".repeat(MAX_BRANCH_LEN + 1)))).toBe(true);
  });
  test("an optional targetRef is accepted, a non-string one is not", () => {
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
        targetRef: "main",
      }),
    ).toBe(true);
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
        targetRef: 7,
      }),
    ).toBe(false);
  });
  test("an unknown product is rejected at the boundary", () => {
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "nope",
        origin: ORIGIN,
        scope: "a",
      }),
    ).toBe(false);
  });
  test("a bind request must carry a valid binding", () => {
    expect(
      isServiceBindRequest({
        kind: "service-bind",
        binding: { product: "github", origin: ORIGIN, scope: "acme/web", serviceId: "web" },
      }),
    ).toBe(true);
    expect(isServiceBindRequest({ kind: "service-bind", binding: { product: "github" } })).toBe(
      false,
    );
    // A binding with no origin is exactly the ambiguity this field exists to
    // remove — the shared `isServiceBinding` guard must refuse it here too.
    expect(
      isServiceBindRequest({
        kind: "service-bind",
        binding: { product: "github", scope: "acme/web", serviceId: "web" },
      }),
    ).toBe(false);
  });
  test("an unbind request carries product, origin and scope", () => {
    expect(
      isServiceUnbindRequest({
        kind: "service-unbind",
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
      }),
    ).toBe(true);
  });
  test("an unbind request with a missing or empty origin is rejected", () => {
    expect(
      isServiceUnbindRequest({ kind: "service-unbind", product: "github", scope: "acme/web" }),
    ).toBe(false);
    expect(
      isServiceUnbindRequest({
        kind: "service-unbind",
        product: "github",
        origin: "",
        scope: "acme/web",
      }),
    ).toBe(false);
  });
  test("a refusal response names a reason from the closed set", () => {
    expect(
      isDeployPreflightResponse({ kind: "deploy-preflight", ok: false, reason: "unreachable" }),
    ).toBe(true);
    expect(
      isDeployPreflightResponse({ kind: "deploy-preflight", ok: false, reason: "invented" }),
    ).toBe(false);
  });
  test("a bind response reports unknown_service", () => {
    expect(
      isServiceBindResponse({ kind: "service-bind", ok: false, reason: "unknown_service" }),
    ).toBe(true);
  });
  test("a bindings-list response filters corrupt rows", () => {
    expect(
      isServiceBindingsListResponse({
        kind: "service-bindings-list",
        ok: true,
        bindings: [{ product: "github", origin: ORIGIN, scope: "a", serviceId: "b" }],
      }),
    ).toBe(true);
    expect(
      isServiceBindingsListResponse({
        kind: "service-bindings-list",
        ok: true,
        bindings: [{ product: "nope" }],
      }),
    ).toBe(false);
  });
  test("a bindings-list response accepts an honest ok:false, but not one carrying a corrupt binding", () => {
    expect(isServiceBindingsListResponse({ kind: "service-bindings-list", ok: false })).toBe(true);
    expect(
      isServiceBindingsListResponse({
        kind: "service-bindings-list",
        ok: true,
        bindings: [{ product: "nope" }],
      }),
    ).toBe(false);
  });
});

describe("DeployPreflightResponse ok arm", () => {
  const ok = (refBasis: unknown) => ({
    kind: "deploy-preflight",
    ok: true,
    serviceId: "web",
    ...(refBasis === undefined ? {} : { refBasis }),
    preflight: {
      service: "web",
      target_ref: "main",
      computed_at: "2026-09-10T00:00:00.000Z",
      verdict: "ok",
      checks: {
        active_p1_incidents: { count: 0, findings: [], gap: null },
        failing_ci_runs: { count: 0, findings: [], gap: null },
        merge_conflicts: { count: 0, findings: [], gap: null },
      },
    },
  });

  test.each(["page", "default_branch", "none"])("accepts refBasis %s", (basis) => {
    expect(isDeployPreflightResponse(ok(basis))).toBe(true);
  });

  // The worker sends its PARSED result (camelCase, tagged ids), so the guard
  // must check that shape — re-running the wire parser over it would skip
  // `risk` entirely and hand the renderer whatever arrived.
  const parsedRisk = {
    level: "high",
    why: "High risk.",
    factors: [
      {
        id: { known: true, value: "change_velocity" },
        level: "high",
        evidence: "6 in 24h",
        evaluated: true,
      },
      {
        id: { known: false, value: "moon_phase" },
        level: "unrecognised",
        evidence: "e",
        evaluated: true,
      },
      {
        id: { known: true, value: "time_of_week" },
        level: "unknown",
        evidence: "no time zone configured",
        evaluated: false,
      },
    ],
    unreadableFactors: 0,
    failAt: "high",
    verdictEscalated: true,
  };
  const withParsedRisk = (risk: unknown) => {
    const base = ok("page");
    return { ...base, preflight: { ...base.preflight, risk } };
  };

  test("accepts a preflight carrying a well-formed parsed risk", () => {
    expect(isDeployPreflightResponse(withParsedRisk(parsedRisk))).toBe(true);
    expect(isDeployPreflightResponse(withParsedRisk({ ...parsedRisk, failAt: null }))).toBe(true);
  });

  test.each([
    ["the wire shape", { level: "high", why: "w", factors: [], verdict_escalated: true }],
    ["factors not an array", { ...parsedRisk, factors: "nope" }],
    ["an unknown level", { ...parsedRisk, level: "dire" }],
    ["a bad failAt", { ...parsedRisk, failAt: "low" }],
    ["a negative unreadable count", { ...parsedRisk, unreadableFactors: -1 }],
    ["a string verdictEscalated", { ...parsedRisk, verdictEscalated: "yes" }],
    [
      "a factor with a bare string id",
      { ...parsedRisk, factors: [{ ...parsedRisk.factors[0], id: "x" }] },
    ],
    [
      "a factor with an unknown known id",
      {
        ...parsedRisk,
        factors: [{ ...parsedRisk.factors[0], id: { known: true, value: "moon" } }],
      },
    ],
    [
      "a factor missing evaluated",
      {
        ...parsedRisk,
        factors: [{ id: { known: true, value: "system_state" }, level: "low", evidence: "e" }],
      },
    ],
    [
      "an unevaluated factor carrying a level",
      {
        ...parsedRisk,
        factors: [
          {
            id: { known: true, value: "system_state" },
            level: "low",
            evidence: "e",
            evaluated: false,
          },
        ],
      },
    ],
    [
      "a numeric factor level",
      { ...parsedRisk, factors: [{ ...parsedRisk.factors[0], level: 1 }] },
    ],
    [
      "an unfamiliar factor id past the cap",
      {
        ...parsedRisk,
        factors: [{ ...parsedRisk.factors[0], id: { known: false, value: "z".repeat(65) } }],
      },
    ],
    ["null", null],
    ["a string", "high"],
  ])("rejects a preflight whose parsed risk is %s", (_label, risk) => {
    expect(isDeployPreflightResponse(withParsedRisk(risk))).toBe(false);
  });

  // A verdict that cannot say what it checked must not render as if it could.
  test.each([undefined, "", "invented", 1, null])("rejects refBasis %s", (basis) => {
    expect(isDeployPreflightResponse(ok(basis))).toBe(false);
  });
});

describe("DeployPreflightResponse unbound arm", () => {
  test("accepts an unbound refusal carrying a resolution", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        guessServiceId: "web",
        resolution: { kind: "resolved", serviceId: "checkout" },
      }),
    ).toBe(true);
  });

  test("rejects an unbound refusal with no resolution, or no guess", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        guessServiceId: "web",
      }),
    ).toBe(false);
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        resolution: { kind: "silent" },
      }),
    ).toBe(false);
  });

  test("rejects an unknown resolution kind rather than narrowing to it", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        guessServiceId: "w",
        resolution: { kind: "probably-fine" },
      }),
    ).toBe(false);
  });

  test("ambiguous must carry both a serviceId and candidates", () => {
    const base = { kind: "deploy-preflight", ok: false, reason: "unbound", guessServiceId: "w" };
    expect(
      isDeployPreflightResponse({
        ...base,
        resolution: { kind: "ambiguous", serviceId: "a", candidates: ["a", "b"] },
      }),
    ).toBe(true);
    expect(
      isDeployPreflightResponse({ ...base, resolution: { kind: "ambiguous", serviceId: "a" } }),
    ).toBe(false);
    expect(
      isDeployPreflightResponse({
        ...base,
        resolution: { kind: "ambiguous", candidates: ["a"] },
      }),
    ).toBe(false);
  });

  // LOAD-BEARING: this guard and `parseServiceResolution` validate ONE shape at
  // two boundaries — the wire body and the `chrome.runtime` message derived from
  // it. While the guard only asked `typeof === "string"`, a message the wire
  // parser would have rejected still reached the panel, which rendered the
  // impossible thing it described: an "ambiguous" picker with a single chip, or
  // a seed no chip can re-select after a refused bind.
  describe("a resolution must clear the same bar the wire parser sets", () => {
    const base = { kind: "deploy-preflight", ok: false, reason: "unbound", guessServiceId: "w" };
    const tooLong = "x".repeat(MAX_SERVICE_ID_LEN + 1);

    test("rejects an empty service id on resolved", () => {
      expect(
        isDeployPreflightResponse({ ...base, resolution: { kind: "resolved", serviceId: "" } }),
      ).toBe(false);
    });

    test("rejects a service id longer than the route's own bound", () => {
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "resolved", serviceId: tooLong },
        }),
      ).toBe(false);
      // Bounded, not merely non-empty: the longest ACCEPTED id proves the
      // rejection above is the bound firing and not an off-by-one elsewhere.
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "resolved", serviceId: tooLong.slice(1) },
        }),
      ).toBe(true);
    });

    // "Ambiguous" with one candidate is not ambiguity — it is a picker offering
    // the user a single choice. Everything else in this fixture is well-formed:
    // the id is bounded and IS the only candidate, so only the arity clause can
    // reject it.
    test("rejects ambiguous with fewer than two candidates", () => {
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "ambiguous", serviceId: "a", candidates: ["a"] },
        }),
      ).toBe(false);
    });

    // The seed the form shows must be one of the chips beside it, or the user
    // cannot get back to it after a refused bind. Two bounded candidates here,
    // so only the membership clause can reject it.
    test("rejects an ambiguous serviceId that is not among its candidates", () => {
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "ambiguous", serviceId: "cart", candidates: ["checkout", "web"] },
        }),
      ).toBe(false);
    });

    test("rejects an over-long candidate", () => {
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "ambiguous", serviceId: "a", candidates: ["a", tooLong] },
        }),
      ).toBe(false);
    });
  });

  test("a non-unbound refusal carries no resolution and still parses", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unreachable",
      }),
    ).toBe(true);
  });
});

describe("isServiceBindingsCheckResponse", () => {
  const ROW = {
    binding: {
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
      serviceId: "web",
    },
    status: { state: "agrees" },
  };

  test("accepts a well-formed check response", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [ROW],
      }),
    ).toBe(true);
  });

  test("rejects rows whose binding or status is not validated", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: { nope: 1 }, status: { state: "agrees" } }],
      }),
    ).toBe(false);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "vibes" } }],
      }),
    ).toBe(false);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "disagrees" } }],
      }),
    ).toBe(false);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "unchecked", reason: "whatever" } }],
      }),
    ).toBe(false);
  });

  test("rejects a bare array of rows without validating them", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: ["not a row"],
      }),
    ).toBe(false);
  });

  test("rejects an arbitrary string for the closed failure reason", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: false,
        reason: "because",
      }),
    ).toBe(false);
  });

  test("accepts every well-formed status state", () => {
    const base = ROW.binding;
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: base, status: { state: "unclaimed" } }],
      }),
    ).toBe(true);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: base, status: { state: "disagrees", proposedServiceId: "checkout" } }],
      }),
    ).toBe(true);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: base, status: { state: "ambiguous", candidates: ["web", "checkout"] } }],
      }),
    ).toBe(true);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: base, status: { state: "unchecked", reason: "unreachable" } }],
      }),
    ).toBe(true);
  });

  test("rejects ambiguous candidates that are not all strings", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "ambiguous", candidates: ["web", 7] } }],
      }),
    ).toBe(false);
  });

  // The same contract as `isServiceResolutionOutcome` above, on the status that
  // reaches the Options table. It carries no `serviceId`, so membership does not
  // apply here — only the bound and the arity.
  test("rejects a disagrees whose proposed id exceeds the route's bound", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [
          {
            ...ROW,
            status: { state: "disagrees", proposedServiceId: "x".repeat(MAX_SERVICE_ID_LEN + 1) },
          },
        ],
      }),
    ).toBe(false);
    // An id AT the bound still passes — the rejection above is the bound, not
    // some earlier clause catching the fixture first.
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [
          {
            ...ROW,
            status: { state: "disagrees", proposedServiceId: "x".repeat(MAX_SERVICE_ID_LEN) },
          },
        ],
      }),
    ).toBe(true);
  });

  test("rejects an ambiguous status with fewer than two candidates", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "ambiguous", candidates: ["web"] } }],
      }),
    ).toBe(false);
  });

  test("accepts both closed ok:false reasons", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: false,
        reason: "not_paired",
      }),
    ).toBe(true);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: false,
        reason: "server_error",
      }),
    ).toBe(true);
  });
});

describe("egress ledger request guards", () => {
  // `before`/`since`/`until` are ledger ids a PAGE script sends: absent, or a
  // non-negative integer. Anything else must be refused at the boundary rather
  // than reaching a gateway query string.
  test("isEgressWindowRequest accepts no cursor and a non-negative integer cursor", () => {
    expect(isEgressWindowRequest({ kind: "egress-window" })).toBe(true);
    expect(isEgressWindowRequest({ kind: "egress-window", before: 0 })).toBe(true);
    expect(isEgressWindowRequest({ kind: "egress-window", before: 55 })).toBe(true);
  });

  test("isEgressWindowRequest refuses a cursor that is negative, fractional or a string", () => {
    expect(isEgressWindowRequest({ kind: "egress-window", before: -1 })).toBe(false);
    expect(isEgressWindowRequest({ kind: "egress-window", before: 1.5 })).toBe(false);
    expect(isEgressWindowRequest({ kind: "egress-window", before: "55" })).toBe(false);
  });

  test("isEgressWindowRequest refuses the sibling kinds and non-objects", () => {
    expect(isEgressWindowRequest({ kind: "egress-verify" })).toBe(false);
    expect(isEgressWindowRequest({ kind: "egress-prove" })).toBe(false);
    expect(isEgressWindowRequest(null)).toBe(false);
    expect(isEgressWindowRequest("egress-window")).toBe(false);
  });

  test("isEgressVerifyRequest accepts only its own kind", () => {
    expect(isEgressVerifyRequest({ kind: "egress-verify" })).toBe(true);
    expect(isEgressVerifyRequest({ kind: "egress-window" })).toBe(false);
    expect(isEgressVerifyRequest({ kind: "egress-prove" })).toBe(false);
    expect(isEgressVerifyRequest(null)).toBe(false);
  });

  test("isEgressProveRequest accepts an open window and a bounded one", () => {
    expect(isEgressProveRequest({ kind: "egress-prove" })).toBe(true);
    expect(isEgressProveRequest({ kind: "egress-prove", since: 0, until: 9 })).toBe(true);
  });

  test("isEgressProveRequest checks BOTH bounds independently", () => {
    // One good bound beside one bad one isolates each clause: a guard that only
    // looked at `since` would pass the second fixture, and vice versa.
    expect(isEgressProveRequest({ kind: "egress-prove", since: -1, until: 9 })).toBe(false);
    expect(isEgressProveRequest({ kind: "egress-prove", since: 0, until: 2.5 })).toBe(false);
    expect(isEgressProveRequest({ kind: "egress-window", since: 0 })).toBe(false);
    expect(isEgressProveRequest(undefined)).toBe(false);
  });
});

describe("isEgressWindowSuccess", () => {
  const ok = {
    kind: "egress-window",
    ok: true,
    partition: { ours: [], others: [], unattributable: [] },
    ourLabel: "chrome",
    outcomes: {},
    rowsTotal: 0,
    rowsTruncated: false,
  };

  test("accepts a well-formed window", () => {
    expect(isEgressWindowSuccess(ok)).toBe(true);
  });

  test("refuses null — typeof null is 'object', which once reached res.kind and threw", () => {
    expect(isEgressWindowSuccess(null)).toBe(false);
  });

  test("refuses the failure arm and a success with no partition", () => {
    expect(isEgressWindowSuccess({ kind: "egress-window", ok: false, reason: "unsupported" })).toBe(
      false,
    );
    expect(isEgressWindowSuccess({ ...ok, partition: undefined })).toBe(false);
  });

  test.each(["ours", "others", "unattributable"])(
    "refuses a partition whose %s bucket is not an array",
    (bucket) => {
      const partition: Record<string, unknown> = { ours: [], others: [], unattributable: [] };
      partition[bucket] = {};
      expect(isEgressWindowSuccess({ ...ok, partition })).toBe(false);
    },
  );

  test("refuses a non-boolean rowsTruncated and a non-object outcomes", () => {
    expect(isEgressWindowSuccess({ ...ok, rowsTruncated: "no" })).toBe(false);
    expect(isEgressWindowSuccess({ ...ok, outcomes: null })).toBe(false);
  });
});

describe("guard rungs the happy-path fixtures above never reach", () => {
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "a/b #1",
    resolveUrl: "https://github.com/a/b/pull/1",
  };

  test("isCaptureResponse refuses null and the wrong kind before reading `ok`", () => {
    expect(isCaptureResponse(null)).toBe(false);
    expect(isCaptureResponse({ kind: "clip", ok: false, reason: "empty" })).toBe(false);
  });

  test("a selection-mode capture round-trips the clip guard; an unknown mode does not", () => {
    const capture = {
      url: "https://x.test/a",
      title: "T",
      mode: "selection",
      body: "b",
      readableFound: false,
    };
    expect(isClipRequest({ kind: "clip", capture, tags: [] })).toBe(true);
    expect(isClipRequest({ kind: "clip", capture: { ...capture, mode: "page" }, tags: [] })).toBe(
      false,
    );
  });

  test("isResolveRequest accepts a string title and refuses a non-string one", () => {
    expect(isResolveRequest({ kind: "resolve", pageUrl: "https://x/y", title: "T" })).toBe(true);
    expect(isResolveRequest({ kind: "resolve", pageUrl: "https://x/y", title: 7 })).toBe(false);
  });

  test("a recognition's optional scope must be a string when present", () => {
    const wrap = (r: unknown) =>
      isRecognitionResponse({ kind: "recognition", ok: true, recognition: r });
    expect(wrap({ ...recognition, scope: "acme/web" })).toBe(true);
    expect(wrap({ ...recognition, scope: 7 })).toBe(false);
  });

  test("a resolve answer whose file is not an object is refused, not narrowed", () => {
    const base = {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: false },
    };
    expect(isResolveResponse({ ...base, file: { kind: "unsupported" } })).toBe(true);
    expect(isResolveResponse({ ...base, file: "found" })).toBe(false);
    expect(isResolveResponse({ ...base, file: null })).toBe(false);
  });

  test("isFetchResponse refuses a non-object, the wrong kind, a bad recognition and a null outcome", () => {
    expect(isFetchResponse(null)).toBe(false);
    expect(
      isFetchResponse({ kind: "resolve", ok: true, recognition, outcome: { kind: "unfetchable" } }),
    ).toBe(false);
    expect(
      isFetchResponse({
        kind: "fetch",
        ok: true,
        recognition: { ok: true },
        outcome: { kind: "unfetchable" },
      }),
    ).toBe(false);
    expect(isFetchResponse({ kind: "fetch", ok: true, recognition, outcome: null })).toBe(false);
  });

  test("a brief pick that is not an object is refused", () => {
    const base = { kind: "brief-start", question: "q", useIndex: false };
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "tab", id: 1 }] })).toBe(true);
    expect(isBriefStartRequest({ ...base, picks: [null] })).toBe(false);
    expect(isBriefStartRequest({ ...base, picks: [1] })).toBe(false);
  });

  test("a forbidden resolution carries an optional, well-formed scopeGap", () => {
    const base = { kind: "deploy-preflight", ok: false, reason: "unbound", guessServiceId: "w" };
    expect(isDeployPreflightResponse({ ...base, resolution: { kind: "forbidden" } })).toBe(true);
    expect(
      isDeployPreflightResponse({
        ...base,
        resolution: {
          kind: "forbidden",
          scopeGap: { label: "chrome", required: "resolve", granted: ["clip"] },
        },
      }),
    ).toBe(true);
    expect(
      isDeployPreflightResponse({
        ...base,
        resolution: { kind: "forbidden", scopeGap: { label: "chrome" } },
      }),
    ).toBe(false);
  });

  test("isDeployPreflightResponse refuses null, a missing ok and a non-string reason", () => {
    expect(isDeployPreflightResponse(null)).toBe(false);
    expect(isDeployPreflightResponse({ kind: "deploy-preflight", reason: "unreachable" })).toBe(
      false,
    );
    expect(isDeployPreflightResponse({ kind: "deploy-preflight", ok: false, reason: 7 })).toBe(
      false,
    );
  });

  test("isServiceBindingsListResponse refuses a non-object and the wrong kind", () => {
    expect(isServiceBindingsListResponse(null)).toBe(false);
    expect(isServiceBindingsListResponse({ kind: "service-bind", ok: true, bindings: [] })).toBe(
      false,
    );
  });

  test("isServiceBindResponse accepts `malformed` — the fourth member of its closed set", () => {
    expect(isServiceBindResponse({ kind: "service-bind", ok: false, reason: "malformed" })).toBe(
      true,
    );
    expect(isServiceBindResponse({ kind: "service-bind", ok: false, reason: "rate_limited" })).toBe(
      false,
    );
  });

  test("a check row whose status is not an object is refused, and so is a non-object reply", () => {
    const binding = {
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
      serviceId: "web",
    };
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding, status: null }],
      }),
    ).toBe(false);
    expect(isServiceBindingsCheckResponse(null)).toBe(false);
    expect(isServiceBindingsCheckResponse("service-bindings-check")).toBe(false);
  });
});

describe("DORA request guards", () => {
  test("accept every real range and metric", () => {
    for (const range of DORA_RANGES) {
      expect(isDoraMetricsRequest({ kind: "dora-metrics", serviceId: "web", range })).toBe(true);
      for (const metric of STATS_METRIC_IDS) {
        expect(
          isMetricsStatsRequest({ kind: "metrics-stats", serviceId: "web", range, metric }),
        ).toBe(true);
      }
    }
  });

  test("reject a string outside the lists — the type-narrow, runtime-wide trap", () => {
    expect(isDoraMetricsRequest({ kind: "dora-metrics", serviceId: "web", range: "30d" })).toBe(
      false,
    );
    expect(
      isMetricsStatsRequest({
        kind: "metrics-stats",
        serviceId: "web",
        range: "13w",
        metric: "lead_time",
      }),
    ).toBe(false);
  });

  test("reject an unsendable service id", () => {
    expect(isDoraMetricsRequest({ kind: "dora-metrics", serviceId: "", range: "13w" })).toBe(false);
    expect(isOpenDoraRequest({ kind: "open-dora", serviceId: "x".repeat(65) })).toBe(false);
    expect(isOpenDoraRequest({ kind: "open-dora", serviceId: "web" })).toBe(true);
  });
});

describe("DORA response guards", () => {
  const result = {
    service: "web",
    since_ms: 1,
    computed_at: "2026-09-10T00:00:00.000Z",
    metrics: Object.fromEntries(
      ["deployment_frequency", "lead_time_for_changes", "change_failure_rate", "mttr"].map((k) => [
        k,
        { value: 1, unit: "ratio", sample: 3, gap: null },
      ]),
    ),
  };

  test("an ok reply must carry a parseable envelope for the service asked about", () => {
    expect(isDoraMetricsResponse({ kind: "dora-metrics", ok: true, result }, "web")).toBe(true);
    expect(isDoraMetricsResponse({ kind: "dora-metrics", ok: true, result }, "other")).toBe(false);
  });

  test("a refusal must name a known reason", () => {
    expect(
      isDoraMetricsResponse({ kind: "dora-metrics", ok: false, reason: "unreachable" }, "web"),
    ).toBe(true);
    expect(
      isDoraMetricsResponse({ kind: "dora-metrics", ok: false, reason: "unsupported" }, "web"),
    ).toBe(false);
    expect(
      isMetricsStatsResponse(
        { kind: "metrics-stats", ok: false, reason: "unsupported" },
        "web",
        "mttr",
      ),
    ).toBe(true);
    expect(
      isMetricsStatsResponse({ kind: "metrics-stats", ok: false, reason: "nope" }, "web", "mttr"),
    ).toBe(false);
  });

  test("both reads can say the browser is not paired", () => {
    expect(
      isDoraMetricsResponse({ kind: "dora-metrics", ok: false, reason: "not_paired" }, "web"),
    ).toBe(true);
    expect(
      isMetricsStatsResponse(
        { kind: "metrics-stats", ok: false, reason: "not_paired" },
        "web",
        "mttr",
      ),
    ).toBe(true);
  });
});

describe("clip-lookup guards", () => {
  test("the request needs a string page URL", () => {
    expect(isClipLookupRequest({ kind: "clip-lookup", pageUrl: "https://a.example/x" })).toBe(true);
    expect(isClipLookupRequest({ kind: "clip-lookup" })).toBe(false);
    expect(isClipLookupRequest({ kind: "clip-lookup", pageUrl: 3 })).toBe(false);
    expect(isClipLookupRequest({ kind: "clip-lookup", pageUrl: "x".repeat(8193) })).toBe(false);
  });

  test("the reply is one of three closed states, each with its own fields", () => {
    expect(isClipLookupResponse({ kind: "clip-lookup", state: "none" })).toBe(true);
    expect(isClipLookupResponse({ kind: "clip-lookup", state: "clipped", modifiedAt: 1 })).toBe(
      true,
    );
    expect(
      isClipLookupResponse({
        kind: "clip-lookup",
        state: "indexed",
        service: "github",
        modifiedAt: 1,
      }),
    ).toBe(true);
    expect(isClipLookupResponse({ kind: "clip-lookup", state: "clipped" })).toBe(false);
    expect(isClipLookupResponse({ kind: "clip-lookup", state: "indexed", modifiedAt: 1 })).toBe(
      false,
    );
    expect(isClipLookupResponse({ kind: "clip-lookup", state: "maybe" })).toBe(false);
    expect(
      isClipLookupResponse({ kind: "clip-lookup", state: "clipped", modifiedAt: Number.NaN }),
    ).toBe(false);
  });
});

describe("isPaletteIntentRequest", () => {
  const req = (intent: unknown) => ({ kind: "palette-intent", intent });

  test("accepts each of the five arms", () => {
    expect(
      isPaletteIntentRequest(req({ kind: "selection", text: "cache", intent: "define" })),
    ).toBe(true);
    expect(
      isPaletteIntentRequest(req({ kind: "selection", text: "cache", intent: "related" })),
    ).toBe(true);
    expect(isPaletteIntentRequest(req({ kind: "lane", lane: "impact" }))).toBe(true);
    expect(isPaletteIntentRequest(req({ kind: "deploy" }))).toBe(true);
    expect(isPaletteIntentRequest(req({ kind: "related" }))).toBe(true);
    expect(isPaletteIntentRequest(req({ kind: "candidates" }))).toBe(true);
  });

  // A summoned lane is asked for from the palette by name, so it crosses as a
  // `lane` intent; a term or resource lane's question is a selection and never does.
  test("accepts every page and summoned lane, and no term or resource lane", () => {
    for (const lane of AGENT_LANES) {
      const { input } = LANE_RULES[lane];
      expect(isPaletteIntentRequest(req({ kind: "lane", lane }))).toBe(
        input === "page" || input === "summoned",
      );
    }
    expect(isPaletteIntentRequest(req({ kind: "lane", lane: "huddle" }))).toBe(true);
    expect(isPaletteIntentRequest(req({ kind: "lane", lane: "janitor" }))).toBe(false);
  });

  test("accepts a still-used selection", () => {
    expect(
      isPaletteIntentRequest(req({ kind: "selection", text: "i-0abc123", intent: "still-used" })),
    ).toBe(true);
  });

  test("rejects a lane outside AGENT_LANES, the term lane, and a missing lane", () => {
    expect(isPaletteIntentRequest(req({ kind: "lane", lane: "nope" }))).toBe(false);
    expect(LANE_RULES.glossary.input).toBe("term");
    expect(isPaletteIntentRequest(req({ kind: "lane", lane: "glossary" }))).toBe(false);
    expect(isPaletteIntentRequest(req({ kind: "lane" }))).toBe(false);
  });

  test("bounds selection text: non-empty, at most MAX_INTENT_TEXT characters", () => {
    expect(MAX_INTENT_TEXT).toBe(8192);
    const sel = (text: unknown) => req({ kind: "selection", text, intent: "define" });
    expect(isPaletteIntentRequest(sel(""))).toBe(false);
    expect(isPaletteIntentRequest(sel("x".repeat(8193)))).toBe(false);
    expect(isPaletteIntentRequest(sel("x".repeat(8192)))).toBe(true);
    expect(isPaletteIntentRequest(sel(42))).toBe(false);
  });

  test("rejects a selection whose intent is not define, related or still-used", () => {
    expect(isPaletteIntentRequest(req({ kind: "selection", text: "cache", intent: null }))).toBe(
      false,
    );
    expect(isPaletteIntentRequest(req({ kind: "selection", text: "cache" }))).toBe(false);
  });

  test("rejects an unknown kind, a missing intent, and the wrong envelope", () => {
    expect(isPaletteIntentRequest(req({ kind: "open" }))).toBe(false);
    expect(isPaletteIntentRequest(req(null))).toBe(false);
    expect(isPaletteIntentRequest({ kind: "palette-intent" })).toBe(false);
    expect(isPaletteIntentRequest({ kind: "cue-open", intent: { kind: "deploy" } })).toBe(false);
    expect(isPaletteIntentRequest("palette-intent")).toBe(false);
  });
});

describe("isQuickClipRequest", () => {
  test("accepts article and selection", () => {
    expect(isQuickClipRequest({ kind: "quick-clip", mode: "article" })).toBe(true);
    expect(isQuickClipRequest({ kind: "quick-clip", mode: "selection" })).toBe(true);
  });

  test("rejects any other mode, a missing mode, and the wrong kind", () => {
    expect(isQuickClipRequest({ kind: "quick-clip", mode: "page" })).toBe(false);
    expect(isQuickClipRequest({ kind: "quick-clip" })).toBe(false);
    expect(isQuickClipRequest({ kind: "capture", mode: "article" })).toBe(false);
    expect(isQuickClipRequest(null)).toBe(false);
  });
});

describe("isAskPageRequest", () => {
  it("accepts the bare request, and one carrying fields it never reads", () => {
    expect(isAskPageRequest({ kind: "ask-page" })).toBe(true);
    expect(isAskPageRequest({ kind: "ask-page", tabId: 99 })).toBe(true);
  });
  it("rejects anything else", () => {
    expect(isAskPageRequest({ kind: "palette-intent" })).toBe(false);
    expect(isAskPageRequest(null)).toBe(false);
    expect(isAskPageRequest("ask-page")).toBe(false);
  });
});

describe("isBriefStartRequest — a tab pick's url", () => {
  const start = (pick: unknown) =>
    isBriefStartRequest({ kind: "brief-start", question: "q", picks: [pick], useIndex: false });

  it("accepts a tab pick with and without a url", () => {
    expect(start({ kind: "tab", id: 1 })).toBe(true);
    expect(start({ kind: "tab", id: 1, url: "https://a.test/x" })).toBe(true);
  });

  it("rejects a tab pick whose url is unsafe or not a string", () => {
    expect(start({ kind: "tab", id: 1, url: "data:x" })).toBe(false);
    expect(start({ kind: "tab", id: 1, url: 7 })).toBe(false);
  });
});

describe("isBriefPanelStartRequest", () => {
  const ok = {
    kind: "brief-panel-start",
    question: "q",
    useIndex: false,
    pageUrl: "https://a.test/x",
  };

  it("accepts a well-formed request", () => {
    expect(isBriefPanelStartRequest(ok)).toBe(true);
  });

  it("rejects a blank or over-long question", () => {
    expect(isBriefPanelStartRequest({ ...ok, question: "  " })).toBe(false);
    expect(
      isBriefPanelStartRequest({ ...ok, question: "x".repeat(BRIEF_CAPS.maxQuestionChars + 1) }),
    ).toBe(false);
  });

  it("requires useIndex as a real boolean", () => {
    const { useIndex: _drop, ...noIndex } = ok;
    expect(isBriefPanelStartRequest(noIndex)).toBe(false);
    expect(isBriefPanelStartRequest({ ...ok, useIndex: "false" })).toBe(false);
  });

  it("requires a safe http pageUrl", () => {
    const { pageUrl: _drop, ...noUrl } = ok;
    expect(isBriefPanelStartRequest(noUrl)).toBe(false);
    expect(isBriefPanelStartRequest({ ...ok, pageUrl: "javascript:alert(1)" })).toBe(false);
  });
});

describe("isBriefPanelLatestRequest", () => {
  it("accepts a safe pageUrl and rejects a bad one", () => {
    expect(
      isBriefPanelLatestRequest({ kind: "brief-panel-latest", pageUrl: "https://a.test/x" }),
    ).toBe(true);
    expect(isBriefPanelLatestRequest({ kind: "brief-panel-latest", pageUrl: "data:x" })).toBe(
      false,
    );
    expect(isBriefPanelLatestRequest({ kind: "brief-panel-latest" })).toBe(false);
  });
});

describe("N8.1 pre-review messages", () => {
  const brief = JSON.parse(JSON.stringify(PREREVIEW_BRIEF)) as Record<string, unknown>;
  const gap = { label: "laptop", required: "prereview", granted: ["clip"] };

  it("isPrereviewRequest wants a non-empty, bounded pageUrl", () => {
    expect(
      isPrereviewRequest({ kind: "prereview", pageUrl: "https://github.com/a/b/pull/1" }),
    ).toBe(true);
    expect(isPrereviewRequest({ kind: "prereview", pageUrl: "" })).toBe(false);
    expect(isPrereviewRequest({ kind: "prereview", pageUrl: 1 })).toBe(false);
    expect(isPrereviewRequest({ kind: "prereview" })).toBe(false);
    expect(
      isPrereviewRequest({ kind: "prereview", pageUrl: `https://x/${"a".repeat(8192)}` }),
    ).toBe(false);
    expect(isPrereviewRequest({ kind: "prereview", pageUrl: "x".repeat(8192) })).toBe(true);
    expect(isPrereviewRequest(null)).toBe(false);
  });

  it("isPrereviewDismissRequest / Response", () => {
    expect(isPrereviewDismissRequest({ kind: "prereview-dismiss" })).toBe(true);
    expect(isPrereviewDismissRequest({ kind: "prereview" })).toBe(false);
    expect(isPrereviewDismissResponse({ kind: "prereview-dismiss", ok: true })).toBe(true);
    expect(isPrereviewDismissResponse({ kind: "prereview-dismiss", ok: false })).toBe(true);
    expect(isPrereviewDismissResponse({ kind: "prereview-dismiss", ok: "yes" })).toBe(false);
    expect(isPrereviewDismissResponse({ kind: "prereview-dismiss" })).toBe(false);
    expect(isPrereviewDismissResponse(null)).toBe(false);
  });

  it("accepts each well-formed response arm", () => {
    expect(isPrereviewResponse({ kind: "prereview", ok: true, brief })).toBe(true);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "unresolved",
        miss: "ambiguous",
      }),
    ).toBe(true);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed: true,
        scopeGap: gap,
      }),
    ).toBe(true);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed: false,
      }),
    ).toBe(true);
    for (const reason of [
      "not_a_pr_page",
      "unpaired",
      "unsupported",
      "unauthorized",
      "rate_limited",
      "unreachable",
      "timeout",
      "server_error",
      "malformed",
    ]) {
      expect(isPrereviewResponse({ kind: "prereview", ok: false, reason })).toBe(true);
    }
  });

  it("rejects malformed responses", () => {
    expect(isPrereviewResponse({ kind: "prereview", ok: false, reason: "nope" })).toBe(false);
    expect(
      isPrereviewResponse({ kind: "prereview", ok: false, reason: "unresolved", miss: "gone" }),
    ).toBe(false);
    expect(isPrereviewResponse({ kind: "prereview", ok: false, reason: "unresolved" })).toBe(false);
    expect(
      isPrereviewResponse({ kind: "prereview", ok: true, brief: { ...brief, agentVersion: 2 } }),
    ).toBe(false);
    expect(isPrereviewResponse({ kind: "prereview", ok: true })).toBe(false);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed: "yes",
      }),
    ).toBe(false);
    expect(
      isPrereviewResponse({ kind: "prereview", ok: false, reason: "insufficient_scope" }),
    ).toBe(false);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed: true,
        scopeGap: { label: "laptop", required: ["prereview"], granted: [] },
      }),
    ).toBe(false);
    expect(isPrereviewResponse({ kind: "prereview", ok: "yes", reason: "timeout" })).toBe(false);
    expect(isPrereviewResponse({ kind: "deploy-preflight", ok: false, reason: "timeout" })).toBe(
      false,
    );
    expect(isPrereviewResponse(null)).toBe(false);
  });
});

describe("N8.2 incident-record messages", () => {
  // The VIEW crosses the message boundary, not the gateway's raw record.
  const record = JSON.parse(JSON.stringify(parseIncidentResponseBody(INCIDENT_RESPONSE))) as Record<
    string,
    unknown
  >;
  const gap = { label: "laptop", required: "incidents", granted: ["clip"] };

  it("isIncidentRequest wants a non-empty, bounded pageUrl", () => {
    expect(
      isIncidentRequest({ kind: "incident", pageUrl: "https://acmeco.pagerduty.com/incidents/P1" }),
    ).toBe(true);
    expect(isIncidentRequest({ kind: "incident", pageUrl: "" })).toBe(false);
    expect(isIncidentRequest({ kind: "incident", pageUrl: 1 })).toBe(false);
    expect(isIncidentRequest({ kind: "incident" })).toBe(false);
    expect(isIncidentRequest({ kind: "incident", pageUrl: "x".repeat(8193) })).toBe(false);
    expect(isIncidentRequest({ kind: "incident", pageUrl: "x".repeat(8192) })).toBe(true);
    expect(isIncidentRequest({ kind: "prereview", pageUrl: "https://x/" })).toBe(false);
    expect(isIncidentRequest(null)).toBe(false);
  });

  it("isIncidentsHintDismissRequest / Response", () => {
    expect(isIncidentsHintDismissRequest({ kind: "incidents-hint-dismiss" })).toBe(true);
    expect(isIncidentsHintDismissRequest({ kind: "prereview-dismiss" })).toBe(false);
    expect(isIncidentsHintDismissResponse({ kind: "incidents-hint-dismiss", ok: true })).toBe(true);
    expect(isIncidentsHintDismissResponse({ kind: "incidents-hint-dismiss", ok: false })).toBe(
      true,
    );
    expect(isIncidentsHintDismissResponse({ kind: "incidents-hint-dismiss", ok: "yes" })).toBe(
      false,
    );
    expect(isIncidentsHintDismissResponse({ kind: "incidents-hint-dismiss" })).toBe(false);
    expect(isIncidentsHintDismissResponse(null)).toBe(false);
  });

  it("accepts each well-formed response arm", () => {
    expect(isIncidentResponse({ kind: "incident", ok: true, record })).toBe(true);
    for (const miss of ["not_indexed", "unresolvable_url", "not_a_trigger", "not_assembled"]) {
      expect(isIncidentResponse({ kind: "incident", ok: false, reason: "miss", miss })).toBe(true);
    }
    expect(
      isIncidentResponse({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed: true,
        scopeGap: gap,
      }),
    ).toBe(true);
    expect(
      isIncidentResponse({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed: false,
      }),
    ).toBe(true);
    for (const reason of [
      "not_an_incident_page",
      "unpaired",
      "ambiguous",
      "unsupported",
      "unauthorized",
      "rate_limited",
      "unreachable",
      "timeout",
      "server_error",
      "malformed",
    ]) {
      expect(isIncidentResponse({ kind: "incident", ok: false, reason })).toBe(true);
    }
  });

  it("rejects malformed responses", () => {
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "nope" })).toBe(false);
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "not_a_pr_page" })).toBe(
      false,
    );
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "miss", miss: "gone" })).toBe(
      false,
    );
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "miss" })).toBe(false);
    expect(
      isIncidentResponse({ kind: "incident", ok: true, record: { ...record, status: "paused" } }),
    ).toBe(false);
    expect(isIncidentResponse({ kind: "incident", ok: true })).toBe(false);
    expect(
      isIncidentResponse({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed: "yes",
      }),
    ).toBe(false);
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "insufficient_scope" })).toBe(
      false,
    );
    expect(
      isIncidentResponse({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed: true,
        scopeGap: { label: "laptop", required: ["incidents"], granted: [] },
      }),
    ).toBe(false);
    expect(isIncidentResponse({ kind: "incident", ok: "yes", reason: "timeout" })).toBe(false);
    expect(isIncidentResponse({ kind: "prereview", ok: false, reason: "timeout" })).toBe(false);
    expect(isIncidentResponse(null)).toBe(false);
  });
});

describe("isClipResponse", () => {
  test("accepts ok and failure shapes", () => {
    expect(isClipResponse({ kind: "clip", ok: true, status: "created", bookmarked: false })).toBe(
      true,
    );
    expect(isClipResponse({ kind: "clip", ok: false, reason: "unreachable", queued: true })).toBe(
      true,
    );
  });
  test("rejects other kinds and non-objects", () => {
    expect(isClipResponse({ kind: "related" })).toBe(false);
    expect(isClipResponse(null)).toBe(false);
    expect(isClipResponse("clip")).toBe(false);
  });
  test.each([
    ["no ok", { kind: "clip" }],
    ["a non-boolean ok", { kind: "clip", ok: "true", status: "created", bookmarked: false }],
    ["ok without a status", { kind: "clip", ok: true, bookmarked: false }],
    ["ok with an unknown status", { kind: "clip", ok: true, status: "deleted", bookmarked: false }],
    ["ok without bookmarked", { kind: "clip", ok: true, status: "created" }],
    [
      "ok with a non-boolean bookmarked",
      { kind: "clip", ok: true, status: "created", bookmarked: 1 },
    ],
    ["failure without a reason", { kind: "clip", ok: false }],
    ["failure with a non-string reason", { kind: "clip", ok: false, reason: 7 }],
    [
      "failure with a non-boolean queued",
      { kind: "clip", ok: false, reason: "unreachable", queued: "yes" },
    ],
  ])("rejects %s", (_label, v) => {
    expect(isClipResponse(v)).toBe(false);
  });
});

describe("isClipPdfRequest", () => {
  const ok = { kind: "clip-pdf", tabId: 4, expectedUrl: "https://a.test/x.pdf", tags: ["a"] };
  test("accepts a well-formed request", () => {
    expect(isClipPdfRequest(ok)).toBe(true);
  });
  test("rejects a bad kind, tabId, expectedUrl or tags", () => {
    expect(isClipPdfRequest({ ...ok, kind: "clip" })).toBe(false);
    expect(isClipPdfRequest({ ...ok, tabId: 1.5 })).toBe(false);
    expect(isClipPdfRequest({ ...ok, tabId: "4" })).toBe(false);
    expect(isClipPdfRequest({ ...ok, expectedUrl: 1 })).toBe(false);
    expect(isClipPdfRequest({ ...ok, tags: [1] })).toBe(false);
    expect(isClipPdfRequest({ ...ok, tags: "a" })).toBe(false);
    expect(isClipPdfRequest(null)).toBe(false);
  });
});

describe("isClipPdfResponse", () => {
  const success = { status: "created", pages: 3, truncated: false };
  const bookmark = { kind: "clip", ok: true, status: "created", bookmarked: true };
  test("accepts success and failures (with optional bookmark and scopeGap)", () => {
    expect(isClipPdfResponse({ kind: "clip-pdf", ok: true, success })).toBe(true);
    expect(isClipPdfResponse({ kind: "clip-pdf", ok: false, reason: "busy" })).toBe(true);
    expect(
      isClipPdfResponse({
        kind: "clip-pdf",
        ok: false,
        reason: "insufficient_scope",
        bookmark,
        scopeGap: { label: "L", required: "pdf", granted: ["clip"] },
      }),
    ).toBe(true);
  });
  test("rejects malformed members", () => {
    expect(isClipPdfResponse({ kind: "clip-pdf", ok: true })).toBe(false);
    expect(isClipPdfResponse({ kind: "clip-pdf", ok: true, success: { status: "x" } })).toBe(false);
    expect(isClipPdfResponse({ kind: "clip-pdf", ok: false, reason: "nope" })).toBe(false);
    expect(isClipPdfResponse({ kind: "clip-pdf", ok: false, reason: "busy", bookmark: {} })).toBe(
      false,
    );
    expect(
      isClipPdfResponse({ kind: "clip-pdf", ok: false, reason: "busy", scopeGap: { label: 1 } }),
    ).toBe(false);
    expect(isClipPdfResponse({ kind: "clip", ok: false, reason: "busy" })).toBe(false);
    expect(isClipPdfResponse(undefined)).toBe(false);
  });
});

describe("the PDF capture answer", () => {
  const capture = {
    url: "https://x.test/a",
    title: "T",
    mode: "article",
    body: "b",
    readableFound: true,
  };
  const pdf = { url: "https://x/a.pdf" };

  test("accepts the pdf arm and the local-pdf reason", () => {
    expect(isCaptureResponse({ kind: "capture", ok: true, pdf, preview: true })).toBe(true);
    expect(isCaptureResponse({ kind: "capture", ok: false, reason: "local-pdf" })).toBe(true);
  });

  test("rejects both capture and pdf, a malformed pdf, and a pdf arm without a true preview", () => {
    expect(isCaptureResponse({ kind: "capture", ok: true, capture, pdf, preview: null })).toBe(
      false,
    );
    expect(isCaptureResponse({ kind: "capture", ok: true, pdf: {}, preview: true })).toBe(false);
    expect(isCaptureResponse({ kind: "capture", ok: true, pdf: { url: 1 }, preview: true })).toBe(
      false,
    );
    expect(isCaptureResponse({ kind: "capture", ok: true, pdf, preview: null })).toBe(false);
  });
});

describe("clip-pdf-page request", () => {
  test("guard accepts a string expectedUrl only", () => {
    expect(isClipPdfPageRequest({ kind: "clip-pdf-page", expectedUrl: "https://x/a.pdf" })).toBe(
      true,
    );
    expect(isClipPdfPageRequest({ kind: "clip-pdf-page" })).toBe(false);
    expect(isClipPdfPageRequest({ kind: "clip-pdf-page", expectedUrl: 3 })).toBe(false);
  });

  test("rebuild keeps kind and expectedUrl only", () => {
    expect(
      rebuildClipPdfPageRequest({
        kind: "clip-pdf-page",
        expectedUrl: "https://x/a.pdf",
        url: "https://evil",
        tabId: 9,
        tags: ["t"],
      } as never),
    ).toEqual({ kind: "clip-pdf-page", expectedUrl: "https://x/a.pdf" });
  });
});
