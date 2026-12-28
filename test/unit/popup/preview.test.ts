// @vitest-environment jsdom
// The preview before sending, a page missing parts of it, and what a transcript clip is called.

import "../../../src/popup/popup.ts";
import { describe, expect, test, vi } from "vitest";
import type { CaptureResult } from "../../../src/shared/types.ts";
import {
  ARTICLE_CAPTURE,
  click,
  clipKinds,
  confirmPreview,
  harness,
  previewSection,
  rebootWith,
  statusText,
  stubCapture,
  usePopupHooks,
} from "./harness.ts";

usePopupHooks();

describe("preview before sending", () => {
  test("clicking Clip page shows the preview and sends NOTHING yet", async () => {
    stubCapture();
    harness.sendMessage.mockClear();

    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));

    // The assertion that matters: no clip message left the popup.
    expect(clipKinds()).toEqual([]);
  });

  test("confirming sends the clip", async () => {
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    harness.sendMessage.mockClear();
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });

    click("preview-confirm");

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(clipKinds()).toEqual(["clip"]);
  });

  test("cancelling sends nothing and hides the preview", async () => {
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    harness.sendMessage.mockClear();

    click("preview-cancel");

    await vi.waitFor(() => expect(previewSection().hidden).toBe(true));
    expect(clipKinds()).toEqual([]);
    expect(statusText()).toBe("Cancelled — nothing was sent.");
  });

  test("with the preference OFF, clipping sends immediately and shows no preview", async () => {
    harness.storage.set("preview-enabled", false);
    stubCapture();
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });

    click("clip-page");

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(previewSection().hidden).toBe(true);
  });

  test("the preview names the page being clipped", async () => {
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    expect(previewSection().textContent).toContain(ARTICLE_CAPTURE.url);
  });

  test("the capture buttons and the tags field are locked while a decision is pending", async () => {
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));

    const actions = document.querySelector(".popup__actions");
    const tags = document.getElementById("tags");
    expect(actions instanceof HTMLElement && actions.hidden).toBe(true);
    expect(tags instanceof HTMLInputElement && tags.disabled).toBe(true);
  });

  test("cancelling unlocks them again", async () => {
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));

    click("preview-cancel");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(true));

    const actions = document.querySelector(".popup__actions");
    const tags = document.getElementById("tags");
    expect(actions instanceof HTMLElement && actions.hidden).toBe(false);
    expect(tags instanceof HTMLInputElement && tags.disabled).toBe(false);
  });

  test("the tags SENT are the tags PREVIEWED, even if the field changes after", async () => {
    const tags = document.getElementById("tags");
    if (tags instanceof HTMLInputElement) {
      tags.value = "research";
    }
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));

    // Simulate the field being changed behind the preview's back. The composer
    // lock makes this unreachable by hand, which is the point — this asserts the
    // send path does not RE-READ it even if something else does.
    if (tags instanceof HTMLInputElement) {
      tags.value = "totally-different";
    }
    harness.sendMessage.mockClear();
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });

    click("preview-confirm");
    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));

    const sent = harness.sendMessage.mock.calls[0]?.[0] as { tags?: string[] };
    expect(sent.tags).toEqual(["research"]);
  });

  // Cancel clears what was pending; a Confirm that reaches the handler after
  // that (a double click racing the hide) has nothing to send and sends nothing.
  test("Confirm with nothing pending sends no clip", async () => {
    click("preview-cancel");
    harness.sendMessage.mockClear();

    click("preview-confirm");
    await Promise.resolve();

    expect(clipKinds()).toEqual([]);
  });
});

