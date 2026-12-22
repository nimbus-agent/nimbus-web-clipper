// The reply shapes every mock route shares.

/** A JSON reply under a status other than 200. */
export function statusResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function jsonResponse(body: unknown): Response {
  return statusResponse(200, body);
}

/** Local, deliberately — see the module comment on `newBriefRuns` for why this
 *  does not import `isObject` from `src/`. */
export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}
