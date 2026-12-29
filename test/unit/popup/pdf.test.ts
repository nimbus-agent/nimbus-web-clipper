// @vitest-environment jsdom
// Clipping a PDF from the popup.

import "../../../src/popup/popup.ts";
import { describe, expect, test, vi } from "vitest";
import {
  click,
  clipKinds,
  FIXTURE,
  harness,
  previewSection,
  rebootWith,
  statusText,
  usePopupHooks,
} from "./harness.ts";
import { tagsInput, typeTags } from "./tag-fields.ts";

usePopupHooks();

describe("PDF clips", () => {
  const PDF_URL = "https://example.com/files/report.pdf";
  const PDF_OK = {
    kind: "clip-pdf",
    ok: true,
    success: { status: "created", pages: 12, truncated: false },
  };

  function pdfTab(
    url: string = `${PDF_URL}#page=3`,
    probe: string | null = "application/pdf",
  ): void {
    harness.tabsQuery.mockResolvedValue([{ id: 7, url, title: "Report" }]);
    harness.executeScript.mockResolvedValueOnce([{ result: probe === null ? undefined : probe }]);
  }

  function pdfMessages(): unknown[] {
    return harness.sendMessage.mock.calls
      .map((c) => c[0] as { kind?: string })
      .filter((m) => m.kind === "clip-pdf");
  }

  function button(id: string): HTMLButtonElement {
    const el = document.getElementById(id);
    if (!(el instanceof HTMLButtonElement)) {
      throw new Error(`missing #${id}`);
    }
    return el;
  }

  function replyWith(pdf: unknown, others: Record<string, unknown> = {}): void {
    harness.sendMessage.mockImplementation(async (m: { kind: string }) =>
      m.kind === "clip-pdf" ? pdf : others[m.kind],
    );
  }

  test("a PDF tab with the preview off sends exactly the clip-pdf request", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith(PDF_OK);
    typeTags("a, b");

    click("clip-page");

    await vi.waitFor(() => expect(statusText()).toBe("Saved PDF text to Nimbus (12 pages)."));
    expect(pdfMessages()).toEqual([
      { kind: "clip-pdf", tabId: 7, expectedUrl: PDF_URL, tags: ["a", "b"] },
    ]);
    expect(button("clip-page").textContent).toBe("Update clip");
    // Only the probe ran: no capture was injected.
    expect(harness.executeScript).toHaveBeenCalledTimes(1);
  });

  test("with the preview on, the confirm names the URL and nothing is sent until Send", async () => {
    pdfTab();
    replyWith(PDF_OK);

    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));

    expect(document.getElementById("preview-body")?.textContent).toContain(
      "Nimbus will download this PDF and save its text:",
    );
    expect(document.getElementById("preview-body")?.textContent).toContain(PDF_URL);
    expect(tagsInput().disabled).toBe(true);
    expect(pdfMessages()).toEqual([]);

    click("preview-confirm");
    await vi.waitFor(() => expect(pdfMessages()).toHaveLength(1));
    expect(pdfMessages()[0]).toEqual({
      kind: "clip-pdf",
      tabId: 7,
      expectedUrl: PDF_URL,
    });
  });

  test("Cancel on the confirm sends nothing", async () => {
    pdfTab();
    replyWith(PDF_OK);

    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    click("preview-cancel");

    expect(statusText()).toBe("Cancelled — nothing was sent.");
    expect(pdfMessages()).toEqual([]);
  });

  test("the three clip buttons are disabled while the request is in flight", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    let release: (v: unknown) => void = () => undefined;
    harness.sendMessage.mockImplementation(async (m: { kind: string }) =>
      m.kind === "clip-pdf"
        ? new Promise((resolve) => {
            release = resolve;
          })
        : undefined,
    );

    click("clip-page");
    await vi.waitFor(() => expect(statusText()).toBe("Nimbus is downloading the PDF…"));
    expect(button("clip-page").disabled).toBe(true);
    expect(button("clip-selection").disabled).toBe(true);
    expect(button("clip-as-pdf").disabled).toBe(true);

    release(PDF_OK);
    await vi.waitFor(() => expect(button("clip-page").disabled).toBe(false));
    expect(button("clip-selection").disabled).toBe(false);
    expect(button("clip-as-pdf").disabled).toBe(false);
  });

  test("a fast double click on Clip page sends one clip-pdf, and Clip as PDF is locked too", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith(PDF_OK);

    click("clip-page");
    click("clip-page");
    click("clip-as-pdf");

    await vi.waitFor(() => expect(statusText()).toBe("Saved PDF text to Nimbus (12 pages)."));
    expect(pdfMessages()).toHaveLength(1);
    expect(harness.executeScript).toHaveBeenCalledTimes(1);
  });

  test("the lock is released once the first gesture settles", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith(PDF_OK);
    click("clip-page");
    await vi.waitFor(() => expect(statusText()).toBe("Saved PDF text to Nimbus (12 pages)."));
    await vi.waitFor(() => expect(button("clip-page").disabled).toBe(false));

    pdfTab();
    click("clip-page");

    await vi.waitFor(() => expect(pdfMessages()).toHaveLength(2));
  });

  test("the buttons are re-enabled even when the send throws", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    harness.sendMessage.mockImplementation(async (m: { kind: string }) => {
      if (m.kind === "clip-pdf") {
        throw new Error("worker gone");
      }
      return undefined;
    });

    click("clip-page");

    // Wait on the send and its terminal line first: the buttons start enabled, so
    // asserting them before the gesture has run would pass without testing anything.
    await vi.waitFor(() => expect(pdfMessages()).toHaveLength(1));
    await vi.waitFor(() => expect(statusText()).toBe("Unexpected response."));
    expect(button("clip-page").disabled).toBe(false);
    expect(button("clip-selection").disabled).toBe(false);
    expect(button("clip-as-pdf").disabled).toBe(false);
  });

  test("an unrecognised reply reads as Unexpected response.", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith({ nonsense: true });

    click("clip-page");

    await vi.waitFor(() => expect(statusText()).toBe("Unexpected response."));
  });

  test("an unknown page on https shows Clip as PDF, and clicking it sends clip-pdf", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab("https://arxiv.org/pdf/2401.00001", null);
    replyWith(PDF_OK);

    click("clip-page");
    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't clip browser system or store pages."),
    );
    expect(button("clip-as-pdf").hidden).toBe(false);
    expect(pdfMessages()).toEqual([]);

    typeTags("late");
    click("clip-as-pdf");

    expect(button("clip-as-pdf").hidden).toBe(true);
    await vi.waitFor(() =>
      expect(pdfMessages()).toEqual([
        {
          kind: "clip-pdf",
          tabId: 7,
          expectedUrl: "https://arxiv.org/pdf/2401.00001",
          tags: ["late"],
        },
      ]),
    );
  });

  test("an unknown page on a non-http URL does not show Clip as PDF", async () => {
    harness.tabsQuery.mockResolvedValue([{ id: 7, url: "file:///home/me/notes", title: "n" }]);
    harness.executeScript.mockResolvedValueOnce([{ result: undefined }]);
    // file: with no probe and no .pdf path is not-pdf, so capture runs; make it fail.
    harness.executeScript.mockRejectedValueOnce(new Error("no access"));

    click("clip-page");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't clip browser system or store pages."),
    );
    expect(button("clip-as-pdf").hidden).toBe(true);
  });

  test("every new clip start hides the button and the scope guidance", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab("https://arxiv.org/pdf/2401.00001", null);
    click("clip-page");
    await vi.waitFor(() => expect(button("clip-as-pdf").hidden).toBe(false));
    const guidance = document.getElementById("scope-guidance");
    if (guidance === null) {
      throw new Error("missing #scope-guidance");
    }
    guidance.hidden = false;

    harness.tabsQuery.mockResolvedValue([{ id: 7, url: "chrome://extensions", title: "x" }]);
    click("clip-selection");

    expect(button("clip-as-pdf").hidden).toBe(true);
    expect(guidance.hidden).toBe(true);
  });

  test("Clip selection on a PDF says so and sends nothing", async () => {
    pdfTab();
    replyWith(PDF_OK);

    click("clip-selection");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Selecting text in a PDF can't be clipped — use Clip page."),
    );
    expect(pdfMessages()).toEqual([]);
    expect(clipKinds()).toEqual([]);
    expect(button("clip-as-pdf").hidden).toBe(true);
    expect(harness.executeScript).toHaveBeenCalledTimes(1);
  });

  test("Clip selection on an unknown page never shows Clip as PDF", async () => {
    pdfTab("https://arxiv.org/pdf/2401.00001", null);

    click("clip-selection");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't clip browser system or store pages."),
    );
    expect(button("clip-as-pdf").hidden).toBe(true);
  });

  test("a local PDF gets the local line from both buttons, and nothing is sent", async () => {
    for (const id of ["clip-page", "clip-selection"]) {
      pdfTab("file:///home/me/a.pdf");
      click(id);
      await vi.waitFor(() =>
        expect(statusText()).toBe(
          "Nimbus can only clip PDFs from the web, not ones saved on this computer.",
        ),
      );
      (document.getElementById("status") as HTMLElement).textContent = "";
    }
    expect(pdfMessages()).toEqual([]);
    expect(clipKinds()).toEqual([]);
  });

  test("a restricted page keeps today's line and is not probed", async () => {
    harness.tabsQuery.mockResolvedValue([{ id: 7, url: "chrome://extensions", title: "x" }]);

    click("clip-page");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't clip browser system or store pages."),
    );
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("an insufficient_scope reply renders the grant command under the line", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith({
      kind: "clip-pdf",
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { label: "laptop", required: "pdf", granted: ["clip"] },
      bookmark: { kind: "clip", ok: true, status: "created", bookmarked: true },
    });

    click("clip-page");

    await vi.waitFor(() =>
      expect(statusText()).toBe(
        "Nimbus needs the pdf permission to save PDF text. Saved as a bookmark.",
      ),
    );
    const guidance = document.getElementById("scope-guidance");
    expect(guidance?.hidden).toBe(false);
    expect(guidance?.querySelector("code")?.textContent).toBe(
      "nimbus clip scopes laptop --set clip,pdf",
    );
  });

  test("an insufficient_scope reply with no gap gives the generic guidance", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith({ kind: "clip-pdf", ok: false, reason: "insufficient_scope" });

    click("clip-page");

    await vi.waitFor(() =>
      expect(document.getElementById("scope-guidance")?.textContent).toContain(
        "nimbus clip scopes to add pdf to its scopes",
      ),
    );
    expect(document.getElementById("scope-guidance")?.hidden).toBe(false);
  });

  test("an accepted bookmark turns the button into Update clip without a queue refresh", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith({
      kind: "clip-pdf",
      ok: false,
      reason: "no_text",
      bookmark: { kind: "clip", ok: true, status: "created", bookmarked: true },
    });
    harness.sendMessage.mockClear();

    click("clip-page");

    await vi.waitFor(() =>
      expect(statusText()).toBe(
        "This PDF has no text to read (it may be a scan). Saved as a bookmark.",
      ),
    );
    expect(button("clip-page").textContent).toBe("Update clip");
    expect(
      harness.sendMessage.mock.calls.some((c) => (c[0] as { kind: string }).kind === "queue-list"),
    ).toBe(false);
  });

  test("a queued bookmark turns the button into Update clip and refreshes the queue", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith({
      kind: "clip-pdf",
      ok: false,
      reason: "fetch_failed",
      bookmark: {
        kind: "clip",
        ok: false,
        reason: "unreachable",
        queued: true,
        dropped: { title: "Old page", count: 3 },
      },
    });
    harness.sendMessage.mockClear();

    click("clip-page");

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "queue-list" }),
    );
    expect(button("clip-page").textContent).toBe("Update clip");
    expect(statusText()).toContain(
      "The queue was full, so the 3 oldest clips were removed, starting with “Old page”.",
    );
  });

  test("a failure with no bookmark leaves the button alone", async () => {
    harness.storage.set("preview-enabled", false);
    pdfTab();
    replyWith({ kind: "clip-pdf", ok: false, reason: "busy" });

    click("clip-page");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus is reading another PDF — try again in a few seconds."),
    );
    expect(button("clip-page").textContent).toBe("Clip page");
  });

  test("a PDF URL too long to send still reaches the worker", async () => {
    harness.storage.set("preview-enabled", false);
    const long = `https://example.com/${"a".repeat(2100)}.pdf`;
    pdfTab(long);
    replyWith({ kind: "clip-pdf", ok: false, reason: "url_too_long" });

    click("clip-page");

    await vi.waitFor(() => expect(pdfMessages()).toHaveLength(1));
    expect((pdfMessages()[0] as { expectedUrl: string }).expectedUrl).toBe(long);
  });

  test("with no preview markup in the page, the PDF is sent without a confirm", async () => {
    await rebootWith(FIXTURE.replace(/<section id="preview"[\s\S]*?<\/section>/, ""));
    pdfTab();
    replyWith(PDF_OK);

    click("clip-page");

    await vi.waitFor(() => expect(pdfMessages()).toHaveLength(1));
  });
});
