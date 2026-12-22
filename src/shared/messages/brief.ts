/** Research briefs, the passages collected for them, and the popup's tag history. */

import { isObject } from "../is-object.ts";
import { safeHttpUrl } from "../safe-url.ts";

/** Ask the worker which open tabs may be offered as brief sources. */
export interface BriefTabsRequest {
  readonly kind: "brief-tabs";
}

/**
 * One source the composer picked. ONE ordered list rather than `tabIds` plus
 * `passageUrls`: the order the composer displayed is then the order the gateway
 * is told, with no merge rule in the handler to get wrong.
 */
export type BriefPick =
  /**
   * `url`, when present, is the address the tab must STILL be on when the worker
   * reads it — the panel names the page it is pinned to, and a tab that has moved
   * on is dropped rather than read. Absent for the brief page's picks.
   */
  | { readonly kind: "tab"; readonly id: number; readonly url?: string }
  | { readonly kind: "passages"; readonly url: string };

/**
 * Start a brief.
 *
 * `picks` arrives from an extension page, which is same-origin and not a
 * content script — but it is still a message payload, and the worker will
 * `executeScript` into every tab id in it. So it is narrowed like every other
 * cross-boundary value: a tab id must be an integer, a passage url must pass
 * `safeHttpUrl`, and the list is at least one and never more than the
 * gateway's source cap. A forged id cannot widen what the worker may inject into
 * (host permission still gates that), but an unbounded list would let one
 * message fan out into arbitrarily many injections.
 */
export interface BriefStartRequest {
  readonly kind: "brief-start";
  readonly question: string;
  readonly picks: readonly BriefPick[];
  /**
   * Ask the gateway to ALSO search its index. Required, not optional: it arrives
   * from a page script like every other field here, and an absent boolean would
   * default silently — the one thing a control over egress must never do.
   */
  readonly useIndex: boolean;
}

/**
 * Ask about the page the panel is on (Phase 1.1, panel half).
 *
 * There is no tab id here on purpose: the worker takes the tab from
 * `sender.tabId`, never from the payload, so a content script can only ever
 * ask about its own tab. `pageUrl` is the panel's pinned URL; the worker refuses
 * when the tab has moved on from it. `useIndex` is required for the same reason
 * `BriefStartRequest`'s is — an absent egress control must never default.
 */
export interface BriefPanelStartRequest {
  readonly kind: "brief-panel-start";
  readonly question: string;
  readonly useIndex: boolean;
  readonly pageUrl: string;
}

/** The newest panel run for `pageUrl`, so a reopened panel picks its answer back up. */
export interface BriefPanelLatestRequest {
  readonly kind: "brief-panel-latest";
  readonly pageUrl: string;
}

/** Read a brief's current state. Read-only — never invokes. */
export interface BriefStateRequest {
  readonly kind: "brief-state";
  readonly id?: string;
}

export interface BriefSaveRequest {
  readonly kind: "brief-save";
  readonly id: string;
}

export interface BriefLogRequest {
  readonly kind: "brief-log";
}

export interface BriefLogClearRequest {
  readonly kind: "brief-log-clear";
}

/**
 * Drop collected passages: one passage when `at` names its capture instant,
 * otherwise every passage held for that page.
 *
 * One message for both because they are one gesture with two scopes, and the
 * store applies them through the same serialized read-modify-write. `url` is
 * narrowed by `safeHttpUrl` for the same reason a passage pick is — the same
 * string reaches the same collection.
 */
export interface PassageDropRequest {
  readonly kind: "passage-drop";
  readonly url: string;
  readonly at?: number;
}

/** Empty the whole collection. Carries nothing: there is nothing to name. */
export interface PassageClearRequest {
  readonly kind: "passage-clear";
}

/**
 * Forget the popup's tag history. Carries nothing; the worker refuses it unless
 * the sender is one of the extension's own pages, and answers `{ ok }`.
 */
export interface TagHistoryClearRequest {
  readonly kind: "tag-history-clear";
}

