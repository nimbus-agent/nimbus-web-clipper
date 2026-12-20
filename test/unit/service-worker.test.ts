// test/unit/service-worker.test.ts
//
// Drives src/background/service-worker.ts — the message router + alarm/command
// listeners + startup sequence — end to end through the fake `chrome` surface.
// Importing the module registers its listeners against `globalThis.chrome`, so
// each test installs a FRESH chrome mock and resets the module cache *before*
// importing, then drives the freshly-registered listeners via the harness.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { StoredRun } from "../../src/background/agent-run-store.ts";
import { addNavigationListener } from "../../src/browser/tabs.ts";
import { QUEUED_TEXT } from "../../src/shared/clip-messages.ts";
import type { QueuedClip } from "../../src/shared/queue.ts";
import type { CaptureResult, Connection } from "../../src/shared/types.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

// Real storage keys (see connection-store.ts / clip-queue-store.ts) and the
// alarm names. FLUSH_ALARM is a local const in service-worker.ts, not
// exported, so it's mirrored here as a literal; AGENT_POLL_ALARM IS exported
// but is mirrored the same way for consistency with FLUSH_ALARM's convention.
const FLUSH_ALARM = "flush-clip-queue";
const AGENT_POLL_ALARM = "nimbus-agent-poll";
const CONNECTION_KEY = "connection";
const QUEUE_KEY = "clipQueue";
// Mirrored the same way: a local const in passage-store.ts, not exported.
const PASSAGES_KEY = "passages";

const conn: Connection = {
  origin: "http://127.0.0.1:8765",
  token: "tok-abc",
  label: "chrome",
  pairedAt: 1,
};

const capture: CaptureResult = {
  url: "https://ex.com/p",
  title: "T",
  mode: "article",
  body: "b",
  readableFound: true,
};

function queued(url: string): QueuedClip {
  return {
    payload: { url, title: url, mode: "article", body: "b", tags: [], capturedAt: 1 },
    queuedAt: 1,
    attempts: 0,
  };
}

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Flush pending promise chains that aren't awaited by the caller (alarm/command
 * listeners, the fire-and-forget startup sequence). Real macrotask ticks — not
 * fake timers — so every layer of chained storage/fetch awaits gets a turn. */
async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

let harness: ChromeHarness;
const originalFetch = globalThis.fetch;

/** Install a fresh chrome mock, optionally seed its storage BEFORE the module
 * is imported (so the fire-and-forget startup sequence sees it), reset the
 * module cache, import the service worker (registering its listeners against
 * the fresh mock), and let the startup sequence settle. */
async function load(seed?: (h: ChromeHarness) => void): Promise<ChromeHarness> {
  harness = installChromeMock();
  seed?.(harness);
  vi.resetModules();
  await import("../../src/background/service-worker.ts");
  await settle();
  return harness;
}

// Every REAL timer a test schedules, so afterEach can cancel the ones still
// pending. vi.resetModules() gives each test a fresh worker module, but the
// previous one is not torn down: its timers keep running, and they reach
// `chrome.*` through the global — which by then is the NEXT test's mock. The
// quick-clip toast's 1.5 s badge restore (feedback.ts) is the one that bit: it
// fired mid-way through a later rate-limit test and ran the old module's
// syncQueueState against that test's queue and pause, adding a delayed alarm
// write the test (rightly) says must not happen. Whether it landed inside that
// test depended only on how long the tests between took, so it failed under
// full-suite load and passed alone. Fake timers need no tracking: uninstalling
// them drops whatever they still hold.
const realSetTimeout = globalThis.setTimeout;
const pendingRealTimers = new Set<ReturnType<typeof setTimeout>>();

beforeEach(() => {
  globalThis.setTimeout = ((
    handler: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    const id = realSetTimeout(
      (...a: unknown[]) => {
        pendingRealTimers.delete(id);
        handler(...a);
      },
      ms,
      ...args,
    );
    pendingRealTimers.add(id);
    return id;
  }) as typeof setTimeout;
});

afterEach(() => {
  harness.restore();
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
  // vi.restoreAllMocks() does NOT reset timers. Restoring here — rather than as
  // each fake-timer test's own last statement — means a test that fails (and
  // exits before reaching that statement) does not leave Date/setTimeout faked
  // for every test that runs after it.
  vi.useRealTimers();
  for (const id of pendingRealTimers) {
    clearTimeout(id);
  }
  pendingRealTimers.clear();
  globalThis.setTimeout = realSetTimeout;
});

describe("message routing — success shapes", () => {
  test("unrecognized message kind is not handled (listener returns false, resolves undefined)", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "ping" });
    expect(res).toBeUndefined();
  });

  test("clip: not paired → not_paired without a fetch, and still syncs the badge", async () => {
    await load();
    globalThis.fetch = vi.fn();
    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });
    expect(res).toEqual({ kind: "clip", ok: false, reason: "not_paired" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "" });
  });

  test("clip: paired + gateway 200 → created, bookmarked=false for a readable article", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: ["a"] });

    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: false });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/v1/clips",
      expect.objectContaining({ method: "POST" }),
    );
  });

  test("clip: paired + gateway unreachable → queues the clip and ensures the flush alarm", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.alarmsCreate.mockClear();
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(res).toEqual({ kind: "clip", ok: false, reason: "unreachable", queued: true });
    const stored = harness.storage.get(QUEUE_KEY) as QueuedClip[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.payload.url).toBe(capture.url);
    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, { periodInMinutes: 1 });
  });

  test("related: not paired → not_paired without a fetch", async () => {
    await load();
    globalThis.fetch = vi.fn();
    const res = await harness.emitMessage({ kind: "related", title: "T" });
    expect(res).toEqual({ kind: "related", ok: false, reason: "not_paired" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("related: paired + gateway 200 → returns items", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const hit = { id: "1", title: "Doc", service: "drive", snippet: "…", url: null };
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { items: [hit] }));

    const res = await harness.emitMessage({ kind: "related", title: "T" });

    expect(res).toEqual({ kind: "related", ok: true, items: [hit] });
  });

  test("routes a recognise request and answers with a recognition", async () => {
    await load();
    const res = await harness.emitMessage({
      kind: "recognise",
      pageUrl: "https://github.com/acme/web/pull/482",
    });
    expect(res).toMatchObject({
      kind: "recognition",
      ok: true,
      recognition: { ok: true, kind: "pr" },
    });
  });

  // The catch branch: `getOrigins()` reads chrome.storage.local, and that read
  // can fail (the recogniser itself cannot throw). The response must report the
  // failure honestly rather than fabricate an `{ok:false}` recognition a future
  // navigation watcher could not tell apart from a genuinely unrecognised page.
  test("recognise: a storage read failure answers ok:false, never a fabricated recognition", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("storage unavailable"));

    const res = await harness.emitMessage({
      kind: "recognise",
      pageUrl: "https://github.com/acme/web/pull/482",
    });

    expect(res).toEqual({ kind: "recognition", ok: false, reason: "server_error" });
  });

  // No resolve — an unrecognised page has no item. Paired, the ONE request is the
  // roster read, so a summoned lane can be offered on a page no recogniser knows.
  test("resolve: an unrecognised page reads the roster and nothing else", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ agents: ["huddle", "glossary"], version: "9.0.0" }), {
          status: 200,
        }),
    );

    const res = await harness.emitMessage({
      kind: "resolve",
      pageUrl: "https://example.com/nope",
    });

    expect(res).toEqual({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
      offeredLanes: ["glossary", "huddle"],
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(globalThis.fetch).mock.calls[0]?.[0])).toMatch(/\/v1\/agents$/);
  });

  test("resolve: a recognised page GETs the address-bar URL and returns the outcome", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    // A FRESH Response per call, not one shared instance. `handleResolve` issues
    // the resolve and the `GET /v1/agents` roster read concurrently, and a
    // `Response` body can be consumed exactly once — a single `mockResolvedValue`
    // hands both reads the same object, so whichever lands second reads a used
    // body and the resolve reports a failure it never had.
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async () =>
        jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } }),
      );

    const res = await harness.emitMessage({
      kind: "resolve",
      pageUrl: "https://github.com/acme/web/pull/1/files",
    });

    expect(res).toMatchObject({
      kind: "resolve",
      ok: true,
      outcome: { kind: "found", matchKind: "exact", item: { ...item, modifiedAt: 5 } },
    });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `http://127.0.0.1:8765/v1/items/resolve?url=${encodeURIComponent("https://github.com/acme/web/pull/1/files")}`,
    );
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["authorization"]).toBe("Bearer tok-abc");
  });

  test("resolve: a gateway 404 is unsupported, and the recognition survives", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(404, {}));

    const res = await harness.emitMessage({
      kind: "resolve",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(res).toMatchObject({ kind: "resolve", ok: false, reason: "unsupported" });
    expect((res as { recognition: { ok: boolean } }).recognition.ok).toBe(true);
  });

  test("fetch: an unrecognised page answers without a fetch (the recogniser gate)", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn();

    const res = await harness.emitMessage({
      kind: "fetch",
      pageUrl: "https://example.com/nope",
    });

    expect(res).toEqual({
      kind: "fetch",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "unfetchable" },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("fetch: a recognised page POSTs to /v1/items/fetch and returns the outcome", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { status: "indexed", itemId: "i1" }));

    const res = await harness.emitMessage({
      kind: "fetch",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(res).toMatchObject({
      kind: "fetch",
      ok: true,
      outcome: { kind: "indexed", itemId: "i1" },
    });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://127.0.0.1:8765/v1/items/fetch");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["authorization"]).toBe("Bearer tok-abc");
  });

  test("agent-run: an unrecognised page answers without a fetch (the recogniser gate)", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn();

    const res = await harness.emitMessage({
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://example.com/nope",
    });

    // `not_resolved`, never `unsupported` — this is a condition of the PAGE
    // (nothing recognised), not a claim that the gateway lacks an agents surface.
    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "failed", reason: "not_resolved" },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("agent-state: an unrecognised page answers without a fetch (the recogniser gate)", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn();

    const res = await harness.emitMessage({
      kind: "agent-state",
      lane: "impact",
      pageUrl: "https://example.com/nope",
    });

    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "failed", reason: "not_resolved" },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("agent-run: a resolved page invokes the lane's agent with its params, and persists running", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v1/items/resolve")) {
        return jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } });
      }
      return jsonRes(202, { runId: "run-42" });
    });

    // A successful "running" persist schedules the in-worker poll loop's first
    // tick via a real setTimeout; fake timers here stop that pending timer from
    // leaking into a LATER test (the global afterEach's vi.useRealTimers() drops
    // it unfired) rather than firing mid-suite against a different test's mock.
    vi.useFakeTimers();
    const res = await harness.emitMessage({
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "running", runId: "run-42" },
    });
    const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls as Array<
      [string, RequestInit]
    >;
    const invokeCall = calls.find(([url]) => String(url).includes("/v1/agents/impact"));
    expect(invokeCall?.[0]).toBe("http://127.0.0.1:8765/v1/agents/impact");
    expect(JSON.parse(String(invokeCall?.[1]?.body))).toEqual({
      fileOrPrUrl: "https://github.com/acme/web/pull/1",
    });
  });

  // THE load-bearing eviction-net test: a bare chrome.alarms.create (or a
  // one-shot) would still leave every "resumes polling" test below green,
  // because those fire the alarm directly via harness.emitAlarm — they don't
  // verify anything actually ARMS it. This is the test that would catch a
  // regression to either. periodInMinutes is asserted explicitly, not just
  // "some alarm was created": a one-shot alarm silently orphans a run that
  // outlives a SECOND eviction, which is exactly what the periodic design
  // exists to prevent (see AGENT_POLL_ALARM's doc comment in service-worker.ts).
  test("agent-run: a successful invoke ensures the poll alarm as PERIODIC, not one-shot", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v1/items/resolve")) {
        return jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } });
      }
      return jsonRes(202, { runId: "run-42" });
    });
    harness.alarmsCreate.mockClear();

    vi.useFakeTimers();
    await harness.emitMessage({
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(harness.alarmsCreate).toHaveBeenCalledWith(AGENT_POLL_ALARM, { periodInMinutes: 1 });
  });

  test("agent-run then agent-state: the persisted running state round-trips through storage", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v1/items/resolve")) {
        return jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } });
      }
      return jsonRes(202, { runId: "run-42" });
    });

    // See the previous test's comment: fake timers only to stop the poll
    // loop's setTimeout from leaking into a later test.
    vi.useFakeTimers();
    await harness.emitMessage({
      kind: "agent-run",
      lane: "impact",
      pageUrl: "https://github.com/acme/web/pull/1",
    });
    const res = await harness.emitMessage({
      kind: "agent-state",
      lane: "impact",
      pageUrl: "https://github.com/acme/web/pull/1",
    });

    expect(res).toEqual({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "running", runId: "run-42" },
    });
  });

  test("queue-list: reads storage only, projects to views", async () => {
    await load();
    harness.storage.set(QUEUE_KEY, [queued("a"), queued("b")]);

    const res = await harness.emitMessage({ kind: "queue-list" });

    expect(res).toEqual({
      kind: "queue",
      items: [
        { url: "a", title: "a", queuedAt: 1, attempts: 0 },
        { url: "b", title: "b", queuedAt: 1, attempts: 0 },
      ],
    });
  });

  test("queue-retry: flushes (manual) then returns the updated list, clearing the alarm once empty", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("a")]);
    harness.alarmsClear.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    const res = await harness.emitMessage({ kind: "queue-retry" });

    expect(res).toEqual({ kind: "queue", items: [] });
    expect(harness.storage.get(QUEUE_KEY)).toEqual([]);
    expect(harness.alarmsClear).toHaveBeenCalledWith(FLUSH_ALARM);
  });

  test("queue-remove: removing the only entry empties the queue and clears the alarm", async () => {
    await load();
    harness.storage.set(QUEUE_KEY, [queued("a")]);
    harness.alarmsClear.mockClear();

    const res = await harness.emitMessage({ kind: "queue-remove", url: "a" });

    expect(res).toEqual({ kind: "queue", items: [] });
    expect(harness.alarmsClear).toHaveBeenCalledWith(FLUSH_ALARM);
  });

  test("queue-remove: leaving entries behind ensures the flush alarm stays live", async () => {
    await load();
    harness.storage.set(QUEUE_KEY, [queued("a"), queued("b")]);
    harness.alarmsCreate.mockClear();

    const res = await harness.emitMessage({ kind: "queue-remove", url: "a" });

    expect(res).toEqual({
      kind: "queue",
      items: [{ url: "b", title: "b", queuedAt: 1, attempts: 0 }],
    });
    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, { periodInMinutes: 1 });
  });

  test("connection-status: not paired → paired:false", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "connection-status" });
    expect(res).toEqual({ kind: "connection", paired: false });
  });

  test("connection-status: paired → token-free projection", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(jsonRes(200, { status: "ok", gateway: "read_only_http" }));

    const res = await harness.emitMessage({ kind: "connection-status" });

    expect(res).toEqual({
      kind: "connection",
      paired: true,
      label: conn.label,
      origin: conn.origin,
      pairedAt: conn.pairedAt,
      queueDepth: 0,
      reachable: true,
      stale: false,
    });
    expect(JSON.stringify(res)).not.toContain(conn.token);
  });

  test("unpair: clears the stored connection", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);

    const res = await harness.emitMessage({ kind: "unpair" });

    expect(res).toEqual({ kind: "connection", paired: false });
    expect(harness.storage.has(CONNECTION_KEY)).toBe(false);
  });

  test("pair: non-loopback origin is rejected without reaching the gateway", async () => {
    await load();
    globalThis.fetch = vi.fn();

    const res = await harness.emitMessage({ kind: "pair", origin: "http://evil.com", code: "1" });

    expect(res).toEqual({ kind: "pair", ok: false, reason: "bad_origin" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("pair: loopback origin + gateway 200 → stores the connection, returns the label only", async () => {
    await load();
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(jsonRes(200, { token: "tok-xyz", label: "chrome" }));

    const res = await harness.emitMessage({
      kind: "pair",
      origin: "http://127.0.0.1:8765",
      code: "429173",
    });

    expect(res).toEqual({ kind: "pair", ok: true, label: "chrome" });
    expect(JSON.stringify(res)).not.toContain("tok-xyz");
    const stored = harness.storage.get(CONNECTION_KEY) as Connection;
    expect(stored.origin).toBe("http://127.0.0.1:8765");
    expect(stored.token).toBe("tok-xyz");
    expect(stored.label).toBe("chrome");
  });

  test("pair: a failed confirm (403) leaves any existing connection untouched", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(403, { error: "pairing_failed" }));

    const res = await harness.emitMessage({
      kind: "pair",
      origin: "http://127.0.0.1:8765",
      code: "000000",
    });

    expect(res).toEqual({ kind: "pair", ok: false, reason: "pairing_failed" });
    expect(harness.storage.get(CONNECTION_KEY)).toEqual(conn);
  });
});

