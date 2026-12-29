import { describe, expect, it } from "vitest";
import { CLIP_ERROR_TEXT, QUEUED_TEXT, RATE_LIMITED_TEXT } from "../../src/shared/clip-messages.ts";
import type { ClipResponse } from "../../src/shared/messages.ts";
import {
  bookmarkOutcomeLine,
  clampPdfTitle,
  classifyPdf,
  isPdfClipError,
  isPdfClipSuccess,
  isPdfClipWireSuccess,
  isPdfPath,
  PDF_CLIP_ERRORS,
  type PdfClipError,
  pdfFailureLine,
  pdfRequestUrl,
  pdfSuccessLine,
  stripFragment,
} from "../../src/shared/pdf.ts";

describe("isPdfPath", () => {
  it.each([
    ["https://x.test/a.pdf", true],
    ["https://x.test/a.PDF", true],
    ["https://x.test/a%2Epdf", true],
    ["https://x.test/a.pdf?x=1#p=2", true],
    ["https://x.test/dir/a.pdf", true],
    ["https://x.test/a.pdf/", false],
    ["https://pdf/", false],
    ["not a url", false],
    ["https://x.test/%E0%A4%A.pdf", true],
  ])("%s -> %s", (url, want) => {
    expect(isPdfPath(url)).toBe(want);
  });
});

describe("stripFragment / pdfRequestUrl", () => {
  it("removes the fragment and leaves an unparseable URL alone", () => {
    expect(stripFragment("https://x.test/a.pdf#page=3")).toBe("https://x.test/a.pdf");
    expect(stripFragment("nope#x")).toBe("nope#x");
  });
  it("strips the fragment", () => {
    expect(pdfRequestUrl("https://x.test/a.pdf#page=3")).toBe("https://x.test/a.pdf");
  });
  it("keeps 2,048 units and refuses 2,049", () => {
    const base = "https://x.test/a.pdf?q=";
    const ok = base + "a".repeat(2048 - base.length);
    expect(ok).toHaveLength(2048);
    expect(pdfRequestUrl(ok)).toBe(ok);
    expect(pdfRequestUrl(`${ok}a`)).toBeNull();
  });
  it("is null for an unparseable URL", () => {
    expect(pdfRequestUrl("not a url")).toBeNull();
  });
});

describe("clampPdfTitle", () => {
  it("is undefined when blank", () => {
    expect(clampPdfTitle("  ")).toBeUndefined();
  });
  it("trims", () => {
    expect(clampPdfTitle("  Hi ")).toBe("Hi");
  });
  it("keeps 300 and cuts 301", () => {
    expect(clampPdfTitle("a".repeat(300))?.length).toBe(300);
    expect(clampPdfTitle("a".repeat(301))?.length).toBe(300);
  });
  it("drops a surrogate pair straddling the cut", () => {
    const r = clampPdfTitle(`${"a".repeat(299)}😀`);
    expect(r?.length).toBe(299);
  });
  it("keeps a pair that fits", () => {
    const r = clampPdfTitle(`${"a".repeat(298)}😀b`);
    expect(r?.length).toBe(300);
  });
});

describe("classifyPdf", () => {
  const pdfUrl = "https://x.test/a.pdf";
  const plain = "https://x.test/pdf/123";
  it.each([
    [pdfUrl, "application/pdf", "pdf"],
    [plain, "application/pdf", "pdf"],
    [pdfUrl, "text/html", "not-pdf"],
    [pdfUrl, null, "pdf"],
    [plain, null, "unknown"],
    ["http://x.test/a.pdf", null, "pdf"],
    ["file:///c/a.pdf", "application/pdf", "local-pdf"],
    ["file:///c/a.pdf", "text/html", "not-pdf"],
    ["file:///c/a.pdf", null, "local-pdf"],
    ["file:///c/a.txt", null, "not-pdf"],
    ["ftp://x.test/a.pdf", "application/pdf", "not-pdf"],
    ["ftp://x.test/a.pdf", null, "not-pdf"],
    ["not a url", null, "not-pdf"],
  ] as const)("%s probe=%s -> %s", (url, probe, want) => {
    expect(classifyPdf(url, probe)).toBe(want);
  });
});

describe("PDF_CLIP_ERRORS", () => {
  const bookmarkRows: PdfClipError[] = [
    "auth_required",
    "not_pdf",
    "no_text",
    "extract_failed",
    "too_large",
    "fetch_failed",
    "host_not_allowed",
    "proxy_configured",
    "extract_unavailable",
    "insufficient_scope",
    "unsupported",
    "url_too_long",
  ];
  const plainRows: PdfClipError[] = [
    "busy",
    "rate_limited",
    "unauthorized",
    "not_paired",
    "unreachable",
    "timeout",
    "tab_changed",
    "server_error",
  ];
  it("flags bookmark rows per the spec", () => {
    for (const k of bookmarkRows) {
      expect(PDF_CLIP_ERRORS[k].bookmark, k).toBe(true);
    }
    for (const k of plainRows) {
      expect(PDF_CLIP_ERRORS[k].bookmark, k).toBe(false);
    }
    expect(Object.keys(PDF_CLIP_ERRORS)).toHaveLength(bookmarkRows.length + plainRows.length);
  });
  it("reuses the existing clip wording", () => {
    expect(PDF_CLIP_ERRORS.unauthorized.text).toBe(CLIP_ERROR_TEXT.unauthorized);
    expect(PDF_CLIP_ERRORS.not_paired.text).toBe(CLIP_ERROR_TEXT.not_paired);
    expect(PDF_CLIP_ERRORS.unreachable.text).toBe(CLIP_ERROR_TEXT.unreachable);
  });
  it("bookmark reasons end in a period", () => {
    for (const k of bookmarkRows) {
      expect(PDF_CLIP_ERRORS[k].text.endsWith("."), k).toBe(true);
    }
  });
  it("isPdfClipError is membership in the table", () => {
    expect(isPdfClipError("busy")).toBe(true);
    expect(isPdfClipError("toString")).toBe(false);
    expect(isPdfClipError("__proto__")).toBe(false);
    expect(isPdfClipError(3)).toBe(false);
  });
});

