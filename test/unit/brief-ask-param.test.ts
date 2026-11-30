// test/unit/brief-ask-param.test.ts
import { describe, expect, it } from "vitest";
import { parseAskTab } from "../../src/brief/ask-param.ts";

describe("parseAskTab", () => {
  it("reads a canonical positive tab id", () => {
    expect(parseAskTab("?tab=7")).toBe(7);
    expect(parseAskTab("?tab=2147483647")).toBe(2147483647);
    expect(parseAskTab("?other=1&tab=12")).toBe(12);
  });

  it.each([
    "",
    "?tab=",
    "?tab=abc",
    "?tab=0",
    "?tab=-1",
    "?tab=7.5",
    "?tab=007",
    "?tab=7x",
    "?tab=%207",
    "?tab=99999999999",
    "?other=7",
  ])("ignores %j", (search) => {
    expect(parseAskTab(search)).toBeNull();
  });
});
