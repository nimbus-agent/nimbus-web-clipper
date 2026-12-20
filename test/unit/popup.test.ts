// @vitest-environment jsdom
// test/unit/popup.test.ts
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "../../src/popup/popup.ts";
import type { CaptureResult } from "../../src/shared/types.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

const FIXTURE = `
  <main class="popup">
    <p id="lookup" hidden></p>
    <input id="tags" type="text" />
    <fieldset id="tag-suggestions" aria-label="Recent tags" hidden></fieldset>
    <div class="popup__actions">
      <button id="clip-page" type="button">Clip page</button>
      <button id="clip-selection" type="button">Clip selection</button>
      <button id="clip-as-pdf" type="button" hidden>Clip as PDF</button>
    </div>
    <fieldset id="capture-shape">
      <label><input type="radio" name="capture-shape" value="readable" checked /> Readable</label>
      <label><input type="radio" name="capture-shape" value="full" /> Full page</label>
    </fieldset>
    <section id="preview" hidden>
      <h2>This is what gets sent</h2>
      <div id="preview-body"></div>
      <div class="preview__actions">
        <button id="preview-confirm" type="button">Send to Nimbus</button>
        <button id="preview-cancel" type="button">Cancel</button>
      </div>
    </section>
    <button id="show-related" type="button">Show related</button>
    <section id="queue" hidden>
      <h2>Waiting to sync (<span id="queue-count">0</span>)</h2>
      <div id="queue-list"></div>
      <button id="queue-retry-all" type="button">Retry all</button>
    </section>
    <output id="status"></output>
    <div id="scope-guidance" hidden></div>
  </main>
`;

const ARTICLE_CAPTURE: CaptureResult = {
  url: "https://example.com/article",
  title: "An Article",
  mode: "article",
  body: "article body",
  readableFound: true,
};

let harness: ChromeHarness;

function statusText(): string {
  return document.getElementById("status")?.textContent ?? "";
}

function click(id: string): void {
  document.getElementById(id)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

/**
 * The preview defaults ON, so every pre-existing clip test below now lands on
 * the preview instead of sending straight away. This waits for it and clicks
 * through, so those tests keep exercising send()'s behaviour unchanged.
 */
async function confirmPreview(): Promise<void> {
  await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
  click("preview-confirm");
}

beforeEach(async () => {
  harness = installChromeMock();
  document.body.innerHTML = FIXTURE;
  document.dispatchEvent(new Event("DOMContentLoaded"));
  // Let the two reads fired from DOMContentLoaded — refreshQueue() and the
  // never-clip-twice lookup — settle before each test configures its own mock
  // sequencing.
  await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(2));
});

afterEach(() => {
  harness.restore();
});

describe("clip(article)", () => {
  test("success (created, not bookmarked) sends the clip and reports Saved to Nimbus.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));

    expect(harness.tabsQuery).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
      target: { tabId: 1 },
      func: expect.any(Function),
      args: ["article", "readable", { interactive: true, transcriptLang: "browser" }],
    });
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "clip",
      capture: { ...ARTICLE_CAPTURE, shape: "readable" },
      tags: [],
    });
  });

  test("parses the tags input and sends it with the clip", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });
    const tagsInput = document.getElementById("tags");
    if (tagsInput instanceof HTMLInputElement) {
      tagsInput.value = "research, work, research";
    }

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "clip",
      capture: { ...ARTICLE_CAPTURE, shape: "readable" },
      tags: ["research", "work"],
    });
  });

  test("bookmarked responses report Saved as a bookmark.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: true,
    });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Saved as a bookmark."));
  });

  test("updated status reports Updated in Nimbus.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "updated",
      bookmarked: false,
    });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Updated in Nimbus."));
  });

  test("no active tab reports the system-page message and never sends a clip", async () => {
    harness.tabsQuery.mockResolvedValueOnce([]);

    click("clip-page");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't clip browser system or store pages."),
    );
    expect(harness.sendMessage).toHaveBeenCalledTimes(2); // only the two load-time reads
  });

  test("an unexpected sendMessage response reports Unexpected response.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage.mockResolvedValueOnce({ not: "a clip response" });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Unexpected response."));
  });
});

describe("clip(selection)", () => {
  test("empty selection body reports Select some text first. without sending a clip", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: { ...ARTICLE_CAPTURE, mode: "selection", body: "" } }]);

    click("clip-selection");

    await vi.waitFor(() => expect(statusText()).toBe("Select some text first."));
    expect(harness.sendMessage).toHaveBeenCalledTimes(2); // only the two load-time reads
  });

  test("non-empty selection sends the clip in selection mode", async () => {
    const selectionCapture: CaptureResult = {
      ...ARTICLE_CAPTURE,
      mode: "selection",
      body: "selected text",
    };
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: selectionCapture }]);
    harness.sendMessage.mockResolvedValueOnce({
      kind: "clip",
      ok: true,
      status: "created",
      bookmarked: false,
    });

    click("clip-selection");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Saved to Nimbus."));
    expect(harness.executeScript).toHaveBeenNthCalledWith(3, {
      target: { tabId: 1 },
      func: expect.any(Function),
      args: ["selection"],
    });
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "clip",
      capture: selectionCapture,
      tags: [],
    });
  });
});