describe("success guards", () => {
  const good = { status: "created", pages: 3, truncated: false };
  it("accepts a good body, with or without an id", () => {
    expect(isPdfClipSuccess(good)).toBe(true);
    expect(isPdfClipWireSuccess({ ...good, id: "i" })).toBe(true);
  });
  it("wire success needs a string id", () => {
    expect(isPdfClipWireSuccess(good)).toBe(false);
    expect(isPdfClipWireSuccess({ ...good, id: 1 })).toBe(false);
  });
  it.each([
    [{ ...good, pages: -1 }],
    [{ ...good, pages: 1.5 }],
    [{ ...good, truncated: "no" }],
    [{ ...good, status: "other" }],
    [null],
    ["x"],
  ])("rejects %j", (v) => {
    expect(isPdfClipSuccess(v)).toBe(false);
  });
  it("accepts zero pages", () => {
    expect(isPdfClipSuccess({ ...good, pages: 0 })).toBe(true);
  });
});

describe("pdfSuccessLine", () => {
  it("covers the spec wordings", () => {
    expect(pdfSuccessLine({ status: "created", pages: 1, truncated: false })).toBe(
      "Saved PDF text to Nimbus (1 page).",
    );
    expect(pdfSuccessLine({ status: "created", pages: 12, truncated: false })).toBe(
      "Saved PDF text to Nimbus (12 pages).",
    );
    expect(pdfSuccessLine({ status: "updated", pages: 2, truncated: false })).toBe(
      "Updated PDF text in Nimbus (2 pages).",
    );
    expect(pdfSuccessLine({ status: "created", pages: 12, truncated: true })).toBe(
      "Saved PDF text to Nimbus (12 pages) — the first part only.",
    );
  });
});

describe("bookmarkOutcomeLine / pdfFailureLine", () => {
  const created: ClipResponse = { kind: "clip", ok: true, status: "created", bookmarked: true };
  const updated: ClipResponse = { kind: "clip", ok: true, status: "updated", bookmarked: true };
  const busy: ClipResponse = { kind: "clip", ok: false, reason: "rate_limited", queued: true };
  const queued: ClipResponse = { kind: "clip", ok: false, reason: "unreachable", queued: true };
  const failed: ClipResponse = { kind: "clip", ok: false, reason: "unauthorized" };
  const unknownReason = { kind: "clip", ok: false, reason: "zzz" } as unknown as ClipResponse;

  it("composes the outcome", () => {
    expect(bookmarkOutcomeLine(created)).toBe("Saved as a bookmark.");
    expect(bookmarkOutcomeLine(updated)).toBe("Updated the bookmark.");
    expect(bookmarkOutcomeLine(busy)).toBe(RATE_LIMITED_TEXT);
    expect(bookmarkOutcomeLine(queued)).toBe(QUEUED_TEXT);
    expect(bookmarkOutcomeLine(failed)).toBe("Pairing expired — re-pair in Options.");
    expect(bookmarkOutcomeLine(unknownReason)).toBe("Couldn't save this page.");
  });
  it("joins a bookmark row's reason with each outcome", () => {
    const reason = "This PDF needs a sign-in.";
    expect(pdfFailureLine("auth_required", created)).toBe(`${reason} Saved as a bookmark.`);
    expect(pdfFailureLine("auth_required", updated)).toBe(`${reason} Updated the bookmark.`);
    expect(pdfFailureLine("auth_required", busy)).toBe(`${reason} ${RATE_LIMITED_TEXT}`);
    expect(pdfFailureLine("auth_required", queued)).toBe(`${reason} ${QUEUED_TEXT}`);
    expect(pdfFailureLine("auth_required", failed)).toBe(
      `${reason} Pairing expired — re-pair in Options.`,
    );
    expect(pdfFailureLine("auth_required", null)).toBe(`${reason} Couldn't save a bookmark.`);
  });
  it("reports an eviction even for a rate-limited PDF bookmark", () => {
    expect(
      pdfFailureLine("auth_required", { ...busy, dropped: { title: "Old page", count: 1 } }),
    ).toBe(
      `This PDF needs a sign-in. ${RATE_LIMITED_TEXT} The queue was full, so the oldest clip was removed.`,
    );
  });
  it("a non-bookmark row is the whole line", () => {
    expect(pdfFailureLine("busy", created)).toBe(
      "Nimbus is reading another PDF — try again in a few seconds.",
    );
  });
});
