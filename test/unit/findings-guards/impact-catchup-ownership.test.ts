// The impact, catchup and ownership findings guards.

import { describe, expect, test } from "vitest";
import type {
  CatchupFindings,
  ImpactFindings,
  OwnershipFindings,
} from "../../../src/shared/findings.ts";
import {
  catchupFindingsFrom,
  impactFindingsFrom,
  ownershipFindingsFrom,
} from "../../../src/shared/findings-guards.ts";
import {
  validCatchup,
  validCatchupItem,
  validCatchupSection,
  validImpact,
  validImpactFinding,
  validOwnership,
  validOwnershipCoverage,
  validOwnershipOwner,
  validOwnershipTarget,
} from "./findings-fixtures.ts";

describe("impactFindingsFrom", () => {
  test("projects a valid brief, dropping the base fields and query", () => {
    expect(impactFindingsFrom(validImpact)).toEqual({
      kind: "impact",
      startEntityId: "entity:123",
      affected: validImpact.affected,
    });
  });

  test("accepts a null startEntityId - the start not resolving is a real state", () => {
    expect(impactFindingsFrom({ ...validImpact, startEntityId: null })).toEqual({
      kind: "impact",
      startEntityId: null,
      affected: validImpact.affected,
    });
  });

  test("rejects a missing startEntityId key", () => {
    const without = { ...validImpact } as Record<string, unknown>;
    delete without["startEntityId"];
    expect(impactFindingsFrom(without)).toBeUndefined();
  });

  test("rejects an unknown category", () => {
    const finding = { ...validImpactFinding, category: "database" };
    expect(impactFindingsFrom({ ...validImpact, affected: [finding] })).toBeUndefined();
  });

  test("rejects a non-numeric hops", () => {
    const finding = { ...validImpactFinding, hops: "1" };
    expect(impactFindingsFrom({ ...validImpact, affected: [finding] })).toBeUndefined();
  });

  test("rejects an element missing affectedTitle", () => {
    const finding = { ...validImpactFinding } as Record<string, unknown>;
    delete finding["affectedTitle"];
    expect(impactFindingsFrom({ ...validImpact, affected: [finding] })).toBeUndefined();
  });

  test("rejects malformed elements rather than rendering a partial list", () => {
    // The SDK-style shallow guard would admit these; ours must not (§4.3).
    expect(impactFindingsFrom({ ...validImpact, affected: [null] })).toBeUndefined();
    expect(impactFindingsFrom({ ...validImpact, affected: [42, null] })).toBeUndefined();
  });
});

describe("ImpactFindings pins the fields we read", () => {
  test("carries exactly the three projected keys", () => {
    const value: ImpactFindings = { kind: "impact", startEntityId: null, affected: [] };
    expect(Object.keys(value).sort()).toEqual(["affected", "kind", "startEntityId"]);
  });
});

describe("catchupFindingsFrom", () => {
  test("projects a valid brief, dropping the base fields and query", () => {
    expect(catchupFindingsFrom(validCatchup)).toEqual({
      kind: "catchup",
      selfPersonId: "person:1",
      involvement: validCatchup.involvement,
      sections: validCatchup.sections,
    });
  });

  test("accepts a null selfPersonId - an ordinary state, not malformed input", () => {
    expect(catchupFindingsFrom({ ...validCatchup, selfPersonId: null })).toEqual({
      kind: "catchup",
      selfPersonId: null,
      involvement: validCatchup.involvement,
      sections: validCatchup.sections,
    });
  });

  test("accepts empty involvement arrays - an ordinary state, not malformed input", () => {
    const emptyInvolvement = {
      ownedServices: [],
      activeRepos: [],
      incidentServices: [],
      collaboratorPersonIds: [],
    };
    expect(catchupFindingsFrom({ ...validCatchup, involvement: emptyInvolvement })).toEqual({
      kind: "catchup",
      selfPersonId: "person:1",
      involvement: emptyInvolvement,
      sections: validCatchup.sections,
    });
  });

  test("accepts empty sections - a quiet window, not malformed input", () => {
    expect(catchupFindingsFrom({ ...validCatchup, sections: [] })).toEqual({
      kind: "catchup",
      selfPersonId: "person:1",
      involvement: validCatchup.involvement,
      sections: [],
    });
  });

  test("rejects a section whose items is not an array", () => {
    const section = { ...validCatchupSection, items: "nope" };
    expect(catchupFindingsFrom({ ...validCatchup, sections: [section] })).toBeUndefined();
  });

  test("rejects malformed items rather than rendering a partial list", () => {
    // The SDK-style shallow guard would admit these; ours must not (§4.3).
    const section = { ...validCatchupSection, items: [42, null] };
    expect(catchupFindingsFrom({ ...validCatchup, sections: [section] })).toBeUndefined();
  });

  test("rejects a non-string-array relevanceReasons", () => {
    const item = { ...validCatchupItem, relevanceReasons: [1, 2] };
    const section = { ...validCatchupSection, items: [item] };
    expect(catchupFindingsFrom({ ...validCatchup, sections: [section] })).toBeUndefined();
  });

  test("rejects a missing involvement key", () => {
    const without = { ...validCatchup } as Record<string, unknown>;
    delete without["involvement"];
    expect(catchupFindingsFrom(without)).toBeUndefined();
  });

  test("rejects a selfPersonId that is neither a string nor null", () => {
    expect(catchupFindingsFrom({ ...validCatchup, selfPersonId: 7 })).toBeUndefined();
    expect(catchupFindingsFrom({ ...validCatchup, selfPersonId: undefined })).toBeUndefined();
  });

  test("rejects an involvement field that is not a string array", () => {
    const involvement = { ...validCatchup.involvement, ownedServices: [1, 2] };
    expect(catchupFindingsFrom({ ...validCatchup, involvement })).toBeUndefined();
  });
});

