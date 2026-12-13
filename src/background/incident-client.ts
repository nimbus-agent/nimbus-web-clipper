// src/background/incident-client.ts
// `GET /v1/incidents?url=<resolveUrl>` — the assembled incident record for a
// trigger page (N8.2), and nothing else. A bearer-authed read under its own
// `incidents` scope.
//
// A miss is an ANSWER, not a failure: a 404 carrying `{ error: "not_found",
// reason }` becomes `miss`. A 404 that is `data_disabled` or has no
// recognisable body is a gateway that does not serve the route
// (`unsupported`); a `not_found` body whose reason is outside the union is
// `malformed`. A 403 requiring `data` is a gateway older than the `incidents`
// scope: `unsupported`, never a prompt to grant `data`.

import { endpointUrl } from "../shared/gateway.ts";
import {
  type IncidentMissReason,
  type IncidentView,
  isIncidentMissReason,
  parseIncidentResponseBody,
} from "../shared/incident.ts";
import { isObject } from "../shared/is-object.ts";
import { type RawScopeGap, readJson, scopedRouteFailure, withTimeout } from "./http-json.ts";

export const INCIDENT_TIMEOUT_MS = 10_000;

export type IncidentClientResult =
  | { ok: true; record: IncidentView }
  | { ok: false; reason: "miss"; miss: IncidentMissReason }
  | { ok: false; reason: "insufficient_scope"; scopeGap?: RawScopeGap }
  | {
      ok: false;
      reason:
        | "ambiguous"
        | "unsupported"
        | "unauthorized"
        | "rate_limited"
        | "unreachable"
        | "timeout"
        | "server_error"
        | "malformed";
    };

const TIMEOUT: IncidentClientResult = { ok: false, reason: "timeout" };

/** The 200 arm: the record, or `malformed` when it fails the guard. */
async function readRecord(res: Response, signal: AbortSignal): Promise<IncidentClientResult> {
  const body = await readJson(res);
  if (signal.aborted) return TIMEOUT;
  const record = parseIncidentResponseBody(body);
  return record === null ? { ok: false, reason: "malformed" } : { ok: true, record };
}

/** 404: a `not_found` body is an answer; anything else is a gateway without the route. */
async function readNotFound(res: Response, signal: AbortSignal): Promise<IncidentClientResult> {
  const body = await readJson(res);
  if (signal.aborted) return TIMEOUT;
  if (isObject(body) && body["error"] === "not_found") {
    const miss = body["reason"];
    return isIncidentMissReason(miss)
      ? { ok: false, reason: "miss", miss }
      : { ok: false, reason: "malformed" };
  }
  return { ok: false, reason: "unsupported" };
}

/** 409: `ambiguous` only when the body says so. */
async function readConflict(res: Response, signal: AbortSignal): Promise<IncidentClientResult> {
  const body = await readJson(res);
  if (signal.aborted) return TIMEOUT;
  const ambiguous = isObject(body) && body["error"] === "ambiguous";
  return { ok: false, reason: ambiguous ? "ambiguous" : "server_error" };
}

/** The scoped-route ladder, with a `data`-requiring 403 folded into `unsupported`. */
async function readRefusal(res: Response, signal: AbortSignal): Promise<IncidentClientResult> {
  const failure = await scopedRouteFailure(res);
  // A 403 whose body stalls would otherwise read as a gap-less refusal.
  if (signal.aborted) return TIMEOUT;
  if (failure.reason === "insufficient_scope" && failure.scopeGap?.required === "data") {
    return { ok: false, reason: "unsupported" };
  }
  return failure;
}

async function classify(res: Response, signal: AbortSignal): Promise<IncidentClientResult> {
  if (res.status === 200) return await readRecord(res, signal);
  if (res.status === 404) return await readNotFound(res, signal);
  if (res.status === 409) return await readConflict(res, signal);
  if (res.status === 400 || res.status === 405 || res.status === 500) {
    return { ok: false, reason: "server_error" };
  }
  if (res.status === 429) return { ok: false, reason: "rate_limited" };
  return await readRefusal(res, signal);
}

export async function getIncidentRecord(
  origin: string,
  token: string,
  url: string,
  doFetch: typeof fetch,
): Promise<IncidentClientResult> {
  return await withTimeout(INCIDENT_TIMEOUT_MS, async (signal): Promise<IncidentClientResult> => {
    let res: Response;
    try {
      res = await doFetch(`${endpointUrl(origin, "incidents")}?url=${encodeURIComponent(url)}`, {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
        signal,
      });
    } catch {
      return { ok: false, reason: signal.aborted ? "timeout" : "unreachable" };
    }
    return await classify(res, signal);
  });
}
