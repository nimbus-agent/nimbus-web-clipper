import { describe, expect, test } from "vitest";
import { transcriptLangChoices } from "../../src/options/transcript-lang-view.ts";

describe("transcriptLangChoices", () => {
  const choices = transcriptLangChoices();

  test("offers the two modes plus one choice per language", () => {
    expect(choices).toHaveLength(32);
    expect(choices[0]).toEqual({ value: "browser", label: "Same as my browser" });
    expect(choices[1]).toEqual({ value: "page", label: "The video's own default" });
  });

  test("labels a language with its English name and its autonym", () => {
    expect(choices.find((c) => c.value === "he")?.label).toBe("Hebrew — עברית");
  });

  test("labels English by the name alone", () => {
    expect(choices.find((c) => c.value === "en")?.label).toBe("English");
  });
});