describe("CatchupFindings pins the fields we read", () => {
  test("carries exactly the four projected keys", () => {
    const value: CatchupFindings = {
      kind: "catchup",
      selfPersonId: null,
      involvement: {
        ownedServices: [],
        activeRepos: [],
        incidentServices: [],
        collaboratorPersonIds: [],
      },
      sections: [],
    };
    expect(Object.keys(value).sort()).toEqual(["involvement", "kind", "sections", "selfPersonId"]);
  });
});

describe("ownershipFindingsFrom", () => {
  test("projects a valid brief, dropping the base fields, query and service", () => {
    expect(ownershipFindingsFrom(validOwnership)).toEqual({
      kind: "ownership",
      target: validOwnershipTarget,
      parentDirectory: null,
      coverage: validOwnershipCoverage,
    });
  });

  test("accepts target: null - an ordinary state, not malformed input", () => {
    expect(ownershipFindingsFrom({ ...validOwnership, target: null })).toEqual({
      kind: "ownership",
      target: null,
      parentDirectory: null,
      coverage: validOwnershipCoverage,
    });
  });

  test("accepts and keeps parentDirectory when present", () => {
    const parent = { ...validOwnershipTarget, kind: "directory", displayPath: "src" };
    expect(ownershipFindingsFrom({ ...validOwnership, parentDirectory: parent })).toEqual({
      kind: "ownership",
      target: validOwnershipTarget,
      parentDirectory: parent,
      coverage: validOwnershipCoverage,
    });
  });

  test("accepts truncated: null and preserves it as null, never coercing to false", () => {
    const target = { ...validOwnershipTarget, truncated: null };
    const result = ownershipFindingsFrom({ ...validOwnership, target });
    expect(result?.target?.truncated).toBeNull();
  });

  test("accepts ownerCount/ownersAboveFloor: null - not recorded, not zero", () => {
    const target = { ...validOwnershipTarget, ownerCount: null, ownersAboveFloor: null };
    const result = ownershipFindingsFrom({ ...validOwnership, target });
    expect(result?.target?.ownerCount).toBeNull();
    expect(result?.target?.ownersAboveFloor).toBeNull();
  });

  test("accepts empty owners - an ordinary state, not malformed input", () => {
    const target = { ...validOwnershipTarget, owners: [] };
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toEqual({
      kind: "ownership",
      target,
      parentDirectory: null,
      coverage: validOwnershipCoverage,
    });
  });

  test("rejects an owner missing resolved", () => {
    const owner = { ...validOwnershipOwner } as Record<string, unknown>;
    delete owner["resolved"];
    const target = { ...validOwnershipTarget, owners: [owner] };
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toBeUndefined();
  });

  test("rejects malformed owner elements rather than rendering a partial list", () => {
    // The SDK-style shallow guard would admit these; ours must not (§4.3).
    const target = { ...validOwnershipTarget, owners: [42, null] };
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toBeUndefined();
  });

  test("rejects an unknown target kind", () => {
    const target = { ...validOwnershipTarget, kind: "repository" };
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toBeUndefined();
  });

  test("rejects a coverage object missing a counter", () => {
    const coverage = { ...validOwnershipCoverage } as Record<string, unknown>;
    delete coverage["rootsCovered"];
    expect(ownershipFindingsFrom({ ...validOwnership, coverage })).toBeUndefined();
  });

  test("rejects a missing coverage key entirely", () => {
    const without = { ...validOwnership } as Record<string, unknown>;
    delete without["coverage"];
    expect(ownershipFindingsFrom(without)).toBeUndefined();
  });

  test("accepts coverage.lastPassAt: null - no pass has run yet", () => {
    const coverage = { ...validOwnershipCoverage, lastPassAt: null };
    expect(ownershipFindingsFrom({ ...validOwnership, coverage })?.coverage.lastPassAt).toBeNull();
  });

  test("rejects a present-but-malformed target rather than treating it as absent", () => {
    const target = { ...validOwnershipTarget } as Record<string, unknown>;
    delete target["displayPath"];
    expect(ownershipFindingsFrom({ ...validOwnership, target })).toBeUndefined();
  });
});

describe("OwnershipFindings pins the fields we read", () => {
  test("carries exactly the four projected keys", () => {
    const value: OwnershipFindings = {
      kind: "ownership",
      target: null,
      parentDirectory: null,
      coverage: validOwnershipCoverage,
    };
    expect(Object.keys(value).sort()).toEqual(["coverage", "kind", "parentDirectory", "target"]);
  });
});
