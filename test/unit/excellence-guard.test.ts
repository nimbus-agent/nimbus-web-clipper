import { describe, expect, it } from "vitest";
import { MAX_SUMMONED_FINDINGS_BYTES } from "../../src/background/agent-run-store.ts";
import {
  EXCELLENCE_LIMITS,
  type ExcellenceFindings,
  excellenceFindingsFrom,
} from "../../src/shared/excellence.ts";

type Raw = Record<string, unknown>;

const ids = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}`);

function wire(over: Raw = {}): Raw {
  return {
    kind: "excellence",
    agentVersion: 1,
    generatedAt: 1_700_000_000_000,
    latencyMs: 12,
    gaps: [],
    query: { service: null, team: null, windowDays: 30 },
    services: [
      { id: "pay", declared: true, owners: [{ value: "team-a", source: "backstage" }] },
      { id: "ledger", declared: false, owners: [] },
    ],
    change: {
      ok: true,
      value: {
        rows: [
          {
            id: "pay",
            kind: "active",
            prs: 4,
            prGap: null,
            deploys: null,
            deployGap: "no-deploys",
            total: 4,
          },
          { id: "ledger", kind: "quiet" },
          { id: "old", kind: "not_measurable", gaps: ["no-repo"] },
        ],
        top: ["pay"],
      },
    },
    dora: {
      ok: true,
      value: [
        {
          id: "pay",
          metrics: [
            { name: "deploy_frequency", value: 1.5, unit: "per-day", gap: null },
            { name: "mttr", value: null, unit: "hours", gap: "no-data" },
          ],
        },
      ],
    },
    flags: {
      ok: true,
      value: {
        kind: "counts",
        stale: 1,
        fresh: 2,
        notJudged: 3,
        archived: 4,
        notApplicable: 5,
        staleKeys: ["old-flag"],
        unsynced: ["launchdarkly"],
        zeroRows: ["unleash"],
        emptyBindings: ["pay: flags/x matches none"],
        unboundServices: ["ledger"],
      },
    },
    incidents: {
      ok: true,
      value: [
        { id: "pay", kind: "count", open: 0, capped: false, unknown: 0, unsynced: [] },
        { id: "ledger", kind: "no_bindings" },
        { id: "a", kind: "no_data", unsynced: ["pagerduty"] },
        { id: "b", kind: "unsynced", sources: ["pagerduty"] },
      ],
    },
    ...over,
  };
}

function parse(raw: Raw): ExcellenceFindings {
  const out = excellenceFindingsFrom(raw);
  if (out === undefined) {
    throw new Error("guard rejected");
  }
  return out;
}

const okChange = (rows: unknown[], top: string[] = []): Raw => ({
  change: { ok: true, value: { rows, top } },
});
const quiet = (id: string): Raw => ({ id, kind: "quiet" });
const notMeasurable = (id: string, gaps: string[] = ["g"]): Raw => ({
  id,
  kind: "not_measurable",
  gaps,
});
const active = (id: string): Raw => ({
  id,
  kind: "active",
  prs: 1,
  prGap: null,
  deploys: 1,
  deployGap: null,
  total: 2,
});
const incidentsOf = (rows: unknown[]): Raw => ({ incidents: { ok: true, value: rows } });
const cleanCount = (id: string): Raw => ({
  id,
  kind: "count",
  open: 0,
  capped: false,
  unknown: 0,
  unsynced: [],
});

describe("excellenceFindingsFrom", () => {
  it("round-trips a full answer, dropping agentVersion, latencyMs, gaps and query.service/team", () => {
    const out = parse(wire());
    expect(out).toEqual({
      kind: "excellence",
      generatedAt: 1_700_000_000_000,
      query: { windowDays: 30 },
      services: [
        { id: "pay", declared: true, owners: [{ value: "team-a", source: "backstage" }] },
        { id: "ledger", declared: false, owners: [] },
      ],
      change: {
        ok: true,
        value: {
          rows: [
            {
              id: "pay",
              kind: "active",
              prs: 4,
              prGap: null,
              deploys: null,
              deployGap: "no-deploys",
              total: 4,
            },
            { id: "old", kind: "not_measurable", gaps: ["no-repo"] },
            { id: "ledger", kind: "quiet" },
          ],
          top: ["pay"],
        },
      },
      dora: wire()["dora"] as Raw,
      flags: wire()["flags"] as Raw,
      incidents: {
        ok: true,
        value: [
          { id: "ledger", kind: "no_bindings" },
          { id: "a", kind: "no_data", unsynced: ["pagerduty"] },
          { id: "b", kind: "unsynced", sources: ["pagerduty"] },
          { id: "pay", kind: "count", open: 0, capped: false, unknown: 0, unsynced: [] },
        ],
      },
      omitted: { services: 0, changeRows: 0, incidents: 0, staleKeys: 0, flagLines: 0 },
    });
    expect(out).not.toHaveProperty("agentVersion");
    expect(out).not.toHaveProperty("latencyMs");
    expect(out).not.toHaveProperty("gaps");
    expect(out.query).not.toHaveProperty("service");
  });

  it("is idempotent over its own output", () => {
    const raw = wire({
      services: ids("s", 52).map((id) => ({
        id,
        declared: true,
        owners: Array.from({ length: 12 }, (_, i) => ({ value: `o${i}`, source: "backstage" })),
      })),
      ...okChange(
        [...ids("q", 55).map(quiet), ...ids("n", 3).map((i) => notMeasurable(i))],
        ["q54"],
      ),
    });
    const once = parse(raw);
    expect(once.omitted.services).toBe(2);
    expect(once.omitted.changeRows).toBe(8);
    const twice = parse(once as unknown as Raw);
    expect(twice).toEqual(once);
    expect(parse(twice as unknown as Raw)).toEqual(once);
    expect(parse(wire())).toEqual(parse(parse(wire()) as unknown as Raw));
  });

  it("treats a wire answer with no omitted record as all zeros", () => {
    expect(parse(wire()).omitted).toEqual({
      services: 0,
      changeRows: 0,
      incidents: 0,
      staleKeys: 0,
      flagLines: 0,
    });
  });

  it("rejects a malformed omitted record", () => {
    expect(excellenceFindingsFrom(wire({ omitted: { services: 1 } }))).toBeUndefined();
    expect(
      excellenceFindingsFrom(
        wire({
          omitted: { services: -1, changeRows: 0, incidents: 0, staleKeys: 0, flagLines: 0 },
        }),
      ),
    ).toBeUndefined();
  });

  it("rejects a lane that mixes its arms", () => {
    expect(excellenceFindingsFrom(wire({ dora: { ok: true, reason: "x" } }))).toBeUndefined();
    expect(
      excellenceFindingsFrom(wire({ dora: { ok: true, value: [], reason: "x" } })),
    ).toBeUndefined();
    expect(excellenceFindingsFrom(wire({ dora: { ok: false, value: [] } }))).toBeUndefined();
    expect(
      excellenceFindingsFrom(wire({ dora: { ok: false, reason: "x", value: [] } })),
    ).toBeUndefined();
  });

  it("rejects an unknown ChangeRow / IncidentRow / FlagsSummary kind", () => {
    expect(excellenceFindingsFrom(wire(okChange([{ id: "x", kind: "loud" }])))).toBeUndefined();
    expect(excellenceFindingsFrom(wire(incidentsOf([{ id: "x", kind: "loud" }])))).toBeUndefined();
    expect(
      excellenceFindingsFrom(wire({ flags: { ok: true, value: { kind: "loud" } } })),
    ).toBeUndefined();
  });

  it("accepts the unbound flags arm and failed lanes", () => {
    const reason = "declared services only: no declared service is in scope";
    const out = parse(
      wire({
        flags: { ok: true, value: { kind: "unbound" } },
        change: { ok: false, reason },
      }),
    );
    expect(out.flags).toEqual({ ok: true, value: { kind: "unbound" } });
    expect(out.change).toEqual({ ok: false, reason });
  });

  it("keeps a top row that sits past position 50", () => {
    const rows = [...ids("q", 59).map(quiet), active("hot")];
    const out = parse(wire(okChange(rows, ["hot"])));
    if (!out.change.ok) {
      throw new Error("lane failed");
    }
    expect(out.change.value.rows).toHaveLength(50);
    expect(out.change.value.rows[0]?.id).toBe("hot");
    expect(out.omitted.changeRows).toBe(10);
  });

  it("keeps top rows in top order, ahead of 55 disclosure rows", () => {
    const rows = [
      ...ids("n", 55).map((i) => notMeasurable(i)),
      active("a"),
      active("b"),
      active("c"),
    ];
    const out = parse(wire(okChange(rows, ["c", "a"])));
    if (!out.change.ok) {
      throw new Error("lane failed");
    }
    const kept = out.change.value.rows.map((r) => r.id);
    expect(kept[0]).toBe("c");
    expect(kept[1]).toBe("a");
    expect(kept.slice(2)).toEqual(ids("n", 48));
    expect(out.omitted.changeRows).toBe(8);
  });

  it("keeps disclosure change rows before clean ones", () => {
    const rows = [...ids("q", 50).map(quiet), notMeasurable("late")];
    const out = parse(wire(okChange(rows)));
    if (!out.change.ok) {
      throw new Error("lane failed");
    }
    expect(out.change.value.rows[0]?.id).toBe("late");
    expect(out.change.value.rows).toHaveLength(50);
  });

  it("keeps an active row with a gap among the disclosure rows", () => {
    const gappy = { ...active("gappy"), deploys: null, deployGap: "no-deploys" };
    const out = parse(wire(okChange([...ids("q", 50).map(quiet), gappy])));
    if (!out.change.ok) {
      throw new Error("lane failed");
    }
    expect(out.change.value.rows[0]?.id).toBe("gappy");
  });

  it("keeps non-clean incident rows before clean counts", () => {
    const rows = [
      ...ids("c", 50).map(cleanCount),
      { id: "bad", kind: "no_data", unsynced: ["pd"] },
    ];
    const out = parse(wire(incidentsOf(rows)));
    if (!out.incidents.ok) {
      throw new Error("lane failed");
    }
    expect(out.incidents.value[0]?.id).toBe("bad");
    expect(out.incidents.value).toHaveLength(50);
    expect(out.omitted.incidents).toBe(1);
    // A cut answer re-read from storage must be a no-op: `omitted` is not doubled.
    expect(excellenceFindingsFrom(out as unknown as Raw)).toEqual(out);
  });

  it("treats a capped or unknown count as a disclosure row", () => {
    const capped = { ...cleanCount("cap"), capped: true };
    const unknown = { ...cleanCount("unk"), unknown: 2 };
    const out = parse(wire(incidentsOf([...ids("c", 50).map(cleanCount), capped, unknown])));
    if (!out.incidents.ok) {
      throw new Error("lane failed");
    }
    expect(out.incidents.value.slice(0, 2).map((r) => r.id)).toEqual(["cap", "unk"]);
  });

  it("cuts top at 3, dora services at 10, metrics at 8", () => {
    const metrics = Array.from({ length: 9 }, (_, i) => ({
      name: `m${i}`,
      value: i,
      unit: "u",
      gap: null,
    }));
    const out = parse(
      wire({
        ...okChange([], ["a", "b", "c", "d"]),
        dora: { ok: true, value: ids("d", 11).map((id) => ({ id, metrics })) },
      }),
    );
    // None of the three is recorded in `omitted`: the gateway already bounds them for display.
    if (!out.change.ok || !out.dora.ok) {
      throw new Error("lane failed");
    }
    expect(out.change.value.top).toEqual(["a", "b", "c"]);
    expect(out.dora.value).toHaveLength(10);
    expect(out.dora.value[0]?.metrics).toHaveLength(8);
    expect(out.omitted).toEqual({
      services: 0,
      changeRows: 0,
      incidents: 0,
      staleKeys: 0,
      flagLines: 0,
    });
  });

  it("marks a row cut: true when its per-row list exceeds 10, and not when it has exactly 10", () => {
    const owners = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ value: `o${i}`, source: "backstage" }));
    const out = parse(
      wire({
        services: [
          { id: "ten", declared: true, owners: owners(10) },
          { id: "eleven", declared: true, owners: owners(11) },
        ],
        ...okChange([notMeasurable("g10", ids("g", 10)), notMeasurable("g11", ids("g", 11))]),
        ...incidentsOf([
          { id: "u10", kind: "count", open: 1, capped: false, unknown: 0, unsynced: ids("p", 10) },
          { id: "u11", kind: "count", open: 1, capped: false, unknown: 0, unsynced: ids("p", 11) },
          { id: "nd11", kind: "no_data", unsynced: ids("p", 11) },
          { id: "s10", kind: "unsynced", sources: ids("p", 10) },
          { id: "s11", kind: "unsynced", sources: ids("p", 11) },
        ]),
      }),
    );
    expect(out.services[0]).not.toHaveProperty("cut");
    expect(out.services[1]).toMatchObject({ cut: true });
    expect(out.services[1]?.owners).toHaveLength(10);
    if (!out.change.ok || !out.incidents.ok) {
      throw new Error("lane failed");
    }
    const byId = (rows: readonly { id: string }[], id: string) => rows.find((r) => r.id === id);
    expect(byId(out.change.value.rows, "g10")).not.toHaveProperty("cut");
    expect(byId(out.change.value.rows, "g11")).toMatchObject({ cut: true, gaps: ids("g", 10) });
    expect(byId(out.incidents.value, "u10")).not.toHaveProperty("cut");
    expect(byId(out.incidents.value, "u11")).toMatchObject({ cut: true });
    expect(byId(out.incidents.value, "nd11")).toMatchObject({ cut: true });
    expect(byId(out.incidents.value, "s10")).not.toHaveProperty("cut");
    expect(byId(out.incidents.value, "s11")).toMatchObject({ cut: true });
    // Re-running keeps cut: true and the 10 items.
    const again = parse(out as unknown as Raw);
    expect(again).toEqual(out);
    expect(again.services[1]).toMatchObject({ cut: true });
  });

  it("rejects a cut that is not exactly true", () => {
    const svc = { id: "s", declared: true, owners: [], cut: false };
    expect(excellenceFindingsFrom(wire({ services: [svc] }))).toBeUndefined();
  });

  it("cuts services at 50, owners at 10, staleKeys at 10, each flag list at 20, per-row lists at 10", () => {
    const out = parse(
      wire({
        services: ids("s", 53).map((id) => ({ id, declared: true, owners: [] })),
        flags: {
          ok: true,
          value: {
            kind: "counts",
            stale: 0,
            fresh: 0,
            notJudged: 0,
            archived: 0,
            notApplicable: 0,
            staleKeys: ids("k", 13),
            unsynced: ids("u", 21),
            zeroRows: ids("z", 22),
            emptyBindings: ids("e", 23),
            unboundServices: ids("b", 24),
          },
        },
      }),
    );
    expect(out.services).toHaveLength(EXCELLENCE_LIMITS.services);
    expect(out.omitted).toEqual({
      services: 3,
      changeRows: 0,
      incidents: 0,
      staleKeys: 3,
      flagLines: 1 + 2 + 3 + 4,
    });
    if (!out.flags.ok || out.flags.value.kind !== "counts") {
      throw new Error("flags lane failed");
    }
    expect(out.flags.value.staleKeys).toHaveLength(10);
    expect(out.flags.value.unsynced).toHaveLength(20);
    expect(out.flags.value.unboundServices).toHaveLength(20);
    expect(parse(out as unknown as Raw)).toEqual(out);
  });

  it("rejects an answer whose service id is 257 characters", () => {
    const long = "x".repeat(257);
    expect(
      excellenceFindingsFrom(wire({ services: [{ id: long, declared: true, owners: [] }] })),
    ).toBeUndefined();
    const ok = "x".repeat(256);
    expect(
      excellenceFindingsFrom(wire({ services: [{ id: ok, declared: true, owners: [] }] })),
    ).toBeDefined();
  });

  it("rejects an over-long token in a top entry, metric unit or owner source", () => {
    const long = "x".repeat(257);
    expect(excellenceFindingsFrom(wire(okChange([], [long])))).toBeUndefined();
    const metric = { name: "m", value: 1, unit: long, gap: null };
    expect(
      excellenceFindingsFrom(wire({ dora: { ok: true, value: [{ id: "a", metrics: [metric] }] } })),
    ).toBeUndefined();
    const owner = { id: "a", declared: true, owners: [{ value: "v", source: long }] };
    expect(excellenceFindingsFrom(wire({ services: [owner] }))).toBeUndefined();
  });

  it("cuts a 300-character reason to 280 plus …, idempotently", () => {
    const out = parse(wire({ dora: { ok: false, reason: "r".repeat(300) } }));
    expect(out.dora).toEqual({ ok: false, reason: `${"r".repeat(280)}…` });
    expect(parse(out as unknown as Raw)).toEqual(out);
  });

  it("cuts owner values, stale keys and empty-binding lines at 280 but keeps owner sources exact", () => {
    const long = "y".repeat(300);
    const out = parse(
      wire({
        services: [{ id: "a", declared: true, owners: [{ value: long, source: "backstage" }] }],
        flags: {
          ok: true,
          value: {
            kind: "counts",
            stale: 1,
            fresh: 0,
            notJudged: 0,
            archived: 0,
            notApplicable: 0,
            staleKeys: [long],
            unsynced: [],
            zeroRows: [],
            emptyBindings: [long],
            unboundServices: [],
          },
        },
      }),
    );
    const cut = `${"y".repeat(280)}…`;
    expect(out.services[0]?.owners[0]).toEqual({ value: cut, source: "backstage" });
    if (!out.flags.ok || out.flags.value.kind !== "counts") {
      throw new Error("flags lane failed");
    }
    expect(out.flags.value.staleKeys).toEqual([cut]);
    expect(out.flags.value.emptyBindings).toEqual([cut]);
  });

  it("rejects a wrong kind, a non-finite generatedAt and a missing windowDays", () => {
    expect(excellenceFindingsFrom(wire({ kind: "huddle" }))).toBeUndefined();
    expect(excellenceFindingsFrom(wire({ generatedAt: Number.NaN }))).toBeUndefined();
    expect(excellenceFindingsFrom(wire({ query: {} }))).toBeUndefined();
    expect(excellenceFindingsFrom(wire({ services: "nope" }))).toBeUndefined();
  });
});

describe("excellenceFindingsFrom size", () => {
  const text = (n: number): string => "x".repeat(n);
  const services = (n: number, ownersEach: number): Raw[] =>
    ids("svc-", n).map((id) => ({
      id,
      declared: true,
      owners: Array.from({ length: ownersEach }, (_, i) => ({
        value: `team-${String(i)}-${text(20)}`,
        source: "backstage",
      })),
    }));
  const changeRows = (n: number): Raw[] =>
    ids("svc-", n).map((id) => ({
      id,
      kind: "active",
      prs: 12,
      prGap: null,
      deploys: 30,
      deployGap: null,
      total: 42,
    }));
  const doraOf = (n: number, metrics: number): Raw[] =>
    ids("svc-", n).map((id) => ({
      id,
      metrics: Array.from({ length: metrics }, (_, i) => ({
        name: `metric_${String(i)}`,
        value: 1.25,
        unit: "per-day",
        gap: null,
      })),
    }));

  it("a typical large scope stays well inside the summoned findings budget", () => {
    const few = (p: string): string[] => ids(p, 3);
    const out = parse(
      wire({
        services: services(30, 2),
        change: { ok: true, value: { rows: changeRows(30), top: ids("svc-", 3) } },
        dora: { ok: true, value: doraOf(3, 4) },
        flags: {
          ok: true,
          value: {
            kind: "counts",
            stale: 4,
            fresh: 40,
            notJudged: 3,
            archived: 2,
            notApplicable: 1,
            staleKeys: few("stale-flag-key-"),
            unsynced: few("provider-"),
            zeroRows: few("zero-"),
            emptyBindings: few("svc-0: flags/x matches none "),
            unboundServices: few("svc-"),
          },
        },
        ...incidentsOf(ids("svc-", 30).map(cleanCount)),
      }),
    );
    // A lower bound too, so a regression that drops most of the answer cannot pass.
    expect(out.services).toHaveLength(30);
    const size = JSON.stringify(out).length;
    // The summoned budget is MAX_SUMMONED_FINDINGS_BYTES (agent-run-store.ts).
    expect(size).toBeLessThan(MAX_SUMMONED_FINDINGS_BYTES);
  });
});
