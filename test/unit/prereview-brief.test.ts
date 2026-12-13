import { describe, expect, it } from "vitest";
import { PREREVIEW_BRIEF } from "../../scripts/screenshots/gateway-fixtures.ts";
import { isPrereviewMissReason, parsePrereviewBrief } from "../../src/shared/prereview.ts";

function clone(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(PREREVIEW_BRIEF)) as Record<string, unknown>;
}

describe("parsePrereviewBrief", () => {
  it("rebuilds a valid brief into a fresh, equal object", () => {
    const out = parsePrereviewBrief(PREREVIEW_BRIEF);
    expect(out).toEqual(PREREVIEW_BRIEF);
    expect(out).not.toBe(PREREVIEW_BRIEF);
  });

  it("rejects the wrong kind and agentVersion", () => {
    expect(parsePrereviewBrief({ ...clone(), kind: "other" })).toBeNull();
    expect(parsePrereviewBrief({ ...clone(), agentVersion: 2 })).toBeNull();
  });

  it("rejects non-objects", () => {
    expect(parsePrereviewBrief(null)).toBeNull();
    expect(parsePrereviewBrief("x")).toBeNull();
  });

  it("rejects a target missing filesTruncated", () => {
    const b = clone();
    const target = { ...(b["target"] as Record<string, unknown>) };
    delete target["filesTruncated"];
    expect(parsePrereviewBrief({ ...b, target })).toBeNull();
  });

  it("rejects reviewNotes that is not an array or null", () => {
    expect(parsePrereviewBrief({ ...clone(), reviewNotes: "x" })).toBeNull();
  });

  it("rejects a co-change with an unknown companionKind", () => {
    const b = clone();
    const [first] = b["coChanges"] as Record<string, unknown>[];
    expect(
      parsePrereviewBrief({ ...b, coChanges: [{ ...first, companionKind: "glob" }] }),
    ).toBeNull();
  });

  it("rejects a non-number size.percentile", () => {
    const b = clone();
    const size = { ...(b["size"] as Record<string, unknown>), percentile: "70" };
    expect(parsePrereviewBrief({ ...b, size })).toBeNull();
  });

  it("rejects gaps that gapNotesFrom rejects", () => {
    expect(
      parsePrereviewBrief({ ...clone(), gaps: [{ category: "nope", detail: "d" }] }),
    ).toBeNull();
    expect(parsePrereviewBrief({ ...clone(), gaps: "x" })).toBeNull();
  });

  it("accepts null reviewNotes and null size", () => {
    const out = parsePrereviewBrief({ ...clone(), reviewNotes: null, size: null });
    expect(out?.reviewNotes).toBeNull();
    expect(out?.size).toBeNull();
  });
});

describe("isPrereviewMissReason", () => {
  it("accepts only the four reasons", () => {
    expect(isPrereviewMissReason("not_indexed")).toBe(true);
    expect(isPrereviewMissReason("gone")).toBe(false);
    expect(isPrereviewMissReason(1)).toBe(false);
  });
});
