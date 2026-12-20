/**
 * The transcript language setting: which language a page clip's video
 * transcript is saved in. Pure and shared — the worker reads it, the options
 * page writes it, the page-side readers consume the wanted list.
 */

export const TRANSCRIPT_LANG_KEY = "transcript-lang";

export const TRANSCRIPT_LANG_CODES = [
  "ar",
  "bn",
  "cs",
  "da",
  "de",
  "el",
  "en",
  "es",
  "fa",
  "fi",
  "fr",
  "he",
  "hi",
  "hu",
  "id",
  "it",
  "ja",
  "ko",
  "nl",
  "no",
  "pl",
  "pt",
  "ro",
  "ru",
  "sv",
  "th",
  "tr",
  "uk",
  "vi",
  "zh",
] as const;

export type TranscriptLangCode = (typeof TRANSCRIPT_LANG_CODES)[number];

/** "browser" (default): the browser's languages. "page": whatever the page shows. */
export type TranscriptLangPref = "browser" | "page" | TranscriptLangCode;

const SUBTAG_ALIASES: Readonly<Record<string, string>> = {
  nb: "no",
  nn: "no",
  iw: "he",
  in: "id",
  ji: "yi",
};

const CODE_SET: ReadonlySet<string> = new Set(TRANSCRIPT_LANG_CODES);

export function isTranscriptLangPref(v: unknown): v is TranscriptLangPref {
  return typeof v === "string" && (v === "browser" || v === "page" || CODE_SET.has(v));
}

export function readTranscriptLangPref(v: unknown): TranscriptLangPref {
  return isTranscriptLangPref(v) ? v : "browser";
}

export function primarySubtag(tag: string): string {
  const primary = (tag.trim().split("-")[0] ?? "").toLowerCase();
  return SUBTAG_ALIASES[primary] ?? primary;
}

/** The language codes to look for, most wanted first. `[]` means "as the page shows". */
export function wantedLanguages(pref: unknown, browserLangs: readonly string[]): string[] {
  const read = readTranscriptLangPref(pref);
  if (read === "page") {
    return [];
  }
  if (read !== "browser") {
    return [read];
  }
  const out: string[] = [];
  for (const tag of browserLangs) {
    const code = primarySubtag(tag);
    if (code !== "" && !out.includes(code)) {
      out.push(code);
    }
  }
  return out;
}
