/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { renderExcellenceFindings } from "../../src/panel/findings/excellence-view.ts";
import type {
  ChangeRowView,
  DoraMetricView,
  ExcellenceFindings,
  FlagsView,
  IncidentRowView,
  LaneResult,
} from "../../src/shared/excellence.ts";

const NOW = 1_000_000_000;
const NO_DECLARED = "declared services only: no declared service is in scope";

const ok = <T>(value: T): LaneResult<T> => ({ ok: true, value });
const fail = (reason: string): LaneResult<never> => ({ ok: false, reason });

function make(over: Partial<ExcellenceFindings> = {}): ExcellenceFindings {
  return {
    kind: "excellence",
    generatedAt: NOW - 5 * 60_000,
    query: { windowDays: 30 },
    services: [{ id: "svc-a", declared: true, owners: [] }],
    change: ok({ rows: [], top: [] }),
    dora: ok([]),
    flags: ok({ kind: "unbound" }),
    incidents: ok([]),
    omitted: { services: 0, changeRows: 0, incidents: 0, staleKeys: 0, flagLines: 0 },
    ...over,
  };
}

function text(f: ExcellenceFindings): string {
  return renderExcellenceFindings(document, f, NOW).textContent ?? "";
}

function counts(over: Partial<Extract<FlagsView, { kind: "counts" }>> = {}): FlagsView {
  return {
    kind: "counts",
    stale: 2,
    fresh: 5,
    notJudged: 1,
    archived: 0,
    notApplicable: 0,
    staleKeys: [],
    unsynced: [],
    zeroRows: [],
    emptyBindings: [],
    unboundServices: [],
    ...over,
  };
}

const metric = (over: Partial<DoraMetricView>): DoraMetricView => ({
  name: "m",
  value: null,
  unit: "ratio",
  gap: null,
  ...over,
});

const dora = (...metrics: DoraMetricView[]): ExcellenceFindings =>
  make({ dora: ok([{ id: "svc-a", metrics }]) });

describe("header and services", () => {
  it("names the scope, window and age", () => {
    const t = text(make());
    expect(t).toContain("All declared services · last 30 days");
    expect(t).toContain("5 min ago");
  });

  it("marks catalog-only services and lists owners", () => {
    const t = text(
      make({
        services: [
          { id: "svc-a", declared: false, owners: [{ value: "alice", source: "CODEOWNERS" }] },
        ],
      }),
    );
    expect(t).toContain("svc-a (catalog only)");
    expect(t).toContain("alice (CODEOWNERS)");
  });

  it("says so when no service is in scope", () => {
    expect(text(make({ services: [] }))).toContain("No services in scope.");
  });

  it("renders ids as text, never markup", () => {
    const el = renderExcellenceFindings(
      document,
      make({ services: [{ id: "<img src=x>", declared: true, owners: [] }] }),
      NOW,
    );
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toContain("<img src=x>");
  });
});

