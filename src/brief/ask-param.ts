// src/brief/ask-param.ts
// The brief page's `?tab=` — which page the palette's "Ask about this page" was
// chosen on. Pure, so the integer rule is testable without a page.
//
// Only a canonical positive integer is accepted: no sign, no leading zero, no
// fraction, no whitespace, at most ten digits. Anything else is "no tab", never an
// error the user sees — the value only ever preselects a tab the extension can
// already read, so the cost of refusing an odd one is a box the user ticks.

const CANONICAL_TAB_ID = /^[1-9]\d{0,9}$/;

export function parseAskTab(search: string): number | null {
  const raw = new URLSearchParams(search).get("tab");
  if (raw === null || !CANONICAL_TAB_ID.test(raw)) {
    return null;
  }
  const id = Number(raw);
  return id <= Number.MAX_SAFE_INTEGER ? id : null;
}
