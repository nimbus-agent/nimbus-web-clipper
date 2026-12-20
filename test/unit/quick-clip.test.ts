import { describe, expect, test, vi } from "vitest";
import { isRestrictedUrl } from "../../src/background/capture-tab.ts";
import {
  type QuickClipDeps,
  quickClip,
  toPdfToastState,
  toToastState,
} from "../../src/background/quick-clip.ts";
import type { ClipPdfResponse, ClipResponse } from "../../src/shared/messages.ts";
import type { CaptureResult } from "../../src/shared/types.ts";

const CAPTURE: CaptureResult = {
  url: "https://ex.com/a",
  title: "An Article",
  mode: "article",
  body: "text",
  readableFound: true,
};

function deps(over: Partial<QuickClipDeps> = {}): {
  d: QuickClipDeps;
  clip: ReturnType<typeof vi.fn>;
  feedback: ReturnType<typeof vi.fn>;
} {
  const clip = vi.fn(
    async (): Promise<ClipResponse> => ({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    }),
  );
  const feedback = vi.fn(async (): Promise<void> => undefined);
  const d: QuickClipDeps = {
    activeTab: vi.fn(async () => ({ id: 1, url: "https://ex.com/a", title: "An Article" })),
    runCapture: vi.fn(async () => CAPTURE),
    captureShape: vi.fn(async () => "readable" as const),
    clip,
    tabInfo: vi.fn(async () => ({ url: "https://ex.com/a", title: "An Article" })),
    probe: vi.fn(async () => "text/html"),
    clipPdf: vi.fn(
      async (): Promise<ClipPdfResponse> => ({
        kind: "clip-pdf",
        ok: true,
        success: { status: "updated", pages: 3, truncated: false },
      }),
    ),
    showFeedback: feedback,
    ...over,
  };
  // Return the mocks actually ON d — an override must be what the caller asserts,
  // otherwise a test could assert a default mock that was never called and pass
  // vacuously.
  return {
    d,
    clip: d.clip as ReturnType<typeof vi.fn>,
    feedback: d.showFeedback as ReturnType<typeof vi.fn>,
  };
}

describe("isRestrictedUrl", () => {
  test("flags non-injectable schemes", () => {
    expect(isRestrictedUrl("chrome://extensions")).toBe(true);
    expect(isRestrictedUrl("about:debugging")).toBe(true);
    expect(isRestrictedUrl("view-source:https://x")).toBe(true);
    expect(isRestrictedUrl("https://example.com/a")).toBe(false);
    expect(isRestrictedUrl("not a url")).toBe(true);
  });
});

describe("toToastState", () => {
  test("maps clip responses to toast states", () => {
    expect(
      toToastState({ kind: "clip", ok: true, status: "created", bookmarked: false }).text,
    ).toBe("Saved to Nimbus.");
    expect(
      toToastState({ kind: "clip", ok: true, status: "updated", bookmarked: false }).text,
    ).toBe("Updated in Nimbus.");
    expect(toToastState({ kind: "clip", ok: true, status: "created", bookmarked: true }).text).toBe(
      "Saved as a bookmark.",
    );
    expect(toToastState({ kind: "clip", ok: false, reason: "unreachable", queued: true })).toEqual({
      variant: "offline",
      text: "Saved offline — will sync when Nimbus is back.",
    });
    expect(toToastState({ kind: "clip", ok: false, reason: "not_paired" })).toEqual({
      variant: "error",
      text: "Pair a browser first (Options).",
    });
  });

  test("wording matches the popup's shipped vocabulary", () => {
    // The popup is the reference surface (src/popup/popup.ts) — same words, one
    // mental model, whichever entry point the user reached for.
    expect(toToastState({ kind: "clip", ok: false, reason: "invalid_request" }).text).toBe(
      "Couldn't save this page.",
    );
    expect(toToastState({ kind: "clip", ok: false, reason: "server_error" }).text).toBe(
      "Nimbus had an error saving this.",
    );
    expect(
      toToastState({ kind: "clip", ok: false, reason: "not_a_reason" as "not_paired" }).text,
    ).toBe("Couldn't save this page.");
  });

  test("a full-page success says so; every other outcome is unchanged", () => {
    const created = { kind: "clip", ok: true, status: "created", bookmarked: false } as const;
    const updated = { kind: "clip", ok: true, status: "updated", bookmarked: false } as const;
    expect(toToastState(created, "full").text).toBe("Saved to Nimbus (full page).");
    expect(toToastState(updated, "full").text).toBe("Updated in Nimbus (full page).");
    expect(toToastState(created, "readable").text).toBe("Saved to Nimbus.");
    expect(toToastState(updated, "readable").text).toBe("Updated in Nimbus.");
    expect(toToastState({ ...created, bookmarked: true }, "full").text).toBe(
      "Saved as a bookmark.",
    );
    expect(
      toToastState({ kind: "clip", ok: false, reason: "unreachable", queued: true }, "full").text,
    ).toBe("Saved offline — will sync when Nimbus is back.");
    expect(toToastState({ kind: "clip", ok: false, reason: "not_paired" }, "full").text).toBe(
      "Pair a browser first (Options).",
    );
  });

  // Queued, but NOT the offline wording — the gateway is up, just throttling.
  test("rate_limited is the busy toast, not the offline one", () => {
    expect(toToastState({ kind: "clip", ok: false, reason: "rate_limited", queued: true })).toEqual(
      { variant: "offline", text: "Nimbus is busy — queued, will retry shortly." },
    );
  });
});