describe("clip error mapping", () => {
  const errorCases: Array<{ reason: string; message: string }> = [
    { reason: "not_paired", message: "Pair a browser first (Options)." },
    { reason: "unauthorized", message: "Pairing expired — re-pair in Options." },
    { reason: "invalid_request", message: "Couldn't save this page." },
    { reason: "unreachable", message: "Can't reach Nimbus — is the gateway running?" },
    { reason: "server_error", message: "Nimbus had an error saving this." },
  ];

  for (const { reason, message } of errorCases) {
    test(`reason "${reason}" reports "${message}" and refreshes the queue`, async () => {
      harness.executeScript
        .mockResolvedValueOnce([{ result: "text/html" }])
        .mockResolvedValueOnce([{ result: undefined }])
        .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
      harness.sendMessage
        .mockResolvedValueOnce({ kind: "clip", ok: false, reason })
        .mockResolvedValueOnce({ kind: "queue", items: [] });

      click("clip-page");
      await confirmPreview();

      await vi.waitFor(() => expect(statusText()).toBe(message));
      await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(4));
      expect(harness.sendMessage).toHaveBeenNthCalledWith(4, { kind: "queue-list" });
    });
  }

  test("an unmapped reason falls back to Couldn't save this page.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage
      .mockResolvedValueOnce({ kind: "clip", ok: false, reason: "something_else" })
      .mockResolvedValueOnce({ kind: "queue", items: [] });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() => expect(statusText()).toBe("Couldn't save this page."));
  });

  // rate_limited is queued too, but the gateway is UP — it must not claim otherwise.
  test("rate_limited reports the busy status rather than the offline one", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage
      .mockResolvedValueOnce({ kind: "clip", ok: false, reason: "rate_limited", queued: true })
      .mockResolvedValueOnce({ kind: "queue", items: [] });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus is busy — queued, will retry shortly."),
    );
  });

  test("queued:true reports Saved offline — will sync when Nimbus is back.", async () => {
    harness.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
    harness.sendMessage
      .mockResolvedValueOnce({ kind: "clip", ok: false, reason: "unreachable", queued: true })
      .mockResolvedValueOnce({ kind: "queue", items: [] });

    click("clip-page");
    await confirmPreview();

    await vi.waitFor(() =>
      expect(statusText()).toBe("Saved offline — will sync when Nimbus is back."),
    );
  });
});

describe("showRelated", () => {
  test("injects the panel into the active tab and closes the popup", async () => {
    const closeSpy = vi.spyOn(window, "close").mockImplementation(() => undefined);

    click("show-related");

    await vi.waitFor(() => expect(closeSpy).toHaveBeenCalled());
    expect(harness.tabsQuery).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 1 },
      files: ["panel.js"],
    });

    closeSpy.mockRestore();
  });

  test("no active tab reports the system-page message and never closes the popup", async () => {
    const closeSpy = vi.spyOn(window, "close").mockImplementation(() => undefined);
    harness.tabsQuery.mockResolvedValueOnce([]);

    click("show-related");

    await vi.waitFor(() =>
      expect(statusText()).toBe("Nimbus can't show related on browser system pages."),
    );
    expect(closeSpy).not.toHaveBeenCalled();

    closeSpy.mockRestore();
  });
});

describe("queue rendering", () => {
  test("a non-empty queue response renders items and reveals the section", async () => {
    harness.sendMessage.mockResolvedValueOnce({
      kind: "queue",
      items: [
        { url: "https://ex.com/a", title: "A", queuedAt: 0, attempts: 0 },
        {
          url: "https://ex.com/b",
          title: "B",
          queuedAt: 0,
          attempts: 1,
          lastReason: "unreachable",
        },
      ],
    });

    click("queue-retry-all");

    await vi.waitFor(() =>
      expect(document.querySelectorAll("#queue-list .queue__item")).toHaveLength(2),
    );
    const section = document.getElementById("queue");
    expect(section instanceof HTMLElement && section.hidden).toBe(false);
    expect(document.getElementById("queue-count")?.textContent).toBe("2");
  });

  test("an empty queue response hides the section", async () => {
    const section = document.getElementById("queue");
    if (section instanceof HTMLElement) {
      section.hidden = false;
    }
    harness.sendMessage.mockResolvedValueOnce({ kind: "queue", items: [] });

    click("queue-retry-all");

    await vi.waitFor(() => {
      const el = document.getElementById("queue");
      expect(el instanceof HTMLElement && el.hidden).toBe(true);
    });
  });
});

