// quickClip on a PDF tab, and its toast.

import { describe, expect, test, vi } from "vitest";
import {
  type QuickClipDeps,
  quickClip,
  toPdfToastState,
} from "../../../src/background/quick-clip.ts";
import type { ClipPdfResponse, ClipResponse } from "../../../src/shared/messages.ts";
import { deps } from "./quick-clip-deps.ts";

describe("quickClip — PDFs", () => {
  const PDF_URL = "https://ex.com/paper.pdf";
  const pdfTab = (): Partial<QuickClipDeps> => ({
    activeTab: vi.fn(async () => ({ id: 1, url: PDF_URL, title: "Paper" })),
    tabInfo: vi.fn(async () => ({ url: PDF_URL, title: "Paper" })),
    probe: vi.fn(async () => "application/pdf"),
  });

  test("a PDF tab goes down the PDF path and never captures", async () => {
    const { d, clip, feedback } = deps(pdfTab());
    await quickClip(d, "article", undefined, true);
    expect(d.clipPdf).toHaveBeenCalledWith(1, PDF_URL);
    expect(d.runCapture).not.toHaveBeenCalled();
    expect(clip).not.toHaveBeenCalled();
    expect(feedback).toHaveBeenCalledWith(1, {
      variant: "success",
      text: "Updated PDF text in Nimbus (3 pages).",
    });
  });

  test("the PDF path is pinned to the fragment-free URL detection read", async () => {
    const { d } = deps({
      activeTab: vi.fn(async () => ({ id: 1, url: `${PDF_URL}#page=3`, title: "Paper" })),
      tabInfo: vi.fn(async () => ({ url: `${PDF_URL}#page=3`, title: "Paper" })),
      probe: vi.fn(async () => "application/pdf"),
    });
    await quickClip(d, "article", undefined, true);
    expect(d.clipPdf).toHaveBeenCalledWith(1, PDF_URL);
  });

  test("a page that is not a PDF captures as today", async () => {
    const { d, clip } = deps();
    await quickClip(d, "article", undefined, true);
    expect(d.probe).toHaveBeenCalledWith(1);
    expect(d.clipPdf).not.toHaveBeenCalled();
    expect(d.runCapture).toHaveBeenCalled();
    expect(clip).toHaveBeenCalled();
  });

  test("an unknown http page (probe unreadable, no .pdf path) captures as today", async () => {
    const { d } = deps({ probe: vi.fn(async () => null) });
    await quickClip(d, "article", undefined, true);
    expect(d.clipPdf).not.toHaveBeenCalled();
    expect(d.runCapture).toHaveBeenCalled();
  });

  test("a selection on a PDF shows the selection line and posts nothing", async () => {
    const { d, clip, feedback } = deps(pdfTab());
    await quickClip(d, "selection", undefined, true);
    expect(feedback).toHaveBeenCalledWith(1, {
      variant: "error",
      text: "Selecting text in a PDF can't be clipped — use Clip page.",
    });
    expect(d.clipPdf).not.toHaveBeenCalled();
    expect(d.runCapture).not.toHaveBeenCalled();
    expect(clip).not.toHaveBeenCalled();
  });

  test.each(["article", "selection"] as const)(
    "a local PDF (%s) shows the local line",
    async (mode) => {
      const url = "file:///home/me/paper.pdf";
      const { d, feedback } = deps({
        activeTab: vi.fn(async () => ({ id: 1, url, title: "p" })),
        tabInfo: vi.fn(async () => ({ url, title: "p" })),
        probe: vi.fn(async () => "application/pdf"),
      });
      await quickClip(d, mode, undefined, true);
      expect(feedback).toHaveBeenCalledWith(1, {
        variant: "error",
        text: "Nimbus can only clip PDFs from the web, not ones saved on this computer.",
      });
      expect(d.clipPdf).not.toHaveBeenCalled();
      expect(d.runCapture).not.toHaveBeenCalled();
    },
  );

  test("allowPdf false (a non-top-frame sender) never probes, reads the tab or clips a PDF", async () => {
    const { d } = deps(pdfTab());
    await quickClip(d, "article", 1);
    expect(d.probe).not.toHaveBeenCalled();
    expect(d.tabInfo).not.toHaveBeenCalled();
    expect(d.clipPdf).not.toHaveBeenCalled();
    expect(d.runCapture).toHaveBeenCalled();
  });

  describe("strict (the palette's content-script sender)", () => {
    test("probe null on a .pdf URL takes ordinary capture", async () => {
      const { d, clip } = deps({ ...pdfTab(), probe: vi.fn(async () => null) });
      await quickClip(d, "article", 1, true, true);
      expect(d.clipPdf).not.toHaveBeenCalled();
      expect(d.runCapture).toHaveBeenCalled();
      expect(clip).toHaveBeenCalled();
    });

    test("probe application/pdf clips the fragment-free URL with a PDF toast", async () => {
      const { d, feedback } = deps({
        activeTab: vi.fn(async () => ({ id: 1, url: `${PDF_URL}#page=2`, title: "Paper" })),
        tabInfo: vi.fn(async () => ({ url: `${PDF_URL}#page=2`, title: "Paper" })),
        probe: vi.fn(async () => "application/pdf"),
      });
      await quickClip(d, "article", 1, true, true);
      expect(d.clipPdf).toHaveBeenCalledWith(1, PDF_URL);
      expect(d.runCapture).not.toHaveBeenCalled();
      expect(feedback).toHaveBeenCalledWith(1, {
        variant: "success",
        text: "Updated PDF text in Nimbus (3 pages).",
      });
    });

    test("a selection on a PDF shows the selection line", async () => {
      const { d, feedback } = deps(pdfTab());
      await quickClip(d, "selection", 1, true, true);
      expect(feedback).toHaveBeenCalledWith(1, {
        variant: "error",
        text: "Selecting text in a PDF can't be clipped — use Clip page.",
      });
      expect(d.clipPdf).not.toHaveBeenCalled();
    });

    test("a file: PDF with the PDF probe shows the local line", async () => {
      const url = "file:///a.pdf";
      const { d, feedback } = deps({
        activeTab: vi.fn(async () => ({ id: 1, url, title: "p" })),
        tabInfo: vi.fn(async () => ({ url, title: "p" })),
        probe: vi.fn(async () => "application/pdf"),
      });
      await quickClip(d, "article", 1, true, true);
      expect(feedback).toHaveBeenCalledWith(1, {
        variant: "error",
        text: "Nimbus can only clip PDFs from the web, not ones saved on this computer.",
      });
      expect(d.runCapture).not.toHaveBeenCalled();
    });

    test("a file: .pdf with probe null takes ordinary capture", async () => {
      const url = "file:///a.pdf";
      const { d } = deps({
        activeTab: vi.fn(async () => ({ id: 1, url, title: "p" })),
        tabInfo: vi.fn(async () => ({ url, title: "p" })),
        probe: vi.fn(async () => null),
      });
      await quickClip(d, "article", 1, true, true);
      expect(d.clipPdf).not.toHaveBeenCalled();
      expect(d.runCapture).toHaveBeenCalled();
    });
  });

  test("a click in an unfocused window uses the clicked tab's own URL", async () => {
    const { d, feedback } = deps({
      activeTab: vi.fn(async () => ({ id: 1, url: "https://ex.com/a", title: "A" })),
      tabInfo: vi.fn(async () => ({ url: PDF_URL, title: "Paper" })),
      probe: vi.fn(async () => "application/pdf"),
    });
    await quickClip(d, "article", 42, true);
    expect(d.tabInfo).toHaveBeenCalledWith(42);
    expect(d.probe).toHaveBeenCalledWith(42);
    expect(d.clipPdf).toHaveBeenCalledWith(42, PDF_URL);
    expect(feedback).toHaveBeenCalledWith(42, expect.objectContaining({ variant: "success" }));
  });

  test("tabInfo's URL replaces the active tab's for the restricted check", async () => {
    const { d, feedback } = deps({
      tabInfo: vi.fn(async () => ({ url: "chrome://extensions", title: "" })),
    });
    await quickClip(d, "article", undefined, true);
    expect(d.probe).not.toHaveBeenCalled();
    expect(feedback).toHaveBeenCalledWith(1, expect.objectContaining({ variant: "error" }), true);
  });

  test("a null tabInfo skips PDF detection even for the active tab, and captures as today", async () => {
    const { d, clip } = deps({ ...pdfTab(), tabInfo: vi.fn(async () => null) });
    await quickClip(d, "article", undefined, true);
    expect(d.probe).not.toHaveBeenCalled();
    expect(d.clipPdf).not.toHaveBeenCalled();
    expect(d.runCapture).toHaveBeenCalled();
    expect(clip).toHaveBeenCalled();
  });

  test("a null tabInfo for another tab skips detection and captures as today", async () => {
    const { d, clip } = deps({ tabInfo: vi.fn(async () => null) });
    await quickClip(d, "article", 42, true);
    expect(d.probe).not.toHaveBeenCalled();
    expect(d.runCapture).toHaveBeenCalledWith(42, "article", "readable");
    expect(clip).toHaveBeenCalled();
  });

  test("a rejecting PDF clip still shows an error toast", async () => {
    const { d, feedback } = deps({
      ...pdfTab(),
      clipPdf: vi.fn(async (): Promise<never> => {
        throw new Error("boom");
      }),
    });
    await expect(quickClip(d, "article", undefined, true)).resolves.toBeUndefined();
    expect(feedback).toHaveBeenCalledWith(1, {
      variant: "error",
      text: "Nimbus had an error saving this PDF.",
    });
  });
});

