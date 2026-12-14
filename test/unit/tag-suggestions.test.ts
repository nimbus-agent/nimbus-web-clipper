// test/unit/tag-suggestions.test.ts
import { describe, expect, test } from "vitest";
import { appendTag, suggestTags } from "../../src/popup/tag-suggestions.ts";

describe("suggestTags", () => {
  const history = ["runbook", "Runway", "oncall"];

  test("matches the fragment case-insensitively, in history order", () => {
    expect(suggestTags(history, "Run")).toEqual(["runbook", "Runway"]);
  });

  test("tags already in the field are not offered", () => {
    expect(suggestTags(history, "oncall, run")).toEqual(["runbook", "Runway"]);
    expect(suggestTags(history, "oncall, ")).toEqual(["runbook", "Runway"]);
  });

  test("an empty fragment offers every tag not present", () => {
    expect(suggestTags(history, "")).toEqual(history);
    expect(suggestTags(history, "  ")).toEqual(history);
  });

  test("the fragment is trimmed and only a prefix matches", () => {
    expect(suggestTags(history, "x,  RUN ")).toEqual(["runbook", "Runway"]);
    expect(suggestTags(history, "book")).toEqual([]);
  });

  test("presence is case-sensitive, as sent", () => {
    expect(suggestTags(history, "runbook, ")).toEqual(["Runway", "oncall"]);
    expect(suggestTags(history, "Runbook, ru")).toEqual(["runbook", "Runway"]);
  });

  test("caps at max, default 8", () => {
    const many = Array.from({ length: 20 }, (_, i) => `t${i}`);
    expect(suggestTags(many, "")).toHaveLength(8);
    expect(suggestTags(many, "", 3)).toEqual(["t0", "t1", "t2"]);
  });
});

describe("appendTag", () => {
  test("a matching fragment is replaced", () => {
    expect(appendTag("Run", "runbook")).toBe("runbook, ");
    expect(appendTag("oncall, , ru", "runbook")).toBe("oncall, runbook, ");
  });

  test("a non-matching fragment is kept as a tag", () => {
    expect(appendTag("oncall, x", "runbook")).toBe("oncall, x, runbook, ");
  });

  test("empty input and empty fragment", () => {
    expect(appendTag("", "a")).toBe("a, ");
    expect(appendTag("a, ", "b")).toBe("a, b, ");
  });

  test("a tag already present is not doubled", () => {
    expect(appendTag("a, b", "a")).toBe("a, b, ");
  });
});