describe("popup with partial markup", () => {
  // The preview is a confirmation, never a gate that can silently eat a clip:
  // a page without its UI sends straight away. No tags field means no tags,
  // and no queue section means the queue read paints nothing.
  test("with no preview UI, a clip is sent rather than dropped", async () => {
    // The reboot's own queue read went out synchronously, above, before this.
    await rebootWith(
      `<button id="clip-page" type="button">Clip</button><output id="status"></output>`,
    );
    stubCapture();
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });

    click("clip-page");

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "clip",
      capture: { ...ARTICLE_CAPTURE, shape: "readable" },
    });
  });

  // Every control the composer lock would touch is missing here; the preview
  // still shows, and Confirm still sends exactly what it showed.
  test("a preview with no composer controls or status line still confirms and sends", async () => {
    await rebootWith(`
      <button id="clip-page" type="button">Clip</button>
      <section id="preview" hidden>
        <div id="preview-body"></div>
        <button id="preview-confirm" type="button">Send</button>
        <button id="preview-cancel" type="button">Cancel</button>
      </section>`);
    stubCapture();

    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    expect(clipKinds()).toEqual([]);

    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });
    click("preview-confirm");

    await vi.waitFor(() => expect(clipKinds()).toEqual(["clip"]));
    expect(previewSection().hidden).toBe(true);
  });

  // Cancel's confirmation must not depend on the section it hides: a page that
  // kept the button but lost the preview section still says nothing was sent.
  test("Cancel with no preview section still reports that nothing was sent", async () => {
    await rebootWith(`
      <button id="preview-cancel" type="button">Cancel</button>
      <output id="status"></output>`);
    harness.sendMessage.mockClear();

    click("preview-cancel");

    expect(statusText()).toBe("Cancelled — nothing was sent.");
    expect(clipKinds()).toEqual([]);
  });

  test("Open brief opens the brief page in a tab of its own", async () => {
    const opened: string[] = [];
    const chromeLike = globalThis as unknown as {
      chrome: { tabs: Record<string, unknown>; runtime: Record<string, unknown> };
    };
    chromeLike.chrome.tabs["create"] = async (props: { url: string }) => {
      opened.push(props.url);
      return {};
    };
    chromeLike.chrome.runtime["getURL"] = (path: string) => `chrome-extension://abc/${path}`;
    await rebootWith(`<button id="open-brief" type="button">Open brief</button>`);

    click("open-brief");

    expect(opened).toEqual(["chrome-extension://abc/brief.html"]);
  });

  test("Options opens the options page in a tab of its own", async () => {
    const opened: string[] = [];
    const chromeLike = globalThis as unknown as {
      chrome: { tabs: Record<string, unknown>; runtime: Record<string, unknown> };
    };
    chromeLike.chrome.tabs["create"] = async (props: { url: string }) => {
      opened.push(props.url);
      return {};
    };
    chromeLike.chrome.runtime["getURL"] = (path: string) => `chrome-extension://abc/${path}`;
    await rebootWith(`<button id="options-btn" type="button">Options</button>`);

    click("options-btn");

    expect(opened).toEqual(["chrome-extension://abc/options.html"]);
  });
});

describe("transcript clips and the clip buttons", () => {
  const TRANSCRIPT_CAPTURE: CaptureResult = { ...ARTICLE_CAPTURE, transcript: "youtube" };
  const disabled = (id: string) => (document.getElementById(id) as HTMLButtonElement).disabled;

  test("the preview and the result line say it is the transcript", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: TRANSCRIPT_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "updated",
      bookmarked: false,
    });
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    expect(previewSection().textContent).toContain("This is the video's transcript.");
    expect(previewSection().textContent).toContain("article (transcript)");
    click("preview-confirm");
    await vi.waitFor(() => expect(statusText()).toBe("Updated the video's transcript in Nimbus."));
  });

  test("a transcript saved for the first time is not called an update", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: TRANSCRIPT_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });
    click("clip-page");
    await confirmPreview();
    await vi.waitFor(() => expect(statusText()).toBe("Saved the video's transcript to Nimbus."));
  });

  test("a fallback clip's preview and result line say which part was saved", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: { ...ARTICLE_CAPTURE, fallback: "main" } }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    expect(previewSection().textContent).toContain(
      "No article found on this page. This is the page's main section.",
    );
    expect(previewSection().textContent).toContain("article (main section)");
    click("preview-confirm");
    await vi.waitFor(() => expect(statusText()).toBe("Saved the page's main section to Nimbus."));
  });

  test("a whole-page fallback update says the page's text", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: { ...ARTICLE_CAPTURE, fallback: "page" } }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "updated",
      bookmarked: false,
    });
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    click("preview-confirm");
    await vi.waitFor(() => expect(statusText()).toBe("Updated the page's text in Nimbus."));
  });

  test("both buttons are disabled during a pending capture and back after", async () => {
    let release: (v: unknown) => void = () => undefined;
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockReturnValueOnce(new Promise((r) => (release = r)));
    click("clip-page");
    await vi.waitFor(() => expect(disabled("clip-page")).toBe(true));
    expect(disabled("clip-selection")).toBe(true);
    release([{ result: ARTICLE_CAPTURE }]);
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    expect(disabled("clip-page")).toBe(false);
    expect(disabled("clip-selection")).toBe(false);
  });

  test("a rejected capture re-enables the buttons", async () => {
    harness.executeScript.mockRejectedValue(new Error("boom"));
    click("clip-page");
    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't clip browser system or store pages."),
    );
    expect(disabled("clip-page")).toBe(false);
    expect(disabled("clip-selection")).toBe(false);
  });
});
