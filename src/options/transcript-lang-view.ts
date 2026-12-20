// The choices of the Options "Transcript language" select. Pure: the labels
// come from the platform's own language names, so no table of names to keep.
import {
  TRANSCRIPT_LANG_CODES,
  type TranscriptLangCode,
  type TranscriptLangPref,
} from "../shared/transcript-lang.ts";

export interface TranscriptLangChoice {
  readonly value: TranscriptLangPref;
  readonly label: string;
}

/** The name of `code` in `locale`; the code itself when the platform has none. */
function languageName(locale: string, code: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function codeLabel(code: TranscriptLangCode): string {
  const english = languageName("en", code);
  const autonym = languageName(code, code);
  return english === autonym ? english : `${english} — ${autonym}`;
}

export function transcriptLangChoices(): TranscriptLangChoice[] {
  return [
    { value: "browser", label: "Same as my browser" },
    { value: "page", label: "The video's own default" },
    ...TRANSCRIPT_LANG_CODES.map((code) => ({ value: code, label: codeLabel(code) })),
  ];
}