describe("tag history — only extension pages write it", () => {
  // Mirrored as a literal: a local const in tag-history-store.ts, not exported.
  const TAG_HISTORY_KEY = "tag-history";

  test("a popup clip's tags are remembered", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    await harness.emitMessage({ kind: "clip", capture, tags: ["runbook", "ops"] });

    expect(harness.storage.get(TAG_HISTORY_KEY)).toEqual({ v: 1, tags: ["runbook", "ops"] });
  });

  // Review focus: a page script cannot plant suggestions in the popup by
  // sending its own `clip` through a content script.
  test("a web page's clip is posted but its tags are never remembered", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    const res = await harness.emitMessageFromTab({ kind: "clip", capture, tags: ["evil"] }, 4);

    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: false });
    expect(harness.storage.has(TAG_HISTORY_KEY)).toBe(false);
  });

  test("clear from Options (an extension page in a tab) removes the history", async () => {
    await load();
    harness.storage.set(TAG_HISTORY_KEY, { v: 1, tags: ["a"] });

    const res = await harness.emitMessageFromExtensionTab({ kind: "tag-history-clear" }, 12);

    expect(res).toEqual({ kind: "tag-history-clear", ok: true });
    expect(harness.storage.has(TAG_HISTORY_KEY)).toBe(false);
  });

  test("clear from a web page is refused and keeps the history", async () => {
    await load();
    harness.storage.set(TAG_HISTORY_KEY, { v: 1, tags: ["a"] });

    const res = await harness.emitMessageFromTab({ kind: "tag-history-clear" }, 4);

    expect(res).toEqual({ kind: "tag-history-clear", ok: false });
    expect(harness.storage.get(TAG_HISTORY_KEY)).toEqual({ v: 1, tags: ["a"] });
  });

  test("clear answers ok:false when the storage remove fails", async () => {
    await load();
    harness.storageRemove.mockRejectedValueOnce(new Error("storage unavailable"));

    const res = await harness.emitMessageFromExtensionTab({ kind: "tag-history-clear" }, 12);

    expect(res).toEqual({ kind: "tag-history-clear", ok: false });
  });
});

describe("message routing — fail-closed on a thrown/rejected handler", () => {
  test("pair: a storage write failure after a successful confirm → server_error, never an unhandled rejection", async () => {
    await load();
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(jsonRes(200, { token: "tok-xyz", label: "chrome" }));
    harness.storageSet.mockRejectedValueOnce(new Error("disk full"));

    const res = await harness.emitMessage({
      kind: "pair",
      origin: "http://127.0.0.1:8765",
      code: "429173",
    });

    expect(res).toEqual({ kind: "pair", ok: false, reason: "server_error" });
  });

  test("clip: a storage read failure → server_error", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(res).toEqual({ kind: "clip", ok: false, reason: "server_error" });
  });

  // The other side of the test above: once the clip itself has settled, a failure in
  // the badge + alarm reconcile after it is NOT the clip failing. Answered as
  // `server_error`, a saved clip would read as lost and a refused one would hide WHY.
  test.each([
    [
      "a saved clip",
      200,
      { id: "1", status: "created" },
      { kind: "clip", ok: true, status: "created", bookmarked: false },
    ],
    [
      "a refused clip",
      413,
      { error: "payload_too_large" },
      { kind: "clip", ok: false, reason: "payload_too_large" },
    ],
  ])(
    "clip: %s whose badge reconcile fails keeps its own answer and arms no alarm",
    async (_label, status, body, expected) => {
      await load();
      harness.storage.set(CONNECTION_KEY, conn);
      harness.alarmsCreate.mockClear();
      harness.setBadgeText.mockClear();
      harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));
      globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(status, body));

      const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });
      await settle();

      expect(res).toEqual(expected);
      // The failing badge write really was made — the reconcile ran and broke.
      expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "" });
      // Nothing was queued, so there is no fallback: the flush alarm exists only
      // while the queue has work in it.
      expect(harness.alarmsCreate).not.toHaveBeenCalled();
    },
  );

  test("related: a storage read failure → server_error", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "related", title: "T" });

    expect(res).toEqual({ kind: "related", ok: false, reason: "server_error" });
  });

  test.each([
    ["agent-run", "impact"],
    ["agent-state", "expert"],
  ])("%s: a storage read failure → that lane, failed with server_error", async (kind, lane) => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind, lane, pageUrl: "https://example.com/nope" });

    expect(res).toEqual({
      kind: "agent-state",
      lane,
      state: { kind: "failed", reason: "server_error" },
    });
  });

  test("queue-list: a storage read failure → empty list, not an unhandled rejection", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "queue-list" });

    expect(res).toEqual({ kind: "queue", items: [] });
  });

  test("queue-retry: a storage read failure → empty list fallback", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "queue-retry" });

    expect(res).toEqual({ kind: "queue", items: [] });
  });

  test("queue-remove: a storage write failure → empty list fallback", async () => {
    await load();
    harness.storageSet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "queue-remove", url: "a" });

    expect(res).toEqual({ kind: "queue", items: [] });
  });

  test("connection-status: a storage read failure → paired:false fallback", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "connection-status" });

    expect(res).toEqual({ kind: "connection", paired: false });
  });

  test("unpair: a storage remove failure → paired:false fallback", async () => {
    await load();
    harness.storageRemove.mockRejectedValueOnce(new Error("boom"));

    const res = await harness.emitMessage({ kind: "unpair" });

    expect(res).toEqual({ kind: "connection", paired: false });
  });
});

describe("startup sequence", () => {
  test("empty queue: paints the badge background, clears the flush alarm, badge shows nothing", async () => {
    await load();

    expect(harness.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: "#5b6470" });
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "" });
    expect(harness.alarmsClear).toHaveBeenCalledWith(FLUSH_ALARM);
    expect(harness.alarmsCreate).not.toHaveBeenCalled();
  });

  test("seeded backlog with no connection: badge shows the count and the alarm stays ensured", async () => {
    await load((h) => h.storage.set(QUEUE_KEY, [queued("a"), queued("b")]));

    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "2" });
    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, { periodInMinutes: 1 });
    // No connection paired → the startup drain is a no-op, queue stays intact.
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(2);
  });
});

describe("alarm route", () => {
  test("the flush alarm drains a paired backlog and reconciles the badge + alarm", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("a"), queued("b")]);
    harness.setBadgeText.mockClear();
    harness.alarmsClear.mockClear();
    // A fresh Response per call — a Response body can only be read once, and this
    // route drains two queued entries against the same mock.
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitAlarm(FLUSH_ALARM);
    await settle();

    expect(harness.storage.get(QUEUE_KEY)).toEqual([]);
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "" });
    expect(harness.alarmsClear).toHaveBeenCalledWith(FLUSH_ALARM);
  });

  test("an unrelated alarm name is ignored", async () => {
    await load();
    harness.storage.set(QUEUE_KEY, [queued("a")]);
    harness.setBadgeText.mockClear();

    harness.emitAlarm("some-other-alarm");
    await settle();

    expect(harness.setBadgeText).not.toHaveBeenCalled();
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
  });
});

describe("command route", () => {
  test("show_related injects the panel into the active tab", async () => {
    await load();
    harness.tabsQuery.mockResolvedValue([{ id: 7, url: "https://ex.com/", title: "Ex" }]);

    harness.emitCommand("show_related");
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ["panel.js"],
    });
  });

  test("show_related fails closed silently when there is no active tab", async () => {
    await load();
    harness.tabsQuery.mockResolvedValue([{ url: "https://ex.com/", title: "Ex" }]);
    harness.executeScript.mockClear();

    harness.emitCommand("show_related");
    await settle();

    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("open_palette injects palette.js into the active tab", async () => {
    await load();
    harness.tabsQuery.mockResolvedValue([
      { id: 7, url: "https://github.com/acme/web/pull/1", title: "x" },
    ]);

    harness.emitCommand("open_palette");
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ["palette.js"],
    });
  });

  test("an unrecognized command does nothing", async () => {
    await load();
    harness.tabsQuery.mockClear();

    harness.emitCommand("some-other-command");
    await settle();

    expect(harness.tabsQuery).not.toHaveBeenCalled();
  });
});

