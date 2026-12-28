// Guards for pairing, the queue, connection status, tag history, cue, palette and clip-lookup messages.

import { describe, expect, it, test } from "vitest";
import {
  type CueOpenRequest,
  isAskPageRequest,
  isClipLookupRequest,
  isClipLookupResponse,
  isConnectionResponse,
  isConnectionStatusRequest,
  isCueOpenRequest,
  isPairRequest,
  isPaletteIntentRequest,
  isQueueListRequest,
  isQueueRemoveRequest,
  isQueueResponse,
  isQueueRetryRequest,
  isQuickClipRequest,
  isRelatedRequest,
  isRelatedResponse,
  isTagHistoryClearRequest,
  isTagHistoryClearResponse,
  isUnpairRequest,
  MAX_INTENT_TEXT,
} from "../../../src/shared/messages.ts";
import { AGENT_LANES, LANE_RULES } from "../../../src/shared/types.ts";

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
  test.each(["canonicalUrl", "selection", "pageUrl"])("rejects a non-string %s", (field) => {
    expect(isRelatedRequest({ kind: "related", [field]: "x" })).toBe(true);
    expect(isRelatedRequest({ kind: "related", [field]: 7 })).toBe(false);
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

describe("clip-lookup guards", () => {
  test("the request needs a string page URL", () => {
    expect(isClipLookupRequest({ kind: "clip-lookup", pageUrl: "https://a.example/x" })).toBe(true);
    expect(isClipLookupRequest({ kind: "clip-lookup" })).toBe(false);
    expect(isClipLookupRequest({ kind: "clip-lookup", pageUrl: 3 })).toBe(false);
    expect(isClipLookupRequest({ kind: "clip-lookup", pageUrl: "x".repeat(8193) })).toBe(false);
  });

  test("the reply is one of four closed states, each with its own fields", () => {
    expect(isClipLookupResponse({ kind: "clip-lookup", state: "none" })).toBe(true);
    expect(isClipLookupResponse({ kind: "clip-lookup", state: "unauthorized" })).toBe(true);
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
