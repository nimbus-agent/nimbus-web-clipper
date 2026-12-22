// Which rows the palette lists, in what order, for each resolve state.

import { describe, expect, it } from "vitest";
import {
  filterRows,
  type PaletteInput,
  type PaletteRow,
  paletteRows,
} from "../../../src/palette/palette-view.ts";
import { type LaneContext, termStateFrom } from "../../../src/panel/lane-input.ts";
import type { HeaderState } from "../../../src/panel/panel-view.ts";
import type { Recognition } from "../../../src/shared/types.ts";
import { ctx, done, HOME, input, OK_HEADER, PR, pending, rec } from "./fixtures.ts";

const BUILD = rec("build", { scope: "acme/web", origin: "https://ci.test" });
const ISSUE = rec("issue");
const NONE: Recognition = { ok: false, reason: "unknown-host" };
const CAND = { id: "i1", service: "github", type: "pr", title: "t", url: null };
const AMBIG: HeaderState = {
  kind: "ambiguous",
  surface: "PR",
  candidates: [CAND],
  truncated: false,
} as HeaderState;
const TRUNC: HeaderState = { ...AMBIG, candidates: [], truncated: true } as HeaderState;
const NOT_INDEXED = {
  kind: "not-indexed",
  surface: "PR",
  product: "github",
  fetchable: true,
} as HeaderState;
const ids = (rows: readonly PaletteRow[]) => rows.map((r) => r.id);

describe("paletteRows ordering and instant rows", () => {
  it("pr under pending", () => {
    expect(ids(paletteRows(input(PR, pending)))).toEqual([
      "status",
      "deploy",
      "related",
      "ask-page",
      "clip-page",
      "clip-selection",
    ]);
    expect(paletteRows(input(PR, pending))[0]?.title).toBe("Looking up this page…");
  });
  it("build has deploy; home has no related and no deploy; issue and unrecognised have related only", () => {
    expect(ids(paletteRows(input(BUILD, pending)))).toContain("deploy");
    expect(ids(paletteRows(input(HOME, pending)))).toEqual([
      "status",
      "ask-page",
      "clip-page",
      "clip-selection",
    ]);
    expect(ids(paletteRows(input(ISSUE, pending)))).toEqual([
      "status",
      "related",
      "ask-page",
      "clip-page",
      "clip-selection",
    ]);
    expect(ids(paletteRows(input(NONE, pending)))).toEqual([
      "status",
      "related",
      "ask-page",
      "clip-page",
      "clip-selection",
    ]);
  });
  it("offers Ask about this page on a recognised and an unrecognised page, between related and the clip rows", () => {
    for (const r of [PR, NONE]) {
      const rows = paletteRows(input(r, pending));
      const order = ids(rows);
      const at = order.indexOf("ask-page");
      expect(rows[at]).toEqual({
        id: "ask-page",
        title: "Ask about this page",
        enabled: true,
        action: { kind: "ask-page" },
      });
      expect(order[at - 1]).toBe("related");
      expect(order[at + 1]).toBe("clip-page");
    }
  });
  it("places Ask about this page before the clip rows on a home surface, which has no related row", () => {
    const order = ids(paletteRows(input(HOME, pending)));
    expect(order.indexOf("ask-page")).toBe(order.indexOf("clip-page") - 1);
    expect(order).not.toContain("related");
  });
  it("deploy needs scope and origin", () => {
    expect(ids(paletteRows(input(rec("pr"), pending)))).not.toContain("deploy");
  });
  it("clip selection is disabled with a hint when nothing is selected, enabled otherwise", () => {
    const off = paletteRows(input(PR, pending)).find((r) => r.id === "clip-selection");
    expect(off).toMatchObject({ enabled: false, hint: "Select some text first", action: null });
    const on = paletteRows(input(PR, pending, "hi")).find((r) => r.id === "clip-selection");
    expect(on).toMatchObject({
      enabled: true,
      action: { kind: "quick-clip", mode: "selection" },
    });
  });
  it("lane rows come before deploy and keep AGENT_LANES order", () => {
    const rows = paletteRows(input(PR, done(ctx())));
    const order = ids(rows);
    expect(order.slice(0, -5).every((i) => i.startsWith("lane:"))).toBe(true);
    expect(order.slice(-5)).toEqual([
      "deploy",
      "related",
      "ask-page",
      "clip-page",
      "clip-selection",
    ]);
    expect(rows.find((r) => r.id === "lane:expert")?.action).toEqual({
      kind: "intent",
      intent: { kind: "lane", lane: "expert" },
    });
  });
});

describe("only-grow", () => {
  const fixtures: PaletteInput["resolved"][] = [
    done(ctx()),
    done(ctx({ pageSubject: false }), AMBIG),
    done(ctx({ pageSubject: false }), TRUNC),
    done(ctx({ pageSubject: false }), NOT_INDEXED),
    { kind: "failed" },
  ];
  for (const [name, r] of [
    ["pr", PR],
    ["build", BUILD],
    ["home", HOME],
    ["issue", ISSUE],
    ["none", NONE],
  ] as const) {
    it(`${name}: every instant row survives every resolve outcome`, () => {
      const instant = ids(paletteRows(input(r, pending))).filter((i) => i !== "status");
      for (const f of fixtures) {
        const after = ids(paletteRows(input(r, f, "word")));
        for (const i of instant) {
          expect(after).toContain(i);
        }
        expect(after.filter((i) => i === "status").length).toBeLessThanOrEqual(1);
      }
    });
  }
});