describe("failed lanes", () => {
  const all = {
    change: fail(NO_DECLARED),
    dora: fail(NO_DECLARED),
    flags: fail(NO_DECLARED),
    incidents: fail(NO_DECLARED),
  };

  it("collapses four identical no-declared failures to one line and the toml hint", () => {
    const el = renderExcellenceFindings(
      document,
      make({ ...all, services: [{ id: "cat-1", declared: false, owners: [] }] }),
      NOW,
    );
    const t = el.textContent ?? "";
    expect(t).toContain(
      "Declare a service in the gateway's nimbus.toml ([ci.service.<id>] or [metrics.dora.<id>]) to see it here.",
    );
    expect([...el.querySelectorAll("code")].map((c) => c.textContent)).toEqual([
      "nimbus.toml",
      "[ci.service.<id>]",
      "[metrics.dora.<id>]",
    ]);
    expect(t).toContain("cat-1");
    expect(t.split("could not be computed")).toHaveLength(2);
    expect(t).toContain(
      `Recent change, DORA, flags and incidents could not be computed: ${NO_DECLARED}`,
    );
    expect(t).toContain("nimbus.toml");
  });

  it("gives four different reasons four lines and no sentence", () => {
    const t = text(
      make({ change: fail("a"), dora: fail("b"), flags: fail("c"), incidents: fail("d") }),
    );
    expect(t.split("could not be computed")).toHaveLength(5);
    expect(t).not.toContain("nimbus.toml");
    expect(t).toContain("recent change could not be computed: a");
  });

  it("collapses identical other reasons without the toml sentence", () => {
    const r = fail("the lane did not finish");
    const t = text(make({ change: r, dora: r, flags: r, incidents: r }));
    expect(t.split("could not be computed")).toHaveLength(2);
    expect(t).not.toContain("nimbus.toml");
  });

  it("keeps the other lanes when one fails", () => {
    const el = renderExcellenceFindings(
      document,
      make({
        flags: fail("boom"),
        change: ok({ rows: [{ id: "q", kind: "quiet" }], top: [] }),
        incidents: ok([{ id: "d", kind: "no_bindings" }]),
      }),
      NOW,
    );
    expect(el.textContent).toContain("q — no merged PRs or deploys recorded in the window");
    expect(el.textContent).toContain("d — no incident bindings");
    expect(el.textContent).toContain("flags could not be computed: boom");
    expect(el.textContent).toContain("No ranked service to measure.");
    expect(el.querySelector("strong")?.textContent).toBe("flags");
  });
});

describe("recent change", () => {
  const active = (id: string, over: Partial<ChangeRowView> = {}): ChangeRowView =>
    ({
      id,
      kind: "active",
      prs: 3,
      prGap: null,
      deploys: null,
      deployGap: "no_repos",
      total: 3,
      ...over,
    }) as ChangeRowView;

  it("numbers ranked rows and lists the rest plainly", () => {
    const t = text(
      make({
        change: ok({
          rows: [
            active("a"),
            active("b"),
            { id: "q", kind: "quiet" },
            { id: "n", kind: "not_measurable", gaps: ["no_repos", "ci_not_evaluable"] },
          ],
          top: ["a", "b"],
        }),
      }),
    );
    expect(t).toContain("1. a — 3 merged PRs, deploys not measured (no_repos)");
    expect(t).toContain("2. b — ");
    expect(t).toContain("q — no merged PRs or deploys recorded in the window");
    expect(t).toContain("n — change not measurable (no_repos, ci_not_evaluable)");
    expect(t).not.toContain("3. ");
    expect(t).toContain("2 service(s) with recorded change.");
  });

  it("omits the note when there are no rows", () => {
    expect(text(make())).not.toContain("with recorded change");
  });
});

describe("DORA", () => {
  it("formats the gateway units", () => {
    const t = text(
      dora(
        metric({ name: "lead time", value: 5400, unit: "seconds_median" }),
        metric({ name: "change failure rate", value: 0.125, unit: "ratio" }),
        metric({ name: "deployment frequency", value: 2, unit: "deploys_per_day" }),
        metric({ name: "time to restore", gap: "no_pagerduty_mapping" }),
        metric({ name: "x" }),
        metric({ name: "w", value: 4, unit: "widgets" }),
        metric({ name: "g", value: 1, unit: "ratio", gap: "low_sample" }),
      ),
    );
    expect(t).toContain("lead time: 1.5 h median");
    expect(t).toContain("change failure rate: 12.5%");
    expect(t).toContain("deployment frequency: 2 per day");
    expect(t).toContain("time to restore: not measured (no_pagerduty_mapping)");
    expect(t).toContain("x: not measured (no data)");
    expect(t).toContain("w: 4 widgets");
    expect(t).toContain("g: 100% (low_sample)");
  });

  it("says so when nothing is ranked", () => {
    expect(text(make())).toContain("No ranked service to measure.");
  });
});

