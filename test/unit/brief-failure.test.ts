import { describe, expect, it } from "vitest";
import { briefFailureText, sourceReasonText } from "../../src/brief/brief-failure.ts";

const BOTH = ["panel", "page"] as const;

describe("briefFailureText", () => {
  it.each<[string, readonly string[]]>([
    ["not_paired", ["pair this browser", "Options"]],
    ["unauthorized", ["re-pair"]],
    ["insufficient_scope", ["nimbus clip scopes", "briefs"]],
    ["busy", ["three briefs"]],
    ["rate_limited", ["try again"]],
    ["disabled", ["turned off"]],
    ["unreachable", ["reach your gateway"]],
    ["url-changed", ["moved on"]],
    ["no_sources_captured", ["couldn't be read"]],
    ["expired", ["no longer available"]],
    ["server_error", ["try again"]],
  ])("%s reads in the user's words on both surfaces", (reason, phrases) => {
    for (const where of BOTH) {
      const text = briefFailureText(reason, where);
      for (const phrase of phrases) {
        expect(text.toLowerCase()).toContain(phrase.toLowerCase());
      }
    }
  });

  it("no_sources on the panel says how to let Nimbus read the tab", () => {
    const text = briefFailureText("no_sources", "panel");
    expect(text).toContain("can't read this tab");
    expect(text).toContain("Options");
    expect(text).toContain("toolbar");
  });

  it("no_sources on the page asks for the pages to be picked again", () => {
    expect(briefFailureText("no_sources", "page")).toContain("None of the picked pages");
  });

  it("an unknown reason is shown as text, never dropped", () => {
    for (const where of BOTH) {
      expect(briefFailureText("weird_x", where)).toContain("weird_x");
    }
  });
});

describe("sourceReasonText", () => {
  it.each<[string, string]>([
    ["empty", "no readable text"],
    ["url-changed", "moved on"],
    ["injection-failed", "couldn't run"],
    ["restricted", "doesn't allow"],
    ["refused", "refused"],
    ["rate_limited", "busy"],
    ["unreachable", "reach your gateway"],
    ["run_capacity", "too much text"],
  ])("%s", (reason, phrase) => {
    expect(sourceReasonText(reason).toLowerCase()).toContain(phrase.toLowerCase());
  });

  it("an unknown reason is shown as text", () => {
    expect(sourceReasonText("odd_reason")).toContain("odd_reason");
  });
});
