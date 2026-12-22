/** The pre-review section on a pull-request page. */

import { isObject } from "../is-object.ts";
import {
  isPrereviewMissReason,
  type PrereviewBrief,
  type PrereviewMissReason,
  parsePrereviewBrief,
} from "../prereview.ts";
import type { ScopeGap } from "../types.ts";
import { isScopeGap } from "./shared-guards.ts";

// ── Pre-review on a pull-request page (N8.1) ──────────────────────────────

/**
 * Ask for the pre-review brief of the page the panel is on. Only the URL
 * crosses: the worker re-runs `recognise` against its own configured origins
 * and asks the gateway only for a `pr` recognition, so a content script cannot
 * steer the request at an arbitrary URL.
 */
export interface PrereviewRequest {
  readonly kind: "prereview";
  readonly pageUrl: string;
}

/** The failures that carry nothing but their name. */
const PREREVIEW_OUTCOMES = [
  "not_a_pr_page",
  "unpaired",
  "unsupported",
  "unauthorized",
  "rate_limited",
  "unreachable",
  "timeout",
  "server_error",
  "malformed",
] as const;

export type PrereviewOutcome = (typeof PREREVIEW_OUTCOMES)[number];

export type PrereviewResponse =
  | { readonly kind: "prereview"; readonly ok: true; readonly brief: PrereviewBrief }
  | {
      readonly kind: "prereview";
      readonly ok: false;
      readonly reason: "unresolved";
      readonly miss: PrereviewMissReason;
    }
  | {
      readonly kind: "prereview";
      readonly ok: false;
      readonly reason: "insufficient_scope";
      /** Whether the user dismissed the scope hint. The request is sent either
       *  way; this only decides whether the panel renders the refusal. */
      readonly dismissed: boolean;
      readonly scopeGap?: ScopeGap;
    }
  | { readonly kind: "prereview"; readonly ok: false; readonly reason: PrereviewOutcome };

/** Hide the pre-review scope hint from now on. */
export interface PrereviewDismissRequest {
  readonly kind: "prereview-dismiss";
}

/** `ok: false` when the flag could not be saved — the hint shows again next time. */
export type PrereviewDismissResponse =
  | { readonly kind: "prereview-dismiss"; readonly ok: true }
  | { readonly kind: "prereview-dismiss"; readonly ok: false };

/** The same bound the clip lookup puts on a page URL. */
const MAX_PREREVIEW_URL_LEN = 8192;

export function isPrereviewRequest(v: unknown): v is PrereviewRequest {
  return (
    isObject(v) &&
    v["kind"] === "prereview" &&
    typeof v["pageUrl"] === "string" &&
    v["pageUrl"] !== "" &&
    v["pageUrl"].length <= MAX_PREREVIEW_URL_LEN
  );
}

/**
 * Every arm narrowed against its closed list, and the brief through the same
 * parser the client applied to the wire body — a guard that accepted `string`
 * for `reason` or `miss` would type-narrow far more than it checks.
 */
export function isPrereviewResponse(v: unknown): v is PrereviewResponse {
  if (!isObject(v) || v["kind"] !== "prereview") return false;
  if (v["ok"] === true) return parsePrereviewBrief(v["brief"]) !== null;
  if (v["ok"] !== false) return false;
  const reason = v["reason"];
  if (reason === "unresolved") return isPrereviewMissReason(v["miss"]);
  if (reason === "insufficient_scope") {
    return (
      typeof v["dismissed"] === "boolean" &&
      (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
    );
  }
  return typeof reason === "string" && (PREREVIEW_OUTCOMES as readonly string[]).includes(reason);
}

export function isPrereviewDismissRequest(v: unknown): v is PrereviewDismissRequest {
  return isObject(v) && v["kind"] === "prereview-dismiss";
}

export function isPrereviewDismissResponse(v: unknown): v is PrereviewDismissResponse {
  return isObject(v) && v["kind"] === "prereview-dismiss" && typeof v["ok"] === "boolean";
}
