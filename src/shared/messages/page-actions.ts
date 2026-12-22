/** What a page surface asks the worker to do to its own tab: the cue and the command palette. */

import { isObject } from "../is-object.ts";
import type { PanelIntent, PanelSelection } from "../panel-host.ts";
import { type AgentLane, LANE_RULES } from "../types.ts";
import { isAgentLane } from "./shared-guards.ts";

/**
 * The ambient cue asking for the panel on the tab it is mounted in.
 *
 * Carries NO payload on purpose. The cue runs in the page, so anything it sent
 * would be attacker-controllable on a hostile site; the worker instead uses the
 * sender's own tab, which the browser supplies and the page cannot forge.
 */
export interface CueOpenRequest {
  readonly kind: "cue-open";
}

/**
 * The command palette's choice, for the panel in the palette's own tab. The
 * worker takes that tab from `sender.tab.id`, never from the payload, and
 * refuses a sender with no tab — a palette can only act on the page it is
 * drawn on.
 */
export interface PaletteIntentRequest {
  readonly kind: "palette-intent";
  readonly intent: PanelIntent;
}

/**
 * Open the brief page about the page the palette is drawn on.
 *
 * No payload, deliberately: the worker takes the tab from `sender.tabId`, as for
 * the palette's other two messages, so a hostile page cannot name another tab.
 * A field a caller adds is ignored, never read.
 */
export interface AskPageRequest {
  readonly kind: "ask-page";
}

/** The palette's two clip rows. Same tab rule as `PaletteIntentRequest`. */
export interface QuickClipRequest {
  readonly kind: "quick-clip";
  readonly mode: "article" | "selection";
}

export function isCueOpenRequest(v: unknown): v is CueOpenRequest {
  return isObject(v) && v["kind"] === "cue-open";
}

/**
 * The bound on a `selection` intent's raw text. A size bound, not a term rule:
 * the panel still normalises the term and words its own refusal
 * (`MAX_TERM_LENGTH` is 128). It sits at `MAX_LOOKUP_URL_LEN`'s order of
 * magnitude, as the backstop for a palette that ever offers a refused term.
 */
export const MAX_INTENT_TEXT = 8192;

const SELECTION_INTENTS: readonly string[] = [
  "define",
  "related",
  "still-used",
] satisfies readonly PanelSelection["intent"][];
const BARE_INTENT_KINDS: ReadonlySet<string> = new Set(["deploy", "related", "candidates"]);

function isIntentText(v: unknown): v is string {
  return typeof v === "string" && v !== "" && v.length <= MAX_INTENT_TEXT;
}

/** A page or summoned lane: a term or resource lane's question is a selection,
 *  sent as one, so a bare lane intent for either is refused. */
function isIntentLane(v: unknown): v is AgentLane {
  if (!isAgentLane(v)) {
    return false;
  }
  const { input } = LANE_RULES[v];
  return input === "page" || input === "summoned";
}

/**
 * Narrows an intent arriving from a page (the palette is page-side code).
 * Every value is checked against a closed list at runtime — `kind`, `lane`,
 * the selection's `intent` — not only in the type.
 */
export function isPanelIntent(v: unknown): v is PanelIntent {
  if (!isObject(v)) {
    return false;
  }
  const kind = v["kind"];
  if (kind === "selection") {
    const intent = v["intent"];
    return (
      isIntentText(v["text"]) && typeof intent === "string" && SELECTION_INTENTS.includes(intent)
    );
  }
  if (kind === "lane") {
    return isIntentLane(v["lane"]);
  }
  return typeof kind === "string" && BARE_INTENT_KINDS.has(kind);
}

export function isAskPageRequest(v: unknown): v is AskPageRequest {
  return isObject(v) && v["kind"] === "ask-page";
}

export function isPaletteIntentRequest(v: unknown): v is PaletteIntentRequest {
  return isObject(v) && v["kind"] === "palette-intent" && isPanelIntent(v["intent"]);
}

export function isQuickClipRequest(v: unknown): v is QuickClipRequest {
  return (
    isObject(v) &&
    v["kind"] === "quick-clip" &&
    (v["mode"] === "article" || v["mode"] === "selection")
  );
}
