import { describe, expect, it } from "vitest";
import {
  labelMatches,
  languageNames,
  normaliseLabel,
  pickBestEntry,
} from "../../src/capture/youtube-language";

describe("normaliseLabel", () => {
  it("strips an auto-generated marker and flags it", () => {
    expect(normaliseLabel("English (auto-generated)")).toEqual({ name: "english", auto: true });
  });
  it("strips format characters", () => {
    expect(normaliseLabel("\u200FHebrew\u200F").name).toBe("hebrew");
  });
  it("strips fullwidth parentheticals; the marker reads traditional and simplified Chinese", () => {
    const l = normaliseLabel("中文（中国）（自动生成）");
    expect(l.name).toBe("中文");
    expect(l.auto).toBe(true);
    expect(normaliseLabel("中文（自動生成）").auto).toBe(true);
    expect(normaliseLabel("中文（中国）").auto).toBe(false);
  });
  it("does not flag a region as auto", () => {
    expect(normaliseLabel("English (United Kingdom)").auto).toBe(false);
  });
  it("strips repeated parentheticals", () => {
    expect(normaliseLabel("English (United States) (auto-generated)")).toEqual({
      name: "english",
      auto: true,
    });
  });
});

describe("languageNames", () => {
  it("survives an invalid UI language", () => {
    const names = languageNames("he", "not a tag!!");
    expect(names).toContain("hebrew");
    expect(names).toContain("he");
  });
  it("names the code in its own UI language", () => {
    expect(languageNames("he", "he")).toContain("עברית");
  });
  it("widens no to nb and nn", () => {
    const names = languageNames("no", "en");
    expect(names).toContain("norwegian bokmål");
    expect(names).toContain("norwegian");
    expect(names).toContain("norwegian nynorsk");
  });
});

describe("labelMatches", () => {
  it("matches equality and a name followed by a space or hyphen", () => {
    const names = ["english"];
    expect(labelMatches({ name: "english", auto: false }, names)).toBe(true);
    expect(labelMatches(normaliseLabel("English - CC"), names)).toBe(true);
    expect(labelMatches({ name: "english-us", auto: false }, names)).toBe(true);
    expect(labelMatches({ name: "englishman", auto: false }, names)).toBe(false);
  });
});

describe("pickBestEntry", () => {
  it("follows the wanted order", () => {
    expect(
      pickBestEntry(["English (auto-generated)", "English", "Hebrew"], ["he", "en"], "en"),
    ).toEqual({
      index: 2,
      lang: "he",
    });
  });
  it("prefers a non-auto entry", () => {
    expect(pickBestEntry(["English (auto-generated)", "English"], ["en"], "en")).toEqual({
      index: 1,
      lang: "en",
    });
  });
  it("takes the first match when all are auto", () => {
    expect(pickBestEntry(["English (auto-generated)"], ["en"], "en")).toEqual({
      index: 0,
      lang: "en",
    });
  });
  it("returns null when nothing matches", () => {
    expect(pickBestEntry(["Deutsch"], ["he"], "en")).toBeNull();
  });
  it("matches a label in the UI language", () => {
    expect(pickBestEntry(["Hébreu"], ["he"], "fr")).toEqual({ index: 0, lang: "he" });
  });
});
