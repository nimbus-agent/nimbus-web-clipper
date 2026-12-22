import { describe, expect, it } from "vitest";
import { AGENT_RUN_DONE_EXCELLENCE } from "../../scripts/screenshots/gateway-fixtures.ts";
import { EXCELLENCE_TEXT_MAX, excellenceFindingsFrom } from "../../src/shared/excellence.ts";
import { wrongTypes } from "./helpers/wrong-types.ts";

type Wire = Record<string, unknown>;

/** The canned answer with every list non-empty, so each element's type is reachable. */
function fullWire(): Wire {
  const wire = structuredClone(AGENT_RUN_DONE_EXCELLENCE.findings) as unknown as Wire;
  const flags = wire["flags"] as { value: Wire };
  flags.value = {
    ...flags.value,
    unsynced: ["a"],
    zeroRows: ["b"],
    emptyBindings: ["c"],
  };
  wire["omitted"] = { services: 0, changeRows: 0, incidents: 0, staleKeys: 0, flagLines: 0 };
  return wire;
}

/** Wire fields the projection drops without reading. */
const UNREAD = /^(agentVersion|latencyMs|gaps|query\.service|query\.team)(\.|$)/;

const withLane = (lane: string, value: unknown): Wire => ({ ...fullWire(), [lane]: value });

describe("excellenceFindingsFrom", () => {
  it("is idempotent over its own projection", () => {
    const once = excellenceFindingsFrom(fullWire());
    expect(once).toBeDefined();
    expect(excellenceFindingsFrom(once as unknown as Wire)).toEqual(once);
  });

  it.each(wrongTypes(fullWire()).filter((m) => !UNREAD.test(m.path)))(
    "rejects a wrong type at $path",
    ({ value }) => {
      expect(excellenceFindingsFrom(value as Wire)).toBeUndefined();
    },
  );

  it.each(["change", "dora", "flags", "incidents"])("keeps a failed %s lane's reason", (lane) => {
    const got = excellenceFindingsFrom(withLane(lane, { ok: false, reason: "not connected" }));
    expect(got?.[lane as "change"]).toEqual({ ok: false, reason: "not connected" });
  });

  it.each([
    ["an ok arm carrying a reason", { ok: true, value: [], reason: "x" }],
    ["a failed arm carrying a value", { ok: false, value: [], reason: "x" }],
    ["a failed arm without a readable reason", { ok: false, reason: 3 }],
    ["neither arm", { ok: "maybe" }],
  ])("rejects %s", (_name, lane) => {
    expect(excellenceFindingsFrom(withLane("dora", lane))).toBeUndefined();
  });

  it("reads an unbound flags lane", () => {
    const got = excellenceFindingsFrom(withLane("flags", { ok: true, value: { kind: "unbound" } }));
    expect(got?.flags).toEqual({ ok: true, value: { kind: "unbound" } });
  });

  it.each([
    ["flags", { kind: "other" }],
    ["change", { rows: [{ id: "a", kind: "other" }], top: [] }],
    ["incidents", [{ id: "a", kind: "other" }]],
  ])("rejects a %s row of an unknown kind", (lane, value) => {
    expect(excellenceFindingsFrom(withLane(lane, { ok: true, value }))).toBeUndefined();
  });

  it("cuts long free text and marks it", () => {
    const got = excellenceFindingsFrom(
      withLane("change", { ok: false, reason: "r".repeat(EXCELLENCE_TEXT_MAX + 1) }),
    );
    expect(got?.change).toEqual({ ok: false, reason: `${"r".repeat(EXCELLENCE_TEXT_MAX)}…` });
  });

  it.each([
    ["no_data", { id: "a", kind: "no_data", unsynced: ["x"], cut: true }],
    ["unsynced", { id: "a", kind: "unsynced", sources: ["x"], cut: true }],
  ])("keeps the cut mark of a %s incident row", (_kind, row) => {
    const got = excellenceFindingsFrom(withLane("incidents", { ok: true, value: [row] }));
    expect(got?.incidents).toEqual({ ok: true, value: [row] });
  });

  it("rejects a cut mark that is not true", () => {
    const row = { id: "a", kind: "no_data", unsynced: [], cut: false };
    expect(
      excellenceFindingsFrom(withLane("incidents", { ok: true, value: [row] })),
    ).toBeUndefined();
  });
});
