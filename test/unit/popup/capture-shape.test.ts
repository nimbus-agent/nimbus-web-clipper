// @vitest-environment jsdom
// The Readable or Full page control, and the line saying a page was clipped before.

import "../../../src/popup/popup.ts";
import { describe, expect, test, vi } from "vitest";
import {
  ARTICLE_CAPTURE,
  click,
  confirmPreview,
  FIXTURE,
  harness,
  previewSection,
  rebootWith,
  statusText,
  stubCapture,
  usePopupHooks,
} from "./harness.ts";

usePopupHooks();

describe("never-clip-twice", () => {
  /** Re-run the popup's load with a chosen lookup reply. */
  async function openWith(lookupReply: unknown): Promise<void> {
    harness.sendMessage.mockReset();
    harness.sendMessage.mockImplementation(async (m: { kind: string }) =>
      m.kind === "clip-lookup" ? lookupReply : undefined,
    );
    document.body.innerHTML = FIXTURE;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "clip-lookup",
        pageUrl: "https://example.com/",
      }),
    );
  }

  test("a page you clipped says so and offers Update clip", async () => {
    await openWith({ kind: "clip-lookup", state: "clipped", modifiedAt: Date.now() });
    const line = document.getElementById("lookup");
    await vi.waitFor(() => expect(line?.hidden).toBe(false));
    expect(line?.textContent).toBe("You clipped this just now.");
    expect(document.getElementById("clip-page")?.textContent).toBe("Update clip");
  });

  test("a revoked pairing is said when the popup opens, and the page can still be clipped", async () => {
    await openWith({ kind: "clip-lookup", state: "unauthorized" });
    const line = document.getElementById("lookup");
    await vi.waitFor(() => expect(line?.hidden).toBe(false));
    expect(line?.textContent).toBe("Pairing expired — re-pair in Options.");
    // Not "Update clip": nothing was found, and the button is not taken away.
    expect(document.getElementById("clip-page")?.textContent).toBe("Clip page");
  });

  test("an item a connector indexed says so but keeps Clip page", async () => {
    await openWith({
      kind: "clip-lookup",
      state: "indexed",
      service: "github",
      modifiedAt: Date.now(),
    });
    const line = document.getElementById("lookup");
    await vi.waitFor(() => expect(line?.hidden).toBe(false));
    expect(line?.textContent).toBe("Already in Nimbus from GitHub, updated just now.");
    expect(document.getElementById("clip-page")?.textContent).toBe("Clip page");
  });

  test("nothing known, or a garbled reply, shows no line", async () => {
    await openWith({ kind: "clip-lookup", state: "none" });
    expect(document.getElementById("lookup")?.hidden).toBe(true);
    await openWith({ kind: "clip-lookup", state: "clipped" });
    expect(document.getElementById("lookup")?.hidden).toBe(true);
    expect(document.getElementById("clip-page")?.textContent).toBe("Clip page");
  });

  test("a first successful clip turns the button into Update clip", async () => {
    await openWith({ kind: "clip-lookup", state: "none" });
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockImplementation(async (m: { kind: string }) =>
      m.kind === "clip"
        ? { kind: "clip", ok: true, id: "c1", status: "created", bookmarked: false }
        : undefined,
    );
    click("clip-page");
    await confirmPreview();
    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(document.getElementById("clip-page")?.textContent).toBe("Update clip");
  });
});

function radio(value: string): HTMLInputElement {
  const el = document.querySelector(`input[name="capture-shape"][value="${value}"]`);
  if (!(el instanceof HTMLInputElement)) {
    throw new Error(`missing radio ${value}`);
  }
  return el;
}

