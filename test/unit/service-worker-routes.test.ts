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