/** `ok: false` when the sender was refused or the history could not be removed. */
export interface TagHistoryClearResponse {
  readonly kind: "tag-history-clear";
  readonly ok: boolean;
}

/**
 * The two caps this guard enforces, duplicated from `shared/brief.ts` rather
 * than imported.
 *
 * Deliberate: this module is the narrowing boundary every entry point imports,
 * and pulling in the brief module here would drag `types.ts` into it. A test
 * asserts the two agree (`messages/brief.test.ts`), so the duplication is checked
 * rather than trusted.
 */
const MAX_BRIEF_SOURCES = 20;
const MAX_BRIEF_QUESTION_CHARS = 4000;

function isBriefPick(v: unknown): v is BriefPick {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "tab") {
    const id = v["id"];
    const url = v["url"];
    // The url is checked only when present: the brief page's picks carry none.
    const urlOk = url === undefined || (typeof url === "string" && safeHttpUrl(url) !== null);
    return typeof id === "number" && Number.isInteger(id) && id >= 0 && urlOk;
  }
  if (v["kind"] === "passages") {
    // safeHttpUrl, not `typeof === "string"`: the shipped scheme validation
    // rather than a second, weaker rule beside it.
    return typeof v["url"] === "string" && safeHttpUrl(v["url"]) !== null;
  }
  return false;
}

export function isBriefStartRequest(v: unknown): v is BriefStartRequest {
  if (!isObject(v) || v["kind"] !== "brief-start") {
    return false;
  }
  const question = v["question"];
  if (typeof question !== "string" || question.trim() === "") {
    return false;
  }
  if (question.length > MAX_BRIEF_QUESTION_CHARS) {
    return false;
  }
  const picks = v["picks"];
  if (!Array.isArray(picks) || picks.length === 0 || picks.length > MAX_BRIEF_SOURCES) {
    return false;
  }
  if (typeof v["useIndex"] !== "boolean") {
    return false;
  }
  return picks.every(isBriefPick);
}

function isBriefQuestion(question: unknown): question is string {
  return (
    typeof question === "string" &&
    question.trim() !== "" &&
    question.length <= MAX_BRIEF_QUESTION_CHARS
  );
}

function isSafePageUrl(url: unknown): url is string {
  return typeof url === "string" && safeHttpUrl(url) !== null;
}

export function isBriefPanelStartRequest(v: unknown): v is BriefPanelStartRequest {
  return (
    isObject(v) &&
    v["kind"] === "brief-panel-start" &&
    isBriefQuestion(v["question"]) &&
    typeof v["useIndex"] === "boolean" &&
    isSafePageUrl(v["pageUrl"])
  );
}

export function isBriefPanelLatestRequest(v: unknown): v is BriefPanelLatestRequest {
  return isObject(v) && v["kind"] === "brief-panel-latest" && isSafePageUrl(v["pageUrl"]);
}

/**
 * `at` is the passage's capture instant, and it is OPTIONAL: absent means "the
 * whole page". So it is checked as an integer only when present — accepting a
 * fractional or non-numeric `at` would silently match no passage and read to the
 * user as a remove that did nothing.
 */
export function isPassageDropRequest(v: unknown): v is PassageDropRequest {
  if (!isObject(v) || v["kind"] !== "passage-drop") {
    return false;
  }
  if (typeof v["url"] !== "string" || safeHttpUrl(v["url"]) === null) {
    return false;
  }
  const at = v["at"];
  return at === undefined || (typeof at === "number" && Number.isInteger(at));
}

export function isPassageClearRequest(v: unknown): v is PassageClearRequest {
  return isObject(v) && v["kind"] === "passage-clear";
}

export function isTagHistoryClearRequest(v: unknown): v is TagHistoryClearRequest {
  return isObject(v) && v["kind"] === "tag-history-clear";
}

export function isTagHistoryClearResponse(v: unknown): v is TagHistoryClearResponse {
  return isObject(v) && v["kind"] === "tag-history-clear" && typeof v["ok"] === "boolean";
}