describe("the resolve-state table", () => {
  it("ambiguous with a pick gets a candidates row", () => {
    const row = paletteRows(input(PR, done(ctx({ pageSubject: false }), AMBIG))).find(
      (r) => r.id === "candidates",
    );
    expect(row).toMatchObject({
      title: "Pick the item in the panel",
      enabled: true,
      action: { kind: "intent", intent: { kind: "candidates" } },
    });
  });
  it("truncated ambiguous: no pick row, a disabled Too many matches row", () => {
    const rows = paletteRows(input(PR, done(ctx({ pageSubject: false }), TRUNC)));
    expect(ids(rows)).not.toContain("candidates");
    const s = rows.find((r) => r.id === "status");
    expect(s?.enabled).toBe(false);
    expect(s?.title).toMatch(/^Too many matches/);
  });
  it("not-indexed gives a disabled Not indexed. row", () => {
    const s = paletteRows(input(PR, done(ctx({ pageSubject: false }), NOT_INDEXED))).find(
      (r) => r.id === "status",
    );
    expect(s).toMatchObject({ title: "Not indexed.", enabled: false, action: null });
  });
  it("file miss shows the banner; file without a banner shows nothing", () => {
    const miss = { kind: "file", surface: "F", banner: "Not in your checkout." } as HeaderState;
    const rows = paletteRows(input(PR, done(ctx({ pageSubject: false }), miss)));
    expect(rows.find((r) => r.id === "status")?.title).toBe("Not in your checkout.");
    const quiet = { kind: "file", surface: "F" } as HeaderState;
    expect(ids(paletteRows(input(PR, done(ctx({ pageSubject: false }), quiet))))).not.toContain(
      "status",
    );
  });
  it("error and needs-scope give their sentence", () => {
    const err = { kind: "error", surface: null, message: "Gateway down." } as HeaderState;
    expect(
      paletteRows(input(PR, done(ctx({ pageSubject: false }), err))).find((r) => r.id === "status")
        ?.title,
    ).toBe("Gateway down.");
    const scope = { kind: "needs-scope", surface: "PR", scopeGap: null } as HeaderState;
    expect(
      paletteRows(input(PR, done(ctx({ pageSubject: false }), scope))).find(
        (r) => r.id === "status",
      )?.title,
    ).toBe("This pairing can't resolve pages yet.");
  });
  it("resolved gives no extra row; failed gives the connect sentence", () => {
    expect(ids(paletteRows(input(PR, done(ctx()))))).not.toContain("status");
    const failed = paletteRows(input(PR, { kind: "failed" }));
    expect(failed[0]).toMatchObject({
      id: "status",
      title: "Couldn't connect to Nimbus.",
      enabled: false,
    });
  });
  it("home with an unhealthy connector shows no lanes", () => {
    const rows = paletteRows(
      input(HOME, done(ctx({ surfaceKind: "home", connectorHealthy: false }))),
    );
    expect(ids(rows).some((i) => i.startsWith("lane:"))).toBe(false);
  });
});

describe("glossary", () => {
  it("is a selection/define intent carrying the selection text", () => {
    const rows = paletteRows(
      input(
        NONE,
        done(ctx({ surfaceKind: null, pageSubject: false, term: termStateFrom("zk") }), OK_HEADER),
        "zk",
      ),
    );
    const g = rows.find((r) => r.id === "lane:glossary");
    expect(g?.action).toEqual({
      kind: "intent",
      intent: { kind: "selection", text: "zk", intent: "define" },
    });
  });
  it("a too-long term is disabled with the refusal as its hint", () => {
    const long = "word ".repeat(60);
    const rows = paletteRows(
      input(
        NONE,
        done(ctx({ surfaceKind: null, pageSubject: false, term: termStateFrom(long) })),
        long,
      ),
    );
    const g = rows.find((r) => r.id === "lane:glossary");
    expect(g).toMatchObject({ enabled: false, action: null });
    expect(g?.hint).toMatch(/passage, not a term/);
  });
});

describe("filterRows", () => {
  const rows = paletteRows(input(PR, done(ctx())));
  it("trims and ignores case", () => {
    expect(ids(filterRows(rows, "  WHO "))).toContain("lane:expert");
  });
  it("a miss leaves one disabled No matching actions row", () => {
    const out = filterRows(rows, "zzz");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: "No matching actions", enabled: false });
  });
  it("an empty filter keeps everything", () => {
    expect(filterRows(rows, "   ")).toBe(rows);
  });
});