describe("toPdfToastState", () => {
  const ok: ClipResponse = { kind: "clip", ok: true, status: "created", bookmarked: true };
  test("success", () => {
    expect(
      toPdfToastState({
        kind: "clip-pdf",
        ok: true,
        success: { status: "created", pages: 1, truncated: true },
      }),
    ).toEqual({
      variant: "success",
      text: "Saved PDF text to Nimbus (1 page) — the first part only.",
    });
  });

  test("insufficient_scope with a saved bookmark points at the toolbar button", () => {
    expect(
      toPdfToastState({ kind: "clip-pdf", ok: false, reason: "insufficient_scope", bookmark: ok }),
    ).toEqual({
      variant: "success",
      text: "Nimbus needs the pdf permission — saved as a bookmark. Clip from the toolbar button to see how to grant it.",
    });
  });

  test("insufficient_scope without an accepted bookmark uses the shared failure line", () => {
    const res: ClipPdfResponse = { kind: "clip-pdf", ok: false, reason: "insufficient_scope" };
    const t = toPdfToastState(res);
    expect(t.variant).toBe("error");
    expect(t.text).not.toContain("toolbar button");
  });

  test("a bookmark row: accepted → success, rate_limited or queued → offline, else error", () => {
    const row = (bookmark?: ClipResponse): ClipPdfResponse => ({
      kind: "clip-pdf",
      ok: false,
      reason: "no_text",
      ...(bookmark === undefined ? {} : { bookmark }),
    });
    expect(toPdfToastState(row(ok)).variant).toBe("success");
    expect(toPdfToastState(row({ kind: "clip", ok: false, reason: "rate_limited" })).variant).toBe(
      "offline",
    );
    expect(
      toPdfToastState(row({ kind: "clip", ok: false, reason: "unreachable", queued: true }))
        .variant,
    ).toBe("offline");
    expect(toPdfToastState(row({ kind: "clip", ok: false, reason: "server_error" })).variant).toBe(
      "error",
    );
    expect(toPdfToastState(row()).variant).toBe("error");
  });

  test("non-bookmark rows: busy and rate_limited wait, the rest are errors", () => {
    const t = (reason: "busy" | "rate_limited" | "unauthorized" | "not_paired") =>
      toPdfToastState({ kind: "clip-pdf", ok: false, reason });
    expect(t("busy").variant).toBe("offline");
    expect(t("rate_limited").variant).toBe("offline");
    expect(t("unauthorized").variant).toBe("error");
    expect(t("not_paired").variant).toBe("error");
  });
});