describe("quick clip — context menu + shortcut routes", () => {
  /** Seed the harness so a quick clip on a normal page runs end to end: a paired
   * connection, an active tab, a capture.js result, and a 200 from the gateway.
   * The executeScript queue is: the content-type probe → capture.js file inject →
   * the capture func (whose result is read) → toast.js inject → the toast func.
   * The hotkey and menu read the target's live URL with `tabs.get` first. */
  function seedQuickClip(h: ChromeHarness, mode: "article" | "selection" = "article"): void {
    h.storage.set(CONNECTION_KEY, conn);
    h.tabsQuery.mockResolvedValue([{ id: 5, url: "https://ex.com/a", title: "A" }]);
    h.tabsGet.mockResolvedValue({ url: "https://ex.com/a", title: "A" });
    h.executeScript
      .mockResolvedValueOnce([{ result: "text/html" }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([
        {
          result: {
            url: "https://ex.com/a",
            title: "A",
            mode,
            body: "b",
            readableFound: true,
          },
        },
      ])
      .mockResolvedValue([{ result: undefined }]);
  }

  test("registers every context menu on startup (removeAll before create)", async () => {
    await load();

    expect(harness.contextMenusRemoveAll).toHaveBeenCalled();
    expect(harness.contextMenusCreate).toHaveBeenCalledTimes(7);
    const ids = harness.contextMenusCreate.mock.calls.map((c) => (c[0] as { id: string }).id);
    expect(ids).toEqual([
      "clip-page",
      "clip-selection",
      "show-related",
      "define-selection",
      "related-to-selection",
      "still-used-selection",
      "add-passage",
    ]);
  });

  test("onInstalled re-registers the menus (removeAll first, no duplicate ids)", async () => {
    await load();
    harness.contextMenusCreate.mockClear();
    harness.contextMenusRemoveAll.mockClear();

    harness.emitInstalled();
    await settle();

    expect(harness.contextMenusRemoveAll).toHaveBeenCalled();
    expect(harness.contextMenusCreate).toHaveBeenCalledTimes(7);
  });

  test("clip-page command captures the active tab and posts a clip", async () => {
    await load();
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitCommand("clip-page");
    await settle();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/v1/clips",
      expect.objectContaining({ method: "POST" }),
    );
    // Confirmed in page: toast.js injected into the same tab, then invoked.
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 5 },
      files: ["toast.js"],
    });
    // …and the state actually handed to the page is the success toast, worded like
    // the popup. This is the user-visible contract of the whole feature.
    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { tabId: 5 },
        args: [{ variant: "success", text: "Saved to Nimbus." }],
      }),
    );
  });

  test("clip-page with the remembered shape full captures full and the toast says so", async () => {
    await load();
    harness.storage.set("capture-shape", "full");
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 5 },
        args: ["article", "full", { interactive: true, transcriptLang: "browser" }],
      }),
    );
    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { tabId: 5 },
        args: [{ variant: "success", text: "Saved to Nimbus (full page)." }],
      }),
    );
  });

  test("a badge-sync failure does not swallow the success toast", async () => {
    await load();
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));
    // syncQueueState()'s badge write blows up right after the clip succeeds.
    harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [{ variant: "success", text: "Saved to Nimbus." }],
      }),
    );
  });

  // One clip pipeline serves both entry points, and so does its reconcile: a quick
  // clip that QUEUED (the gateway is down) and whose badge sync then fails must still
  // leave the queue a wakeup — otherwise the "will sync" toast it shows would wait
  // for the next worker start instead.
  test("a queued quick clip whose badge sync fails still arms the flush alarm", async () => {
    await load();
    seedQuickClip(harness);
    harness.alarmsCreate.mockClear();
    harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));
    globalThis.fetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [{ variant: "offline", text: "Saved offline — will sync when Nimbus is back." }],
      }),
    );
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
    // The failing badge write really was made — the startup paint wrote "", not "1".
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "1" });
    expect(harness.alarmsCreate.mock.calls).toEqual([[FLUSH_ALARM, { periodInMinutes: 1 }]]);
  });

  test("a rejecting clip pipeline still confirms with an error toast", async () => {
    await load();
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));
    // The connection read inside handleClip fails → the clip promise rejects.
    // Keyed, not the next read: the capture-shape read comes first now.
    let failed = false;
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === CONNECTION_KEY && !failed) {
        failed = true;
        throw new Error("storage boom");
      }
      return { [key]: harness.storage.get(key) };
    });

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [{ variant: "error", text: "Nimbus had an error saving this." }],
      }),
    );
  });

  test("a context-menu click clips the CLICKED tab, not the active one", async () => {
    await load();
    seedQuickClip(harness); // active tab is id 5
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitMenuClick("clip-page", 9);
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 9 },
      files: ["capture.js"],
    });
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 9 },
      files: ["toast.js"],
    });
    const targets = harness.executeScript.mock.calls.map(
      (c) => (c[0] as { target: { tabId: number } }).target.tabId,
    );
    expect(targets).not.toContain(5);
  });

  test("the clip-selection menu item captures in selection mode", async () => {
    await load();
    seedQuickClip(harness, "selection");
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitMenuClick("clip-selection", 5);
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 5 }, args: ["selection"] }),
    );
    expect(globalThis.fetch).toHaveBeenCalled();
  });

  // Regression for the menu-click listener's action→mode switch: these two
  // prove the exhaustiveness refactor (a switch with a `never`-typed default,
  // replacing `action === "clip-selection" ? "selection" : "article"`) still
  // sends the RIGHT mode on the wire for both clip menu entries, not just that
  // some clip happens. A ternary would compile clean even if the switch's
  // cases were swapped or one were deleted; the request body is what would
  // actually catch that.
  test("the clip-page menu item posts an article clip", async () => {
    await load();
    seedQuickClip(harness, "article");
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitMenuClick("clip-page", 5);
    await settle();

    const call = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(String(call[1]?.body))).toEqual(expect.objectContaining({ mode: "article" }));
  });

  test("the clip-selection menu item posts a selection clip", async () => {
    await load();
    seedQuickClip(harness, "selection");
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitMenuClick("clip-selection", 5);
    await settle();

    const call = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(String(call[1]?.body))).toEqual(
      expect.objectContaining({ mode: "selection" }),
    );
  });

  // The keyboard twin of the menu entry above: the hotkey has no clicked tab,
  // so it captures the ACTIVE one — in selection mode, never as an article.
  test("the clip-selection command posts a selection clip from the active tab", async () => {
    await load();
    seedQuickClip(harness, "selection");
    globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

    harness.emitCommand("clip-selection");
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 5 }, args: ["selection"] }),
    );
    const call = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(String(call[1]?.body))).toEqual(
      expect.objectContaining({ mode: "selection" }),
    );
  });

  test("a restricted page flashes the badge instead of injecting a toast", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.tabsQuery.mockResolvedValue([{ id: 5, url: "chrome://extensions", title: "X" }]);
    harness.tabsGet.mockResolvedValue({ url: "chrome://extensions", title: "X" });
    harness.executeScript.mockClear();
    harness.setBadgeText.mockClear();
    globalThis.fetch = vi.fn();

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "!" });
  });

  // Regression for quick-clip being one of the four clip paths that used to
  // bypass `stale` entirely — this route calls handleClip directly, never
  // through the message router's `respond` wrap, so only postClipPaced can
  // catch it.
  test("a 401 on the quick-clip (hotkey) path sets stale, alongside the error toast", async () => {
    await load();
    seedQuickClip(harness);
    globalThis.fetch = vi.fn(async () => jsonRes(401, { error: "unauthorized" }));

    harness.emitCommand("clip-page");
    await settle();

    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [{ variant: "error", text: "Pairing expired — re-pair in Options." }],
      }),
    );
    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
  });

  describe("on a PDF tab", () => {
    const PDF = "https://ex.com/paper.pdf";
    const pdfWire = { id: "c1", status: "created", pages: 4, truncated: false };

    /** A paired browser on a PDF tab: probe says application/pdf, then toasts. */
    function seedPdf(h: ChromeHarness): void {
      h.storage.set(CONNECTION_KEY, conn);
      h.tabsQuery.mockResolvedValue([{ id: 5, url: PDF, title: "Paper" }]);
      h.tabsGet.mockResolvedValue({ url: PDF, title: "Paper" });
      h.executeScript
        .mockResolvedValueOnce([{ result: "application/pdf" }])
        .mockResolvedValue([{ result: undefined }]);
    }

    test("the hotkey posts the PDF route, never captures, and toasts the result", async () => {
      await load();
      seedPdf(harness);
      globalThis.fetch = vi.fn(async () => jsonRes(200, pdfWire));

      harness.emitCommand("clip-page");
      await settle();

      const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls as [string][];
      expect(calls.map((c) => c[0])).toEqual(["http://127.0.0.1:8765/v1/clips/pdf"]);
      expect(harness.executeScript).not.toHaveBeenCalledWith({
        target: { tabId: 5 },
        files: ["capture.js"],
      });
      expect(harness.executeScript).toHaveBeenLastCalledWith(
        expect.objectContaining({
          args: [{ variant: "success", text: "Saved PDF text to Nimbus (4 pages)." }],
        }),
      );
      expect((harness.storage.get(CONNECTION_KEY) as Connection).lastClipAt).toBeTypeOf("number");
    });

    test("a 401 from the PDF post on the hotkey path marks the pairing stale", async () => {
      await load();
      seedPdf(harness);
      globalThis.fetch = vi.fn(async () => jsonRes(401, { error: "unauthorized" }));

      harness.emitCommand("clip-page");
      await settle();

      expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
    });

    test("a bookmark that queued reconciles the badge and the flush alarm", async () => {
      await load();
      seedPdf(harness);
      harness.alarmsCreate.mockClear();
      globalThis.fetch = vi.fn(async (url: unknown) => {
        if (String(url).endsWith("/v1/clips/pdf")) {
          return jsonRes(403, { error: "insufficient_scope" });
        }
        throw new Error("ECONNREFUSED");
      });

      harness.emitCommand("clip-page");
      await settle();

      expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
      expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "1" });
      expect(harness.alarmsCreate.mock.calls).toEqual([[FLUSH_ALARM, { periodInMinutes: 1 }]]);
      expect(harness.executeScript).toHaveBeenLastCalledWith(
        expect.objectContaining({
          args: [{ variant: "offline", text: expect.stringContaining(QUEUED_TEXT) }],
        }),
      );
    });

    test("a quick-clip from a top-frame content script on a PDF posts the PDF route", async () => {
      await load();
      seedPdf(harness);
      globalThis.fetch = vi.fn(async () => jsonRes(200, pdfWire));

      await harness.emitMessageFromTab({ kind: "quick-clip", mode: "article" }, 5, 0);
      await settle();

      const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls as [string][];
      expect(calls.map((c) => c[0])).toEqual(["http://127.0.0.1:8765/v1/clips/pdf"]);
      expect(harness.executeScript).not.toHaveBeenCalledWith({
        target: { tabId: 5 },
        files: ["capture.js"],
      });
    });

    test("a quick-clip from a sub-frame never probes or posts the PDF route", async () => {
      await load();
      seedPdf(harness);
      globalThis.fetch = vi.fn(async () => jsonRes(200, { id: "1", status: "created" }));

      await harness.emitMessageFromTab({ kind: "quick-clip", mode: "article" }, 5, 1);
      await settle();

      const urls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
        String(c[0]),
      );
      expect(urls).not.toContain("http://127.0.0.1:8765/v1/clips/pdf");
      // The first script run is capture.js, not the probe's argument-less func.
      expect(harness.executeScript.mock.calls[0]?.[0]).toEqual({
        target: { tabId: 5 },
        files: ["capture.js"],
      });
    });
  });

  test("the add-passage menu item captures the CLICKED tab's selection and stores a passage", async () => {
    await load();
    harness.executeScript
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([
        {
          result: {
            url: "https://ex.com/a",
            title: "A",
            mode: "selection",
            body: "the selected words",
            readableFound: true,
          },
        },
      ])
      .mockResolvedValue([{ result: undefined }]);

    harness.emitMenuClick("add-passage", 5);
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 5 },
      files: ["capture.js"],
    });
    expect(harness.storage.get(PASSAGES_KEY)).toEqual([
      { url: "https://ex.com/a", title: "A", text: "the selected words", at: expect.any(Number) },
    ]);
    // Confirmed in page, worded exactly like collectPassage's success toast.
    expect(harness.executeScript).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: { tabId: 5 },
        args: [{ variant: "success", text: "Added — 1 passage from this page." }],
      }),
    );
  });

  // The early return the brief spends a full comment justifying: never a `!`,
  // never the active tab as a fallback. A right-click in a non-focused window
  // targets a different tab than tabs.query({active}), and the activeTab grant
  // belongs to the CLICKED tab — so a missing tabId must do nothing at all,
  // not silently reach for whatever tab happens to be active.
  test("an add-passage click with no tabId does nothing — no capture, nothing stored", async () => {
    await load();
    harness.executeScript.mockClear();

    harness.emitMenuClick("add-passage", undefined);
    await settle();

    expect(harness.executeScript).not.toHaveBeenCalled();
    expect(harness.storage.get(PASSAGES_KEY)).toBeUndefined();
  });
});

