// Briefs started and read from the in-page panel.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChromeHarness, installChromeMock } from "../helpers/chrome-mock.ts";
import { REPORT, settle, storedRun } from "./brief-fixtures.ts";

// The worker's OWN poll loop for a brief run: armed when a run goes `running`,
// driven by `setTimeout` (the alarm is only the eviction net), and bound to the
// pairing it started under. Fake timers go on AFTER the import has settled —
// the startup sequence relies on real ticks.
describe("service worker brief poll loop", () => {
  const ORIGIN = "http://127.0.0.1:8765";
  const BRIEF_POLL_ALARM = "nimbus-brief-poll";
  const PAGE = "https://example.com/a";
  const START = {
    kind: "brief-start",
    question: "What changed?",
    picks: [{ kind: "passages", url: PAGE }],
    useIndex: false,
  };
  const originalFetch = globalThis.fetch;
  let harness: ChromeHarness;

  function json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  /**
   * The five brief routes, answered in order. Each GET of the run consumes the
   * next entry of `polls` (the last repeats); `gate`, when given, holds the GET
   * at that index until released.
   */
  function stubGateway(polls: readonly unknown[], gate?: { at: number; until: Promise<void> }) {
    let pollIndex = 0;
    const gets: string[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      if (method === "POST" && u === `${ORIGIN}/v1/briefs`) {
        return json(200, { id: "b1", expected: 1 });
      }
      if (u === `${ORIGIN}/v1/briefs/b1/sources`) {
        return json(200, { received: 1, expected: 1 });
      }
      if (u === `${ORIGIN}/v1/briefs/b1/run`) {
        return json(200, {});
      }
      if (u === `${ORIGIN}/v1/briefs/b1/save`) {
        return json(200, { itemId: "brief-item-1" });
      }
      if (method === "GET" && u === `${ORIGIN}/v1/briefs/b1`) {
        const index = pollIndex;
        pollIndex += 1;
        gets.push(u);
        if (gate !== undefined && gate.at === index) {
          await gate.until;
        }
        return json(200, polls[Math.min(index, polls.length - 1)]);
      }
      return json(404, {});
    }) as unknown as typeof fetch;
    return gets;
  }

  /** Every `brief-state` the worker broadcast, in order. */
  function broadcasts(): Array<{ kind: string }> {
    return harness.sendMessage.mock.calls
      .map((c) => c[0] as { kind?: string; state?: { kind: string } })
      .filter((m) => m.kind === "brief-state" && m.state !== undefined)
      .map((m) => m.state as { kind: string });
  }

  async function bootPaired(): Promise<void> {
    harness.storage.set("connection", {
      origin: ORIGIN,
      token: "tok",
      label: "chrome",
      pairedAt: 1,
    });
    harness.storage.set("passages", [{ url: PAGE, title: "A", text: "collected words", at: 100 }]);
    await import("../../../src/background/service-worker.ts");
    await settle();
    vi.useFakeTimers();
  }

  beforeEach(() => {
    harness = installChromeMock();
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    harness.restore();
  });
  describe("the panel route (Phase 1.1)", () => {
    const PANEL_START = {
      kind: "brief-panel-start",
      question: "What does this change do?",
      useIndex: false,
      pageUrl: PAGE,
    };

    function briefFetches(): string[] {
      const f = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
      return f.mock.calls
        .map((c) => String(c[0]))
        .filter((u) => u.startsWith(`${ORIGIN}/v1/briefs`));
    }

    function captureTabAt(url: string): void {
      harness.tabsQuery.mockResolvedValue([{ id: 4, url, title: "A" }]);
      harness.tabsGet.mockResolvedValue({ url });
      harness.executeScript.mockResolvedValueOnce([{ result: undefined }]).mockResolvedValueOnce([
        {
          result: { url, title: "A", mode: "article", body: "the tab body", readableFound: true },
        },
      ]);
    }

    function storedPhase(id: string): string | undefined {
      const runs = harness.storage.get("briefRuns") as Record<string, { phase: { kind: string } }>;
      return runs[id]?.phase.kind;
    }

    it("refuses without a sender tab, and never reaches the gateway", async () => {
      stubGateway([{ status: "running" }]);
      await bootPaired();
      expect(await harness.emitMessage(PANEL_START)).toMatchObject({
        kind: "failed",
        reason: "no_sources",
      });
      expect(briefFetches()).toEqual([]);
    });

    it("refuses when the tab's url cannot be read", async () => {
      stubGateway([{ status: "running" }]);
      harness.tabsGet.mockResolvedValue({});
      await bootPaired();
      expect(await harness.emitMessageFromTab(PANEL_START, 4)).toMatchObject({
        reason: "no_sources",
      });
      expect(briefFetches()).toEqual([]);
    });

    it("refuses when the tab has moved on from the panel's page", async () => {
      stubGateway([{ status: "running" }]);
      harness.tabsGet.mockResolvedValue({ url: "https://example.com/elsewhere" });
      await bootPaired();
      expect(await harness.emitMessageFromTab(PANEL_START, 4)).toEqual({
        kind: "failed",
        reason: "url-changed",
      });
      expect(briefFetches()).toEqual([]);
    });

    it("refuses an invalid payload", async () => {
      await bootPaired();
      expect(await harness.emitMessageFromTab({ ...PANEL_START, useIndex: "no" }, 4)).toEqual({
        kind: "failed",
        reason: "invalid_request",
      });
    });

    it("runs a panel brief to done, stamped panel, without one broadcast", async () => {
      stubGateway([
        { status: "running" },
        { status: "running" },
        { status: "done", report: REPORT },
      ]);
      captureTabAt(PAGE);
      const puts: Array<Record<string, unknown>> = [];
      harness.storageSet.mockImplementation(async (items: Record<string, unknown>) => {
        const runs = items["briefRuns"] as Record<string, Record<string, unknown>> | undefined;
        const b1 = runs?.["b1"];
        if (b1 !== undefined) {
          puts.push(b1);
        }
        for (const [k, v] of Object.entries(items)) {
          harness.storage.set(k, v);
        }
      });
      await bootPaired();

      expect(await harness.emitMessageFromTab(PANEL_START, 4)).toEqual({
        kind: "running",
        id: "b1",
      });
      const f = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
      const create = f.mock.calls.find((c) => String(c[0]) === `${ORIGIN}/v1/briefs`) as [
        string,
        RequestInit,
      ];
      expect(JSON.parse(String(create[1].body)).sources).toEqual([{ url: PAGE, title: "A" }]);
      // The panel's Ask is asked from the tab in view: interactive, unlike a brief.
      expect(harness.executeScript).toHaveBeenCalledWith(
        expect.objectContaining({
          target: { tabId: 4 },
          args: ["article", "readable", { interactive: true, transcriptLang: "browser" }],
        }),
      );
      expect(harness.executeScript).not.toHaveBeenCalledWith(
        expect.objectContaining({ args: expect.arrayContaining([{ interactive: false }]) }),
      );
      const phases = puts.map((p) => (p["phase"] as { kind: string }).kind);
      expect(phases.slice(0, 2)).toEqual(["feeding", "running"]);
      expect(puts.every((p) => p["surface"] === "panel")).toBe(true);

      await vi.advanceTimersByTimeAsync(500);
      await vi.advanceTimersByTimeAsync(1000);
      expect(storedPhase("b1")).toBe("done");
      expect(broadcasts()).toEqual([]);
    });

    it("a page brief-start still broadcasts running and its end", async () => {
      stubGateway([{ status: "running" }, { status: "done", report: REPORT }]);
      await bootPaired();
      await harness.emitMessage(START);
      await vi.advanceTimersByTimeAsync(500);
      const kinds = broadcasts().map((s) => s.kind);
      expect(kinds).toContain("running");
      expect(kinds.at(-1)).toBe("done");
    });

    it("a tick whose run is gone polls nothing and broadcasts nothing", async () => {
      const gets = stubGateway([{ status: "running" }]);
      await bootPaired();
      await harness.emitMessage(START);
      harness.storage.set("briefRuns", {});
      harness.sendMessage.mockClear();
      await vi.advanceTimersByTimeAsync(500);
      expect(gets).toHaveLength(1);
      expect(broadcasts()).toEqual([]);
      // The id was freed: the alarm picks a run of that id up again.
      harness.storage.set("briefRuns", { b1: storedRun("b1", "running", Date.now()) });
      harness.emitAlarm(BRIEF_POLL_ALARM);
      await vi.advanceTimersByTimeAsync(0);
      expect(gets).toHaveLength(2);
    });

    it("a tick whose handler finds the run gone broadcasts no idle", async () => {
      stubGateway([{ status: "running" }]);
      await bootPaired();
      await harness.emitMessage(START);
      harness.sendMessage.mockClear();
      // The tick reads the run (present), then the handler reads it again (gone).
      let reads = 0;
      harness.storageGet.mockImplementation(async (key: string) => {
        if (key === "briefRuns") {
          reads += 1;
          if (reads > 1) {
            return { briefRuns: {} };
          }
        }
        return { [key]: harness.storage.get(key) };
      });
      await vi.advanceTimersByTimeAsync(500);
      expect(reads).toBeGreaterThan(1);
      expect(broadcasts()).toEqual([]);
    });

    it("the alarm resumes a running panel run and settles it silently", async () => {
      const gets = stubGateway([{ status: "done", report: REPORT }]);
      harness.storage.set("briefRuns", {
        b1: storedRun("b1", "running", Date.now(), {
          surface: "panel",
          declared: [{ url: PAGE, title: "A" }],
        }),
      });
      await bootPaired();
      harness.emitAlarm(BRIEF_POLL_ALARM);
      await vi.advanceTimersByTimeAsync(0);
      expect(gets).toHaveLength(1);
      expect(storedPhase("b1")).toBe("done");
      expect(broadcasts()).toEqual([]);
    });

    it("brief-panel-latest answers the page's newest panel run, or null", async () => {
      harness.storage.set("briefRuns", {
        b1: storedRun("b1", "running", Date.now(), {
          surface: "panel",
          declared: [{ url: PAGE, title: "A" }],
        }),
      });
      harness.tabsGet.mockResolvedValue({ url: PAGE });
      await bootPaired();
      const res = (await harness.emitMessageFromTab(
        { kind: "brief-panel-latest", pageUrl: PAGE },
        4,
      )) as { run: { id: string } | null };
      expect(res.run?.id).toBe("b1");
      expect(
        await harness.emitMessageFromTab({ kind: "brief-panel-latest", pageUrl: "data:x" }, 4),
      ).toEqual({ run: null });
    });

    it("brief-panel-latest answers only about the sender tab's own page", async () => {
      harness.storage.set("briefRuns", {
        b1: storedRun("b1", "running", Date.now(), {
          surface: "panel",
          declared: [{ url: PAGE, title: "A" }],
        }),
      });
      harness.tabsGet.mockResolvedValue({ url: "https://example.com/elsewhere" });
      await bootPaired();
      const latest = { kind: "brief-panel-latest", pageUrl: PAGE };
      expect(await harness.emitMessageFromTab(latest, 4)).toEqual({ run: null });
      expect(await harness.emitMessage(latest)).toEqual({ run: null });
    });
  });
});
