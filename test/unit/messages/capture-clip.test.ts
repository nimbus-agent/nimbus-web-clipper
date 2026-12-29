// Guards for the ping, capture, clip and PDF-clip messages.

import { describe, expect, test } from "vitest";
import {
  isCaptureRequest,
  isCaptureResponse,
  isCaptureResult,
  isClipPdfPageRequest,
  isClipPdfRequest,
  isClipPdfResponse,
  isClipRequest,
  isClipResponse,
  isPingMessage,
  rebuildClipPdfPageRequest,
} from "../../../src/shared/messages.ts";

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

describe("isClipResponse", () => {
  test("accepts a dropped title only on a queued response", () => {
    const clip = { kind: "clip", ok: false, reason: "unreachable", queued: true };
    const dropped = { title: "Oldest", count: 1 };
    expect(isClipResponse({ ...clip, dropped })).toBe(true);
    expect(isClipResponse({ ...clip, queued: false, dropped })).toBe(false);
    expect(
      isClipResponse({ kind: "clip", ok: true, status: "created", bookmarked: false, dropped }),
    ).toBe(false);
    for (const invalid of [
      null,
      "title",
      { title: 42, count: 1 },
      { title: "Oldest" },
      ...[0, -1, 1.5, "1"].map((count) => ({ ...dropped, count })),
    ]) {
      expect(isClipResponse({ ...clip, dropped: invalid })).toBe(false);
    }
  });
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