describe("rate-limit pacing", () => {
  const PAUSE_KEY = "clipRateLimitPauseUntil";
  const NOW = 1_700_000_000_000;

  function rateLimitedRes(retryAfter: string): Response {
    return new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": retryAfter },
    });
  }

  test("a 429 clip queues it, arms the pause, and re-arms the alarm with the delay", async () => {
    // Fake ONLY Date — `settle()` relies on real setTimeout to drain the SW's
    // fire-and-forget promise chains.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.alarmsCreate.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(rateLimitedRes("45"));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(res).toEqual({ kind: "clip", ok: false, reason: "rate_limited", queued: true });
    expect(harness.storage.get(PAUSE_KEY)).toBe(NOW + 45_000);
    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, {
      delayInMinutes: 0.75,
      periodInMinutes: 1,
    });
  });

  // Chrome ignores a delay under 0.5 and logs a warning, so short waits round up.
  test("a sub-30s Retry-After is clamped to the 0.5-minute alarm floor", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.alarmsCreate.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(rateLimitedRes("5"));

    await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, {
      delayInMinutes: 0.5,
      periodInMinutes: 1,
    });
  });

  /** Send a clip and settle it, collecting any unhandled rejection raised meanwhile. */
  async function clipCollectingUnhandled(): Promise<{ res: unknown; unhandled: unknown[] }> {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });
      await settle();
      return { res, unhandled };
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  }

  // By the time the badge + alarm are reconciled the clip is already persisted and
  // the pause armed, so a reconcile failure must not replace the queued answer with
  // `server_error` — the user would be told the save failed while the popup's own
  // queue list shows it waiting. And since the reconcile died before its alarm
  // step, the queue would be left with no wakeup at all but for the fallback.
  test("a 429 clip whose reconcile fails still answers queued, and falls back to the periodic flush alarm", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.alarmsCreate.mockClear();
    // syncQueueState()'s badge write fails, so it never reaches the delayed re-arm.
    harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));
    globalThis.fetch = vi.fn().mockResolvedValue(rateLimitedRes("45"));

    const { res, unhandled } = await clipCollectingUnhandled();

    expect(res).toEqual({ kind: "clip", ok: false, reason: "rate_limited", queued: true });
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
    // The failing badge write really was made — the startup paint wrote "", not "1".
    expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "1" });
    // Exactly one alarm write, and it is the fallback's plain periodic alarm, not the
    // delayed re-arm. Firing before the pause ends is harmless: the pause gate in
    // flushQueue is the authority (see "an alarm flush during an active pause").
    expect(harness.alarmsCreate.mock.calls).toEqual([[FLUSH_ALARM, { periodInMinutes: 1 }]]);
    expect(unhandled).toEqual([]);
  });

  // Best-effort means exactly that: when the fallback's own alarm write fails as
  // well, the answer is STILL the queued one, and nothing escapes the worker. The
  // clip stays persisted for the next worker start's drain to pick up.
  test("a 429 clip whose reconcile and fallback alarm both fail still answers queued", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.setBadgeText.mockRejectedValueOnce(new Error("badge boom"));
    harness.alarmsGet.mockClear();
    harness.alarmsGet.mockRejectedValueOnce(new Error("alarms boom"));
    globalThis.fetch = vi.fn().mockResolvedValue(rateLimitedRes("45"));

    const { res, unhandled } = await clipCollectingUnhandled();

    expect(res).toEqual({ kind: "clip", ok: false, reason: "rate_limited", queued: true });
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
    // The fallback really ran and really failed: its alarm lookup is the only one
    // this clip makes, since the failed reconcile never reached its own.
    expect(harness.alarmsGet.mock.calls).toEqual([[FLUSH_ALARM]]);
    expect(unhandled).toEqual([]);
  });

  test("a successful clip clears an existing pause", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(PAUSE_KEY, Date.now() + 45_000);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: false });
    expect(harness.storage.get(PAUSE_KEY)).toBe(0);
  });

  // Regression: clearing the pause alone would leave the alarm on the delayed
  // schedule, and the (correctly) idempotent ensureAlarm won't replace it — so the
  // queue would keep waiting out a delay that no longer applies.
  test("ending a pause drops the delayed alarm so a plain periodic one replaces it", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    harness.storage.set(PAUSE_KEY, Date.now() + 45_000);
    harness.alarmsCreate.mockClear();
    harness.alarmsClear.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(harness.alarmsClear).toHaveBeenCalledWith(FLUSH_ALARM);
    expect(harness.alarmsCreate).toHaveBeenCalledWith(FLUSH_ALARM, { periodInMinutes: 1 });
  });

  // The no-op path must not churn the alarm on every ordinary clip.
  test("a successful clip with no pause set leaves the alarm alone", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    harness.alarmsClear.mockClear();
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    await harness.emitMessage({ kind: "clip", capture, tags: [] });

    expect(harness.alarmsClear).not.toHaveBeenCalled();
  });

  test("an alarm flush during an active pause posts nothing", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    harness.storage.set(PAUSE_KEY, Date.now() + 45_000);
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));
    globalThis.fetch = fetchMock;

    harness.emitAlarm(FLUSH_ALARM);
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
  });

  test("an alarm flush after the pause expires drains the queue", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    harness.storage.set(PAUSE_KEY, Date.now() - 1000);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    harness.emitAlarm(FLUSH_ALARM);
    await settle();

    expect(harness.storage.get(QUEUE_KEY)).toEqual([]);
  });
});

