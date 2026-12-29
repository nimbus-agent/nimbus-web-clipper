// handleClip and handleRelated, the offline queue and the remembered tags.

import { describe, expect, test } from "vitest";
import {
  type ClipDeps,
  handleClip,
  handleQueueList,
  handleQueueRemove,
  handleQueueRetry,
  handleRelated,
} from "../../../src/background/handlers.ts";
import type { QueuedClip } from "../../../src/shared/queue.ts";
import type { Connection } from "../../../src/shared/types.ts";

const conn: Connection = {
  origin: "http://127.0.0.1:8765",
  token: "tok",
  label: "chrome",
  pairedAt: 100,
};
const capture = {
  url: "https://ex.com/p",
  title: "T",
  mode: "article" as const,
  body: "b",
  readableFound: true,
};

describe("handleClip", () => {
  test("reports every oldest clip trimmed by storage quota before the queue reaches its cap", async () => {
    const res = await handleClip(
      {
        getConnection: async () => conn,
        postClip: async () => ({ ok: false, reason: "unreachable" }),
        updateQueue: async (mutate) =>
          mutate([queued("first"), queued("second"), queued("third")]).slice(2),
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture },
      false,
    );
    expect(res).toMatchObject({ queued: true, dropped: { title: "first", count: 2 } });
  });
  test("not paired → not_paired without posting", async () => {
    let called = false;
    const res = await handleClip(
      {
        getConnection: async () => null,
        postClip: async () => {
          called = true;
          return { ok: true, status: "created" };
        },
        updateQueue: async (m) => m([]),
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture, tags: [] },
      false,
    );
    expect(res).toEqual({ kind: "clip", ok: false, reason: "not_paired" });
    expect(called).toBe(false);
  });
  test("paired → posts and returns status + bookmarked=false for a readable article", async () => {
    let postedTo = "";
    const res = await handleClip(
      {
        getConnection: async () => conn,
        postClip: async (origin) => {
          postedTo = origin;
          return { ok: true, status: "created" };
        },
        updateQueue: async (m) => m([]),
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture, tags: ["a"] },
      false,
    );
    expect(postedTo).toBe("http://127.0.0.1:8765");
    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: false });
  });
  test("bookmarked=true when the capture was a fallback", async () => {
    const res = await handleClip(
      {
        getConnection: async () => conn,
        postClip: async () => ({ ok: true, status: "created" }),
        updateQueue: async (m) => m([]),
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture: { ...capture, readableFound: false }, tags: [] },
      false,
    );
    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: true });
  });
  test("propagates unauthorized", async () => {
    const res = await handleClip(
      {
        getConnection: async () => conn,
        postClip: async () => ({ ok: false, reason: "unauthorized" }),
        updateQueue: async (m) => m([]),
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture, tags: [] },
      false,
    );
    expect(res).toEqual({ kind: "clip", ok: false, reason: "unauthorized" });
  });
});

describe("handleRelated", () => {
  const conn: Connection = {
    origin: "http://127.0.0.1:8765",
    token: "tok",
    label: "chrome",
    pairedAt: 1,
  };
  const hit = { id: "1", title: "Doc", service: "drive", snippet: "…", url: null };

  test("not paired → not_paired without posting", async () => {
    let called = false;
    const res = await handleRelated(
      {
        getConnection: async () => null,
        postRelated: async () => {
          called = true;
          return { ok: true, items: [] };
        },
      },
      { kind: "related", title: "T" },
    );
    expect(res).toEqual({ kind: "related", ok: false, reason: "not_paired" });
    expect(called).toBe(false);
  });
  test("paired → builds the query, posts to the connection origin, returns items", async () => {
    let postedTo = "";
    let postedQuery: unknown;
    const res = await handleRelated(
      {
        getConnection: async () => conn,
        postRelated: async (origin, _token, query) => {
          postedTo = origin;
          postedQuery = query;
          return { ok: true, items: [hit] };
        },
      },
      { kind: "related", title: "  Hello  ", canonicalUrl: "https://ex.com/p", selection: "" },
    );
    expect(postedTo).toBe("http://127.0.0.1:8765");
    expect(postedQuery).toEqual({ title: "Hello", canonicalUrl: "https://ex.com/p", limit: 10 });
    expect(res).toEqual({ kind: "related", ok: true, items: [hit] });
  });
  test("propagates unauthorized", async () => {
    const res = await handleRelated(
      {
        getConnection: async () => conn,
        postRelated: async () => ({ ok: false, reason: "unauthorized" }),
      },
      { kind: "related", title: "T" },
    );
    expect(res).toEqual({ kind: "related", ok: false, reason: "unauthorized" });
  });
});

