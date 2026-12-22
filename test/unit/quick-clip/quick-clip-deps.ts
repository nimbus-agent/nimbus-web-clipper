// A captured article and fake quickClip dependencies that succeed.

import { vi } from "vitest";
import type { QuickClipDeps } from "../../../src/background/quick-clip.ts";
import type { ClipPdfResponse, ClipResponse } from "../../../src/shared/messages.ts";
import type { CaptureResult } from "../../../src/shared/types.ts";

export const CAPTURE: CaptureResult = {
  url: "https://ex.com/a",
  title: "An Article",
  mode: "article",
  body: "text",
  readableFound: true,
};

export function deps(over: Partial<QuickClipDeps> = {}): {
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
