import { describe, expect, it } from "vitest";
import { isObject, isPlainObject } from "../../src/shared/is-object.ts";

describe("isObject", () => {
  it.each([
    ["a plain object", {}],
    ["an object with fields", { kind: "clip" }],
    // Every caller goes on to check named fields, which an array does not have —
    // so arrays pass THIS rung. The guards that must refuse an array ask
    // `isPlainObject`.
    ["an array", ["a"]],
  ])("accepts %s", (_name, v) => {
    expect(isObject(v)).toBe(true);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "{}"],
    ["a number", 42],
    ["a boolean", true],
  ])("refuses %s", (_name, v) => {
    expect(isObject(v)).toBe(false);
  });
});

describe("isPlainObject", () => {
  it("accepts an object with fields and an empty one", () => {
    expect(isPlainObject({ kind: "clip" })).toBe(true);
    expect(isPlainObject({})).toBe(true);
  });

  it.each([
    ["an array", ["a"]],
    ["null", null],
    ["undefined", undefined],
    ["a string", "{}"],
  ])("refuses %s", (_name, v) => {
    expect(isPlainObject(v)).toBe(false);
  });
});