// C11.2: the palette reads the same `visibleLanes` the panel does, so an incident
// whose gateway publishes `oncall` gets an `oncall` row — first, as in the panel.
describe("paletteRows — the oncall lane", () => {
  const INCIDENT = rec("incident");

  it("an incident with oncall offered yields an oncall row", () => {
    const c = ctx({ surfaceKind: "incident", offered: ["oncall", "expert", "why", "ownership"] });
    const rows = paletteRows(input(INCIDENT, done(c)));
    const row = rows.find((r) => r.id === "lane:oncall");
    expect(row).toMatchObject({
      title: "Who’s on call and what changed",
      enabled: true,
      action: { kind: "intent", intent: { kind: "lane", lane: "oncall" } },
    });
    expect(ids(rows)[0]).toBe("lane:oncall");
  });

  it("an incident whose gateway does not offer oncall yields no oncall row", () => {
    const c = ctx({ surfaceKind: "incident", offered: ["expert", "why", "ownership"] });
    expect(ids(paletteRows(input(INCIDENT, done(c))))).not.toContain("lane:oncall");
  });
});

describe("a summoned lane row", () => {
  const summonedCtx = (offered: LaneContext["offered"]) =>
    ctx({ surfaceKind: null, pageSubject: false, offered, summoned: ["huddle"] });

  it("offers the team row, titled as its question, with a lane intent", () => {
    const row = paletteRows(input(NONE, done(summonedCtx(["huddle"])))).find(
      (r) => r.id === "lane:huddle",
    );
    expect(row?.title).toBe("What has my team been doing?");
    expect(row?.action).toEqual({ kind: "intent", intent: { kind: "lane", lane: "huddle" } });
  });

  it("offers the services row after the team row, with huddle still first", () => {
    const c = ctx({
      surfaceKind: null,
      pageSubject: false,
      offered: ["huddle", "excellence"],
      summoned: ["huddle", "excellence"],
    });
    const rows = paletteRows(input(NONE, done(c)));
    const laneIds = ids(rows).filter((id) => id.startsWith("lane:"));
    expect(laneIds).toEqual(["lane:huddle", "lane:excellence"]);
    expect(rows.find((r) => r.enabled)?.id).toBe("lane:huddle");
    const row = rows.find((r) => r.id === "lane:excellence");
    expect(row?.title).toBe("How are my services doing?");
    expect(row?.action).toEqual({ kind: "intent", intent: { kind: "lane", lane: "excellence" } });
  });

  it("offers no services row when the roster omits it or could not be read", () => {
    const only = ctx({
      surfaceKind: null,
      pageSubject: false,
      offered: ["huddle"],
      summoned: ["huddle", "excellence"],
    });
    expect(ids(paletteRows(input(NONE, done(only))))).not.toContain("lane:excellence");
    expect(ids(paletteRows(input(NONE, done(summonedCtx(null)))))).not.toContain("lane:excellence");
  });

  it("offers no team row when the roster could not be read", () => {
    expect(ids(paletteRows(input(NONE, done(summonedCtx(null)))))).not.toContain("lane:huddle");
  });
});

describe("the still-used row", () => {
  const TITLE = "Is this resource still used?";
  const READY = { kind: "ready", ref: "arn:aws:s3:::legacy" } as const;
  const rowsFor = (c: LaneContext, selection = "arn:aws:s3:::legacy") =>
    paletteRows(input(PR, done(c), selection));
  const row = (c: LaneContext, selection?: string) =>
    rowsFor(c, selection).find((r) => r.id === "lane:janitor");

  it("offers the row with a generic title, the teammates hint and a still-used intent", () => {
    const r = row(ctx({ resource: READY, offered: ["impact", "janitor"] }));
    expect(r).toEqual({
      id: "lane:janitor",
      title: TITLE,
      hint: "Asks your paired teammates",
      enabled: true,
      action: {
        kind: "intent",
        intent: { kind: "selection", text: "arn:aws:s3:::legacy", intent: "still-used" },
      },
    });
  });

  // Never the default Enter target on a page whose own lanes lead.
  it("comes after every other lane row", () => {
    const ids = rowsFor(ctx({ resource: READY, offered: ["impact", "expert", "janitor"] }))
      .map((r) => r.id)
      .filter((id) => id.startsWith("lane:"));
    expect(ids.at(-1)).toBe("lane:janitor");
    expect(ids).toContain("lane:impact");
  });

  it("is disabled with the refusal when the selection is not a resource id", () => {
    const r = row(
      ctx({ resource: { kind: "refused", reason: "bad_chars" }, offered: ["janitor"] }),
      "my bucket",
    );
    expect(r).toMatchObject({
      title: TITLE,
      enabled: false,
      action: null,
      hint: "That isn't a resource id — letters, digits and _ : . - / only.",
    });
  });

  it("is absent without a selection, or when the gateway does not offer it", () => {
    expect(row(ctx({ offered: ["janitor"] }), "")).toBeUndefined();
    expect(row(ctx({ resource: READY, offered: ["impact"] }))).toBeUndefined();
    expect(row(ctx({ resource: READY, offered: null }))).toBeUndefined();
  });
});