describe("agent run polling — survives eviction", () => {
  const NOW = 1_700_000_000_000;

  /** Point globalThis.fetch at a handler keyed by URL, recording nothing itself —
   *  callers push into their own `polls` array from inside `handler`. */
  function stubFetch(handler: (url: string) => Response): ReturnType<typeof vi.fn> {
    const fn = vi.fn(async (url: string | URL | Request) => handler(String(url)));
    globalThis.fetch = fn;
    return fn;
  }

  /** Fire the alarm and let its fire-and-forget promise chain settle — same
   *  shape as the "alarm route" describe block above. */
  async function fireAlarm(name: string): Promise<void> {
    harness.emitAlarm(name);
    await settle();
  }

  /**
   * Boot the worker with Date faked at NOW, then pair it.
   *
   * Date is faked (not setTimeout — the poll loop's real setTimeout still needs
   * to interoperate with settle()'s real macrotask ticks) so `Date.now()` inside
   * the SW lines up with the fixed `expiresAtMs` values these tests seed.
   */
  async function loadPairedAtNow(): Promise<void> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
  }

  /**
   * Boot the worker, THEN fake the full timer set, then pair it.
   *
   * For the tests whose assertions are about WHICH backoff ticks fire and when.
   * Load-first on purpose: load()'s own settle() relies on REAL setTimeout(0)
   * ticks, so fake timers can only go on once it has finished.
   */
  async function loadPairedThenFakeTimers(): Promise<void> {
    await load();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    harness.storage.set(CONNECTION_KEY, conn);
  }

  /**
   * Persist a RUNNING run for gh-1/impact directly through the store, bypassing
   * agent-run — whose module is the SAME fresh instance load() just imported.
   *
   * This is the closest this harness gets to modelling "the worker was evicted":
   * module state (activeAgentPolls, any in-flight setTimeout) is gone, storage
   * is not.
   */
  async function seedRunningRun(
    at: { expiresAtMs?: number; writtenAtMs?: number } = {},
  ): Promise<void> {
    const { putRun } = await import("../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "impact",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: at.expiresAtMs ?? NOW + 60_000,
      },
      at.writtenAtMs ?? NOW,
    );
  }

  /** What `seedRunningRun`'s run looks like now — null once it has been cleared
   *  or has aged out. */
  async function seededRun(): Promise<StoredRun | null> {
    const { getRun } = await import("../../src/background/agent-run-store.ts");
    return getRun({ kind: "item", id: "gh-1" }, "impact", NOW);
  }

  // Date is faked (not setTimeout — the poll loop's real setTimeout still needs
  // to interoperate with settle()'s real macrotask ticks) so `Date.now()` inside
  // the SW lines up with the fixed `expiresAtMs` values these tests seed.
  test("resumes polling a persisted run after a simulated worker eviction", async () => {
    await loadPairedAtNow();
    // Persist a running run directly through the store (bypassing agent-run,
    // whose module is the SAME fresh instance load() just imported) — the
    // closest this harness gets to modelling "the worker was evicted": module
    // state (activeAgentPolls, any in-flight setTimeout) is gone, storage is not.
    await seedRunningRun();

    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "done", brief: "answered" });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(polls.some((u) => u.includes("/v1/agents/runs/r1"))).toBe(true);
    expect((await seededRun())?.state).toEqual({
      kind: "done",
      brief: "answered",
    });
  });

  test("stops polling a run past its expiry rather than polling forever", async () => {
    await loadPairedAtNow();
    await seedRunningRun({ expiresAtMs: NOW - 1, writtenAtMs: NOW - 2 });

    const polls: string[] = [];
    const fetchMock = stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(polls).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a done poll result also clears the now-empty poll alarm", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    harness.alarmsClear.mockClear();
    stubFetch(() => jsonRes(200, { status: "done", brief: "answered" }));

    await fireAlarm(AGENT_POLL_ALARM);

    expect(harness.alarmsClear).toHaveBeenCalledWith(AGENT_POLL_ALARM);
  });

  // `terminalLaneState` (service-worker.ts) is "the one place `unknown`
  // becomes typed", and it wires `gaps` and `synthesis` from two DIFFERENT
  // places on the wire response: `gaps` is read OUT OF the `findings` object
  // (`gapsOfBrief`), while `synthesis` is a SIBLING field of `findings`, not
  // nested inside it. Seeds its own `why` run rather than reusing
  // `seedRunningRun` — that helper is hardcoded to the `impact` lane, which has
  // no `LaneFindings` arm and so could never exercise this narrowing.
  test("a done why-lane poll result narrows findings, gaps and synthesis onto LaneState", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "why",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    stubFetch(() =>
      jsonRes(200, {
        status: "done",
        brief: "answered",
        // `gaps` lives INSIDE the wire `findings` object (it rides
        // `AgentBriefBase` on every agent's brief) — not beside it.
        findings: {
          kind: "why",
          gaps: [{ category: "empty_index", detail: "nothing indexed" }],
          findings: [
            {
              lane: "authorship",
              title: "Asaf",
              detail: "wrote it",
              url: "https://github.com/acme/web/pull/1",
              occurredAt: null,
              entityId: null,
            },
          ],
          subject: null,
          changeSubject: null,
          itemSubject: null,
        },
        // `synthesis` is a SIBLING of `findings` on the wire response, never
        // nested inside it.
        synthesis: { attempted: true, used: true, model: "local-fixture", remote: false },
      }),
    );

    await fireAlarm(AGENT_POLL_ALARM);

    const found = await getRun({ kind: "item", id: "gh-1" }, "why", NOW);
    expect(found?.state).toEqual({
      kind: "done",
      brief: "answered",
      gaps: [{ category: "empty_index", detail: "nothing indexed" }],
      findings: {
        kind: "why",
        findings: [
          {
            lane: "authorship",
            title: "Asaf",
            detail: "wrote it",
            url: "https://github.com/acme/web/pull/1",
            occurredAt: null,
            entityId: null,
          },
        ],
        subject: null,
        changeSubject: null,
        itemSubject: null,
      },
      synthesis: { attempted: true, used: true, model: "local-fixture", remote: false },
    });
  });

  // Task 3: a completed `expert`/`catchup` run resolves its evidence ids
  // against `/v1/items/resolve-ids` and persists the resulting map alongside
  // findings — WITHOUT the poll result's own store write waiting on it (see
  // this phase's design spec §2 and §5, and this file's own report for the
  // ordering trade-off).
  test("a done expert-lane poll result resolves its evidence ids and persists itemUrls", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "expert",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    const resolveIdsCalls: string[] = [];
    stubFetch((url) => {
      if (url.includes("/v1/agents/runs/")) {
        return jsonRes(200, {
          status: "done",
          brief: "answered",
          findings: {
            kind: "expert",
            gaps: [],
            ranked: [
              {
                personId: "person:1",
                displayName: "Ada",
                score: 0.9,
                confidence: "high",
                evidence: [
                  {
                    itemId: "github:acme/web#1",
                    type: "pr_authored",
                    serviceId: "github",
                    title: "t1",
                    modifiedAt: 1,
                    weight: 0.5,
                  },
                ],
              },
            ],
          },
        });
      }
      resolveIdsCalls.push(url);
      return jsonRes(200, {
        items: [{ id: "github:acme/web#1", url: "https://github.com/acme/web/pull/1" }],
      });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(resolveIdsCalls.some((u) => u.includes("/v1/items/resolve-ids"))).toBe(true);
    const found = await getRun({ kind: "item", id: "gh-1" }, "expert", NOW);
    expect(found?.state).toMatchObject({
      kind: "done",
      brief: "answered",
      itemUrls: { "github:acme/web#1": "https://github.com/acme/web/pull/1" },
    });
  });

  test("a done why-lane poll result never calls resolve-ids — why is not one of the two linkable lanes", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "why",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    const resolveIdsCalls: string[] = [];
    stubFetch((url) => {
      if (url.includes("/v1/items/resolve-ids")) {
        resolveIdsCalls.push(url);
        return jsonRes(200, { items: [] });
      }
      return jsonRes(200, {
        status: "done",
        brief: "answered",
        findings: {
          kind: "why",
          gaps: [],
          findings: [],
          subject: null,
          changeSubject: null,
          itemSubject: null,
        },
      });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(resolveIdsCalls).toEqual([]);
    const found = await getRun({ kind: "item", id: "gh-1" }, "why", NOW);
    expect(found?.state.kind === "done" ? "itemUrls" in found.state : undefined).toBe(false);
  });

  test("a stale poll result is terminal and does not auto-re-invoke", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    const invokeCalls: string[] = [];
    stubFetch((url) => {
      if (url.includes("/v1/agents/runs/")) {
        return new Response(null, { status: 410 });
      }
      invokeCalls.push(url);
      return jsonRes(202, { runId: "should-not-happen" });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "stale",
    });
    expect(invokeCalls).toEqual([]);
  });

  // The wire's `failed` status is a NORMAL terminal outcome (transport worked,
  // gateway healthy, the agent itself couldn't answer) — `agent_failed`, never
  // `server_error`, which is reserved for a genuinely failed CALL. The
  // gateway's free-text explanation carries through as `detail`.
  test("the agent's own failed run maps to agent_failed, carrying the gateway's detail", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    stubFetch(() => jsonRes(200, { status: "failed", failureReason: "no LLM configured" }));

    await fireAlarm(AGENT_POLL_ALARM);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "agent_failed",
      detail: "no LLM configured",
    });
  });

  // A blank failureReason omits `detail` entirely — never a written
  // `detail: undefined` — since toEqual treats an explicit undefined as equal
  // and would let that regress silently.
  test("a blank failureReason stores agent_failed with no detail key at all", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    stubFetch(() => jsonRes(200, { status: "failed", failureReason: "" }));

    await fireAlarm(AGENT_POLL_ALARM);

    const state = (await seededRun())?.state;
    expect(state).toEqual({ kind: "failed", reason: "agent_failed" });
    expect(state !== undefined && "detail" in state).toBe(false);
  });

  // C2.1's done-when is "never a silent empty lane". Without this, a run whose
  // worker keeps waking up unpaired would sit as `running` until its 10-minute
  // TTL lapsed, then silently become `collapsed` — a spinner that quietly
  // resets to nothing, having told the user nothing. No fetch happens at all
  // here (there is no connection to fetch WITH), so a stubbed fetch that throws
  // if called doubles as proof of that.
  test("give-up with no connection to poll with writes not_paired, not silence", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    // Deliberately NOT seeding CONNECTION_KEY.
    await seedRunningRun();
    stubFetch(() => {
      throw new Error("must not fetch with no connection");
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "not_paired",
    });
  });

  // `activeAgentPolls` has two halves, and each needs its own test: the filter in
  // `resumeAgentPolls` (this test) and `startAgentPollLoop`'s own guard (the next
  // one). Neither is covered by any other test here — the suite stayed green with
  // either one deleted.
  //
  // The alarm is PERIODIC, and Chrome fires it every minute whether or not the
  // worker was ever evicted. Without the filter, each tick would start a SECOND
  // uncoordinated backoff loop for a run already being polled — one extra loop per
  // minute for up to the run's 10-minute TTL, and only for runs that stay
  // `running`, i.e. against a gateway that is already slow or down.
  //
  // Fakes setTimeout as well as Date (unlike the Date-only tests above) because the
  // assertion is about WHICH backoff ticks fire and when; with real timers the
  // 750ms step would race the test body.
  test("a second alarm tick does not start a second poll loop for a run already being polled", async () => {
    await loadPairedThenFakeTimers();
    // Well past every tick this test drives: the run must stay `running` the
    // whole way, so nothing here can be mistaken for the expiry give-up.
    await seedRunningRun({ expiresAtMs: NOW + 600_000 });
    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0); // the alarm's immediate first tick
    expect(polls).toHaveLength(1);

    // The next minute-tick, with the run still `running` and its loop mid-backoff.
    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toHaveLength(1);

    // And exactly one loop is still ticking: the single scheduled 500 * 1.5 poll.
    // A second loop would have its own tick at the same moment.
    await vi.advanceTimersByTimeAsync(750);
    expect(polls).toHaveLength(2);
  });

  // The other half: `startAgentPollLoop`'s guard, which the test above cannot
  // reach — `resumeAgentPolls` adds to the Set itself and never calls it. This
  // guard covers the other way one runId can be polled twice: a `running` state
  // persisted for it more than once. Two tabs on the same PR expanding the same
  // lane at the same moment do exactly that whenever the gateway answers both
  // invokes with one run id — which `scripts/screenshots/mock-gateway.ts` does
  // by design (`gateway-fixtures.ts` hands back a fixed `runId` for every
  // invoke), so it is not a hypothetical shape. The
  // guard's promise is one loop per runId, however often that runId is persisted
  // as running.
  test("persisting the same runId as running twice starts one poll loop, not two", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const item = {
      id: "i1",
      service: "github",
      type: "pr",
      title: "Add thing",
      url: "https://github.com/acme/web/pull/1",
    };
    const runPolls: string[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("/v1/items/resolve")) {
        return jsonRes(200, { found: true, matchKind: "exact", item: { ...item, modified_at: 5 } });
      }
      if (u.includes("/v1/agents/runs/")) {
        runPolls.push(u);
        return jsonRes(200, { status: "running" });
      }
      return jsonRes(202, { runId: "run-42" });
    });

    vi.useFakeTimers();
    // CONCURRENT, not sequential: sequential calls would find the first run
    // already cached as `running` and short-circuit before invoking at all.
    const [a, b] = await Promise.all([
      harness.emitMessage({
        kind: "agent-run",
        lane: "impact",
        pageUrl: "https://github.com/acme/web/pull/1",
      }),
      harness.emitMessage({
        kind: "agent-run",
        lane: "impact",
        pageUrl: "https://github.com/acme/web/pull/1",
      }),
    ]);
    // Both really did invoke and persist — otherwise this test would be pinning
    // the cache short-circuit instead of the poll-loop guard.
    for (const res of [a, b]) {
      expect(res).toEqual({
        kind: "agent-state",
        lane: "impact",
        state: { kind: "running", runId: "run-42" },
      });
    }
    const invokes = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) =>
      String(url).includes("/v1/agents/impact"),
    );
    expect(invokes).toHaveLength(2);

    // One loop polls once at the 500ms first step; two loops would poll twice.
    await vi.advanceTimersByTimeAsync(500);
    expect(runPolls).toHaveLength(1);
  });

  // The OTHER give-up path: a run that outlives its own TTL. `listRunning`
  // already filters out an ALREADY-expired run before ever polling it (see the
  // "stops polling... rather than polling forever" test above) — this test is
  // different: it reaches EXPIRY WHILE the in-worker backoff loop is actively
  // ticking, which is the branch inside tickAgentPoll itself, not listRunning's
  // filter. Needs real (fake-driven) elapsed time across two ticks, so this one
  // fakes setTimeout too, not just Date — advancing the fake clock is what
  // fake timers are for.
  test("a run that outlives its TTL while still 'running' gives up as stale, not silence", async () => {
    // load()'s own settle() relies on REAL setTimeout(0) ticks, so fake timers
    // (including setTimeout, unlike the Date-only tests above) go on AFTER
    // load() completes, never before.
    await loadPairedThenFakeTimers();
    // Expires 600ms out: past the first backoff step (500ms) but short of the
    // second (500 * 1.5 = 750ms), so the run is still "running" at t=0 (included
    // by listRunning) but has expired by the time the SECOND tick fires.
    await seedRunningRun({ expiresAtMs: NOW + 600 });
    stubFetch(() => jsonRes(200, { status: "running" }));

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0); // the alarm's own immediate first tick
    expect((await seededRun())?.state).toEqual({
      kind: "running",
      runId: "r1",
    });
    await vi.advanceTimersByTimeAsync(750); // the scheduled second tick, past expiry

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "stale",
    });
  });

  // Same expiry boundary, but the last thing actually observed before giving up
  // was a transient gateway failure, not a `running` answer — the give-up must
  // report THAT reason, not invent `stale` for a condition that was never
  // ambiguous about what was wrong.
  test("a run that outlives its TTL after only ever seeing unreachable gives up as unreachable", async () => {
    await loadPairedThenFakeTimers();
    await seedRunningRun({ expiresAtMs: NOW + 600 });
    // A doFetch rejection (not merely a non-2xx status) is what getAgentRun
    // maps to `unreachable` — see its own try/catch.
    stubFetch(() => {
      throw new Error("simulated network failure");
    });

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(750);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "unreachable",
    });
  });

  // A poll already awaiting the gateway when the pairing changes underneath it
  // must not repopulate the store `clearRuns` just emptied — see
  // `pairingGeneration`'s own doc comment in service-worker.ts. The fetch below
  // is gated so the poll is provably still mid-flight (inside its
  // `getAgentRun` await) at the moment `unpair` runs.
  test("a poll whose generation is superseded mid-flight does not call putRun", async () => {
    await loadPairedAtNow();
    await seedRunningRun();

    let releaseFetch: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    globalThis.fetch = vi.fn(async () => {
      await gate;
      return jsonRes(200, { status: "done", brief: "from the gateway we already left" });
    });

    // The alarm's resumeAgentPolls captures the CURRENT generation and starts
    // polling; settle()'s real macrotask ticks carry it up to (and no further
    // than) the gated fetch call inside getAgentRun.
    await fireAlarm(AGENT_POLL_ALARM);

    // Change the pairing while the poll above is still awaiting the gateway.
    // handleUnpair awaits clearConnection then clearRuns (wrapped to bump the
    // generation) before responding, so by the time this resolves the
    // generation has already moved on and the store is already empty.
    await harness.emitMessage({ kind: "unpair" });
    expect(await seededRun()).toBeNull();

    // Let the gated fetch resolve and the poll's continuation run.
    releaseFetch?.();
    await settle();

    // Had the superseded poll written its result, this would be `done` with
    // the stale brief instead of staying absent.
    expect(await seededRun()).toBeNull();
  });

  // The ENTRY check, which the test above cannot reach (its poll was already
  // past it). A SCHEDULED tick fires after the pairing changed — and after the
  // run's own TTL, so a tick that skipped the entry check would fall into the
  // expiry give-up and write a terminal `stale` state into the store unpair
  // just emptied. That write is exactly what the check exists to prevent.
  test("a scheduled tick whose pairing moved on while it waited writes nothing, even past expiry", async () => {
    await loadPairedThenFakeTimers();
    await seedRunningRun({ expiresAtMs: NOW + 600 });
    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0); // first tick: still running, 750ms tick scheduled
    expect(polls).toHaveLength(1);

    await harness.emitMessage({ kind: "unpair" });
    expect(await seededRun()).toBeNull();

    await vi.advanceTimersByTimeAsync(750); // the scheduled tick, past the run's TTL
    expect(polls).toHaveLength(1);
    expect(await seededRun()).toBeNull();
  });

  // The check AFTER the connection read. The read is parked on a gate while the
  // user unpairs; once it resumes it finds no connection, and a tick that went
  // on would write a terminal `not_paired` state into the emptied store.
  test("a pairing change while the poll reads its connection writes nothing", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    const fetchMock = stubFetch(() => jsonRes(200, { status: "done", brief: "stale" }));
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let gatedOnce = false;
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === CONNECTION_KEY && !gatedOnce) {
        gatedOnce = true;
        await gate;
      }
      return { [key]: harness.storage.get(key) };
    });

    await fireAlarm(AGENT_POLL_ALARM); // the resumed tick is now parked in getConnection
    expect(gatedOnce).toBe(true);
    await harness.emitMessage({ kind: "unpair" });
    expect(await seededRun()).toBeNull();

    release?.();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await seededRun()).toBeNull();
  });

  // A tick that REJECTS (here: its connection read fails) must give up its slot
  // in the active set. Holding it would make every later alarm skip the run as
  // "already being polled" by a loop that no longer exists.
  test("a scheduled tick that rejects frees the run for the next alarm to resume", async () => {
    await loadPairedThenFakeTimers();
    await seedRunningRun({ expiresAtMs: NOW + 600_000 });
    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toHaveLength(1);

    harness.storageGet.mockRejectedValueOnce(new Error("storage unavailable"));
    await vi.advanceTimersByTimeAsync(750); // the scheduled tick fails on its read
    expect(polls).toHaveLength(1);

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toHaveLength(2);
  });

  test("a resumed tick that rejects frees the run too, and keeps the alarm armed", async () => {
    await loadPairedThenFakeTimers();
    await seedRunningRun({ expiresAtMs: NOW + 600_000 });
    const polls: string[] = [];
    stubFetch((url) => {
      polls.push(url);
      return jsonRes(200, { status: "running" });
    });
    let failedOnce = false;
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === CONNECTION_KEY && !failedOnce) {
        failedOnce = true;
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    harness.alarmsClear.mockClear();

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(failedOnce).toBe(true);
    expect(polls).toHaveLength(0);
    // Still running in the store, so the eviction net stays armed.
    expect(harness.alarmsClear).not.toHaveBeenCalledWith(AGENT_POLL_ALARM);

    harness.emitAlarm(AGENT_POLL_ALARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toHaveLength(1);
  });

  // "Nothing to link" is a NORMAL answer from resolve-ids, not a failure: the
  // map is not written at all rather than written empty.
  test("a resolve-ids answer with no rows attaches no itemUrls at all", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "expert",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    const resolveIdsCalls: string[] = [];
    stubFetch((url) => {
      if (url.includes("/v1/agents/runs/")) {
        return jsonRes(200, {
          status: "done",
          brief: "answered",
          findings: {
            kind: "expert",
            gaps: [],
            ranked: [
              {
                personId: "person:1",
                displayName: "Ada",
                score: 0.9,
                confidence: "high",
                evidence: [
                  {
                    itemId: "github:acme/web#1",
                    type: "pr_authored",
                    serviceId: "github",
                    title: "t1",
                    modifiedAt: 1,
                    weight: 0.5,
                  },
                ],
              },
            ],
          },
        });
      }
      resolveIdsCalls.push(url);
      return jsonRes(200, { items: [] });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(resolveIdsCalls.some((u) => u.includes("/v1/items/resolve-ids"))).toBe(true);
    const found = await getRun({ kind: "item", id: "gh-1" }, "expert", NOW);
    expect(found?.state).toMatchObject({ kind: "done", brief: "answered" });
    expect(found?.state.kind === "done" && "itemUrls" in found.state).toBe(false);
  });

  // The attach is detached from the poll on purpose (see its call site in
  // service-worker.ts), so nothing awaits it. A storage write that fails while
  // ATTACHING the map must therefore be swallowed there: the brief was stored
  // before the attach began and stays the reader's answer, and the failure must
  // not escape as an unhandled rejection from the worker.
  test("an itemUrls attach whose storage write fails is swallowed, and the stored brief stands", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "expert",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    stubFetch((url) =>
      url.includes("/v1/agents/runs/")
        ? jsonRes(200, {
            status: "done",
            brief: "answered",
            findings: {
              kind: "expert",
              gaps: [],
              ranked: [
                {
                  personId: "person:1",
                  displayName: "Ada",
                  score: 0.9,
                  confidence: "high",
                  evidence: [
                    {
                      itemId: "github:acme/web#1",
                      type: "pr_authored",
                      serviceId: "github",
                      title: "t1",
                      modifiedAt: 1,
                      weight: 0.5,
                    },
                  ],
                },
              ],
            },
          })
        : jsonRes(200, {
            items: [{ id: "github:acme/web#1", url: "https://github.com/acme/web/pull/1" }],
          }),
    );
    // Fail exactly the write that attaches the map. Every other write lands in
    // the same backing map the harness's own storageSet writes to — the done
    // state the poll stores first among them, so `mockRejectedValueOnce` would
    // fail the wrong write.
    let attachWrites = 0;
    harness.storageSet.mockImplementation(async (items: Record<string, unknown>) => {
      if (JSON.stringify(items).includes('"itemUrls"')) {
        attachWrites += 1;
        throw new Error("QUOTA_BYTES quota exceeded");
      }
      for (const [key, value] of Object.entries(items)) {
        harness.storage.set(key, value);
      }
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      await fireAlarm(AGENT_POLL_ALARM);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    // The failing write really was made — this is not a run that never got there.
    expect(attachWrites).toBe(1);
    expect(unhandled).toEqual([]);
    const found = await getRun({ kind: "item", id: "gh-1" }, "expert", NOW);
    expect(found?.state).toMatchObject({ kind: "done", brief: "answered" });
    expect(found?.state.kind === "done" && "itemUrls" in found.state).toBe(false);
  });

  // A terminal 403 carries the scope the owner must grant; the stored state
  // names the device too, so the panel can print the exact command.
  test("a terminal insufficient_scope poll result stores the gap with the device label", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    stubFetch(() =>
      jsonRes(403, { error: "insufficient_scope", required: "agents", granted: ["clip"] }),
    );

    await fireAlarm(AGENT_POLL_ALARM);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "agents", granted: ["clip"] },
    });
  });
});

