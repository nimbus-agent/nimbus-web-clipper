// handleCapture: which frame and page get captured, and what comes back.

import { describe, expect, test, vi } from "vitest";
import { handleCapture } from "../../../src/background/handlers.ts";

describe("handleCapture", () => {
  const PAGE = "https://wiki.example.com/runbook";
  const capture = {
    url: PAGE,
    title: "Runbook",
    mode: "article" as const,
    body: "the body text",
    readableFound: true,
  };
  /** A sender with no frame id: never the top-frame exception, so today's capture. */
  const SUB_FRAME = { tabId: 7, isExtensionPage: false } as const;
  const TOP_FRAME = { tabId: 7, frameId: 0, isExtensionPage: false } as const;
  const noPdf = { tabInfo: async () => null, probe: async () => null };

  describe("a PDF tab (the top-frame content-script exception)", () => {
    const PDF = "https://ex.com/paper.pdf";

    function pdfDeps(
      over: {
        url?: string;
        tab?: { url: string; title: string } | null;
        probe?: string | null;
        previewEnabled?: () => Promise<boolean>;
      } = {},
    ) {
      const captureTab = vi.fn(async () => ({ ok: true as const, capture }));
      const probe = vi.fn(async () => (over.probe === undefined ? "application/pdf" : over.probe));
      const tab = over.tab === undefined ? { url: over.url ?? PDF, title: "Paper" } : over.tab;
      return {
        captureTab,
        probe,
        deps: {
          captureTab,
          captureShape: async () => "readable" as const,
          previewEnabled: over.previewEnabled ?? (async () => true),
          now: () => 1,
          tabInfo: async () => tab,
          probe,
        },
      };
    }

    test("top frame + application/pdf → the pdf arm, capture.js not run", async () => {
      const { deps, captureTab } = pdfDeps();
      const res = await handleCapture(deps, { kind: "capture", pageUrl: PDF }, TOP_FRAME);
      expect(res).toEqual({ kind: "capture", ok: true, pdf: { url: PDF }, preview: true });
      expect(captureTab).not.toHaveBeenCalled();
    });

    test("preview off → the pdf arm says so", async () => {
      const { deps } = pdfDeps({ previewEnabled: async () => false });
      const res = await handleCapture(deps, { kind: "capture", pageUrl: PDF }, TOP_FRAME);
      expect(res).toEqual({ kind: "capture", ok: true, pdf: { url: PDF }, preview: false });
    });

    test("a sub-frame sender → today's capture, and no probe", async () => {
      const { deps, captureTab, probe } = pdfDeps();
      const res = await handleCapture(
        deps,
        { kind: "capture", pageUrl: PDF },
        {
          ...SUB_FRAME,
          frameId: 1,
        },
      );
      expect(captureTab).toHaveBeenCalled();
      expect(probe).not.toHaveBeenCalled();
      expect(res.ok && "capture" in res).toBe(true);
    });

    test("an extension-page sender → today's capture, and no probe", async () => {
      const { deps, captureTab, probe } = pdfDeps();
      await handleCapture(
        deps,
        { kind: "capture", pageUrl: PDF },
        {
          tabId: 7,
          frameId: 0,
          isExtensionPage: true,
        },
      );
      expect(captureTab).toHaveBeenCalled();
      expect(probe).not.toHaveBeenCalled();
    });

    test("a null probe on a .pdf path → today's capture (never the path fallback)", async () => {
      const { deps, captureTab } = pdfDeps({ probe: null });
      const res = await handleCapture(deps, { kind: "capture", pageUrl: PDF }, TOP_FRAME);
      expect(captureTab).toHaveBeenCalled();
      expect(res.ok && "capture" in res).toBe(true);
    });

    test("a text/html probe → today's capture", async () => {
      const { deps, captureTab } = pdfDeps({ probe: "text/html" });
      await handleCapture(deps, { kind: "capture", pageUrl: PDF }, TOP_FRAME);
      expect(captureTab).toHaveBeenCalled();
    });

    test("an unreadable tab → restricted, with no probe", async () => {
      const { deps, captureTab, probe } = pdfDeps({ tab: null });
      const res = await handleCapture(deps, { kind: "capture", pageUrl: PDF }, TOP_FRAME);
      expect(res).toEqual({ kind: "capture", ok: false, reason: "restricted" });
      expect(probe).not.toHaveBeenCalled();
      expect(captureTab).not.toHaveBeenCalled();
    });

    test("a restricted tab → restricted, with no probe", async () => {
      const { deps, probe } = pdfDeps({ url: "chrome://settings/" });
      const res = await handleCapture(
        deps,
        { kind: "capture", pageUrl: "chrome://settings/" },
        TOP_FRAME,
      );
      expect(res).toEqual({ kind: "capture", ok: false, reason: "restricted" });
      expect(probe).not.toHaveBeenCalled();
    });

    test("a tab on another URL → url-changed, with no probe", async () => {
      const { deps, probe } = pdfDeps({ url: "https://ex.com/other.pdf" });
      const res = await handleCapture(deps, { kind: "capture", pageUrl: PDF }, TOP_FRAME);
      expect(res).toEqual({ kind: "capture", ok: false, reason: "url-changed" });
      expect(probe).not.toHaveBeenCalled();
    });

    test("only the viewer's #page=2 differs → still the pdf arm, fragment-free", async () => {
      const { deps } = pdfDeps({ url: `${PDF}#page=2` });
      const res = await handleCapture(deps, { kind: "capture", pageUrl: PDF }, TOP_FRAME);
      expect(res).toEqual({ kind: "capture", ok: true, pdf: { url: PDF }, preview: true });
    });

    test("a local file: PDF → local-pdf, capture.js not run", async () => {
      const local = "file:///a.pdf";
      const { deps, captureTab } = pdfDeps({ url: local });
      const res = await handleCapture(deps, { kind: "capture", pageUrl: local }, TOP_FRAME);
      expect(res).toEqual({ kind: "capture", ok: false, reason: "local-pdf" });
      expect(captureTab).not.toHaveBeenCalled();
    });

    test("an in-page blob: PDF → today's capture, never the pdf arm", async () => {
      const blob = "blob:https://x/uuid";
      const { deps, captureTab } = pdfDeps({ url: blob });
      const res = await handleCapture(deps, { kind: "capture", pageUrl: blob }, TOP_FRAME);
      expect(captureTab).toHaveBeenCalled();
      expect(res.ok && "pdf" in res).toBe(false);
    });

    test("a preview pref that cannot be read → preview: true on the pdf arm", async () => {
      const { deps } = pdfDeps({
        previewEnabled: async () => {
          throw new Error("storage unavailable");
        },
      });
      const res = await handleCapture(deps, { kind: "capture", pageUrl: PDF }, TOP_FRAME);
      expect(res).toEqual({ kind: "capture", ok: true, pdf: { url: PDF }, preview: true });
    });
  });

  test("a preview pref that cannot be read → a built preview on today's arm", async () => {
    const res = await handleCapture(
      {
        ...noPdf,
        captureTab: async () => ({ ok: true, capture }),
        captureShape: async () => "readable",
        previewEnabled: async () => {
          throw new Error("storage unavailable");
        },
        now: () => 1,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(res.ok && "capture" in res ? res.preview : "no capture").not.toBeNull();
    expect(res.ok && "capture" in res ? res.preview : null).toBeTruthy();
  });

  test("preview on → returns the capture and a built preview", async () => {
    const res = await handleCapture(
      {
        ...noPdf,
        captureTab: async () => ({ ok: true, capture }),
        captureShape: async () => "readable",
        previewEnabled: async () => true,
        now: () => 1_700_000_000_000,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(res.kind).toBe("capture");
    expect(res.ok).toBe(true);
    if (res.ok && "capture" in res) {
      expect(res.capture).toEqual(capture);
      expect(res.preview).not.toBeNull();
      // The token invariant: a preview names its fields explicitly and can never
      // carry a secret. Assert the shape rather than trusting the builder.
      expect(res.preview?.fields.some((f) => /token/i.test(f.label))).toBe(false);
    }
  });

  test("a transcript capture's preview says so", async () => {
    const res = await handleCapture(
      {
        ...noPdf,
        captureTab: async () => ({ ok: true, capture: { ...capture, transcript: "youtube" } }),
        captureShape: async () => "readable",
        previewEnabled: async () => true,
        now: () => 1_700_000_000_000,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(res.ok && "capture" in res && res.preview?.notices).toEqual([
      "This is the video's transcript.",
    ]);
  });

  test("a fallback capture's preview says which part was saved", async () => {
    const res = await handleCapture(
      {
        ...noPdf,
        captureTab: async () => ({ ok: true, capture: { ...capture, fallback: "page" } }),
        captureShape: async () => "readable",
        previewEnabled: async () => true,
        now: () => 1_700_000_000_000,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(res.ok && "capture" in res && res.preview?.notices).toEqual([
      "No article found on this page. This is all of the page's visible text, menus included.",
    ]);
  });

  test("preview off → preview is null so the panel sends immediately", async () => {
    const res = await handleCapture(
      {
        ...noPdf,
        captureTab: async () => ({ ok: true, capture }),
        captureShape: async () => "readable",
        previewEnabled: async () => false,
        now: () => 1,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(res.ok && "capture" in res && res.preview).toBeNull();
  });

  test("a refusal from captureTab is passed through with its reason", async () => {
    const res = await handleCapture(
      {
        ...noPdf,
        captureTab: async () => ({ ok: false, reason: "url-changed" }),
        captureShape: async () => "readable",
        previewEnabled: async () => true,
        now: () => 1,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(res).toEqual({ kind: "capture", ok: false, reason: "url-changed" });
  });

  test("the pinned url is passed to captureTab as the expected url", async () => {
    let seen: string | null = null;
    await handleCapture(
      {
        ...noPdf,
        captureTab: async (_tabId, expected) => {
          seen = expected;
          return { ok: true, capture };
        },
        captureShape: async () => "readable",
        previewEnabled: async () => false,
        now: () => 1,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(seen).toBe(PAGE);
  });

  test("an unreadable shape pref falls back to readable rather than refusing the save", async () => {
    let asked: string | null = null;
    const res = await handleCapture(
      {
        ...noPdf,
        captureTab: async (_tabId, _expected, shape) => {
          asked = shape;
          return { ok: true, capture };
        },
        captureShape: async () => {
          throw new Error("storage unavailable");
        },
        previewEnabled: async () => false,
        now: () => 1,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(asked).toBe("readable");
    expect(res.ok).toBe(true);
  });

  test("captures in the stored shape and the preview's Mode row names it", async () => {
    let asked: string | null = null;
    const res = await handleCapture(
      {
        ...noPdf,
        captureTab: async (_tabId, _expected, shape) => {
          asked = shape;
          return { ok: true, capture: { ...capture, shape } };
        },
        captureShape: async () => "full",
        previewEnabled: async () => true,
        now: () => 1,
      },
      { kind: "capture", pageUrl: PAGE },
      SUB_FRAME,
    );
    expect(asked).toBe("full");
    const mode =
      res.ok && "capture" in res
        ? res.preview?.fields.find((f) => f.label === "Mode")?.value
        : undefined;
    expect(mode).toBe("article (full page)");
  });
});
