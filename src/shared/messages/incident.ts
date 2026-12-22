/** The incident record section on an incident, issue or alert page. */

import {
  type IncidentMissReason,
  type IncidentView,
  isIncidentMissReason,
  parseIncidentView,
} from "../incident.ts";
import { isObject } from "../is-object.ts";
import type { ScopeGap } from "../types.ts";
import { isScopeGap } from "./shared-guards.ts";

// ── The incident record on a page that carries one (N8.2, N8.7, N8.8)

/**
 * Ask for the assembled incident record of the page the panel is on. Only the
 * URL crosses: the worker re-runs `recognise` against its own configured
 * origins and asks the gateway only for a recognition `hasIncidentRecord` admits, so a
 * content script cannot steer the request at an arbitrary URL.
 */
export interface IncidentRequest {
  readonly kind: "incident";
  readonly pageUrl: string;
}

/** The failures that carry nothing but their name. */
const INCIDENT_OUTCOMES = [
  "not_an_incident_page",
  "unpaired",
  "ambiguous",
  "unsupported",
  "unauthorized",
  "rate_limited",
  "unreachable",
  "timeout",
  "server_error",
  "malformed",
] as const;

export type IncidentOutcome = (typeof INCIDENT_OUTCOMES)[number];

export type IncidentResponse =
  | { readonly kind: "incident"; readonly ok: true; readonly record: IncidentView }
  | {
      readonly kind: "incident";
      readonly ok: false;
      readonly reason: "miss";
      readonly miss: IncidentMissReason;
    }
  | {
      readonly kind: "incident";
      readonly ok: false;
      readonly reason: "insufficient_scope";
      /** Whether the user dismissed the scope hint. The request is sent either
       *  way; this only decides whether the panel renders the refusal. */
      readonly dismissed: boolean;
      readonly scopeGap?: ScopeGap;
    }
  | { readonly kind: "incident"; readonly ok: false; readonly reason: IncidentOutcome };

/** Hide the incident-record scope hint from now on. */
export interface IncidentsHintDismissRequest {
  readonly kind: "incidents-hint-dismiss";
}

/** `ok: false` when the flag could not be saved — the hint shows again next time. */
export type IncidentsHintDismissResponse =
  | { readonly kind: "incidents-hint-dismiss"; readonly ok: true }
  | { readonly kind: "incidents-hint-dismiss"; readonly ok: false };

/** The same bound the pre-review request puts on a page URL. */
const MAX_INCIDENT_URL_LEN = 8192;

export function isIncidentRequest(v: unknown): v is IncidentRequest {
  return (
    isObject(v) &&
    v["kind"] === "incident" &&
    typeof v["pageUrl"] === "string" &&
    v["pageUrl"] !== "" &&
    v["pageUrl"].length <= MAX_INCIDENT_URL_LEN
  );
}

/**
 * Every arm narrowed against its closed list, and the record through the same
 * strictness the client applied to the wire body (`parseIncidentView`).
 */
export function isIncidentResponse(v: unknown): v is IncidentResponse {
  if (!isObject(v) || v["kind"] !== "incident") return false;
  if (v["ok"] === true) return parseIncidentView(v["record"]) !== null;
  if (v["ok"] !== false) return false;
  const reason = v["reason"];
  if (reason === "miss") return isIncidentMissReason(v["miss"]);
  if (reason === "insufficient_scope") {
    return (
      typeof v["dismissed"] === "boolean" &&
      (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
    );
  }
  return typeof reason === "string" && (INCIDENT_OUTCOMES as readonly string[]).includes(reason);
}

export function isIncidentsHintDismissRequest(v: unknown): v is IncidentsHintDismissRequest {
  return isObject(v) && v["kind"] === "incidents-hint-dismiss";
}

export function isIncidentsHintDismissResponse(v: unknown): v is IncidentsHintDismissResponse {
  return isObject(v) && v["kind"] === "incidents-hint-dismiss" && typeof v["ok"] === "boolean";
}
