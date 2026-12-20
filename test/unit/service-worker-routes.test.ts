// test/unit/service-worker-routes.test.ts
//
// Message-router arms of src/background/service-worker.ts that service-worker.test.ts
// does not drive: the DORA page's three kinds, and the "answer anyway" catch of
// the routes whose handler is rejected by a failing store. Same method: install
// a fresh chrome mock, import the worker, and send through the harness.
import { afterEach, describe, expect, test, vi } from "vitest";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

const conn = { origin: "http://127.0.0.1:8765", token: "tok-abc", label: "chrome", pairedAt: 1 };

let harness: ChromeHarness;
const originalFetch = globalThis.fetch;

async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

async function load(seed?: (h: ChromeHarness) => void): Promise<void> {
  harness = installChromeMock();
  seed?.(harness);
  vi.resetModules();
  await import("../../src/background/service-worker.ts");
  await settle();
}

/** Every storage read fails from now on, as a profile with a broken store does. */
function breakStorage(): void {
  harness.storageGet.mockRejectedValue(new Error("storage unavailable"));
}

afterEach(() => {
  harness.restore();
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("the DORA page's messages", () => {
  test("dora-metrics unpaired answers not_paired without a fetch", async () => {
    await load();
    globalThis.fetch = vi.fn();
    const res = await harness.emitMessage({ kind: "dora-metrics", serviceId: "web", range: "13w" });
    expect(res).toEqual({ kind: "dora-metrics", ok: false, reason: "not_paired" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("metrics-stats unpaired answers not_paired without a fetch", async () => {
    await load();
    globalThis.fetch = vi.fn();
    const res = await harness.emitMessage({
      kind: "metrics-stats",
      serviceId: "web",
      range: "13w",
      metric: "mttr",
    });
    expect(res).toEqual({ kind: "metrics-stats", ok: false, reason: "not_paired" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("dora-metrics paired reads the paired gateway", async () => {
    // Before the import: the worker's deps hold the fetch they were built with.
    globalThis.fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 500 }));
    await load((h) => h.storage.set("connection", conn));
    const res = (await harness.emitMessage({
      kind: "dora-metrics",
      serviceId: "web",
      range: "13w",
    })) as { kind: string; ok: boolean };
    expect(res.kind).toBe("dora-metrics");
    expect(res.ok).toBe(false);
    const [url] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(url.startsWith("http://127.0.0.1:8765/")).toBe(true);
    expect(url).toContain("web");
  });

  test("a store that fails mid-request still answers dora-metrics with server_error", async () => {
    await load();
    breakStorage();
    const res = await harness.emitMessage({ kind: "dora-metrics", serviceId: "web", range: "13w" });
    expect(res).toEqual({ kind: "dora-metrics", ok: false, reason: "server_error" });
  });

  test("a store that fails mid-request still answers metrics-stats with server_error", async () => {
    await load();
    breakStorage();
    const res = await harness.emitMessage({
      kind: "metrics-stats",
      serviceId: "web",
      range: "13w",
      metric: "mttr",
    });
    expect(res).toEqual({ kind: "metrics-stats", ok: false, reason: "server_error" });
  });

  test("open-dora opens the metrics page for that service in a tab and sends no reply", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "open-dora", serviceId: "web" });
    expect(res).toBeUndefined();
    await settle();
    expect(harness.tabsCreate).toHaveBeenCalledTimes(1);
    expect(harness.tabsCreate).toHaveBeenCalledWith({
      url: "chrome-extension://mock/dora.html?service=web",
    });
  });
});

describe("a route whose handler is rejected by a failing store still answers", () => {
  test("clip-lookup answers state none", async () => {
    await load();
    breakStorage();
    const res = await harness.emitMessage({
      kind: "clip-lookup",
      pageUrl: "https://github.com/acme/web/pull/482",
    });
    expect(res).toEqual({ kind: "clip-lookup", state: "none" });
  });

  test("brief-panel-latest answers failed server_error", async () => {
    await load();
    breakStorage();
    const res = await harness.emitMessageFromTab(
      { kind: "brief-panel-latest", pageUrl: "https://github.com/acme/web/pull/482" },
      7,
    );
    expect(res).toEqual({ kind: "failed", reason: "server_error" });
  });
});

describe("the clip-pdf route", () => {
  const PDF = "https://ex.com/paper.pdf";
  const request = { kind: "clip-pdf", tabId: 7, expectedUrl: PDF, tags: ["a"] };
  const wire = { id: "c1", status: "created", pages: 2, truncated: false };

  function seedTab(h: ChromeHarness): void {
    h.storage.set("connection", conn);
    h.tabsGet.mockResolvedValue({ url: PDF, title: "Paper" });
  }

  test("a content script's clip-pdf gets no reply and does no work", async () => {
    globalThis.fetch = vi.fn();
    await load(seedTab);
    const res = await harness.emitMessageFromTab(request, 7);
    expect(res).toBeUndefined();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(harness.tabsGet).not.toHaveBeenCalled();
  });

  test("an extension page's clip-pdf posts the PDF route and answers the success", async () => {
    globalThis.fetch = vi.fn(async () => Response.json(wire));
    await load(seedTab);
    const res = await harness.emitMessage(request);
    expect(res).toEqual({
      kind: "clip-pdf",
      ok: true,
      success: { status: "created", pages: 2, truncated: false },
    });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://127.0.0.1:8765/v1/clips/pdf");
    expect(JSON.parse(String(init.body))).toEqual(
      expect.objectContaining({ url: PDF, tags: ["a"] }),
    );
  });

  test("a failure carries reason top-level, and a 401 marks the pairing stale", async () => {
    globalThis.fetch = vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 }));
    await load(seedTab);
    const res = await harness.emitMessage(request);
    expect(res).toEqual({ kind: "clip-pdf", ok: false, reason: "unauthorized" });
    await settle();
    expect((harness.storage.get("connection") as { stale?: boolean }).stale).toBe(true);
  });

  test("a PDF save drops a queued bookmark of the same URL, so a later flush cannot overwrite it", async () => {
    const queued = (url: string): unknown => ({
      payload: { url, title: "t", mode: "article", body: url, tags: [], capturedAt: 1 },
      queuedAt: 1,
      attempts: 1,
      lastReason: "unreachable",
    });
    // The gateway takes PDFs but is failing ordinary clips, so the startup drain
    // leaves both entries queued.
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) =>
      String(url).endsWith("/v1/clips/pdf")
        ? Response.json(wire)
        : new Response("", { status: 503 }),
    );
    await load((h) => {
      seedTab(h);
      h.storage.set("clipQueue", [queued(PDF), queued("https://ex.com/other")]);
    });
    const urls = (): unknown =>
      (harness.storage.get("clipQueue") as { payload: { url: string } }[]).map(
        (e) => e.payload.url,
      );
    expect(urls()).toEqual([PDF, "https://ex.com/other"]);
    await harness.emitMessage(request);
    await settle();
    expect(urls()).toEqual(["https://ex.com/other"]);
  });

  test("a 401 that lands after a re-pair leaves the new pairing unmarked", async () => {
    const fresh = { ...conn, token: "tok-new", pairedAt: 2 };
    globalThis.fetch = vi.fn(async () => {
      harness.storage.set("connection", fresh);
      return Response.json({ error: "unauthorized" }, { status: 401 });
    });
    await load(seedTab);
    await harness.emitMessage(request);
    await settle();
    expect(harness.storage.get("connection")).toEqual(fresh);
  });

  test("a success that lands after a re-pair records nothing on the new pairing", async () => {
    const fresh = { ...conn, token: "tok-new", pairedAt: 2, stale: true };
    globalThis.fetch = vi.fn(async () => {
      harness.storage.set("connection", fresh);
      return Response.json(wire);
    });
    await load(seedTab);
    await harness.emitMessage(request);
    await settle();
    expect(harness.storage.get("connection")).toEqual(fresh);
  });

  test("a bookmark fallback that lands after a re-pair records nothing on the new pairing", async () => {
    const fresh = { ...conn, token: "tok-new", pairedAt: 2, stale: true };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).endsWith("/v1/clips/pdf")) {
        return Response.json({ error: "not_pdf" }, { status: 422 });
      }
      harness.storage.set("connection", fresh);
      return Response.json({ id: "b1", status: "created" });
    });
    await load(seedTab);
    const res = await harness.emitMessage(request);
    expect(res).toMatchObject({ ok: false, bookmark: { ok: true } });
    await settle();
    expect(harness.storage.get("connection")).toEqual(fresh);
  });

  test("a bookmark 401 that lands after a re-pair leaves the new pairing unmarked", async () => {
    const fresh = { ...conn, token: "tok-new", pairedAt: 2 };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).endsWith("/v1/clips/pdf")) {
        return Response.json({ error: "not_pdf" }, { status: 422 });
      }
      harness.storage.set("connection", fresh);
      return Response.json({ error: "unauthorized" }, { status: 401 });
    });
    await load(seedTab);
    const res = await harness.emitMessage(request);
    expect(res).toMatchObject({ ok: false, bookmark: { ok: false, reason: "unauthorized" } });
    await settle();
    expect(harness.storage.get("connection")).toEqual(fresh);
  });

  test("a tab that moved answers tab_changed and sends nothing", async () => {
    globalThis.fetch = vi.fn();
    await load(seedTab);
    harness.tabsGet.mockResolvedValue({ url: "https://ex.com/other.pdf", title: "x" });
    const res = await harness.emitMessage(request);
    expect(res).toEqual({ kind: "clip-pdf", ok: false, reason: "tab_changed" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a failing store still answers server_error", async () => {
    globalThis.fetch = vi.fn();
    await load(seedTab);
    breakStorage();
    const res = await harness.emitMessage(request);
    expect(res).toEqual({ kind: "clip-pdf", ok: false, reason: "server_error" });
  });
});