describe("quickClip", () => {
  test("captures, clips, and shows the success toast", async () => {
    const { d, clip, feedback } = deps();
    await quickClip(d, "article");
    expect(clip).toHaveBeenCalledWith({ kind: "clip", capture: CAPTURE, tags: [] });
    expect(feedback).toHaveBeenCalledWith(1, { variant: "success", text: "Saved to Nimbus." });
  });

  test("a transcript capture gets the transcript lines, never (full page)", async () => {
    const { d, feedback } = deps({
      captureShape: vi.fn(async () => "full" as const),
      runCapture: vi.fn(async () => ({ ...CAPTURE, transcript: "youtube" as const })),
    });
    await quickClip(d, "article");
    expect(feedback).toHaveBeenCalledWith(1, {
      variant: "success",
      text: "Saved the video's transcript to Nimbus.",
    });
  });

  test("a fallback capture gets the fallback lines, never (full page)", async () => {
    const { d, feedback } = deps({
      captureShape: vi.fn(async () => "full" as const),
      runCapture: vi.fn(async () => ({ ...CAPTURE, fallback: "main" as const })),
    });
    await quickClip(d, "article");
    expect(feedback).toHaveBeenCalledWith(1, {
      variant: "success",
      text: "Saved the page's main section to Nimbus.",
    });
  });

  test("toToastState: fallback wording for created and updated, bookmark unchanged", () => {
    const created: ClipResponse = { kind: "clip", ok: true, status: "created", bookmarked: false };
    expect(toToastState(created, "full", undefined, "main").text).toBe(
      "Saved the page's main section to Nimbus.",
    );
    expect(toToastState({ ...created, status: "updated" }, "full", undefined, "main").text).toBe(
      "Updated the page's main section in Nimbus.",
    );
    expect(toToastState(created, "readable", undefined, "page").text).toBe(
      "Saved the page's text to Nimbus.",
    );
    expect(toToastState({ ...created, status: "updated" }, "full", undefined, "page").text).toBe(
      "Updated the page's text in Nimbus.",
    );
    expect(toToastState({ ...created, bookmarked: true }, "full", undefined, "main").text).toBe(
      "Saved as a bookmark.",
    );
    expect(toToastState(created, "full", "track", "main").text).toBe(
      "Saved the video's transcript to Nimbus.",
    );
  });

  test("toToastState: transcript wording for created and updated, bookmark unchanged", () => {
    const created: ClipResponse = { kind: "clip", ok: true, status: "created", bookmarked: false };
    expect(toToastState(created, "full", "track").text).toBe(
      "Saved the video's transcript to Nimbus.",
    );
    expect(toToastState({ ...created, status: "updated" }, "full", "track").text).toBe(
      "Updated the video's transcript in Nimbus.",
    );
    expect(toToastState({ ...created, bookmarked: true }, "full", "track").text).toBe(
      "Saved as a bookmark.",
    );
  });

  // Review focus: a hotkey user whose remembered default is full page.
  test("a page clip with the stored default full captures full and the toast says so", async () => {
    const { d, feedback } = deps({ captureShape: vi.fn(async () => "full" as const) });
    await quickClip(d, "article");
    expect(d.runCapture).toHaveBeenCalledWith(1, "article", "full");
    expect(feedback).toHaveBeenCalledWith(1, {
      variant: "success",
      text: "Saved to Nimbus (full page).",
    });
  });

  test("a selection clip never reads the shape and passes none", async () => {
    const captureShape = vi.fn(async () => "full" as const);
    const { d, feedback } = deps({
      captureShape,
      runCapture: vi.fn(async () => ({ ...CAPTURE, mode: "selection" as const })),
    });
    await quickClip(d, "selection");
    expect(captureShape).not.toHaveBeenCalled();
    expect(d.runCapture).toHaveBeenCalledWith(1, "selection");
    expect(feedback).toHaveBeenCalledWith(1, { variant: "success", text: "Saved to Nimbus." });
  });

  test("an unreadable shape pref falls back to readable rather than losing the clip", async () => {
    const { d, clip } = deps({
      captureShape: vi.fn(async (): Promise<never> => {
        throw new Error("storage unavailable");
      }),
    });
    await quickClip(d, "article");
    expect(d.runCapture).toHaveBeenCalledWith(1, "article", "readable");
    expect(clip).toHaveBeenCalled();
  });

  test("restricted page → error feedback, no capture", async () => {
    const runCapture = vi.fn();
    const { d, clip, feedback } = deps({
      activeTab: vi.fn(async () => ({ id: 2, url: "chrome://extensions", title: "" })),
      runCapture,
    });
    await quickClip(d, "article");
    expect(runCapture).not.toHaveBeenCalled();
    expect(clip).not.toHaveBeenCalled();
    expect(feedback).toHaveBeenCalledWith(2, expect.objectContaining({ variant: "error" }), true);
  });

  test("empty selection → prompt, no clip", async () => {
    const { d, clip, feedback } = deps({
      runCapture: vi.fn(
        async (): Promise<CaptureResult> => ({ ...CAPTURE, mode: "selection", body: "" }),
      ),
    });
    await quickClip(d, "selection");
    expect(clip).not.toHaveBeenCalled();
    expect(feedback).toHaveBeenCalledWith(1, { variant: "error", text: "Select some text first." });
  });

  test("runCapture throws → error feedback (badge)", async () => {
    const { d, clip, feedback } = deps({
      runCapture: vi.fn(async () => {
        throw new Error("no");
      }),
    });
    await quickClip(d, "article");
    expect(clip).not.toHaveBeenCalled();
    expect(feedback).toHaveBeenCalledWith(1, expect.objectContaining({ variant: "error" }), true);
  });

  test("offline clip → offline toast", async () => {
    const { d, feedback } = deps({
      clip: vi.fn(
        async (): Promise<ClipResponse> => ({
          kind: "clip",
          ok: false,
          reason: "unreachable",
          queued: true,
        }),
      ),
    });
    await quickClip(d, "article");
    expect(feedback).toHaveBeenCalledWith(1, {
      variant: "offline",
      text: "Saved offline — will sync when Nimbus is back.",
    });
  });

  test("a rejecting clip still shows an error toast (never a silent no-op)", async () => {
    const { d, feedback } = deps({
      clip: vi.fn(async (): Promise<never> => {
        throw new Error("storage exploded");
      }),
    });

    await expect(quickClip(d, "article")).resolves.toBeUndefined();

    expect(feedback).toHaveBeenCalledWith(1, {
      variant: "error",
      text: "Nimbus had an error saving this.",
    });
  });

  test("a clicked tab id wins over the active tab", async () => {
    const { d, feedback } = deps({
      activeTab: vi.fn(async () => ({ id: 1, url: "https://ex.com/a", title: "An Article" })),
    });

    await quickClip(d, "article", 42);

    expect(d.runCapture).toHaveBeenCalledWith(42, "article", "readable");
    expect(feedback).toHaveBeenCalledWith(42, { variant: "success", text: "Saved to Nimbus." });
  });

  test("a clicked tab id is used even when there is no active tab", async () => {
    const { d, clip } = deps({
      activeTab: vi.fn(async (): Promise<never> => {
        throw new Error("no active tab");
      }),
    });

    await quickClip(d, "article", 42);

    expect(d.runCapture).toHaveBeenCalledWith(42, "article", "readable");
    expect(clip).toHaveBeenCalled();
  });

  test("no clicked tab and no active tab → nothing happens", async () => {
    const { d, clip, feedback } = deps({
      activeTab: vi.fn(async (): Promise<never> => {
        throw new Error("no active tab");
      }),
    });

    await quickClip(d, "article");

    expect(d.runCapture).not.toHaveBeenCalled();
    expect(clip).not.toHaveBeenCalled();
    expect(feedback).not.toHaveBeenCalled();
  });
});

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