function choose(value: string): void {
  const el = radio(value);
  el.checked = true;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("capture shape control", () => {
  test("preselects the stored full page default", async () => {
    harness.storage.set("capture-shape", "full");
    await rebootWith();
    await vi.waitFor(() => expect(radio("full").checked).toBe(true));
    expect(radio("readable").checked).toBe(false);
  });

  test("defaults to Readable when nothing is stored", async () => {
    await rebootWith(
      FIXTURE.replace('value="readable" checked', 'value="readable"').replace(
        'value="full"',
        'value="full" checked',
      ),
    );
    await vi.waitFor(() => expect(radio("readable").checked).toBe(true));
    expect(radio("full").checked).toBe(false);
  });

  test("changing it persists the default immediately", async () => {
    choose("full");
    await vi.waitFor(() => expect(harness.storage.get("capture-shape")).toBe("full"));
    choose("readable");
    await vi.waitFor(() => expect(harness.storage.get("capture-shape")).toBe("readable"));
  });

  test("a failed read leaves the control on Readable", async () => {
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "capture-shape") {
        throw new Error("storage down");
      }
      return { [key]: harness.storage.get(key) };
    });
    await rebootWith(
      FIXTURE.replace('value="readable" checked', 'value="readable"').replace(
        'value="full"',
        'value="full" checked',
      ),
    );
    await vi.waitFor(() => expect(radio("readable").checked).toBe(true));
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
      target: { tabId: 1 },
      func: expect.any(Function),
      args: ["article", "readable", { interactive: true, transcriptLang: "browser" }],
    });
  });

  test("an unknown radio value is ignored", async () => {
    const el = radio("full");
    el.value = "bogus";
    choose("bogus");
    await Promise.resolve();
    expect(harness.storage.has("capture-shape")).toBe(false);
  });

  test("an instant Clip page click with stored full captures full", async () => {
    harness.storage.set("capture-shape", "full");
    await rebootWith();
    stubCapture();

    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));

    expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
      target: { tabId: 1 },
      func: expect.any(Function),
      args: ["article", "full", { interactive: true, transcriptLang: "browser" }],
    });
  });

  test("a flip made before the initial read resolves survives it", async () => {
    harness.storage.set("capture-shape", "readable");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "capture-shape") {
        await gate;
      }
      return { [key]: harness.storage.get(key) };
    });
    try {
      await rebootWith();
      choose("full");
      release();
      await vi.waitFor(() => expect(harness.storage.get("capture-shape")).toBe("full"));
      await new Promise((r) => setTimeout(r, 10));
      expect(radio("full").checked).toBe(true);
      stubCapture();
      click("clip-page");
      await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
      expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
        target: { tabId: 1 },
        func: expect.any(Function),
        args: ["article", "full", { interactive: true, transcriptLang: "browser" }],
      });
    } finally {
      release();
    }
  });

  test("the control is disabled while a preview is open and enabled after Cancel", async () => {
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    const fieldset = document.getElementById("capture-shape");
    expect(fieldset instanceof HTMLFieldSetElement && fieldset.disabled).toBe(true);

    click("preview-cancel");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(true));
    expect(fieldset instanceof HTMLFieldSetElement && fieldset.disabled).toBe(false);
  });

  test("Send re-enables the control too", async () => {
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });
    click("preview-confirm");
    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    const fieldset = document.getElementById("capture-shape");
    expect(fieldset instanceof HTMLFieldSetElement && fieldset.disabled).toBe(false);
  });

  test("the popup preview's Mode row names the full page shape", async () => {
    choose("full");
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    expect(previewSection().textContent).toContain("article (full page)");
  });

  test("Clip selection ignores the shape", async () => {
    choose("full");
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: { ...ARTICLE_CAPTURE, mode: "selection", body: "x" } }]);
    click("clip-selection");
    await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
    expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
      target: { tabId: 1 },
      func: expect.any(Function),
      args: ["selection"],
    });
    expect(previewSection().textContent).not.toContain("full page");
  });

  test("markup without the control still clips, readable", async () => {
    document.body.innerHTML = `<button id="clip-page" type="button">Clip</button><output id="status"></output>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    stubCapture();
    harness.sendMessage.mockResolvedValue({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });
    click("clip-page");
    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
      target: { tabId: 1 },
      func: expect.any(Function),
      args: ["article", "readable", { interactive: true, transcriptLang: "browser" }],
    });
  });
});