function queued(url: string): QueuedClip {
  return {
    payload: { url, title: url, mode: "article", body: "b", tags: [], capturedAt: 1 },
    queuedAt: 1,
    attempts: 0,
  };
}

describe("handleClip — offline queue", () => {
  test("enqueues on a transient failure and reports queued:true", async () => {
    let enqueued: QueuedClip[] = [];
    const res = await handleClip(
      {
        getConnection: async () => conn,
        postClip: async () => ({ ok: false, reason: "unreachable" }),
        updateQueue: async (m) => {
          enqueued = m(enqueued);
          return enqueued;
        },
        nowMs: () => 42,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture, tags: [] },
      false,
    );
    expect(res).toEqual({ kind: "clip", ok: false, reason: "unreachable", queued: true });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]?.payload.url).toBe("https://ex.com/p");
    expect(enqueued[0]?.queuedAt).toBe(42);
  });
  // 429 is transient — the window reopens within a minute — so the clip is queued
  // and auto-retried, unlike the terminal 400/413 reasons.
  test("rate_limited enqueues and reports queued", async () => {
    let queue: QueuedClip[] = [];
    const res = await handleClip(
      {
        getConnection: async () => conn,
        postClip: async () => ({ ok: false, reason: "rate_limited", retryAfterMs: 45_000 }),
        updateQueue: async (m) => {
          queue = m(queue);
          return queue;
        },
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture, tags: [] },
      false,
    );
    expect(res).toEqual({ kind: "clip", ok: false, reason: "rate_limited", queued: true });
    expect(queue).toHaveLength(1);
  });
  test("does NOT enqueue a non-transient failure (unauthorized)", async () => {
    let called = false;
    const res = await handleClip(
      {
        getConnection: async () => conn,
        postClip: async () => ({ ok: false, reason: "unauthorized" }),
        updateQueue: async (m) => {
          called = true;
          return m([]);
        },
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture, tags: [] },
      false,
    );
    expect(res).toEqual({ kind: "clip", ok: false, reason: "unauthorized" });
    expect(called).toBe(false);
  });
  test("does NOT enqueue a payload_too_large failure (it's permanently too big, not offline)", async () => {
    let called = false;
    const res = await handleClip(
      {
        getConnection: async () => conn,
        postClip: async () => ({ ok: false, reason: "payload_too_large" }),
        updateQueue: async (m) => {
          called = true;
          return m([]);
        },
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      { kind: "clip", capture, tags: [] },
      false,
    );
    expect(res).toEqual({ kind: "clip", ok: false, reason: "payload_too_large" });
    expect(called).toBe(false);
  });
});

