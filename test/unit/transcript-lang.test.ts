import { describe, expect, test } from "vitest";
import {
  isTranscriptLangPref,
  primarySubtag,
  readTranscriptLangPref,
  wantedLanguages,
} from "../../src/shared/transcript-lang.ts";

describe("transcript-lang", () => {
  test("isTranscriptLangPref accepts the closed set only", () => {
    for (const ok of ["browser", "page", "he"]) {
      expect(isTranscriptLangPref(ok)).toBe(true);
    }
    for (const bad of ["xx", "he-IL", "", 1, null]) {
      expect(isTranscriptLangPref(bad)).toBe(false);
    }
  });
  test("readTranscriptLangPref falls back to browser", () => {
    expect(readTranscriptLangPref("xx")).toBe("browser");
    expect(readTranscriptLangPref("fr")).toBe("fr");
  });
  test("primarySubtag trims, lowercases and applies aliases", () => {
    expect(primarySubtag(" nb-NO ")).toBe("no");
    expect(primarySubtag("iw")).toBe("he");
    expect(primarySubtag("zh-TW")).toBe("zh");
    expect(primarySubtag("")).toBe("");
  });
  test("wantedLanguages", () => {
    expect(wantedLanguages("browser", ["he-IL", "he", "en-US", "en"])).toEqual(["he", "en"]);
    expect(wantedLanguages("page", ["en"])).toEqual([]);
    expect(wantedLanguages("fr", ["en"])).toEqual(["fr"]);
    expect(wantedLanguages(42, ["de"])).toEqual(["de"]);
    expect(wantedLanguages("browser", ["", "nn"])).toEqual(["no"]);
  });
});
