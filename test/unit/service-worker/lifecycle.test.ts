// The startup sequence, the alarm and command listeners, a rejected token and discovery.

import { describe, expect, test, vi } from "vitest";
import type { Connection } from "../../../src/shared/types.ts";
import {
  CONNECTION_KEY,
  capture,
  conn,
  FLUSH_ALARM,
  harness,
  installWorkerHooks,
  jsonRes,
  load,
  QUEUE_KEY,
  queued,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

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
