// What excellenceFindingsFrom accepts and rejects, and what it drops.

import { describe, expect, it } from "vitest";
import { excellenceFindingsFrom } from "../../../src/shared/excellence.ts";
import { incidentsOf, okChange, parse, type Raw, wire } from "./wire-fixtures.ts";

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

  it("rejects a wrong kind, a non-finite generatedAt and a missing windowDays", () => {
    expect(excellenceFindingsFrom(wire({ kind: "huddle" }))).toBeUndefined();
    expect(excellenceFindingsFrom(wire({ generatedAt: Number.NaN }))).toBeUndefined();
    expect(excellenceFindingsFrom(wire({ query: {} }))).toBeUndefined();
    expect(excellenceFindingsFrom(wire({ services: "nope" }))).toBeUndefined();
  });
});
