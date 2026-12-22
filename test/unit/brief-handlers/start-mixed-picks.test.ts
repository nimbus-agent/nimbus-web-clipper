// handleBriefStart when tab picks and passage picks are mixed.

import { describe, expect, it, vi } from "vitest";
import { type BriefDeps, handleBriefStart } from "../../../src/background/brief-handlers.ts";
import { BRIEF_CAPS } from "../../../src/shared/brief.ts";
import { type Passage, removePassage } from "../../../src/shared/passage.ts";
import { capture, client, deps, tab } from "./brief-deps.ts";

describe("handleBriefStart with mixed picks", () => {
  it("declares every picked url exactly once, in picks order", async () => {
    const created: unknown[] = [];
    const store = {
      get: vi.fn(() => Promise.resolve(null)),
      put: vi.fn(() => Promise.resolve()),
    } as unknown as BriefDeps["store"];
    await handleBriefStart(
      deps({
        store,
        listTabs: async () => ({
          named: [tab(1, "http://h/a")],
          hiddenCount: 0,
          enumerationFailed: false,
        }),
        passages: async () => [{ url: "http://h/b", title: "B", text: "one", at: 5 }],
        client: {
          ...client(),
          createBrief: async (_o, _t, body) => {
            created.push(body);
            return { ok: true, id: "r1", expected: 2 };
          },
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [
          { kind: "passages", url: "http://h/b" },
          { kind: "tab", id: 1 },
        ],
      },
    );
    expect(created).toEqual([
      {
        brief: "q",
        sources: [
          { url: "http://h/b", title: "B" },
          { url: "http://h/a", title: "Tab 1" },
        ],
        useIndex: false,
      },
    ]);
    // The STORED run must declare exactly what the gateway was told. Both come
    // from `declare()`, and this is the assertion that keeps them from drifting:
    // the stored `declared` is what a resumed poll reports the run as being about.
    const put = vi.mocked(store.put).mock.calls[0]?.[0];
    expect(put?.declared).toEqual((created[0] as { sources: unknown }).sources);
  });

  it("never captures for a passage source, and feeds its stitched body", async () => {
    const captured: number[] = [];
    const fed: { url: string; body: string; capturedAt: number }[] = [];
    await handleBriefStart(
      deps({
        passages: async () => [
          { url: "http://h/b", title: "B", text: "one", at: 900 },
          { url: "http://h/b", title: "B", text: "two", at: 100 },
        ],
        capture: async (tabId) => {
          captured.push(tabId);
          return { ok: true, capture: capture("http://h/a").capture };
        },
        client: {
          ...client(),
          feedBriefSource: async (_o, _t, _id, body) => {
            fed.push({ url: body.url, body: body.body, capturedAt: body.capturedAt });
            return { ok: true, received: fed.length, expected: 1 };
          },
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [{ kind: "passages", url: "http://h/b" }],
      },
    );
    expect(captured).toEqual([]);
    expect(fed).toEqual([{ url: "http://h/b", body: "one\n\n[...]\n\ntwo", capturedAt: 100 }]);
  });

  it("a pick naming a url the collection does not hold is dropped, and the run proceeds", async () => {
    const created: unknown[] = [];
    const state = await handleBriefStart(
      deps({
        listTabs: async () => ({
          named: [tab(1, "http://h/a")],
          hiddenCount: 0,
          enumerationFailed: false,
        }),
        passages: async () => [],
        client: {
          ...client(),
          createBrief: async (_o, _t, body) => {
            created.push(body);
            return { ok: true, id: "r1", expected: 1 };
          },
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [
          { kind: "passages", url: "http://h/gone" },
          { kind: "tab", id: 1 },
        ],
      },
    );
    expect(state.kind).not.toBe("failed");
    // DROPPED, not silently turned into a source: "did not fail" alone would
    // pass either way.
    expect(created).toEqual([
      { brief: "q", sources: [{ url: "http://h/a", title: "Tab 1" }], useIndex: false },
    ]);
  });

  it("declares one page ONCE when a tab pick and a passage pick both name it", async () => {
    // The composer renders one row per page key, but the composer is UI. The
    // guard checks shape, not uniqueness, so the invariant "a url is declared
    // exactly once, in exactly one mode" is enforced HERE — at the layer that
    // declares.
    const created: unknown[] = [];
    await handleBriefStart(
      deps({
        listTabs: async () => ({
          named: [tab(1, "http://h/a#live")],
          hiddenCount: 0,
          enumerationFailed: false,
        }),
        passages: async () => [{ url: "http://h/a", title: "A", text: "one", at: 5 }],
        client: {
          ...client(),
          createBrief: async (_o, _t, body) => {
            created.push(body);
            return { ok: true, id: "r1", expected: 1 };
          },
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [
          { kind: "passages", url: "http://h/a" },
          { kind: "tab", id: 1 },
        ],
      },
    );
    // First pick wins — the order the composer displayed is the order it meant.
    expect(created).toEqual([
      { brief: "q", sources: [{ url: "http://h/a", title: "A" }], useIndex: false },
    ]);
  });

  it("two passage picks differing only by fragment are one source", async () => {
    const created: unknown[] = [];
    await handleBriefStart(
      deps({
        listTabs: async () => ({ named: [], hiddenCount: 0, enumerationFailed: false }),
        passages: async () => [{ url: "http://h/a", title: "A", text: "one", at: 5 }],
        client: {
          ...client(),
          createBrief: async (_o, _t, body) => {
            created.push(body);
            return { ok: true, id: "r1", expected: 1 };
          },
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [
          { kind: "passages", url: "http://h/a" },
          { kind: "passages", url: "http://h/a#x" },
        ],
      },
    );
    expect(created).toEqual([
      { brief: "q", sources: [{ url: "http://h/a", title: "A" }], useIndex: false },
    ]);
  });

  it("two tabs showing the same page declare it once", async () => {
    const created: unknown[] = [];
    await handleBriefStart(
      deps({
        listTabs: async () => ({
          named: [tab(1, "http://h/a#one"), tab(2, "http://h/a#two")],
          hiddenCount: 0,
          enumerationFailed: false,
        }),
        passages: async () => [],
        client: {
          ...client(),
          createBrief: async (_o, _t, body) => {
            created.push(body);
            return { ok: true, id: "r1", expected: 1 };
          },
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [
          { kind: "tab", id: 1 },
          { kind: "tab", id: 2 },
        ],
      },
    );
    expect(created).toEqual([
      { brief: "q", sources: [{ url: "http://h/a#one", title: "Tab 1" }], useIndex: false },
    ]);
  });

  it("picks that match nothing at all fail as no_sources", async () => {
    const state = await handleBriefStart(
      deps({
        listTabs: async () => ({ named: [], hiddenCount: 0, enumerationFailed: false }),
        passages: async () => [],
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [{ kind: "passages", url: "http://h/gone" }],
      },
    );
    expect(state).toEqual({ kind: "failed", reason: "no_sources" });
  });

  it("a fed passage group is forgotten once /run is accepted", async () => {
    const forgotten: string[] = [];
    await handleBriefStart(
      deps({
        passages: async () => [{ url: "http://h/b", title: "B", text: "one", at: 5 }],
        forgetPassages: async (fed) => {
          forgotten.push(...fed.map((f) => f.url));
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [{ kind: "passages", url: "http://h/b" }],
      },
    );
    expect(forgotten).toEqual(["http://h/b"]);
  });

  it("a forgetPassages dep that throws synchronously does not fail a live run", async () => {
    // `.catch()` alone only covers a rejected promise. The dep is `async` today
    // so it cannot throw synchronously in production, but the guarantee — a
    // storage failure here must never turn a live run into a reported failure
    // — should hold even for a dep that does.
    const state = await handleBriefStart(
      deps({
        passages: async () => [{ url: "http://h/b", title: "B", text: "one", at: 5 }],
        forgetPassages: () => {
          throw new Error("boom");
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [{ kind: "passages", url: "http://h/b" }],
      },
    );
    expect(state.kind).toBe("done");
  });

  it("a passage collected while the run was feeding survives the clear", async () => {
    // The collection is read ONCE, at the top of handleBriefStart, and the feed
    // that follows can take tens of seconds. Anything collected in that window
    // never reached the gateway, so clearing it would be silent, unrecoverable
    // loss of text the user made by hand — decision 8's refuse-never-evict and
    // decision 9's "clear what left", both at once.
    let all: readonly Passage[] = [{ url: "http://h/b", title: "B", text: "one", at: 5 }];
    const late = { url: "http://h/b", title: "B", text: "two", at: 9 };
    await handleBriefStart(
      deps({
        passages: async () => all,
        // The service worker's wiring, verbatim: remove by identity.
        forgetPassages: async (fed) => {
          for (const { url, ats } of fed) {
            all = ats.reduce((rest, at) => removePassage(rest, url, at), all);
          }
        },
        client: client({
          feedBriefSource: (async () => {
            // The user highlights one more paragraph mid-feed.
            all = [...all, late];
            return { ok: true, received: 1, expected: 1 };
          }) as never,
        }),
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [{ kind: "passages", url: "http://h/b" }],
      },
    );
    expect(all).toEqual([late]);
  });

  it("a run that fails before /run forgets nothing", async () => {
    const forgotten: string[] = [];
    await handleBriefStart(
      deps({
        passages: async () => [{ url: "http://h/b", title: "B", text: "one", at: 5 }],
        forgetPassages: async (fed) => {
          forgotten.push(...fed.map((f) => f.url));
        },
        client: client({
          runBrief: (async () => ({ ok: false, reason: "server_error" })) as never,
        }),
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [{ kind: "passages", url: "http://h/b" }],
      },
    );
    expect(forgotten).toEqual([]);
  });

  it("a group skipped for run_capacity keeps its passages", async () => {
    const forgotten: string[] = [];
    await handleBriefStart(
      deps({
        passages: async () => [
          { url: "http://h/b", title: "B", text: "one", at: 5 },
          { url: "http://h/c", title: "C", text: "two", at: 6 },
        ],
        forgetPassages: async (fed) => {
          forgotten.push(...fed.map((f) => f.url));
        },
        client: client({
          feedBriefSource: (async (_o: string, _t: string, _id: string, body: { url: string }) =>
            body.url === "http://h/b"
              ? { ok: true, received: 1, expected: 2 }
              : { ok: false, reason: "refused", detail: "run_capacity" }) as never,
        }),
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [
          { kind: "passages", url: "http://h/b" },
          { kind: "passages", url: "http://h/c" },
        ],
      },
    );
    expect(forgotten).toEqual(["http://h/b"]);
  });

  it("a truncated stitched body keeps the whole group, and still reports the cut", async () => {
    // `buildSourceBody` cuts at the extraction cap. If a stitched body is cut,
    // the trailing passage never reached the gateway — so "clear what left"
    // says keep every one of them. Driven through an OVERSIZED stored group
    // rather than a mocked `buildSourceBody`, because `addPassage` refuses to
    // build one: `isPassage` bounds a stored passage's shape, not its size, so
    // a corrupted, hand-edited or migrated store can still yield this.
    const forgotten: string[] = [];
    const state = await handleBriefStart(
      deps({
        passages: async () => [
          { url: "http://h/b", title: "B", text: "x".repeat(BRIEF_CAPS.extractionCapBytes), at: 5 },
          { url: "http://h/b", title: "B", text: "the tail that never left", at: 6 },
        ],
        forgetPassages: async (fed) => {
          forgotten.push(...fed.map((f) => f.url));
        },
      }),
      {
        kind: "brief-start",
        question: "q",
        useIndex: false,
        picks: [{ kind: "passages", url: "http://h/b" }],
      },
    );
    expect(forgotten).toEqual([]);
    // Reporting is unchanged: the cut is still named to the user.
    expect(state.kind === "done" && state.truncated).toEqual(["B"]);
  });

  it("a tab picked in whole-page mode keeps that page's passages", async () => {
    // The rule is CLEAR WHAT LEFT. In whole-page mode the page left, not the
    // passages — and whole-page is a choice about one question, not a statement
    // about the collection.
    const forgotten: string[] = [];
    await handleBriefStart(
      deps({
        listTabs: async () => ({
          named: [tab(1, "http://h/b")],
          hiddenCount: 0,
          enumerationFailed: false,
        }),
        passages: async () => [{ url: "http://h/b", title: "B", text: "one", at: 5 }],
        forgetPassages: async (fed) => {
          forgotten.push(...fed.map((f) => f.url));
        },
      }),
      { kind: "brief-start", question: "q", useIndex: false, picks: [{ kind: "tab", id: 1 }] },
    );
    expect(forgotten).toEqual([]);
  });
});
