// The palette's key reducer and what Enter does.

import { describe, expect, it } from "vitest";
import {
  enterAction,
  type PaletteState,
  paletteRows,
  reducePalette,
} from "../../../src/palette/palette-view.ts";
import { ctx, done, HOME, input, PR, pending } from "./fixtures.ts";

describe("reducePalette", () => {
  const rows = paletteRows(input(PR, done(ctx())));
  const first = rows.find((r) => r.enabled)?.id ?? null;
  const fresh: PaletteState = { filter: "", activeId: null, touched: false };

  it("rows-changed lands on the first enabled row", () => {
    expect(reducePalette(fresh, { kind: "rows-changed" }, rows).activeId).toBe(first);
  });
  it("an untouched active row moves to the first lane when lanes arrive", () => {
    const early = paletteRows(input(PR, pending));
    const s = reducePalette(fresh, { kind: "rows-changed" }, early);
    expect(s.activeId).toBe("deploy");
    expect(reducePalette(s, { kind: "rows-changed" }, rows).activeId).toBe(first);
  });
  it("a touched active row stays", () => {
    const early = paletteRows(input(PR, pending));
    const s = reducePalette(
      reducePalette(fresh, { kind: "rows-changed" }, early),
      { kind: "move", delta: 1 },
      early,
    );
    expect(s.touched).toBe(true);
    expect(reducePalette(s, { kind: "rows-changed" }, rows).activeId).toBe(s.activeId);
  });
  it("move wraps and skips disabled rows", () => {
    const small = paletteRows(input(HOME, pending));
    // enabled: ask-page, clip-page (clip-selection is disabled with no selection)
    const s0 = reducePalette(fresh, { kind: "rows-changed" }, small);
    expect(s0.activeId).toBe("ask-page");
    const b = reducePalette(s0, { kind: "move", delta: 1 }, small);
    expect(b.activeId).toBe("clip-page");
    expect(reducePalette(b, { kind: "move", delta: 1 }, small).activeId).toBe("ask-page");
    const wide = paletteRows(input(HOME, pending, "x"));
    const a = reducePalette(b, { kind: "move", delta: 1 }, wide);
    expect(a.activeId).toBe("clip-selection");
    expect(reducePalette(a, { kind: "move", delta: 1 }, wide).activeId).toBe("ask-page");
    expect(reducePalette(s0, { kind: "move", delta: -1 }, wide).activeId).toBe("clip-selection");
  });
  it("move skips rows the filter hides", () => {
    const s = reducePalette(
      { filter: "clip", activeId: "clip-page", touched: true },
      { kind: "move", delta: 1 },
      paletteRows(input(PR, pending, "x")),
    );
    expect(s.activeId).toBe("clip-selection");
  });
  it("typing who with deploy active lands on the expert lane, and Enter runs it", () => {
    const s = reducePalette(
      { filter: "", activeId: "deploy", touched: false },
      { kind: "type", filter: "who" },
      rows,
    );
    expect(s.activeId).toBe("lane:expert");
    expect(enterAction(s, rows, false)).toEqual({
      kind: "intent",
      intent: { kind: "lane", lane: "expert" },
    });
  });
  it("typing keeps the active row when it still matches", () => {
    const s = reducePalette(
      { filter: "", activeId: "lane:expert", touched: true },
      { kind: "type", filter: "who" },
      rows,
    );
    expect(s.activeId).toBe("lane:expert");
  });
  it("a zero-match filter clears the active row", () => {
    const s = reducePalette(
      { filter: "", activeId: "deploy", touched: false },
      { kind: "type", filter: "zzz" },
      rows,
    );
    expect(s).toMatchObject({ activeId: null, touched: true });
    expect(enterAction(s, rows, false)).toBeNull();
  });
  it("move under a zero-match filter has no row to land on", () => {
    const s = reducePalette(
      { filter: "zzz", activeId: null, touched: true },
      { kind: "move", delta: 1 },
      rows,
    );
    expect(s).toMatchObject({ activeId: null, touched: true });
  });
  it("move with no active row lands on the first enabled row down and the last one up", () => {
    const enabled = rows.filter((r) => r.enabled).map((r) => r.id);
    expect(enabled.length).toBeGreaterThan(1);
    expect(reducePalette(fresh, { kind: "move", delta: 1 }, rows).activeId).toBe(enabled[0]);
    expect(reducePalette(fresh, { kind: "move", delta: -1 }, rows).activeId).toBe(enabled.at(-1));
  });
});

describe("enterAction", () => {
  const rows = paletteRows(input(PR, done(ctx()), ""));
  it("is null while composing", () => {
    expect(enterAction({ filter: "", activeId: "deploy", touched: true }, rows, true)).toBeNull();
  });
  it("is null with no active row or a disabled one", () => {
    expect(enterAction({ filter: "", activeId: null, touched: false }, rows, false)).toBeNull();
    expect(
      enterAction({ filter: "", activeId: "clip-selection", touched: true }, rows, false),
    ).toBeNull();
  });
  it("runs an enabled row", () => {
    expect(enterAction({ filter: "", activeId: "clip-page", touched: true }, rows, false)).toEqual({
      kind: "quick-clip",
      mode: "article",
    });
  });
});
