// @vitest-environment jsdom
// Saving a PDF's text from the panel, on a trusted click.

import { describe, expect, it, test, vi } from "vitest";
import {
  PDF_CONFIRM_TEXT,
  PDF_DOWNLOADING_TEXT,
  pdfFailureLine,
  pdfSuccessLine,
} from "../../../src/shared/pdf.ts";
import { trustedClick } from "../helpers/trusted-click.ts";
import {
  applyIntent,
  clickCapture,
  clickPreviewCancel,
  clickPreviewSend,
  flush,
  harness,
  headerText,
  host,
  loadPanel,
  mountPanelWithScript,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("the panel saves a PDF's text, on a trusted click", () => {
  const PDF_URL = "https://example.com/spec.pdf";
  const SUCCESS = { status: "created" as const, pages: 3, truncated: false };
  const GAP = { label: "chrome", required: "pdf", granted: ["clip", "briefs"] };
  const COMMAND = "nimbus clip scopes chrome --set clip,briefs,pdf";
  const SAVED_BOOKMARK = { kind: "clip", ok: true, status: "created", bookmarked: true };
  const QUEUED_BOOKMARK = { kind: "clip", ok: false, reason: "unreachable", queued: true };
  const FAILED_BOOKMARK = { kind: "clip", ok: false, reason: "server_error" };
  const UNRECOGNISED = {
    kind: "resolve",
    ok: true,
    recognition: { ok: false, reason: "unknown-host" },
    outcome: { kind: "not-indexed", fetchable: false },
  };

  interface Deferred {
    readonly promise: Promise<unknown>;
    resolve: (v: unknown) => void;
  }
  function deferred(): Deferred {
    let resolve: (v: unknown) => void = () => undefined;
    const promise = new Promise<unknown>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  let navCount = 0;

  /** Every non-`related` message the panel sent, in order. */
  let messages: Array<Record<string, unknown>>;
  const kinds = (k: string): Array<Record<string, unknown>> =>
    messages.filter((m) => m["kind"] === k);

  /**
   * Mounts an unrecognised page's panel (it offers Save a copy) whose
   * `capture` answers each entry of `capture` in turn and whose
   * `clip-pdf-page` answers each entry of `clipPdf` in turn — an entry may be
   * a promise, to hold a reply in flight.
   */
  async function mountPdf(script: {
    readonly capture: unknown[];
    readonly clipPdf?: unknown[];
  }): Promise<HTMLElement> {
    messages = [];
    const counters: Record<string, number> = {};
    const next = (k: string, list: readonly unknown[]): unknown => {
      const i = counters[k] ?? 0;
      counters[k] = i + 1;
      return list[Math.min(i, list.length - 1)];
    };
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as Record<string, unknown>;
      if (m["kind"] === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      messages.push(m);
      if (m["kind"] === "resolve") {
        return UNRECOGNISED;
      }
      if (m["kind"] === "capture") {
        return next("capture", script.capture);
      }
      if (m["kind"] === "clip-pdf-page") {
        return next("clip-pdf-page", script.clipPdf ?? []);
      }
      return undefined;
    });
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }
    return body;
  }

  const pdfArm = (preview: boolean): unknown => ({
    kind: "capture",
    ok: true,
    pdf: { url: PDF_URL },
    preview,
  });
  const refused = (reason: string, extra: Record<string, unknown> = {}): unknown => ({
    kind: "clip-pdf",
    ok: false,
    reason,
    ...extra,
  });
  const refusalText = (): string | null | undefined =>
    shadow()?.querySelector(".nimbus-related__capture-refusal")?.textContent;

  it("an untrusted click on Save a copy sends nothing", async () => {
    const panel = await mountPdf({ capture: [pdfArm(true)] });
    const btn = panel.querySelector<HTMLButtonElement>("button.nimbus-related__capture");
    expect(btn).not.toBeNull();
    btn?.click();
    await flush();
    expect(kinds("capture")).toHaveLength(0);
  });

  it("an untrusted click on Update this copy sends nothing", async () => {
    const CAPTURED = {
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "acme/web #1",
        resolveUrl: "https://github.com/acme/web/pull/1",
      },
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "nimbus:clip:1",
          service: "nimbus",
          type: "web_clip",
          title: "Spec",
          url: PDF_URL,
          modifiedAt: 1_700_000_000_000,
        },
      },
    };
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, { resolve: [CAPTURED] });
    const update = panel.querySelector<HTMLButtonElement>("button.nimbus-related__recapture");
    expect(update).not.toBeNull();
    update?.click();
    await flush();
    expect(sent).not.toContain("capture");
  });

  it("preview on shows the PDF confirm, and an untrusted Send sends nothing", async () => {
    const panel = await mountPdf({ capture: [pdfArm(true)], clipPdf: [] });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(PDF_CONFIRM_TEXT);
    expect(headerText()).toContain(PDF_URL);
    expect(panel.querySelector(".preview__pdf")).not.toBeNull();
    panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send")?.click();
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(0);
  });

  it("Send posts clip-pdf-page with the pinned URL, and nothing else", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(true)],
      clipPdf: [{ kind: "clip-pdf", ok: true, success: SUCCESS }],
    });
    clickCapture(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
    expect(kinds("clip-pdf-page")).toEqual([
      { kind: "clip-pdf-page", expectedUrl: window.location.href },
    ]);
    expect(kinds("clip")).toHaveLength(0);
  });

  it("preview off posts clip-pdf-page at once", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [{ kind: "clip-pdf", ok: true, success: SUCCESS }],
    });
    clickCapture(panel);
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(1);
  });

  it("says the PDF is downloading while in flight, and a second click sends nothing", async () => {
    const held = deferred();
    const panel = await mountPdf({ capture: [pdfArm(true)], clipPdf: [held.promise] });
    const offer = panel.querySelector<HTMLButtonElement>("button.nimbus-related__capture");
    clickCapture(panel);
    await flush();
    const send = panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    trustedClick(send);
    await flush();
    expect(headerText()).toContain(PDF_DOWNLOADING_TEXT);
    trustedClick(send);
    trustedClick(offer);
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(1);
    expect(kinds("capture")).toHaveLength(1);
    held.resolve({ kind: "clip-pdf", ok: true, success: SUCCESS });
    await flush();
  });

  it("Cancel on the PDF confirm releases the latch and sends nothing", async () => {
    const panel = await mountPdf({ capture: [pdfArm(true)], clipPdf: [] });
    clickCapture(panel);
    await flush();
    const send = panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    clickPreviewCancel(panel);
    await flush();
    expect(headerText()).not.toContain(PDF_CONFIRM_TEXT);
    trustedClick(send);
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(0);
    clickCapture(panel);
    await flush();
    expect(kinds("capture")).toHaveLength(2);
  });

  it("a re-read during the wait discards the late reply", async () => {
    const held = deferred();
    const panel = await mountPdf({ capture: [pdfArm(false)], clipPdf: [held.promise] });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(PDF_DOWNLOADING_TEXT);
    // A fresh path each time: jsdom's location outlives a test.
    navCount += 1;
    window.history.pushState({}, "", `/pdf-elsewhere-${navCount}`);
    applyIntent({ kind: "related" });
    await vi.waitFor(() => expect(kinds("resolve").length).toBeGreaterThan(1));
    await flush();
    expect(headerText()).not.toContain(PDF_DOWNLOADING_TEXT);
    const resolves = kinds("resolve").length;
    held.resolve({ kind: "clip-pdf", ok: true, success: SUCCESS });
    await flush();
    expect(headerText()).not.toContain(pdfSuccessLine(SUCCESS));
    expect(kinds("resolve")).toHaveLength(resolves);
    // The latch went with the old page: the new page's offer is live.
    clickCapture(shadow() ?? panel);
    await flush();
    expect(kinds("capture")).toHaveLength(2);
  });

  it("a re-read while the PDF confirm is up clears it", async () => {
    const panel = await mountPdf({ capture: [pdfArm(true)], clipPdf: [] });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(PDF_CONFIRM_TEXT);
    // A fresh path each time: jsdom's location outlives a test.
    navCount += 1;
    window.history.pushState({}, "", `/pdf-elsewhere-${navCount}`);
    applyIntent({ kind: "related" });
    await vi.waitFor(() => expect(kinds("resolve").length).toBeGreaterThan(1));
    await flush();
    expect(headerText()).not.toContain(PDF_CONFIRM_TEXT);
  });

  it("closing the panel during the wait discards the late reply", async () => {
    const held = deferred();
    const panel = await mountPdf({ capture: [pdfArm(false)], clipPdf: [held.promise] });
    clickCapture(panel);
    await flush();
    const resolves = kinds("resolve").length;
    const closePanel = (host() as unknown as { __nimbusClose?: () => void } | null)?.__nimbusClose;
    closePanel?.();
    held.resolve({ kind: "clip-pdf", ok: true, success: SUCCESS });
    await flush();
    expect(kinds("resolve")).toHaveLength(resolves);
  });

  it("closing the panel while capture is in flight with preview off never starts a download", async () => {
    const held = deferred();
    const panel = await mountPdf({ capture: [held.promise], clipPdf: [] });
    clickCapture(panel);
    await flush();
    const closePanel = (host() as unknown as { __nimbusClose?: () => void } | null)?.__nimbusClose;
    closePanel?.();
    held.resolve(pdfArm(false));
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(0);
  });

  it("success shows the PDF success line, then re-resolves", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [{ kind: "clip-pdf", ok: true, success: SUCCESS }],
    });
    const resolves = kinds("resolve").length;
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(pdfSuccessLine(SUCCESS));
    expect(kinds("resolve").length).toBeGreaterThan(resolves);
  });

  test.each([
    ["saved", SAVED_BOOKMARK],
    ["queued", QUEUED_BOOKMARK],
  ])("a %s bookmark stays on the header line, with no re-resolve", async (_name, bookmark) => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [refused("not_pdf", { bookmark })],
    });
    const resolves = kinds("resolve").length;
    clickCapture(panel);
    await flush();
    const expected = pdfFailureLine("not_pdf", bookmark as Parameters<typeof pdfFailureLine>[1]);
    expect(headerText()).toContain(expected);
    expect(refusalText()).toBeUndefined();
    expect(kinds("resolve")).toHaveLength(resolves);
  });

  test.each([
    ["busy", refused("busy")],
    ["a failed bookmark", refused("not_pdf", { bookmark: FAILED_BOOKMARK })],
    ["no bookmark at all", refused("fetch_failed")],
  ])("nothing saved (%s) is a refusal beneath a live offer", async (_name, reply) => {
    const panel = await mountPdf({ capture: [pdfArm(false)], clipPdf: [reply] });
    clickCapture(panel);
    await flush();
    const r = reply as { reason: Parameters<typeof pdfFailureLine>[0]; bookmark?: unknown };
    const expected = pdfFailureLine(
      r.reason,
      (r.bookmark ?? null) as Parameters<typeof pdfFailureLine>[1],
    );
    expect(refusalText()).toContain(expected);
    expect(panel.querySelector("button.nimbus-related__capture")).not.toBeNull();
    clickCapture(panel);
    await flush();
    expect(kinds("capture")).toHaveLength(2);
  });

  it("insufficient_scope with a saved bookmark: the line and the command on the header", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [refused("insufficient_scope", { bookmark: SAVED_BOOKMARK, scopeGap: GAP })],
    });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(
      pdfFailureLine("insufficient_scope", {
        kind: "clip",
        ok: true,
        status: "created",
        bookmarked: true,
      }),
    );
    expect(headerText()).toContain(COMMAND);
  });

  it("insufficient_scope with a failed bookmark: the line and the command in the refusal", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [refused("insufficient_scope", { scopeGap: GAP })],
    });
    clickCapture(panel);
    await flush();
    expect(refusalText()).toContain(pdfFailureLine("insufficient_scope", null));
    expect(refusalText()).toContain(COMMAND);
  });

  it("insufficient_scope without a scope gap shows the line alone", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [refused("insufficient_scope")],
    });
    clickCapture(panel);
    await flush();
    expect(refusalText()).toBe(pdfFailureLine("insufficient_scope", null));
  });

  it("a non-PDF capture still shows today's preview, not the PDF confirm", async () => {
    const panel = await mountPdf({
      capture: [
        {
          kind: "capture",
          ok: true,
          capture: {
            url: "https://wiki.example.com/runbook",
            title: "Runbook",
            mode: "article",
            body: "Body.",
            readableFound: true,
          },
          preview: {
            fields: [{ label: "Title", value: "Runbook" }],
            excerpt: "Body.",
            bodyLength: 5,
            truncated: false,
          },
        },
      ],
    });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain("Runbook");
    expect(panel.querySelector(".preview__pdf")).toBeNull();
    expect(panel.querySelector("button.nimbus-related__fetch-send")).not.toBeNull();
  });
});