describe("ambient surfacing", () => {
  const PR_URL = "https://github.com/acme/web/pull/482";
  const OTHER_PR_URL = "https://github.com/acme/web/pull/517";

  /** A `found` resolve answer for the given page, same shape as the existing
   *  "resolve: a recognised page GETs…" test above. */
  function resolveFoundResponse(pageUrl: string): Response {
    return jsonRes(200, {
      found: true,
      matchKind: "exact",
      item: {
        id: pageUrl,
        service: "github",
        type: "pr",
        title: "Add thing",
        url: pageUrl,
        modified_at: 5,
      },
    });
  }

  /** Load the worker module fresh, registering its listeners against the
   *  already-installed harness. Unlike the file's own `load()`, this does not
   *  flush via a real setTimeout: fake timers are already active for this whole
   *  describe block (see beforeEach), and every listener this task cares about
   *  is registered synchronously at import time, before the fire-and-forget
   *  startup sequence even begins. */
  async function loadWorker(): Promise<void> {
    vi.resetModules();
    await import("../../src/background/service-worker.ts");
  }

  /** Advance past the 600ms debounce and let the resulting resolve settle. */
  async function settleAmbient(): Promise<void> {
    await vi.advanceTimersByTimeAsync(700);
  }

  beforeEach(() => {
    harness = installChromeMock();
    harness.storage.set(CONNECTION_KEY, conn);
    // Keep tabsGet truthful across navigations: decideAmbient re-reads the tab's
    // CURRENT url via tabUrl only after its resolve settles, and the overtaken-run
    // test needs that read to reflect whichever navigation happened most recently,
    // not a fixed fixture value.
    addNavigationListener((nav) => {
      harness.tabsGet.mockResolvedValue({ url: nav.url });
    });
    // The gateway stub for /v1/items/resolve: a `found` outcome for either PR,
    // gated through takeResolveGate so holdNextResolve can hold one call open.
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const gate = harness.takeResolveGate();
      if (gate !== undefined) {
        await gate;
      }
      const u = String(url);
      if (u.includes(encodeURIComponent(PR_URL))) {
        return resolveFoundResponse(PR_URL);
      }
      if (u.includes(encodeURIComponent(OTHER_PR_URL))) {
        return resolveFoundResponse(OTHER_PR_URL);
      }
      return jsonRes(404, {});
    });
    // Fake timers from the START of the test — the debounce's setTimeout is
    // scheduled synchronously inside emitTabUpdated, so the clock it runs on
    // must already be the fake one by the time that call happens.
    vi.useFakeTimers();
  });

  test("a navigation to a resolved page on an enabled host mounts the cue", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    const files = harness.executeScript.mock.calls.map((c) => (c[0] as { files?: string[] }).files);
    expect(files).toContainEqual(["cue.js"]);
  });

  test("a navigation on a host that is not switched on injects nothing", async () => {
    await loadWorker();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  // The preference alone is not enough: a grant withdrawn from
  // chrome://extensions never touches the "ambient-hosts" list, so a stored,
  // switched-on pattern that the browser no longer grants must produce no
  // cue. `harness.grantedOrigins` is deliberately left empty here — the
  // pattern is enabled in storage but not (or no longer) granted.
  test("a host enabled in storage but not granted by the browser injects nothing", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    await loadWorker();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("a host enabled in storage AND granted by the browser mounts the cue", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    const files = harness.executeScript.mock.calls.map((c) => (c[0] as { files?: string[] }).files);
    expect(files).toContainEqual(["cue.js"]);
  });

  test("the same item twice in one tab injects the cue once", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    harness.emitTabUpdated(7, { url: `${PR_URL}/files` }, { active: true });
    await settleAmbient();
    const cueInjections = harness.executeScript.mock.calls.filter(
      (c) => (c[0] as { files?: string[] }).files?.[0] === "cue.js",
    );
    expect(cueInjections).toHaveLength(1);
  });

  test("closing the tab forgets it, so returning to the same PR cues again", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    harness.emitTabRemoved(7);
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    const cueInjections = harness.executeScript.mock.calls.filter(
      (c) => (c[0] as { files?: string[] }).files?.[0] === "cue.js",
    );
    expect(cueInjections).toHaveLength(2);
  });

  test("a run overtaken by a newer navigation in the same tab drops its result", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    // Hold the first resolve open past the second navigation, so the two runs
    // genuinely overlap rather than merely being scheduled apart.
    let release: (() => void) | undefined;
    harness.holdNextResolve(new Promise<void>((r) => (release = r)));
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    harness.emitTabUpdated(7, { url: OTHER_PR_URL }, { active: true });
    await settleAmbient();
    release?.();
    await settleAmbient();
    const cued = harness.executeScript.mock.calls.filter(
      (c) => (c[0] as { files?: string[] }).files?.[0] === "cue.js",
    );
    // Exactly one cue, and it is the newer page's.
    expect(cued).toHaveLength(1);
  });

  // The test above overlaps runs for two DIFFERENT items, so ambient.ts's own
  // post-resolve recheck (comparing `currentUrl` against the recognition it
  // resolved) already kills the stale run on its own — that test would still
  // pass with the generation check deleted. Pin the generation check itself by
  // overlapping two navigations to the SAME item (a PR's Conversation tab, then
  // its Files tab): the post-resolve recheck PASSES for the stale run (same
  // product/kind/ref), and the already-cued gate can't save it either, because
  // it reads `lastCued` before the resolve — before the second nav's run has had
  // a chance to record anything there. Only the generation check stops the stale
  // run from calling showCue a second time.
  test("a run overtaken by a navigation to the SAME item also drops its result", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    let release: (() => void) | undefined;
    harness.holdNextResolve(new Promise<void>((r) => (release = r)));
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    harness.emitTabUpdated(7, { url: `${PR_URL}/files` }, { active: true });
    await settleAmbient();
    release?.();
    await settleAmbient();
    const cued = harness.executeScript.mock.calls.filter(
      (c) => (c[0] as { files?: string[] }).files?.[0] === "cue.js",
    );
    expect(cued).toHaveLength(1);
  });

  // If a tab closes while the winning run is still inside `showCue`'s await, the
  // close handler clears `ambientGeneration`/`lastCuedByTab` for that tab BEFORE
  // the pending run resumes and writes its own `lastCuedByTab` entry — a stale
  // write for a tab nothing is tracking any more. Reusing the same tab id for a
  // fresh navigation to the SAME PR is the observable proxy: a leaked entry would
  // wrongly read as "already cued" and suppress the second cue.
  test("a tab closed while showCue is in flight leaves no stale dedupe entry", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    let releaseInject: (() => void) | undefined;
    harness.executeScript.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseInject = () => resolve([{ result: undefined }]);
        }),
    );
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    // decideAmbient has resolved "show"; showCue's cue.js inject is now pending.
    harness.emitTabRemoved(7);
    releaseInject?.();
    await settleAmbient();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    const cued = harness.executeScript.mock.calls.filter(
      (c) => (c[0] as { files?: string[] }).files?.[0] === "cue.js",
    );
    expect(cued).toHaveLength(2);
  });

  // The tab-close test above proves the guard skips the write for a DEAD tab.
  // This is the other half: a run whose tab is still open, but whose generation
  // was superseded by a newer navigation while showCue was still in flight, must
  // still WRITE its dedupe entry — the cue it mounted is a true fact regardless
  // of what navigated next, and it can never wrongly suppress a cue for a
  // DIFFERENT item (the dedupe check compares with sameItem). The superseding
  // navigation here is INACTIVE, so it bumps the generation without itself
  // reaching a resolve/showCue — isolating the guard's effect on the first run's
  // own write.
  test("a same-item navigation superseding an in-flight showCue does not block that run's dedupe write", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    let releaseInject: (() => void) | undefined;
    harness.executeScript.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseInject = () => resolve([{ result: undefined }]);
        }),
    );
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    // Supersedes the generation without producing a cue of its own (inactive tab
    // — decideAmbient's cheapest gate returns before any resolve).
    harness.emitTabUpdated(7, { url: `${PR_URL}/files` }, { active: false });
    await settleAmbient();
    releaseInject?.();
    await settleAmbient();
    // The tab is still open, so the first run's write went through despite being
    // superseded. A third navigation to the same item must find it already-cued.
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await settleAmbient();
    const cued = harness.executeScript.mock.calls.filter(
      (c) => (c[0] as { files?: string[] }).files?.[0] === "cue.js",
    );
    expect(cued).toHaveLength(1);
  });

  // SPA URL rewrites arrive in bursts. Two navigations inside the 600ms window
  // must cost ONE resolve — the second clears the first's pending timer — and
  // the cue that results is the LATER page's.
  test("a burst of navigations in one tab costs one resolve, for the last page", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await vi.advanceTimersByTimeAsync(300);
    harness.emitTabUpdated(7, { url: OTHER_PR_URL }, { active: true });
    await settleAmbient();

    // Only the item-resolve calls: a resolve also reads the agent roster
    // alongside, which is not what the debounce is about.
    const resolves = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes("/v1/items/resolve?"));
    expect(resolves).toHaveLength(1);
    expect(resolves[0]).toContain(encodeURIComponent(OTHER_PR_URL));
    const cued = harness.executeScript.mock.calls.filter(
      (c) => (c[0] as { files?: string[] }).files?.[0] === "cue.js",
    );
    expect(cued).toHaveLength(1);
  });

  // A tab closed inside the debounce window must not resolve at all: its timer
  // is cancelled with the rest of the tab's ambient state.
  test("closing a tab before its debounce fires cancels the pending resolve", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    await loadWorker();
    harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    await vi.advanceTimersByTimeAsync(300);
    harness.emitTabRemoved(7);
    await settleAmbient();

    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("an injection failure on a restricted page is swallowed, not thrown", async () => {
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.grantedOrigins.add("https://github.com/*");
    harness.executeScript.mockRejectedValue(new Error("Cannot access contents of the page"));
    await loadWorker();
    expect(() => {
      harness.emitTabUpdated(7, { url: PR_URL }, { active: true });
    }).not.toThrow();
    await settleAmbient();
  });

  test("cue-open injects the panel into the sender's own tab", async () => {
    await loadWorker();
    await harness.emitMessageFromTab({ kind: "cue-open" }, 7);
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ["panel.js"],
    });
  });

  test("cue-open from a sender with no tab injects nothing", async () => {
    await loadWorker();
    // A message with no `sender.tab` — what the popup or the options page sends.
    // Only a real tab can be acted on, and the tab id comes from the browser's
    // sender rather than the message, so there is nothing here to fall back to.
    await harness.emitMessage({ kind: "cue-open" });
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  describe("palette routes", () => {
    // The enclosing block runs on fake timers for the ambient debounce; these
    // routes have none, and `settle()` needs a real clock.
    beforeEach(() => {
      vi.useRealTimers();
    });

    const hookCalls = (): { target: { tabId: number }; args?: unknown[] }[] =>
      harness.executeScript.mock.calls
        .map((c) => c[0] as { target: { tabId: number }; func?: unknown; args?: unknown[] })
        .filter((c) => typeof c.func === "function");

    test("palette-intent calls the hook in the sender's own tab", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab({ kind: "palette-intent", intent: { kind: "deploy" } }, 7);
      await settle();
      const calls = hookCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.target).toEqual({ tabId: 7 });
      expect(calls[0]?.args?.[2]).toEqual({ kind: "deploy" });
    });

    test("ask-page opens the brief page for the sender's own tab", async () => {
      await loadWorker();
      await harness.emitMessageFromTab({ kind: "ask-page" }, 7);
      await settle();
      expect(harness.tabsCreate).toHaveBeenCalledTimes(1);
      expect(harness.tabsCreate).toHaveBeenCalledWith({
        url: "chrome-extension://mock/brief.html?tab=7",
      });
    });

    test("ask-page ignores a tabId in the payload", async () => {
      await loadWorker();
      await harness.emitMessageFromTab({ kind: "ask-page", tabId: 99 }, 7);
      await settle();
      expect(harness.tabsCreate).toHaveBeenCalledWith({
        url: "chrome-extension://mock/brief.html?tab=7",
      });
    });

    test("ask-page with no sender tab opens nothing", async () => {
      await loadWorker();
      await harness.emitMessage({ kind: "ask-page" });
      await settle();
      expect(harness.tabsCreate).not.toHaveBeenCalled();
    });

    test("palette-intent with no sender tab injects nothing", async () => {
      await loadWorker();
      await harness.emitMessage({ kind: "palette-intent", intent: { kind: "deploy" } });
      await settle();
      expect(harness.executeScript).not.toHaveBeenCalled();
    });

    test("a tabId in the payload is ignored", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab(
        { kind: "palette-intent", tabId: 99, intent: { kind: "related", tabId: 99 } },
        7,
      );
      await settle();
      const targets = harness.executeScript.mock.calls.map(
        (c) => (c[0] as { target: { tabId: number } }).target.tabId,
      );
      expect(targets.length).toBeGreaterThan(0);
      expect(targets.every((t) => t === 7)).toBe(true);
    });

    test("extra keys on the intent do not reach the page", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab(
        {
          kind: "palette-intent",
          intent: { kind: "lane", lane: "impact", smuggled: "x" },
        },
        7,
      );
      await settle();
      const calls = hookCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.args?.[2]).toEqual({ kind: "lane", lane: "impact" });
      expect(JSON.stringify(calls[0]?.args)).not.toContain("smuggled");
    });

    test("a selection intent is rebuilt to exactly its three keys", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab(
        {
          kind: "palette-intent",
          intent: { kind: "selection", text: "widget", intent: "define", smuggled: "x" },
        },
        7,
      );
      await settle();
      const calls = hookCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.args?.[2]).toEqual({ kind: "selection", text: "widget", intent: "define" });
      expect(JSON.stringify(calls[0]?.args)).not.toContain("smuggled");
    });

    test("a bare candidates intent is delivered", async () => {
      await loadWorker();
      harness.executeScript.mockResolvedValue([{ result: true }]);
      await harness.emitMessageFromTab(
        { kind: "palette-intent", intent: { kind: "candidates" } },
        7,
      );
      await settle();
      const calls = hookCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.target).toEqual({ tabId: 7 });
      expect(calls[0]?.args?.[2]).toEqual({ kind: "candidates" });
    });

    test("a malformed palette-intent is not routed", async () => {
      await loadWorker();
      await harness.emitMessageFromTab(
        { kind: "palette-intent", intent: { kind: "lane", lane: "glossary" } },
        7,
      );
      await settle();
      expect(harness.executeScript).not.toHaveBeenCalled();
    });

    test("quick-clip selection runs capture on the sender's tab", async () => {
      await loadWorker();
      harness.storage.set(CONNECTION_KEY, conn);
      harness.executeScript.mockResolvedValue([{ result: undefined }]);
      await harness.emitMessageFromTab({ kind: "quick-clip", mode: "selection" }, 7);
      await settle();
      const targets = harness.executeScript.mock.calls.map(
        (c) => (c[0] as { target: { tabId: number } }).target.tabId,
      );
      expect(targets.length).toBeGreaterThan(0);
      expect(targets.every((t) => t === 7)).toBe(true);
      expect(harness.executeScript).toHaveBeenCalledWith({
        target: { tabId: 7 },
        files: ["capture.js"],
      });
    });

    test("quick-clip with no sender tab does nothing", async () => {
      await loadWorker();
      harness.storage.set(CONNECTION_KEY, conn);
      await harness.emitMessage({ kind: "quick-clip", mode: "article" });
      await settle();
      expect(harness.executeScript).not.toHaveBeenCalled();
      expect(harness.tabsQuery).not.toHaveBeenCalled();
    });
  });
});

