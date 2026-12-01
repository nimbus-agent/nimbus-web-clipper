import { describe, expect, it } from "vitest";
import {
  isNormalisedResourceRef,
  MAX_RESOURCE_REF_LEN,
  MIN_RESOURCE_REF_LEN,
  normaliseResourceRef,
  RESOURCE_REFUSALS,
} from "../../src/shared/resource-ref.ts";

describe("normaliseResourceRef", () => {
  it("trims the selection, as the gateway does", () => {
    expect(normaliseResourceRef("  i-0abc123  ")).toEqual({ ok: true, ref: "i-0abc123" });
  });

  it.each([
    "arn:aws:s3:::legacy-reports/2024",
    "i-0abc123def456",
    "projects/acme/instances/db_1",
    "abcd",
  ])("accepts %s", (ref) => {
    expect(normaliseResourceRef(ref)).toEqual({ ok: true, ref });
  });

  it("holds the gateway's minimum of 4 characters", () => {
    expect(MIN_RESOURCE_REF_LEN).toBe(4);
    expect(normaliseResourceRef("abc")).toEqual({ ok: false, reason: "too_short" });
  });

  it("bounds the ref at 512 characters, refusing rather than truncating", () => {
    expect(MAX_RESOURCE_REF_LEN).toBe(512);
    expect(normaliseResourceRef("a".repeat(512)).ok).toBe(true);
    expect(normaliseResourceRef("a".repeat(513))).toEqual({ ok: false, reason: "too_long" });
  });

  it.each(["my bucket", "bucket*", "a\tb-c-d", "naïve-id", "x%y_z"])(
    "refuses %j: only letters, digits and _ : . - /",
    (raw) => {
      expect(normaliseResourceRef(raw)).toEqual({ ok: false, reason: "bad_chars" });
    },
  );

  it.each(["", "   ", "\n"])("refuses an empty selection %j", (raw) => {
    expect(normaliseResourceRef(raw)).toEqual({ ok: false, reason: "empty" });
  });

  it("is idempotent", () => {
    for (const raw of [" arn:aws:s3:::x/y ", "i-0abc123", "a".repeat(512)]) {
      const once = normaliseResourceRef(raw);
      expect(once.ok).toBe(true);
      if (once.ok) {
        expect(normaliseResourceRef(once.ref)).toEqual(once);
      }
    }
  });
});

describe("isNormalisedResourceRef", () => {
  it("accepts only a ref already in its normal form", () => {
    expect(isNormalisedResourceRef("abcd")).toBe(true);
    expect(isNormalisedResourceRef(" abcd")).toBe(false);
    expect(isNormalisedResourceRef("abc")).toBe(false);
    expect(isNormalisedResourceRef(42)).toBe(false);
  });
});

describe("RESOURCE_REFUSALS", () => {
  it("says what is wrong, in the spec's words", () => {
    expect(RESOURCE_REFUSALS.empty).toBe("Select a resource id — at least 4 characters.");
    expect(RESOURCE_REFUSALS.too_short).toBe(RESOURCE_REFUSALS.empty);
    expect(RESOURCE_REFUSALS.bad_chars).toBe(
      "That isn't a resource id — letters, digits and _ : . - / only.",
    );
    expect(RESOURCE_REFUSALS.too_long).toBe(
      "That's longer than any resource id — select just the id.",
    );
  });
});
