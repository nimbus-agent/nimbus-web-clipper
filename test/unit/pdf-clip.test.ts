import { describe, expect, test, vi } from "vitest";
import type { PdfPostResult } from "../../src/background/pdf-client.ts";
import {
  bookmarkCapture,
  clipPdf,
  contentScriptPdfAllowed,
  detectPdf,
  isTopFrameContentScript,
  type PdfClipDeps,
  strictPdf,
} from "../../src/background/pdf-clip.ts";
import type { ClipResponse } from "../../src/shared/messages.ts";
import { PDF_CLIP_ERRORS, type PdfClipError } from "../../src/shared/pdf.ts";
import type { Connection } from "../../src/shared/types.ts";

const URL_ = "https://a.test/paper.pdf";
const conn: Connection = {
  origin: "http://127.0.0.1:7777",
  token: "tok",
  label: "Chrome",
  pairedAt: 1,
};
const BOOKMARKED: ClipResponse = { kind: "clip", ok: true, status: "created", bookmarked: true };

function makeDeps(over: Partial<PdfClipDeps> = {}): PdfClipDeps & {
  postClipPdf: ReturnType<typeof vi.fn>;
  clip: ReturnType<typeof vi.fn>;
  recordTags: ReturnType<typeof vi.fn>;
} {
  return {
    getConnection: vi.fn(() => Promise.resolve(conn)),
    recordTags: vi.fn(() => Promise.resolve()),
    tabInfo: vi.fn(() => Promise.resolve({ url: `${URL_}#page=2`, title: "  Paper  " })),
    postClipPdf: vi.fn(() =>
      Promise.resolve<PdfPostResult>({
        ok: true,
        value: { status: "created", pages: 3, truncated: false },
      }),
    ),
    clip: vi.fn(() => Promise.resolve(BOOKMARKED)),
    nowMs: () => 1234,
    ...over,
  } as never;
}

function failing(reason: string, scopeGap?: { required: string; granted: string[] }): never {
  return (() =>
    Promise.resolve({
      ok: false,
      reason,
      ...(scopeGap === undefined ? {} : { scopeGap }),
    })) as never;
}

describe("detectPdf", () => {
  test("passes the probe through to the classifier", async () => {
    const probe = vi.fn(() => Promise.resolve("application/pdf"));
    await expect(detectPdf({ probe }, 3, "https://a.test/download")).resolves.toBe("pdf");
    expect(probe).toHaveBeenCalledWith(3);
    await expect(detectPdf({ probe: () => Promise.resolve("text/html") }, 3, URL_)).resolves.toBe(
      "not-pdf",
    );
    await expect(detectPdf({ probe: () => Promise.resolve(null) }, 3, URL_)).resolves.toBe("pdf");
  });
});

describe("bookmarkCapture", () => {
  test("is a body-less article keyed by the URL", () => {
    expect(bookmarkCapture(URL_, "  T ")).toEqual({
      url: URL_,
      title: "T",
      mode: "article",
      body: URL_,
      readableFound: false,
    });
    expect(bookmarkCapture(URL_, "  ").title).toBe(URL_);
  });
});