describe("a rejected token is remembered", () => {
  test("a 401 from the gateway sets stale on the stored connection", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(401, { error: "unauthorized" }));

    const res = await harness.emitMessage({ kind: "clip", capture, tags: [] });
    await settle();

    expect(res).toMatchObject({ kind: "clip", ok: false, reason: "unauthorized" });
    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
  });

  test("a successful clip records the time and leaves stale false", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, { ...conn, stale: true });
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));

    await harness.emitMessage({ kind: "clip", capture, tags: [] });
    await settle();

    const stored = harness.storage.get(CONNECTION_KEY) as Connection;
    expect(stored.stale).toBe(false);
    expect(typeof stored.lastClipAt).toBe("number");
  });

  // Recording that time is fire-and-forget: the answer never waits on it, and a
  // failing write is caught there rather than escaping the worker. Awaiting it
  // would turn the clip into a `server_error`; dropping its `.catch` would leave
  // an unhandled rejection.
  test("a clip whose success-time write fails still answers ok, with nothing unhandled", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, { id: "1", status: "created" }));
    let connectionWrites = 0;
    harness.storageSet.mockImplementation(async (items: Record<string, unknown>) => {
      if (CONNECTION_KEY in items) {
        connectionWrites += 1;
        throw new Error("QUOTA_BYTES quota exceeded");
      }
      for (const [key, value] of Object.entries(items)) {
        harness.storage.set(key, value);
      }
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    let res: unknown;
    try {
      res = await harness.emitMessage({ kind: "clip", capture, tags: [] });
      await settle();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: false });
    // The failing write really was made — not a clip that never got that far.
    expect(connectionWrites).toBe(1);
    expect(unhandled).toEqual([]);
    expect(harness.storage.get(CONNECTION_KEY)).toEqual(conn);
  });

  test("an unreachable gateway is NOT a rejected token", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

    await harness.emitMessage({ kind: "clip", capture, tags: [] });
    await settle();

    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBeUndefined();
  });

  // Regression for the queue drain being one of the four clip paths that used to
  // bypass `stale` entirely — postClipPaced is the seam shared by clipDeps AND
  // flushDeps, so a 401 discovered by the background drain must set it too.
  test("a 401 discovered by the queue drain (background alarm) sets stale", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    harness.storage.set(QUEUE_KEY, [queued("https://ex.com/a")]);
    globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(401, { error: "unauthorized" }));

    harness.emitAlarm(FLUSH_ALARM);
    await settle();

    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
    // The entry stays queued — a dead token is not something a retry can fix.
    expect(harness.storage.get(QUEUE_KEY)).toHaveLength(1);
  });
});

describe("discover route", () => {
  test("responds with the first origin that answers", async () => {
    await load();
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(jsonRes(200, { status: "ok", gateway: "read_only_http" }));

    const res = await harness.emitMessage({ kind: "discover" });

    expect(res).toEqual({ kind: "discover", origin: "http://127.0.0.1:7474" });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:7474/v1/health",
      expect.objectContaining({ method: "GET" }),
    );
  });

  test("nothing listening responds with null, not an error", async () => {
    await load();
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await harness.emitMessage({ kind: "discover" });

    expect(res).toEqual({ kind: "discover", origin: null });
  });

  test("discovery needs no pairing — it is the step before pairing", async () => {
    await load();
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(jsonRes(200, { status: "ok", gateway: "read_only_http" }));

    const res = await harness.emitMessage({ kind: "discover" });

    expect(res).toEqual({ kind: "discover", origin: "http://127.0.0.1:7474" });
    // No Authorization header: discovery runs before there is any token to send.
    const init = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock
      .calls[0]?.[1];
    expect(JSON.stringify(init)).not.toContain("Authorization");
  });
});

describe("show-related context menu", () => {
  test("clicking it injects the panel into the RIGHT-CLICKED tab", async () => {
    await load();
    harness.executeScript.mockClear();
    harness.emitMenuClick("show-related", 42);
    await settle();
    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 42 }, files: ["panel.js"] }),
    );
  });

  test("an unknown menu id does nothing at all — it does not fall through to a clip", async () => {
    await load();
    harness.executeScript.mockClear();
    harness.emitMenuClick("not-ours", 42);
    await settle();
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("the menu registers every entry", async () => {
    await load();
    const ids = harness.contextMenusCreate.mock.calls.map((c) => (c[0] as { id: string }).id);
    expect(ids).toEqual([
      "clip-page",
      "clip-selection",
      "show-related",
      "define-selection",
      "related-to-selection",
      "still-used-selection",
      "add-passage",
    ]);
  });
});

describe("the selection context menus", () => {
  /** The call the worker makes to reach an open panel's hook: a `func`
   *  injection, never `files: ["panel.js"]` — that entry self-toggles and would
   *  close the panel it was trying to hand a selection to. */
  function hookCalls(): unknown[] {
    return harness.executeScript.mock.calls
      .map((c) => c[0] as { func?: unknown; args?: unknown[] })
      .filter((arg) => typeof arg.func === "function");
  }

  function fileCalls(): unknown[] {
    return harness.executeScript.mock.calls
      .map((c) => c[0] as { files?: string[] })
      .filter((arg) => arg.files !== undefined);
  }

  test("hands the selection to an ALREADY-OPEN panel without re-injecting it", async () => {
    await load();
    harness.executeScript.mockClear();
    // The hook reports it handled the delivery — a panel is open.
    harness.executeScript.mockResolvedValue([{ result: true }]);

    harness.emitMenuClick("define-selection", 42, "blast radius");
    await settle();

    expect(hookCalls()).toHaveLength(1);
    // The load-bearing assertion: panel.js is NOT injected, so the open panel
    // stays open instead of being toggled shut.
    expect(fileCalls()).toEqual([]);
    const [arg] = hookCalls() as Array<{ args: unknown[] }>;
    expect(arg?.args?.[2]).toEqual({ kind: "selection", text: "blast radius", intent: "define" });
  });

  test("mounts a panel first when none is open, then delivers", async () => {
    await load();
    harness.executeScript.mockClear();
    // First hook call finds no panel; the injection resolves; the retry lands.
    harness.executeScript
      .mockResolvedValueOnce([{ result: false }])
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValue([{ result: true }]);

    harness.emitMenuClick("related-to-selection", 7, "canary");
    await settle();

    expect(fileCalls()).toEqual([expect.objectContaining({ files: ["panel.js"] })]);
    expect(hookCalls()).toHaveLength(2);
    const last = hookCalls().at(-1) as { args: unknown[] };
    expect(last.args[2]).toEqual({ kind: "selection", text: "canary", intent: "related" });
  });

  test("still-used delivers the selection as a still-used intent", async () => {
    await load();
    harness.executeScript.mockClear();
    harness.executeScript.mockResolvedValue([{ result: true }]);

    harness.emitMenuClick("still-used-selection", 42, "arn:aws:s3:::legacy");
    await settle();

    expect(fileCalls()).toEqual([]);
    const [arg] = hookCalls() as Array<{ args: unknown[] }>;
    expect(arg?.args?.[2]).toEqual({
      kind: "selection",
      text: "arn:aws:s3:::legacy",
      intent: "still-used",
    });
  });

  test("targets the RIGHT-CLICKED tab", async () => {
    await load();
    harness.executeScript.mockClear();
    harness.executeScript.mockResolvedValue([{ result: true }]);

    harness.emitMenuClick("define-selection", 99, "canary");
    await settle();

    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 99 } }),
    );
  });

  // A selection belongs to ONE page. Falling back to the active tab — as the
  // plain panel entry does — could put a term from one page into a panel
  // describing another.
  test("does nothing at all without a tab id", async () => {
    await load();
    harness.executeScript.mockClear();

    harness.emitMenuClick("define-selection", undefined, "canary");
    await settle();

    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  // The browser only offers a selection entry when there IS a selection, so an
  // empty one is a browser-level surprise: open the panel and let its own
  // mount-time snapshot do better than a request built on nothing.
  test("falls back to opening the panel when the browser sends no text", async () => {
    await load();
    harness.executeScript.mockClear();

    harness.emitMenuClick("define-selection", 5, "");
    await settle();

    expect(fileCalls()).toEqual([expect.objectContaining({ files: ["panel.js"] })]);
    expect(hookCalls()).toEqual([]);
  });
});

