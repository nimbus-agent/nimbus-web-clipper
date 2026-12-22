/**
 * Matching YouTube transcript-menu labels to language codes. Pure: no DOM, no
 * chrome.* — it is bundled into the injected capture.js.
 *
 * A menu entry reads like "English (auto-generated)" or "中文（中国）"; the
 * owner's wanted language is a code like "he". The label is in the page's UI
 * language, so a code's names are taken in that language, in English and as
 * the code itself.
 */

export interface MenuLabel {
  readonly name: string;
  readonly auto: boolean;
}

const AUTO_TEXT = /auto|自動|自动/iu;
const FORMAT_CHARS = /\p{Cf}/gu;

/** The opening bracket each closing one pairs with, ASCII and fullwidth. */
const OPENING_OF: Readonly<Record<string, string>> = { ")": "(", "）": "（" };

/**
 * The parenthetical a label ends with, and where it starts once the whitespace
 * before it is counted in; `null` when the label does not end with one. A pair
 * holding another bracket of its own kind is not one.
 */
function trailingParen(label: string): { index: number; text: string } | null {
  const end = label.trimEnd();
  const closing = end.at(-1) ?? "";
  const opening = OPENING_OF[closing];
  if (opening === undefined) return null;
  const open = end.lastIndexOf(opening);
  if (open < 0 || end.slice(open + 1, -1).includes(closing)) return null;
  return { index: end.slice(0, open).trimEnd().length, text: end.slice(open) };
}

export function normaliseLabel(raw: string): MenuLabel {
  let rest = raw.replace(FORMAT_CHARS, "");
  let auto = false;
  for (let m = trailingParen(rest); m !== null; m = trailingParen(rest)) {
    if (AUTO_TEXT.test(m.text)) auto = true;
    rest = rest.slice(0, m.index);
  }
  return { name: rest.trim().toLowerCase(), auto };
}

function displayName(code: string, locale: string): string | undefined {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code);
  } catch {
    return undefined;
  }
}

function namesOf(code: string, uiLang: string): string[] {
  return [displayName(code, uiLang), displayName(code, "en"), code].flatMap((n) =>
    n === undefined ? [] : [n.toLowerCase()],
  );
}

export function languageNames(code: string, uiLang: string): string[] {
  const codes = code === "no" ? ["no", "nb", "nn"] : [code];
  return [...new Set(codes.flatMap((c) => namesOf(c, uiLang)))];
}

export function labelMatches(label: MenuLabel, names: readonly string[]): boolean {
  return names.some(
    (n) => label.name === n || label.name.startsWith(`${n} `) || label.name.startsWith(`${n}-`),
  );
}

export function pickBestEntry(
  labels: readonly string[],
  wanted: readonly string[],
  uiLang: string,
): { index: number; lang: string } | null {
  const parsed = labels.map(normaliseLabel);
  for (const lang of wanted) {
    const names = languageNames(lang, uiLang);
    const hits = parsed.flatMap((label, index) =>
      labelMatches(label, names) ? [{ index, auto: label.auto }] : [],
    );
    const best = hits.find((h) => !h.auto) ?? hits[0];
    if (best !== undefined) return { index: best.index, lang };
  }
  return null;
}
