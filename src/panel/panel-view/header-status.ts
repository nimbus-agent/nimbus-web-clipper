/** The one sentence a header says about a state, where that sentence is the whole story. */

import type { HeaderState } from "./state.ts";

const NOT_INDEXED_LINE = "Not indexed.";
const TRUNCATED_AMBIGUOUS_LINE = "Too many matches to choose from — open the item in Nimbus.";
const NEEDS_SCOPE_LEAD = "This pairing can't resolve pages yet.";

/**
 * The one sentence a header says about a page's state, for the arms where that
 * sentence is the whole story: `error`, `needs-scope`, `not-indexed`, a `file`
 * miss banner and a truncated `ambiguous`. `null` for every other arm — their
 * lines describe a subject (an item, a dashboard) a caller that already names it
 * has no need to restate. {@link renderHeader} draws these same arms from this
 * function, so the copy has one source.
 */
export function headerStatusLine(h: HeaderState): string | null {
  switch (h.kind) {
    case "error":
      return h.message;
    case "needs-scope":
      return NEEDS_SCOPE_LEAD;
    case "not-indexed":
      return NOT_INDEXED_LINE;
    case "file":
      return h.banner ?? null;
    case "ambiguous":
      return h.truncated ? TRUNCATED_AMBIGUOUS_LINE : null;
    // Every other arm, named rather than defaulted: the return type has no
    // `undefined`, so a new `HeaderState` arm left out here fails typecheck
    // instead of silently getting no line (and no palette status row).
    case "loading":
    case "unrecognised":
    case "captured":
    case "service":
    case "resolved":
    case "chosen":
    case "fetching":
    case "fetch-blocked":
    case "fetch-retry":
      return null;
  }
}