describe("flags", () => {
  const flags = (f: FlagsView) => text(make({ flags: ok(f) }));

  it("reports unbound verbatim", () => {
    expect(flags({ kind: "unbound" })).toContain("no feature flags are bound to these services");
  });

  it("writes the head line and the disclosure families", () => {
    const t = flags(
      counts({
        staleKeys: ["svc:flag-1"],
        unsynced: ["launchdarkly"],
        zeroRows: ["unleash"],
        emptyBindings: ["svc-x has bindings but no rows"],
        unboundServices: ["svc-b"],
      }),
    );
    expect(t).toContain("2 stale, 5 fresh, 1 not judged");
    expect(t).toContain("stale: svc:flag-1");
    expect(t).toContain("launchdarkly not synced");
    expect(t).toContain("0 bound unleash flags indexed");
    expect(t).toContain("svc-x has bindings but no rows");
    expect(t).toContain("svc-b binds no feature flags");
  });

  it("handles the two special head lines", () => {
    expect(
      flags(counts({ stale: 0, fresh: 0, notJudged: 0, archived: 3, notApplicable: 1 })),
    ).toContain("no judgeable flags (3 archived, 1 not applicable)");
    expect(flags(counts({ stale: 0, fresh: 0, notJudged: 4 }))).toContain(
      "0 stale (all 4 not judged)",
    );
  });
});

describe("incidents", () => {
  const rows = (...r: IncidentRowView[]) => text(make({ incidents: ok(r) }));

  it("never reads a disclosure row as 0 open", () => {
    const t = rows(
      { id: "a", kind: "count", open: 9, capped: true, unknown: 0, unsynced: [] },
      { id: "b", kind: "count", open: 3, capped: false, unknown: 2, unsynced: [] },
      { id: "c", kind: "count", open: 1, capped: false, unknown: 0, unsynced: ["opsgenie"] },
      { id: "d", kind: "no_bindings" },
      { id: "e", kind: "unsynced", sources: ["pagerduty"] },
      { id: "f", kind: "no_data", unsynced: [] },
    );
    expect(t).toContain("a — 200+ open");
    expect(t).toContain("b — 3 open, 2 of unknown status");
    expect(t).toContain("c — 1 open (opsgenie not synced)");
    expect(t).toContain("d — no incident bindings");
    expect(t).toContain("e — pagerduty not synced");
    expect(t).toContain("f — no incident records yet (the incident engine has assembled none)");
    expect(t).not.toContain("0 open");
  });
});

describe("cut rows and lists", () => {
  const ten = Array.from({ length: 10 }, (_, i) => `g${String(i)}`);

  it("marks a cut row with an ellipsis and not an exact-ten row", () => {
    const cut = text(
      make({
        change: ok({ rows: [{ id: "n", kind: "not_measurable", gaps: ten, cut: true }], top: [] }),
      }),
    );
    const exact = text(
      make({ change: ok({ rows: [{ id: "n", kind: "not_measurable", gaps: ten }], top: [] }) }),
    );
    expect(cut).toContain("g9, …)");
    expect(exact).toContain("g9)");
    expect(exact).not.toContain("…");
  });

  it("puts the ellipsis inside cut owner and unsynced lists", () => {
    const t = text(
      make({
        services: [{ id: "s", declared: true, owners: [{ value: "a", source: "X" }], cut: true }],
        incidents: ok([
          { id: "i", kind: "unsynced", sources: ["p", "q"], cut: true },
          {
            id: "j",
            kind: "count",
            open: 1,
            capped: false,
            unknown: 0,
            unsynced: ["o"],
            cut: true,
          },
        ]),
      }),
    );
    expect(t).toContain("a (X), …");
    expect(t).toContain("i — p, q, … not synced");
    expect(t).toContain("(o, … not synced)");
  });

  it("ends a cut list with the footer and nimbus excellence in code", () => {
    const el = renderExcellenceFindings(
      document,
      make({ omitted: { services: 2, changeRows: 0, incidents: 0, staleKeys: 0, flagLines: 0 } }),
      NOW,
    );
    expect(el.textContent).toContain(
      "2 more not shown — run nimbus excellence for the full brief.",
    );
    expect(el.querySelector("code")?.textContent).toBe("nimbus excellence");
  });
});
