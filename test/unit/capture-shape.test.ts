// test/unit/capture-shape.test.ts
import { describe, expect, test } from "vitest";
import { isCaptureShape } from "../../src/shared/types.ts";

describe("isCaptureShape", () => {
  test.each(["readable", "full"])("accepts %j", (v) => {
    expect(isCaptureShape(v)).toBe(true);
  });
  test.each(["bogus", undefined, 1, null, ""])("rejects %j", (v) => {
    expect(isCaptureShape(v)).toBe(false);
  });
});
