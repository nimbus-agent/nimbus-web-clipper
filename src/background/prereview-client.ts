// src/background/prereview-client.ts
// `POST /v1/prereview` — the pre-review brief for a pull request (N8.1), and
// nothing else. A bearer-authed read over POST under its own `prereview` scope.
//
// A miss is an ANSWER, not a failure: 404/409/422/400 carrying
// `{ error: "unresolved", reason }` become `unresolved`. A 404 without that body
// is a gateway that does not serve the route (`unsupported`); an `unresolved`
// body whose reason is outside the union is `malformed`.

import { endpointUrl } from "../shared/gateway.ts";
import { isObject } from "../shared/is-object.ts";
import {
  isPrereviewMissReason,
  type PrereviewBrief,
  type PrereviewMissReason,
  parsePrereviewBrief,
} from "../shared/prereview.ts";
import { type RawScopeGap, readJson, scopedRouteFailure, withTimeout } from "./http-json.ts";

export const PREREVIEW_TIMEOUT_MS = 10_000;

export type PrereviewClientResult =
  | { ok: true; brief: PrereviewBrief }
  | { ok: false; reason: "unresolved"; miss: PrereviewMissReason }
  | { ok: false; reason: "insufficient_scope"; scopeGap?: RawScopeGap }
  | {
      ok: false;
      reason:
        | "unsupported"
        | "unauthorized"
        | "rate_limited"
        | "unreachable"
        | "timeout"
        | "server_error"
        | "malformed";
    };

const MISS_STATUSES = new Set([400, 404, 409, 422]);

/** The 200 arm: the brief, or `malformed` when it fails the guard. */
async function readBrief(res: Response, signal: AbortSignal): Promise<PrereviewClientResult> {
  const body = await readJson(res);
  if (signal.aborted) return { ok: false, reason: "timeout" };
  const brief = isObject(body) ? parsePrereviewBrief(body["brief"]) : null;
  return brief === null ? { ok: false, reason: "malformed" } : { ok: true, brief };
}

/**
 * A miss status (404/409/422/400): an `unresolved` body is an answer, an
 * `unresolved` body with an unknown reason is `malformed`, and a bare 404 is a
 * gateway without the route.
 */
async function readMiss(res: Response, signal: AbortSignal): Promise<PrereviewClientResult> {
  const body = await readJson(res);
  if (signal.aborted) return { ok: false, reason: "timeout" };
  if (isObject(body) && body["error"] === "unresolved") {
    const miss = body["reason"];
    return isPrereviewMissReason(miss)
      ? { ok: false, reason: "unresolved", miss }
      : { ok: false, reason: "malformed" };
  }
  return { ok: false, reason: res.status === 404 ? "unsupported" : "server_error" };
}

export async function postPrereview(
  origin: string,
  token: string,
  url: string,
  doFetch: typeof fetch,
): Promise<PrereviewClientResult> {
  return await withTimeout(PREREVIEW_TIMEOUT_MS, async (signal): Promise<PrereviewClientResult> => {
    let res: Response;
    try {
      res = await doFetch(endpointUrl(origin, "prereview"), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ url }),
        signal,
      });
    } catch {
      return { ok: false, reason: signal.aborted ? "timeout" : "unreachable" };
    }
    if (res.status === 200) return await readBrief(res, signal);
    if (MISS_STATUSES.has(res.status)) return await readMiss(res, signal);
    if (res.status === 429) return { ok: false, reason: "rate_limited" };
    const failure = await scopedRouteFailure(res);
    // A 403 whose body stalls would otherwise read as a gap-less refusal.
    if (signal.aborted) return { ok: false, reason: "timeout" };
    return failure;
  });
}
