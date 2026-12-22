// The recognitions and resolve states the palette's rows are built from.

import type { PaletteInput } from "../../../src/palette/palette-view.ts";
import type { LaneContext } from "../../../src/panel/lane-input.ts";
import type { HeaderState } from "../../../src/panel/panel-view.ts";
import type { Recognition, SurfaceKind } from "../../../src/shared/types.ts";

export function rec(
  kind: SurfaceKind,
  extra: { scope?: string; origin?: string } = {},
): Recognition {
  return {
    ok: true,
    product: "github",
    kind,
    label: "x",
    ref: "r",
    resolveUrl: "https://example.test/x",
    ...extra,
  } as Recognition;
}
export const PR = rec("pr", { scope: "acme/web", origin: "https://github.com" });
export const HOME = rec("home");

export function ctx(over: Partial<LaneContext> = {}): LaneContext {
  return {
    surfaceKind: "pr",
    pageSubject: true,
    pickedItemId: null,
    term: { kind: "none" },
    offered: null,
    connectorHealthy: true,
    summoned: [],
    resource: { kind: "none" },
    ...over,
  };
}
export const OK_HEADER = { kind: "loading" } as HeaderState;

export function input(
  recognition: Recognition,
  resolved: PaletteInput["resolved"],
  selectionText = "",
): PaletteInput {
  return { recognition, selectionText, resolved };
}
export const pending = { kind: "pending" } as const;
export const done = (c: LaneContext, header: HeaderState = OK_HEADER) =>
  ({ kind: "done", ctx: c, header }) as const;