describe("onQueueClick", () => {
  beforeEach(async () => {
    harness.sendMessage.mockResolvedValueOnce({
      kind: "queue",
      items: [{ url: "https://ex.com/a", title: "A", queuedAt: 0, attempts: 0 }],
    });
    click("queue-retry-all");
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#queue-list .queue__item")).toHaveLength(1),
    );
  });

  test("clicking Retry sends queue-retry with the entry's url", async () => {
    harness.sendMessage.mockResolvedValueOnce({ kind: "queue", items: [] });
    const retryButton = document.querySelector(".queue__retry");
    expect(retryButton).not.toBeNull();

    retryButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "queue-retry",
        url: "https://ex.com/a",
      }),
    );
  });

  test("clicking Remove sends queue-remove with the entry's url", async () => {
    harness.sendMessage.mockResolvedValueOnce({ kind: "queue", items: [] });
    const removeButton = document.querySelector(".queue__remove");
    expect(removeButton).not.toBeNull();

    removeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "queue-remove",
        url: "https://ex.com/a",
      }),
    );
  });

  test("clicking outside a button (the list itself) sends nothing new", async () => {
    const list = document.getElementById("queue-list");
    const callsBefore = harness.sendMessage.mock.calls.length;

    list?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    // Give any (incorrect) async handling a chance to run before asserting nothing changed.
    await Promise.resolve();
    expect(harness.sendMessage.mock.calls).toHaveLength(callsBefore);
  });

  test("retry-all sends queue-retry without a url", async () => {
    harness.sendMessage.mockResolvedValueOnce({ kind: "queue", items: [] });

    click("queue-retry-all");

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "queue-retry" }),
    );
  });
});

/** Stubs the two-step capture the way every existing clip test in this file does. */
function stubCapture(): void {
  harness.executeScript
    .mockResolvedValueOnce([{ result: "text/html" }])
    .mockResolvedValueOnce([{ result: undefined }])
    .mockResolvedValueOnce([{ result: ARTICLE_CAPTURE }]);
}

/**
 * Re-boots the popup against a different page, after the shared beforeEach,
 * and waits for the reboot's two load-time reads (the queue and the
 * never-clip-twice lookup) so a test's queued replies are not consumed by them.
 */
async function rebootWith(markup: string = FIXTURE): Promise<void> {
  const before = harness.sendMessage.mock.calls.length;
  document.body.innerHTML = markup;
  document.dispatchEvent(new Event("DOMContentLoaded"));
  await vi.waitFor(() =>
    expect(harness.sendMessage.mock.calls.length).toBeGreaterThanOrEqual(before + 2),
  );
}

function previewSection(): HTMLElement {
  const el = document.getElementById("preview");
  if (!(el instanceof HTMLElement)) {
    throw new Error("missing #preview");
  }
  return el;
}

function clipKinds(): string[] {
  return harness.sendMessage.mock.calls
    .map((c) => (c[0] as { kind?: string }).kind)
    .filter((k): k is string => k === "clip");
}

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
      tags: [],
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
});

describe("queue clicks that name no action", () => {
  beforeEach(async () => {
    harness.sendMessage.mockResolvedValueOnce({
      kind: "queue",
      items: [{ url: "https://ex.com/a", title: "A", queuedAt: 0, attempts: 0 }],
    });
    click("queue-retry-all");
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#queue-list .queue__item")).toHaveLength(1),
    );
  });

  // A button needs BOTH a url and one of the two action classes; one without
  // either is not a queue action, and a click on it must send nothing.
  test("a button with no url, or with neither action class, sends nothing", async () => {
    const list = document.getElementById("queue-list");
    const noUrl = document.createElement("button");
    noUrl.className = "queue__retry";
    const noAction = document.createElement("button");
    noAction.dataset["url"] = "https://ex.com/a";
    list?.append(noUrl, noAction);
    const callsBefore = harness.sendMessage.mock.calls.length;

    noUrl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    noAction.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();

    expect(harness.sendMessage.mock.calls).toHaveLength(callsBefore);
  });

  test("a synthetic non-mouse click on Retry is ignored", async () => {
    const callsBefore = harness.sendMessage.mock.calls.length;

    document.querySelector(".queue__retry")?.dispatchEvent(new Event("click", { bubbles: true }));
    await Promise.resolve();

    expect(harness.sendMessage.mock.calls).toHaveLength(callsBefore);
  });
});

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

function suggestionBox(): HTMLFieldSetElement {
  const el = document.getElementById("tag-suggestions");
  if (!(el instanceof HTMLFieldSetElement)) {
    throw new Error("missing #tag-suggestions");
  }
  return el;
}