describe("handleClip — remembering the tags it sent", () => {
  type Outcome = Awaited<ReturnType<ClipDeps["postClip"]>>;

  /** Deps whose post answers `outcome`, recording every `recordTags` call. */
  function recordingDeps(
    outcome: Outcome,
    overrides: Partial<ClipDeps> = {},
  ): { deps: ClipDeps; recorded: string[][]; order: string[] } {
    const recorded: string[][] = [];
    const order: string[] = [];
    let queue: QueuedClip[] = [];
    const deps: ClipDeps = {
      getConnection: async () => conn,
      postClip: async () => outcome,
      updateQueue: async (m) => {
        queue = m(queue);
        order.push("queued");
        return queue;
      },
      recordTags: async (tags) => {
        recorded.push([...tags]);
        order.push("recorded");
      },
      nowMs: () => 1,
      ...overrides,
    };
    return { deps, recorded, order };
  }

  test.each(["created", "updated"] as const)("records the tags after a %s clip", async (status) => {
    const { deps, recorded } = recordingDeps({ ok: true, status });
    const res = await handleClip(deps, { kind: "clip", capture, tags: ["a", "b"] }, true);
    expect(res).toMatchObject({ ok: true, status });
    expect(recorded).toEqual([["a", "b"]]);
  });

  test.each(["unreachable", "server_error"] as const)(
    "records the tags only after a %s clip's queue write lands",
    async (reason) => {
      const { deps, recorded, order } = recordingDeps({ ok: false, reason });
      const res = await handleClip(deps, { kind: "clip", capture, tags: ["a"] }, true);
      expect(res).toEqual({ kind: "clip", ok: false, reason, queued: true });
      expect(recorded).toEqual([["a"]]);
      expect(order).toEqual(["queued", "recorded"]);
    },
  );

  test("records after a rate-limited clip is queued", async () => {
    const { deps, recorded } = recordingDeps({
      ok: false,
      reason: "rate_limited",
      retryAfterMs: 1_000,
    });
    await handleClip(deps, { kind: "clip", capture, tags: ["a"] }, true);
    expect(recorded).toEqual([["a"]]);
  });

  test("records nothing when the queue write throws", async () => {
    const { deps, recorded } = recordingDeps(
      { ok: false, reason: "unreachable" },
      {
        updateQueue: async () => {
          throw new Error("disk full");
        },
      },
    );
    await expect(handleClip(deps, { kind: "clip", capture, tags: ["a"] }, true)).rejects.toThrow(
      "disk full",
    );
    expect(recorded).toEqual([]);
  });

  test.each(["unauthorized", "payload_too_large", "invalid_request"] as const)(
    "records nothing on a terminal %s failure",
    async (reason) => {
      const { deps, recorded } = recordingDeps({ ok: false, reason });
      await handleClip(deps, { kind: "clip", capture, tags: ["a"] }, true);
      expect(recorded).toEqual([]);
    },
  );

  test("records nothing when not paired", async () => {
    const { deps, recorded } = recordingDeps(
      { ok: true, status: "created" },
      { getConnection: async () => null },
    );
    await handleClip(deps, { kind: "clip", capture, tags: ["a"] }, true);
    expect(recorded).toEqual([]);
  });

  test("records nothing for a clip with no tags", async () => {
    const { deps, recorded } = recordingDeps({ ok: true, status: "created" });
    await handleClip(deps, { kind: "clip", capture, tags: [] }, true);
    expect(recorded).toEqual([]);
  });

  test("records nothing when the sender may not remember tags", async () => {
    const { deps, recorded } = recordingDeps({ ok: true, status: "created" });
    await handleClip(deps, { kind: "clip", capture, tags: ["evil"] }, false);
    expect(recorded).toEqual([]);
  });

  test("a rejecting recordTags does not fail the clip", async () => {
    const { deps } = recordingDeps(
      { ok: true, status: "created" },
      { recordTags: () => Promise.reject(new Error("storage unavailable")) },
    );
    const res = await handleClip(deps, { kind: "clip", capture, tags: ["a"] }, true);
    expect(res).toEqual({ kind: "clip", ok: true, status: "created", bookmarked: false });
  });

  test("a rejecting recordTags does not fail a queued clip", async () => {
    const { deps } = recordingDeps(
      { ok: false, reason: "unreachable" },
      { recordTags: () => Promise.reject(new Error("storage unavailable")) },
    );
    const res = await handleClip(deps, { kind: "clip", capture, tags: ["a"] }, true);
    expect(res).toEqual({ kind: "clip", ok: false, reason: "unreachable", queued: true });
  });
});

describe("handleQueue* handlers", () => {
  test("handleQueueList returns the queue projected to views (no body)", async () => {
    const res = await handleQueueList({ getQueue: async () => [queued("a")] });
    expect(res).toEqual({
      kind: "queue",
      items: [{ url: "a", title: "a", queuedAt: 1, attempts: 0 }],
    });
  });
  test("handleQueueRetry flushes (manual) with the given url, then returns the list", async () => {
    let flushOpts: unknown;
    const res = await handleQueueRetry(
      {
        flush: async (opts) => {
          flushOpts = opts;
        },
        getQueue: async () => [queued("a")],
      },
      { kind: "queue-retry", url: "a" },
    );
    expect(flushOpts).toEqual({ url: "a", manual: true });
    expect(res.items.map((i) => i.url)).toEqual(["a"]);
  });
  test("handleQueueRemove drops the url and returns the remaining list", async () => {
    let state = [queued("a"), queued("b")];
    const res = await handleQueueRemove(
      {
        updateQueue: async (m) => {
          state = m(state);
          return state;
        },
      },
      { kind: "queue-remove", url: "a" },
    );
    expect(res.items.map((i) => i.url)).toEqual(["b"]);
  });
});