describe("C10 routing", () => {
  test("routes deploy-preflight and answers on the port", async () => {
    await load();
    const res = await harness.emitMessage({
      kind: "deploy-preflight",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
    });
    expect(res).toMatchObject({ kind: "deploy-preflight" });
  });

  test("routes service-bindings-list", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "service-bindings-list" });
    expect(res).toMatchObject({ kind: "service-bindings-list", ok: true });
  });

  test("a malformed deploy-preflight is refused, not routed", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "deploy-preflight", product: "nope", scope: "" });
    expect(res).toBeUndefined();
  });

  test("service-bindings-list: a storage read failure → ok:false, not a fabricated empty list", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    const res = await harness.emitMessage({ kind: "service-bindings-list" });
    expect(res).toEqual({ kind: "service-bindings-list", ok: false });
  });

  test("routes service-bind", async () => {
    await load();
    const res = await harness.emitMessage({
      kind: "service-bind",
      binding: {
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
        serviceId: "svc-1",
      },
    });
    expect(res).toMatchObject({ kind: "service-bind" });
  });

  test("routes service-unbind", async () => {
    await load();
    const res = await harness.emitMessage({
      kind: "service-unbind",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
    });
    expect(res).toEqual({ kind: "service-bind", ok: true });
  });

  test("routes service-bindings-check, which needs a pairing", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "service-bindings-check" });
    expect(res).toEqual({ kind: "service-bindings-check", ok: false, reason: "not_paired" });
  });

  // Each route's first await is a storage read; a failing one must come back as
  // that route's own closed `server_error`, never an unhandled rejection that
  // leaves the panel waiting on a reply that never arrives.
  test.each([
    [
      "deploy-preflight",
      {
        kind: "deploy-preflight",
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
      },
      { kind: "deploy-preflight", ok: false, reason: "server_error" },
    ],
    [
      "service-bind",
      {
        kind: "service-bind",
        binding: {
          product: "github",
          origin: "https://github.com",
          scope: "acme/web",
          serviceId: "svc-1",
        },
      },
      { kind: "service-bind", ok: false, reason: "server_error" },
    ],
    [
      "service-unbind",
      {
        kind: "service-unbind",
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
      },
      { kind: "service-bind", ok: false, reason: "server_error" },
    ],
    [
      "service-bindings-check",
      { kind: "service-bindings-check" },
      { kind: "service-bindings-check", ok: false, reason: "server_error" },
    ],
  ])("%s: a storage read failure → server_error", async (_kind, message, expected) => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage(message)).toEqual(expected);
  });
});

describe("N8.1 pre-review routing", () => {
  const PR = "https://github.com/acme/web/pull/482";

  test("prereview on a PR page posts the resolveUrl to the gateway", async () => {
    // Before `load`: the worker's deps capture `fetch` at import.
    globalThis.fetch = vi.fn(async () => jsonRes(429, {}));
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({ kind: "prereview", pageUrl: PR });
    expect(res).toEqual({ kind: "prereview", ok: false, reason: "rate_limited" });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://127.0.0.1:8765/v1/prereview");
    expect(JSON.parse(String(init.body))).toEqual({ url: PR });
  });

  test("prereview off a PR page answers not_a_pr_page without a request", async () => {
    globalThis.fetch = vi.fn();
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({ kind: "prereview", pageUrl: "https://example.com/" });
    expect(res).toEqual({ kind: "prereview", ok: false, reason: "not_a_pr_page" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a malformed prereview is refused, not routed", async () => {
    await load();
    expect(await harness.emitMessage({ kind: "prereview", pageUrl: "" })).toBeUndefined();
  });

  test("prereview: a storage read failure → server_error", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "prereview", pageUrl: PR })).toEqual({
      kind: "prereview",
      ok: false,
      reason: "server_error",
    });
  });

  test("prereview-dismiss persists the flag and answers ok", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "prereview-dismiss" });
    expect(res).toEqual({ kind: "prereview-dismiss", ok: true });
    expect(harness.storage.get("prereview-hint-dismissed")).toBe(true);
  });

  test("prereview-dismiss: a storage write failure answers ok:false", async () => {
    await load();
    harness.storageSet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "prereview-dismiss" })).toEqual({
      kind: "prereview-dismiss",
      ok: false,
    });
  });
});

describe("N8.2 incident-record routing", () => {
  const INCIDENT = "https://acmeco.pagerduty.com/incidents/PT4KHLK";

  test("incident on a PagerDuty incident page asks the gateway with the resolveUrl", async () => {
    // Before `load`: the worker's deps capture `fetch` at import.
    globalThis.fetch = vi.fn(async () => jsonRes(429, {}));
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({ kind: "incident", pageUrl: INCIDENT });
    expect(res).toEqual({ kind: "incident", ok: false, reason: "rate_limited" });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const sent = new URL(url);
    expect(`${sent.origin}${sent.pathname}`).toBe("http://127.0.0.1:8765/v1/incidents");
    expect(sent.searchParams.get("url")).toBe(INCIDENT);
    expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${conn.token}`);
  });

  test("incident off an incident page answers not_an_incident_page without a request", async () => {
    globalThis.fetch = vi.fn();
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({
      kind: "incident",
      pageUrl: "https://github.com/acme/web/pull/482",
    });
    expect(res).toEqual({ kind: "incident", ok: false, reason: "not_an_incident_page" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a 401 from the incident route marks the pairing stale", async () => {
    globalThis.fetch = vi.fn(async () => jsonRes(401, { error: "unauthorized" }));
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({ kind: "incident", pageUrl: INCIDENT });
    expect(res).toEqual({ kind: "incident", ok: false, reason: "unauthorized" });
    await settle();
    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
  });

  test("a malformed incident request is refused, not routed", async () => {
    await load();
    expect(await harness.emitMessage({ kind: "incident", pageUrl: "" })).toBeUndefined();
  });

  test("incident: a storage read failure → server_error", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "incident", pageUrl: INCIDENT })).toEqual({
      kind: "incident",
      ok: false,
      reason: "server_error",
    });
  });

  test("incidents-hint-dismiss persists the flag and answers ok", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "incidents-hint-dismiss" });
    expect(res).toEqual({ kind: "incidents-hint-dismiss", ok: true });
    expect(harness.storage.get("incidents-hint-dismissed")).toBe(true);
  });

  test("incidents-hint-dismiss: a storage write failure answers ok:false", async () => {
    await load();
    harness.storageSet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "incidents-hint-dismiss" })).toEqual({
      kind: "incidents-hint-dismiss",
      ok: false,
    });
  });
});

describe("egress routing", () => {
  test.each(["egress-window", "egress-verify", "egress-prove"])(
    "%s: not paired answers not_paired under its own kind, without a request",
    async (kind) => {
      await load();
      globalThis.fetch = vi.fn();
      expect(await harness.emitMessage({ kind })).toEqual({
        kind,
        ok: false,
        reason: "not_paired",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  test("egress-verify: a paired read returns the gateway's verdict, broken chain included", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn(async () =>
      jsonRes(200, { ok: false, verifiedRows: 40, brokenAt: 41, reason: "hash mismatch" }),
    );
    const res = await harness.emitMessage({ kind: "egress-verify" });
    expect(res).toEqual({
      kind: "egress-verify",
      ok: true,
      verdict: { intact: false, brokenAt: 41, verifiedRows: 40, reason: "hash mismatch" },
    });
    const [url] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(url).toBe("http://127.0.0.1:8765/v1/egress/verify");
  });

  test("egress-prove: a paired read passes the window through and returns the proof", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const proof = {
      digest: "abc",
      sigB64: "c2ln",
      pubkeyB64: "cHVi",
      rowsTotal: 3,
      rowsTruncated: false,
    };
    globalThis.fetch = vi.fn(async () => jsonRes(200, proof));
    const res = await harness.emitMessage({ kind: "egress-prove", since: 3, until: 9 });
    expect(res).toEqual({ kind: "egress-prove", ok: true, proof });
    const [url] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(url).toContain("/v1/egress/prove?");
    expect(url).toContain("since=3");
    expect(url).toContain("until=9");
  });

  test("egress-window: a gateway without the route answers unsupported", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn(async () => jsonRes(404, { error: "not_found" }));
    expect(await harness.emitMessage({ kind: "egress-window" })).toEqual({
      kind: "egress-window",
      ok: false,
      reason: "unsupported",
    });
  });

  // The prefix branch hands every `egress-*` kind to the fan-out; the real
  // guards inside it decide. A kind none of them accepts — or a well-known kind
  // whose payload fails its guard — is answered under the REQUEST'S own kind,
  // and never reaches the gateway.
  test("an egress-* message no guard accepts answers server_error under its own kind", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn();
    expect(await harness.emitMessage({ kind: "egress-nonsense" })).toEqual({
      kind: "egress-nonsense",
      ok: false,
      reason: "server_error",
    });
    expect(await harness.emitMessage({ kind: "egress-window", before: -1 })).toEqual({
      kind: "egress-window",
      ok: false,
      reason: "server_error",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a storage failure answers server_error under the request's own kind", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "egress-verify" })).toEqual({
      kind: "egress-verify",
      ok: false,
      reason: "server_error",
    });
  });

  test("a message that is not an object reaches no route at all", async () => {
    await load();
    globalThis.fetch = vi.fn();
    for (const message of [null, "egress-window", 42]) {
      expect(await harness.emitMessage(message)).toBeUndefined();
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("capture route", () => {
  const PAGE = "https://wiki.example.com/runbook";
  const captured = {
    url: PAGE,
    title: "Runbook",
    mode: "article",
    body: "the body text",
    readableFound: true,
  };

  /** capture.js inject, then the capture func whose result is read. */
  function seedCapture(h: ChromeHarness): void {
    h.tabsGet.mockResolvedValue({ url: PAGE });
    h.executeScript
      .mockResolvedValueOnce([{ result: undefined }])
      .mockResolvedValueOnce([{ result: captured }]);
  }

  test("a capture from a tab injects into THAT tab and answers with the capture and a preview", async () => {
    await load();
    seedCapture(harness);
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PAGE }, 9);
    expect(harness.executeScript).toHaveBeenCalledWith({
      target: { tabId: 9 },
      files: ["capture.js"],
    });
    expect(res).toMatchObject({ kind: "capture", ok: true, capture: captured });
    expect((res as { preview: unknown }).preview).not.toBeNull();
  });

  test("a panel capture uses the remembered shape and the preview names it", async () => {
    await load();
    harness.storage.set("capture-shape", "full");
    seedCapture(harness);
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PAGE }, 9);
    expect(harness.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 9 },
        args: ["article", "full", { interactive: true, transcriptLang: "browser" }],
      }),
    );
    expect(res).toMatchObject({ kind: "capture", ok: true, capture: { shape: "full" } });
    const fields = (res as { preview: { fields: { label: string; value: string }[] } }).preview
      .fields;
    expect(fields.find((f) => f.label === "Mode")?.value).toBe("article (full page)");
  });

  // No sender tab means no page to capture. Fail closed with the vocabulary the
  // panel already renders, before anything is injected anywhere.
  test("a capture with no sender tab answers injection-failed and injects nothing", async () => {
    await load();
    harness.executeScript.mockClear();
    const res = await harness.emitMessage({ kind: "capture", pageUrl: PAGE });
    expect(res).toEqual({ kind: "capture", ok: false, reason: "injection-failed" });
    expect(harness.executeScript).not.toHaveBeenCalled();
  });

  test("a preview preference that cannot be read fails safe: the capture with a built preview", async () => {
    await load();
    seedCapture(harness);
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "preview-enabled") {
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PAGE }, 9);
    expect(res).toMatchObject({ kind: "capture", ok: true, capture: captured });
    expect((res as { preview: unknown }).preview).not.toBeNull();
  });

  test("a capture whose handler rejects answers injection-failed rather than hanging", async () => {
    await load();
    seedCapture(harness);
    // Every read on the route now fails safe on its own; the clock the preview
    // stamps is what is left to throw, after the capture has been read.
    vi.spyOn(Date, "now").mockImplementation(() => {
      throw new Error("clock unavailable");
    });
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PAGE }, 9);
    vi.mocked(Date.now).mockRestore();
    expect(res).toEqual({ kind: "capture", ok: false, reason: "injection-failed" });
  });

  test("a top-frame capture on a PDF tab answers the pdf arm without running capture.js", async () => {
    const PDF = "https://ex.com/paper.pdf";
    await load();
    harness.tabsGet.mockResolvedValue({ url: `${PDF}#page=3`, title: "Paper" });
    harness.executeScript.mockImplementation(async (opts: { func?: unknown }) => [
      { result: opts.func === undefined ? undefined : "application/pdf" },
    ]);
    const res = await harness.emitMessageFromTab({ kind: "capture", pageUrl: PDF }, 9, 0);
    expect(res).toEqual({ kind: "capture", ok: true, pdf: { url: PDF }, preview: true });
    expect(harness.executeScript).not.toHaveBeenCalledWith(
      expect.objectContaining({ files: ["capture.js"] }),
    );
  });
});

describe("resolve and fetch routes — the remaining arms", () => {
  // The worker binds the connector-health store to its own clock and to the
  // public `/v1/connectors` read; a dashboard is the one surface that reads it.
  test("resolve: a dashboard reports its connector's health from /v1/connectors", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const seen: string[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      seen.push(u);
      if (u.includes("/v1/connectors")) {
        return jsonRes(200, { data: [{ connectorId: "github", state: "degraded" }] });
      }
      return jsonRes(404, {});
    });

    const res = await harness.emitMessage({ kind: "resolve", pageUrl: "https://github.com/" });

    expect(seen.some((u) => u.startsWith("http://127.0.0.1:8765/v1/connectors"))).toBe(true);
    expect(res).toMatchObject({
      kind: "resolve",
      ok: true,
      recognition: { ok: true, kind: "home", product: "github" },
      connector: { state: "degraded" },
    });
  });

  // `handleResolve`/`handleFetch` reject only when a storage read underneath
  // them fails. The reply must still be a well-formed failure — the panel waits
  // on it — carrying the synthesised unknown-host recognition.
  test.each(["resolve", "fetch"] as const)(
    "%s: a storage read failure answers server_error, never silence",
    async (kind) => {
      await load();
      harness.storageGet.mockRejectedValueOnce(new Error("storage unavailable"));
      expect(
        await harness.emitMessage({ kind, pageUrl: "https://github.com/acme/web/pull/1" }),
      ).toEqual({
        kind,
        ok: false,
        recognition: { ok: false, reason: "unknown-host" },
        reason: "server_error",
      });
    },
  );
});