function chipLabels(): string[] {
  return [...suggestionBox().querySelectorAll("button")].map((b) => b.textContent ?? "");
}

function tagsInput(): HTMLInputElement {
  const el = document.getElementById("tags");
  if (!(el instanceof HTMLInputElement)) {
    throw new Error("missing #tags");
  }
  return el;
}

function typeTags(value: string): void {
  tagsInput().value = value;
  tagsInput().dispatchEvent(new Event("input", { bubbles: true }));
}

describe("tag suggestion chips", () => {
  beforeEach(() => {
    harness.storage.set("tag-history", { v: 1, tags: ["runbook", "Runway", "oncall"] });
  });

  test("shows the remembered tags, most recent first", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toEqual(["runbook", "Runway", "oncall"]));
    expect(suggestionBox().hidden).toBe(false);
  });

  test("stays hidden with an empty history", async () => {
    harness.storage.delete("tag-history");
    await rebootWith();
    await new Promise((r) => setTimeout(r, 10));
    expect(suggestionBox().hidden).toBe(true);
    expect(chipLabels()).toEqual([]);
  });

  test("a failed history read leaves it hidden", async () => {
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "tag-history") {
        throw new Error("storage down");
      }
      return { [key]: harness.storage.get(key) };
    });
    await rebootWith();
    await new Promise((r) => setTimeout(r, 10));
    expect(suggestionBox().hidden).toBe(true);
  });

  test("clicking the fieldset itself, not a chip, leaves the field alone", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
    typeTags("keep");
    suggestionBox().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(tagsInput().value).toBe("keep");
  });

  test("typing narrows the chips and hides them when nothing matches", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
    typeTags("Run");
    expect(chipLabels()).toEqual(["runbook", "Runway"]);
    typeTags("zzz");
    expect(suggestionBox().hidden).toBe(true);
  });

  test("clicking a chip completes the fragment, re-renders and focuses the field", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
    typeTags("Run");
    suggestionBox().querySelector("button")?.click();
    expect(tagsInput().value).toBe("runbook, ");
    expect(chipLabels()).toEqual(["Runway", "oncall"]);
    expect(document.activeElement).toBe(tagsInput());
  });

  test("a chip rendered after a preview opened is disabled, then re-enabled", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "tag-history") {
        await gate;
      }
      return { [key]: harness.storage.get(key) };
    });
    try {
      await rebootWith();
      stubCapture();
      click("clip-page");
      await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
      release();
      await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
      expect(suggestionBox().disabled).toBe(true);
      click("preview-cancel");
      await vi.waitFor(() => expect(suggestionBox().disabled).toBe(false));
    } finally {
      release();
    }
  });

  test("a read that resolves after a newer boot is discarded", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reads = 0;
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key !== "tag-history") {
        return { [key]: harness.storage.get(key) };
      }
      reads += 1;
      if (reads === 1) {
        await gate;
        return { [key]: { v: 1, tags: ["stale"] } };
      }
      return { [key]: { v: 1, tags: ["fresh"] } };
    });
    try {
      await rebootWith();
      await rebootWith();
      await vi.waitFor(() => expect(chipLabels()).toEqual(["fresh"]));
      release();
      await gate;
      await vi.waitFor(() => expect(reads).toBe(2));
      await new Promise((r) => setTimeout(r, 0));
      expect(chipLabels()).toEqual(["fresh"]);
    } finally {
      release();
    }
  });

  test("a reboot clears the previous boot's chips while its read is pending", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
    harness.storageGet.mockImplementation(async (key: string) =>
      key === "tag-history" ? new Promise<never>(() => undefined) : { [key]: undefined },
    );
    await rebootWith();
    expect(suggestionBox().hidden).toBe(true);
    expect(chipLabels()).toEqual([]);
  });

  test("typing before the read resolves filters the late chips", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "tag-history") {
        await gate;
      }
      return { [key]: harness.storage.get(key) };
    });
    try {
      await rebootWith();
      typeTags("on");
      expect(suggestionBox().hidden).toBe(true);
      release();
      await vi.waitFor(() => expect(chipLabels()).toEqual(["oncall"]));
    } finally {
      release();
    }
  });

  test("works when the fieldset is absent from the page", async () => {
    await rebootWith(FIXTURE.replace(/<fieldset id="tag-suggestions"[^>]*><\/fieldset>/, ""));
    typeTags("a");
    expect(document.getElementById("tag-suggestions")).toBeNull();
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
      tags: [],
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
      bookmark: { kind: "clip", ok: false, reason: "unreachable", queued: true },
    });
    harness.sendMessage.mockClear();

    click("clip-page");

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "queue-list" }),
    );
    expect(button("clip-page").textContent).toBe("Update clip");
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