describe("clipPdf", () => {
  test("not paired: no tab read, no post, no bookmark", async () => {
    const d = makeDeps({ getConnection: () => Promise.resolve(null) });
    await expect(clipPdf(d, 1, [], true)).resolves.toEqual({
      kind: "clip-pdf",
      ok: false,
      reason: "not_paired",
    });
    expect(d.postClipPdf).not.toHaveBeenCalled();
    expect(d.clip).not.toHaveBeenCalled();
  });

  test.each([
    ["closed tab", null],
    ["moved to a non-web scheme", { url: "chrome://settings", title: "" }],
    ["moved to file:", { url: "file:///a.pdf", title: "" }],
    ["has no readable address", { url: "not an address", title: "" }],
  ])("tab_changed when the %s", async (_n, info) => {
    const d = makeDeps({ tabInfo: () => Promise.resolve(info) });
    const r = await clipPdf(d, 1, [], true);
    expect(r).toEqual({ kind: "clip-pdf", ok: false, reason: "tab_changed" });
    expect(d.postClipPdf).not.toHaveBeenCalled();
    expect(d.clip).not.toHaveBeenCalled();
  });

  test("tab_changed when the fragment-free URL differs from expectedUrl", async () => {
    const d = makeDeps();
    const r = await clipPdf(d, 1, [], true, "https://a.test/other.pdf");
    expect(r).toMatchObject({ ok: false, reason: "tab_changed" });
    expect(d.postClipPdf).not.toHaveBeenCalled();
    expect(d.clip).not.toHaveBeenCalled();
  });

  test("a fragment-only difference still matches expectedUrl", async () => {
    const d = makeDeps();
    const r = await clipPdf(d, 1, [], true, URL_);
    expect(r).toMatchObject({ ok: true });
  });

  test("an expectedUrl carrying a fragment is compared without it", async () => {
    const d = makeDeps();
    const r = await clipPdf(d, 1, [], true, `${URL_}#page=9`);
    expect(r).toMatchObject({ ok: true });
  });

  test("posts the fragment-free URL, now, tags and the clamped title", async () => {
    const d = makeDeps();
    await clipPdf(d, 1, ["a", "b"], true);
    expect(d.postClipPdf).toHaveBeenCalledWith(conn.origin, conn.token, {
      url: URL_,
      capturedAt: 1234,
      tags: ["a", "b"],
      title: "Paper",
    });
  });

  test("omits tags when none are named and title when blank, and sends an empty list", async () => {
    const d = makeDeps({ tabInfo: () => Promise.resolve({ url: URL_, title: " " }) });
    await clipPdf(d, 1, undefined, true);
    await clipPdf(d, 1, [], true);
    const [unnamed, cleared] = d.postClipPdf.mock.calls.map((c) => c[2] as Record<string, unknown>);
    expect(Object.keys(unnamed ?? {}).sort()).toEqual(["capturedAt", "url"]);
    expect(cleared?.["tags"]).toEqual([]);
  });

  test("success records tags when rememberTags and there are tags", async () => {
    const d = makeDeps();
    const r = await clipPdf(d, 1, ["a"], true);
    expect(r).toEqual({
      kind: "clip-pdf",
      ok: true,
      success: { status: "created", pages: 3, truncated: false },
    });
    expect(d.recordTags).toHaveBeenCalledWith(["a"]);
  });

  test("success does not record tags when remember is off or tags are empty", async () => {
    const off = makeDeps();
    await clipPdf(off, 1, ["a"], false);
    expect(off.recordTags).not.toHaveBeenCalled();
    const none = makeDeps();
    await clipPdf(none, 1, [], true);
    expect(none.recordTags).not.toHaveBeenCalled();
  });

  test("a recordTags rejection never fails the clip", async () => {
    const d = makeDeps({ recordTags: () => Promise.reject(new Error("quota")) });
    await expect(clipPdf(d, 1, ["a"], true)).resolves.toMatchObject({ ok: true });
  });

  const bookmarkReasons = (Object.keys(PDF_CLIP_ERRORS) as PdfClipError[]).filter(
    (r) =>
      PDF_CLIP_ERRORS[r].bookmark &&
      r !== "url_too_long" &&
      r !== "not_paired" &&
      r !== "tab_changed",
  );
  const plainReasons = (Object.keys(PDF_CLIP_ERRORS) as PdfClipError[]).filter(
    (r) => !PDF_CLIP_ERRORS[r].bookmark && r !== "not_paired" && r !== "tab_changed",
  );

  test.each(bookmarkReasons)("%s posts exactly one bookmark clip", async (reason) => {
    const d = makeDeps({ postClipPdf: failing(reason) });
    const r = await clipPdf(d, 1, ["t"], true);
    expect(r).toEqual({ kind: "clip-pdf", ok: false, reason, bookmark: BOOKMARKED });
    expect(d.clip).toHaveBeenCalledTimes(1);
    expect(d.clip).toHaveBeenCalledWith({
      kind: "clip",
      capture: { url: URL_, title: "Paper", mode: "article", body: URL_, readableFound: false },
      tags: ["t"],
    });
    expect(d.recordTags).not.toHaveBeenCalled();
  });

  test.each(plainReasons)("%s never posts a bookmark and records no tags", async (reason) => {
    const d = makeDeps({ postClipPdf: failing(reason) });
    const r = await clipPdf(d, 1, ["t"], true);
    expect(r).toEqual({ kind: "clip-pdf", ok: false, reason });
    expect(d.clip).not.toHaveBeenCalled();
    expect(d.recordTags).not.toHaveBeenCalled();
  });

  test("a rejected bookmark leaves bookmark out", async () => {
    const d = makeDeps({
      postClipPdf: failing("fetch_failed"),
      clip: () => Promise.reject(new Error("boom")),
    });
    const r = await clipPdf(d, 1, [], true);
    expect(r).toEqual({ kind: "clip-pdf", ok: false, reason: "fetch_failed" });
    expect("bookmark" in r).toBe(false);
  });

  test("labels the scope gap with the connection's label", async () => {
    const d = makeDeps({
      postClipPdf: failing("insufficient_scope", { required: "pdf", granted: ["clip"] }),
    });
    const r = await clipPdf(d, 1, [], true);
    expect(r).toMatchObject({
      reason: "insufficient_scope",
      scopeGap: { label: "Chrome", required: "pdf", granted: ["clip"] },
    });
  });

  test("a too-long URL bookmarks without posting, using the fragment-free URL", async () => {
    const long = `https://a.test/${"x".repeat(2100)}.pdf`;
    const d = makeDeps({ tabInfo: () => Promise.resolve({ url: `${long}#f`, title: "T" }) });
    const r = await clipPdf(d, 1, ["t"], true);
    expect(r).toEqual({
      kind: "clip-pdf",
      ok: false,
      reason: "url_too_long",
      bookmark: BOOKMARKED,
    });
    expect(d.postClipPdf).not.toHaveBeenCalled();
    expect(d.clip).toHaveBeenCalledTimes(1);
    expect(d.clip.mock.calls[0]?.[0].capture.url).toBe(long);
  });
});

describe("content-script exception", () => {
  const top = { tabId: 4, frameId: 0, isExtensionPage: false };

  test("a top-frame content script with a strict PDF probe is allowed", () => {
    expect(isTopFrameContentScript(top)).toBe(true);
    expect(contentScriptPdfAllowed(top, "application/pdf")).toBe(true);
  });

  test("an extension page, a sub-frame, a missing frame or a missing tab is not", () => {
    expect(isTopFrameContentScript({ ...top, isExtensionPage: true })).toBe(false);
    expect(isTopFrameContentScript({ ...top, frameId: 1 })).toBe(false);
    expect(isTopFrameContentScript({ tabId: 4, isExtensionPage: false })).toBe(false);
    expect(isTopFrameContentScript({ frameId: 0, isExtensionPage: false })).toBe(false);
    expect(contentScriptPdfAllowed({ ...top, frameId: 1 }, "application/pdf")).toBe(false);
  });

  test("only the exact PDF content type passes the probe", () => {
    expect(strictPdf("application/pdf")).toBe(true);
    expect(strictPdf("text/html")).toBe(false);
    expect(strictPdf(null)).toBe(false);
    expect(contentScriptPdfAllowed(top, "text/html")).toBe(false);
    expect(contentScriptPdfAllowed(top, null)).toBe(false);
  });
});
