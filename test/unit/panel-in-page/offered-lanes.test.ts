// @vitest-environment jsdom
// Lane lists: the gateway's offered roster, and parity with the palette's derivation.

import { describe, expect, it, test } from "vitest";
import { headerFrom, laneInputsFrom, withPick } from "../../../src/panel/header-state.ts";
import {
  laneContextFrom,
  showsRelated,
  termStateFrom,
  visibleLanes,
} from "../../../src/panel/lane-input.ts";
import { SURFACE_KINDS } from "../../../src/shared/types.ts";
import { flush, mountPanelWithResolve, usePanelHooks } from "./harness.ts";

usePanelHooks();

describe("the offered-lanes gate", () => {
  const PR482 = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #482",
    resolveUrl: "https://github.com/acme/web/pull/482",
  };

  function resolvedFor(recognition: unknown, offeredLanes?: readonly string[]): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "it-1",
          service: "github",
          type: "pr",
          title: "Add retry budget",
          url: "https://github.com/acme/web/pull/482",
          modifiedAt: Date.now(),
        },
      },
      ...(offeredLanes === undefined ? {} : { offeredLanes }),
    };
  }

  const renderedLanes = (root: ParentNode): (string | null)[] =>
    Array.from(root.querySelectorAll<HTMLDetailsElement>("details[data-lane]")).map((el) =>
      el.getAttribute("data-lane"),
    );

  it("renders only the lanes the resolve answer offered", async () => {
    const root = await mountPanelWithResolve(resolvedFor(PR482, ["impact"]));
    expect(renderedLanes(root)).toEqual(["related", "impact"]);
  });

  // No `offeredLanes` at all — the shape an older gateway sends, and the same
  // "absent means unknown" fixture the connector gate in deploy-and-dashboard.test.ts regression-guards.
  // Byte-identical to what this panel rendered before this feature existed.
  it("filters nothing when the resolve answer carries no offered list", async () => {
    const root = await mountPanelWithResolve(resolvedFor(PR482));
    expect(renderedLanes(root)).toEqual(["related", "impact", "expert", "why"]);
  });

  // No test here exercises reread()'s `offeredLanes = null;` reset — it is not
  // observable through this panel's rendered output. Every route that could show
  // a stale offered list closes on its own: the transient paint() reread() runs
  // BEFORE loadHeader() has `header: loading` and `term: none`, both of which
  // already block every offered-gated lane regardless of `offered`; and every
  // header kind that unblocks one (`resolved`/`service`/`chosen`) is produced
  // only from the `res.ok` arm of `headerFrom`, which is the exact same arm that
  // just overwrote `offeredLanes` from that response. So a header capable of
  // showing an offered-gated lane never coexists with a stale offered list — see
  // the reset's own comment in panel-in-page.ts for the fuller trail. The reset
  // stays for when that ordering someday changes; a test asserting it today
  // would pass with the reset present, absent, or replaced by a no-op, which
  // makes it a false guard rather than a true one.
});

// The panel and any other caller of lane-input.ts must show the same lanes: the
// panel renders `visibleLanes`, so this pins that nothing in `paint()` filters,
// prepends or gates on top of it. Every case is built from the same resolve
// answer the panel is mounted with, so the expectation shares no state with it.
describe("lane list parity", () => {
  const SELECTION = "idempotency key";
  const ITEM = (id: string, kind: string) => ({
    id,
    service: "github",
    type: kind,
    title: `Item ${id}`,
    url: null,
  });

  function recognitionFor(kind: string): unknown {
    return {
      ok: true,
      product: "github",
      kind,
      label: `GitHub ${kind}`,
      ref: "acme/web #1",
      resolveUrl: "https://github.com/acme/web/x",
    };
  }

  interface Fixture {
    readonly name: string;
    readonly res: unknown;
    readonly pick: string | null;
  }

  function fixturesFor(kind: string): Fixture[] {
    const recognition = recognitionFor(kind);
    const answer = (outcome: unknown, extra: object = {}): unknown => ({
      kind: "resolve",
      ok: true,
      recognition,
      outcome,
      ...extra,
    });
    const found = {
      kind: "found",
      matchKind: "exact",
      item: { ...ITEM("a", kind), modifiedAt: 1_700_000_000_000 },
    };
    const ambiguous = {
      kind: "ambiguous",
      fetchable: false,
      truncated: false,
      candidates: [ITEM("a", kind), ITEM("b", kind)],
    };
    const notIndexed = { kind: "not-indexed", fetchable: false };
    const out: Fixture[] = [
      { name: "found", res: answer(found), pick: null },
      { name: "ambiguous, no pick", res: answer(ambiguous), pick: null },
      { name: "ambiguous, with a pick", res: answer(ambiguous), pick: "b" },
      { name: "not indexed", res: answer(notIndexed), pick: null },
      {
        name: "found, with an offered list",
        res: answer(found, { offeredLanes: ["impact", "why"] }),
        pick: null,
      },
      {
        name: "ok:false",
        res: { kind: "resolve", ok: false, recognition, reason: "server_error" },
        pick: null,
      },
      {
        name: "unrecognised",
        res: { kind: "resolve", ok: true, recognition: { ok: false, reason: "unknown-host" } },
        pick: null,
      },
    ];
    if (kind === "file") {
      out.push(
        {
          name: "file found",
          res: answer(found, { file: { kind: "found", path: "a.ts" } }),
          pick: null,
        },
        {
          name: "file miss",
          res: answer(found, { file: { kind: "miss", reason: "file_not_indexed", repo: "r" } }),
          pick: null,
        },
      );
    }
    if (kind === "home") {
      for (const state of ["healthy", "not_configured", "degraded"]) {
        out.push({
          name: `home, ${state}`,
          res: answer(notIndexed, { connector: { state } }),
          pick: null,
        });
      }
    }
    return out;
  }

  const CASES = SURFACE_KINDS.flatMap((kind) =>
    fixturesFor(kind).flatMap((fixture) =>
      [true, false].map((withTerm) => ({ kind, fixture, withTerm })),
    ),
  );

  function select(text: string): void {
    const p = document.createElement("p");
    p.textContent = text;
    document.body.append(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    window.getSelection()?.addRange(range);
  }

  test.each(CASES)("$kind / $fixture.name / term $withTerm", async ({ fixture, withTerm }) => {
    if (withTerm) {
      select(SELECTION);
    }
    const root = await mountPanelWithResolve(fixture.res);
    if (fixture.pick !== null) {
      const buttons = root.querySelectorAll<HTMLButtonElement>("button.nimbus-related__candidate");
      const index = fixture.pick === "a" ? 0 : 1;
      buttons[index]?.click();
      await flush();
    }
    // The palette's derivation (`resolvedFrom`) uses this same pair of
    // helpers; the panel must render exactly what they say.
    const inputs = laneInputsFrom(fixture.res);
    const ctx = laneContextFrom({
      shown: withPick(headerFrom(fixture.res, Date.now(), false), fixture.pick),
      recognition: inputs?.recognition ?? null,
      file: inputs?.file ?? null,
      offered: inputs?.offered ?? null,
      term: termStateFrom(withTerm ? SELECTION : null),
    });
    const rendered = [...root.querySelectorAll("details[data-lane]")]
      .map((el) => el.getAttribute("data-lane"))
      .filter((id) => id !== "related");
    expect(rendered).toEqual(visibleLanes(ctx).map((l) => l.lane));
    expect(root.querySelector('details[data-lane="related"]') !== null).toBe(showsRelated(ctx));
  });
});
