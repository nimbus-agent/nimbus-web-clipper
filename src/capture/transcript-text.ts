// src/capture/transcript-text.ts
import { cleanText } from "../shared/body-cap.ts";
import { capFullPageText } from "./full-page.ts";

/** A paragraph this long ends at the next sentence end. */
const SOFT_BREAK = 600;
/** A paragraph this long ends whatever the last piece was. */
const HARD_BREAK = 1200;

/**
 * One caption cue or transcript segment as plain text. WebVTT's inline timestamp
 * tags (`<00:01.000>`) are not HTML and would survive a parse as text, so they go
 * first; the HTML parser then reads everything else — voice, class, ruby, lang and
 * formatting tags, entities — in a detached document (nothing is inserted into the
 * page, and a detached document runs no script), and only its text is kept.
 * Whitespace collapsed, trimmed.
 */
export function cleanCueText(raw: string): string {
  const noTimestamps = raw.replace(/<\d[\d:.]*>/g, "");
  const text = new DOMParser().parseFromString(noTimestamps, "text/html").body.textContent ?? "";
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Pieces joined into paragraphs: single spaces within, `\\n\\n` between. A paragraph
 * breaks after a piece ending in `.`, `?` or `!` once it is at least 600 characters,
 * and after any piece once it is at least 1,200 (unpunctuated auto-captions).
 * Cleaned and capped like a full-page capture.
 */
export function joinTranscript(pieces: readonly string[]): string {
  const paragraphs: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (piece === "") {
      continue;
    }
    current = current === "" ? piece : `${current} ${piece}`;
    if (current.length >= HARD_BREAK || (current.length >= SOFT_BREAK && /[.?!]$/.test(piece))) {
      paragraphs.push(current);
      current = "";
    }
  }
  if (current !== "") {
    paragraphs.push(current);
  }
  return capFullPageText(cleanText(paragraphs.join("\n\n")));
}
