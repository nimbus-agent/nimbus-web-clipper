import { describe, expect, it } from "vitest";
import { PREREVIEW_BRIEF } from "../../scripts/screenshots/gateway-fixtures.ts";
import { parsePrereviewBrief } from "../../src/shared/prereview.ts";
import { wrongTypes } from "./helpers/wrong-types.ts";

describe("parsePrereviewBrief", () => {
  it("rebuilds a brief of the declared shape", () => {
    expect(parsePrereviewBrief(PREREVIEW_BRIEF)).toEqual(PREREVIEW_BRIEF);
  });

  it.each(wrongTypes(PREREVIEW_BRIEF))("rejects a wrong type at $path", ({ value }) => {
    expect(parsePrereviewBrief(value)).toBeNull();
  });
});
