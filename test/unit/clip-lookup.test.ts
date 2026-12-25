// test/unit/clip-lookup.test.ts
//
// Never-clip-twice (architecture.md, "never-clip-twice"): the worker's one-read lookup behind the
// popup's "You clipped this …" line. Every failure is `none` — the line is a
// hint, never an error and never a reason to block a clip.
import { describe, expect, test, vi } from "vitest";
import { handleClipLookup } from "../../src/background/handlers.ts";
import type { ResolveOutcome } from "../../src/shared/types.ts";

const conn = { origin: "http://127.0.0.1:8765", token: "secret", label: "Test", pairedAt: 1 };
const PAGE = "https://blog.example.com/posts/readability";

function item(service: string, modifiedAt = 1_760_000_000_000) {
  return { id: "i1", service, type: "web_clip", title: "T", url: PAGE, modifiedAt };
}

function deps(
  answer:
    | { ok: true; outcome: ResolveOutcome }
    | { ok: false; reason: "insufficient_scope" | "unsupported" | "unreachable" | "unauthorized" },
  connected = true,
) {
  const resolveItem = vi.fn(async () => answer);
  return { getConnection: async () => (connected ? conn : null), resolveItem };
}

const lookup = (pageUrl = PAGE) => ({ kind: "clip-lookup" as const, pageUrl });

describe("handleClipLookup", () => {
  test("a clip of this page is `clipped`, with when it was saved", async () => {
    const d = deps({
      ok: true,
      outcome: { kind: "found", item: item("nimbus", 42), matchKind: "exact" },
    });
    expect(await handleClipLookup(d, lookup())).toEqual({
      kind: "clip-lookup",
      state: "clipped",
      modifiedAt: 42,
    });
    expect(d.resolveItem).toHaveBeenCalledWith(conn.origin, conn.token, PAGE);
  });

  test("an item a connector indexed is `indexed`, naming its service", async () => {
    const d = deps({
      ok: true,
      outcome: { kind: "found", item: item("github", 7), matchKind: "exact" },
    });
    expect(await handleClipLookup(d, lookup())).toEqual({
      kind: "clip-lookup",
      state: "indexed",
      service: "github",
      modifiedAt: 7,
    });
  });

  test.each([
    ["a miss", { ok: true, outcome: { kind: "not-indexed", fetchable: false } }],
    [
      "an ambiguous match",
      {
        ok: true,
        outcome: { kind: "ambiguous", fetchable: false, candidates: [], truncated: true },
      },
    ],
    ["a token without the resolve scope", { ok: false, reason: "insufficient_scope" }],
    ["a gateway without the route", { ok: false, reason: "unsupported" }],
    ["an unreachable gateway", { ok: false, reason: "unreachable" }],
  ] as const)("%s is `none`", async (_name, answer) => {
    expect(await handleClipLookup(deps(answer), lookup())).toEqual({
      kind: "clip-lookup",
      state: "none",
    });
  });

  test("an unpaired browser asks nothing", async () => {
    const d = deps({ ok: false, reason: "unreachable" }, false);
    expect(await handleClipLookup(d, lookup())).toEqual({ kind: "clip-lookup", state: "none" });
    expect(d.resolveItem).not.toHaveBeenCalled();
  });

  test("a page that is not http(s) asks nothing", async () => {
    const d = deps({ ok: false, reason: "unreachable" });
    for (const url of [
      "chrome://extensions/",
      "about:blank",
      "file:///C:/notes.html",
      "not a url",
    ]) {
      expect(await handleClipLookup(d, lookup(url))).toEqual({
        kind: "clip-lookup",
        state: "none",
      });
    }
    expect(d.resolveItem).not.toHaveBeenCalled();
  });

  test("a lookup sent from a tab (a content script) asks nothing — only the popup may ask", async () => {
    const d = deps({
      ok: true,
      outcome: { kind: "found", item: item("nimbus", 42), matchKind: "exact" },
    });
    expect(await handleClipLookup(d, lookup(), { tabId: 7 })).toEqual({
      kind: "clip-lookup",
      state: "none",
    });
    expect(d.resolveItem).not.toHaveBeenCalled();
  });

  test("a refused token is `unauthorized`: the one failure the popup is told", async () => {
    const noteUnauthorized = vi.fn(async () => {});
    const d = { ...deps({ ok: false, reason: "unauthorized" }), noteUnauthorized };
    expect(await handleClipLookup(d, lookup())).toEqual({
      kind: "clip-lookup",
      state: "unauthorized",
    });
    // Pinned to the pairing the request was SENT with, so a 401 that lands after a
    // re-pair cannot flag the new token.
    expect(noteUnauthorized).toHaveBeenCalledTimes(1);
    expect(noteUnauthorized).toHaveBeenCalledWith({ origin: conn.origin, token: conn.token });
    // Every other failure is still nothing to say.
    for (const reason of ["insufficient_scope", "unsupported", "unreachable"] as const) {
      const quiet = { ...deps({ ok: false, reason }), noteUnauthorized };
      expect(await handleClipLookup(quiet, lookup())).toEqual({
        kind: "clip-lookup",
        state: "none",
      });
    }
    expect(noteUnauthorized).toHaveBeenCalledTimes(1);
  });

  test("a failing stale-mark write does not lose the answer", async () => {
    const d = {
      ...deps({ ok: false, reason: "unauthorized" }),
      noteUnauthorized: vi.fn(async () => {
        throw new Error("storage is full");
      }),
    };
    expect(await handleClipLookup(d, lookup())).toEqual({
      kind: "clip-lookup",
      state: "unauthorized",
    });
  });

  test("a resolve that throws is `none`, never a rejection", async () => {
    const d = {
      getConnection: async () => conn,
      resolveItem: vi.fn(async () => {
        throw new Error("boom");
      }),
    };
    expect(await handleClipLookup(d, lookup())).toEqual({ kind: "clip-lookup", state: "none" });
  });
});

describe("the saved clip's tags", () => {
  const row = (mode: "article" | "selection", tags: string[]) => ({
    id: mode,
    service: "nimbus",
    type: "web_clip",
    title: "T",
    url: PAGE,
    clip: { mode, tags },
  });
  const savedTags = async (outcome: ResolveOutcome) =>
    (await handleClipLookup(deps({ ok: true, outcome }), lookup())).savedTags;
  const found = (tags: string[]): ResolveOutcome => ({
    kind: "found",
    item: { ...row("article", tags), modifiedAt: 1 },
    matchKind: "exact",
  });

  test("come with a page clip, alone or beside a selection clip of the page", async () => {
    expect(await savedTags(found(["billing", "on call"]))).toEqual(["billing", "on call"]);
    expect(
      await savedTags({
        kind: "ambiguous",
        fetchable: false,
        truncated: false,
        candidates: [row("selection", ["x"]), row("article", ["billing"])],
      }),
    ).toEqual(["billing"]);
  });

  test("are left out for a selection clip, or when the box could not send them back", async () => {
    expect(
      await savedTags({
        kind: "found",
        item: { ...row("selection", ["x"]), modifiedAt: 1 },
        matchKind: "exact",
      }),
    ).toBeUndefined();
    expect(await savedTags(found(["a, b"]))).toBeUndefined();
    expect(await savedTags(found(["<customer-email-1>"]))).toBeUndefined();
    expect(await savedTags(found([]))).toBeUndefined();
  });
});