describe("the clip-pdf-page route (the panel's save on a PDF tab)", () => {
  const PDF = "https://ex.com/paper.pdf";
  const request = { kind: "clip-pdf-page", expectedUrl: PDF };
  const wire = { id: "c1", status: "created", pages: 2, truncated: false };

  /** The probe reads `document.contentType`; capture.js and the panel are files. */
  function probeAnswers(h: ChromeHarness, contentType: string): void {
    h.executeScript.mockImplementation(async (opts: { func?: unknown }) => [
      { result: opts.func === undefined ? undefined : contentType },
    ]);
  }

  function seedPdfTab(h: ChromeHarness): void {
    h.storage.set("connection", conn);
    h.tabsGet.mockResolvedValue({ url: PDF, title: "Paper" });
    probeAnswers(h, "application/pdf");
  }

  function fetchCalls(): [string, RequestInit][] {
    return (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit][];
  }

  test("an extension page gets no reply and causes no work", async () => {
    globalThis.fetch = vi.fn();
    await load(seedPdfTab);
    harness.executeScript.mockClear();
    const res = await harness.emitMessageFromExtensionTab(request, 7, 0);
    expect(res).toBeUndefined();
    await settle();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(harness.tabsGet).not.toHaveBeenCalled();
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("a sub-frame gets no reply and causes no work", async () => {
    globalThis.fetch = vi.fn();
    await load(seedPdfTab);
    harness.executeScript.mockClear();
    const res = await harness.emitMessageFromTab(request, 7, 1);
    expect(res).toBeUndefined();
    await settle();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(harness.tabsGet).not.toHaveBeenCalled();
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("a sender with no frame id gets no reply", async () => {
    globalThis.fetch = vi.fn();
    await load(seedPdfTab);
    const res = await harness.emitMessageFromTab(request, 7);
    expect(res).toBeUndefined();
    await settle();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("the top frame saves the tab's PDF and answers a clip-pdf success", async () => {
    globalThis.fetch = vi.fn(async () => Response.json(wire));
    await load(seedPdfTab);
    const res = await harness.emitMessageFromTab(request, 7, 0);
    expect(res).toEqual({
      kind: "clip-pdf",
      ok: true,
      success: { status: "created", pages: 2, truncated: false },
    });
    const [url, init] = fetchCalls()[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8765/v1/clips/pdf");
    expect(JSON.parse(String(init.body)).url).toBe(PDF);
  });

  test("the URL posted is the tab's, never one the message carries", async () => {
    globalThis.fetch = vi.fn(async () => Response.json(wire));
    await load(seedPdfTab);
    await harness.emitMessageFromTab(
      { ...request, url: "https://evil/x.pdf", tabId: 3, tags: ["x"] },
      7,
      0,
    );
    const body = JSON.parse(String((fetchCalls()[0] as [string, RequestInit])[1].body));
    expect(body.url).toBe(PDF);
    expect(body.tags).toBeUndefined();
    expect(harness.tabsGet).toHaveBeenCalledWith(7);
    expect(harness.tabsGet).not.toHaveBeenCalledWith(3);
  });

  test("a re-probe that is not application/pdf answers tab_changed, with no gateway call and no bookmark", async () => {
    globalThis.fetch = vi.fn();
    await load((h) => {
      seedPdfTab(h);
      probeAnswers(h, "text/html");
    });
    const res = await harness.emitMessageFromTab(request, 7, 0);
    expect(res).toEqual({ kind: "clip-pdf", ok: false, reason: "tab_changed" });
    await settle();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a live URL that differs from expectedUrl answers tab_changed", async () => {
    globalThis.fetch = vi.fn();
    await load(seedPdfTab);
    harness.tabsGet.mockResolvedValue({ url: "https://ex.com/other.pdf", title: "x" });
    const res = await harness.emitMessageFromTab(request, 7, 0);
    expect(res).toEqual({ kind: "clip-pdf", ok: false, reason: "tab_changed" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("tags are never remembered — on a success or on the bookmark fallback", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) =>
      String(url).endsWith("/v1/clips/pdf")
        ? Response.json({ error: "not_pdf" }, { status: 422 })
        : Response.json({ id: "b1", status: "created" }),
    );
    await load(seedPdfTab);
    const res = await harness.emitMessageFromTab({ ...request, tags: ["x"] }, 7, 0);
    expect(res).toMatchObject({ kind: "clip-pdf", ok: false, bookmark: { ok: true } });
    await settle();
    expect(harness.storage.has("tag-history")).toBe(false);
    const bookmarkBody = JSON.parse(String((fetchCalls()[1] as [string, RequestInit])[1].body));
    expect(bookmarkBody.tags ?? []).toEqual([]);
  });

  test("a 200 removes a queued bookmark of the same page", async () => {
    const queued = (url: string): unknown => ({
      payload: { url, title: "t", mode: "article", body: url, tags: [], capturedAt: 1 },
      queuedAt: 1,
      attempts: 1,
      lastReason: "unreachable",
    });
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) =>
      String(url).endsWith("/v1/clips/pdf")
        ? Response.json(wire)
        : new Response("", { status: 503 }),
    );
    await load((h) => {
      seedPdfTab(h);
      h.storage.set("clipQueue", [queued(PDF), queued("https://ex.com/other")]);
    });
    const urls = (): unknown =>
      (harness.storage.get("clipQueue") as { payload: { url: string } }[]).map(
        (e) => e.payload.url,
      );
    expect(urls()).toEqual([PDF, "https://ex.com/other"]);
    await harness.emitMessageFromTab(request, 7, 0);
    await settle();
    expect(urls()).toEqual(["https://ex.com/other"]);
  });

  test("a 401 that lands after a re-pair leaves the new pairing unmarked", async () => {
    const fresh = { ...conn, token: "tok-new", pairedAt: 2 };
    globalThis.fetch = vi.fn(async () => {
      harness.storage.set("connection", fresh);
      return Response.json({ error: "unauthorized" }, { status: 401 });
    });
    await load(seedPdfTab);
    const res = await harness.emitMessageFromTab(request, 7, 0);
    expect(res).toEqual({ kind: "clip-pdf", ok: false, reason: "unauthorized" });
    await settle();
    expect(harness.storage.get("connection")).toEqual(fresh);
  });

  test("a failing store still answers server_error", async () => {
    globalThis.fetch = vi.fn();
    await load(seedPdfTab);
    breakStorage();
    const res = await harness.emitMessageFromTab(request, 7, 0);
    expect(res).toEqual({ kind: "clip-pdf", ok: false, reason: "server_error" });
  });

  test("a content script's top-frame clip-pdf is still refused", async () => {
    globalThis.fetch = vi.fn();
    await load(seedPdfTab);
    const res = await harness.emitMessageFromTab(
      { kind: "clip-pdf", tabId: 7, expectedUrl: PDF, tags: [] },
      7,
      0,
    );
    expect(res).toBeUndefined();
    await settle();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
