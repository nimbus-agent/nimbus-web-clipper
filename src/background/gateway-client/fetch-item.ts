/** Asking the gateway to fetch a page it has not indexed. */

import { isObject } from "../../shared/is-object.ts";
import type { FetchError, FetchOutcome } from "../../shared/types.ts";
import { type RawScopeGap, readJson, scopedRouteFailure } from "../http-json.ts";
import { type FetchLike, postJson } from "./transport.ts";

const FETCH_TIMEOUT_MS = 30_000;

/**
 * True for the abort our own timeout raises. Kept narrow deliberately: anything
 * else — DNS, connection refused, a killed service worker — is `unreachable`,
 * and the two must not be confused (see FetchError's doc comment).
 */
function isAbortError(err: unknown): boolean {
  return isObject(err) && err["name"] === "AbortError";
}

function parseFetchBody(data: unknown): FetchOutcome | null {
  if (!isObject(data) || typeof data["status"] !== "string") {
    return null;
  }
  const status = data["status"];
  if (status === "indexed") {
    return typeof data["itemId"] === "string" ? { kind: "indexed", itemId: data["itemId"] } : null;
  }
  if (status === "not_found" || status === "unsupported_url" || status === "no_targeted_fetch") {
    return { kind: "unfetchable" };
  }
  if (status === "not_configured") {
    return { kind: "not-configured" };
  }
  if (status === "rate_limited") {
    return { kind: "rate-limited" };
  }
  return null;
}

/**
 * `POST /v1/items/fetch` — a WRITE under the `fetch` scope. Upstream models it as
 * an explicit write, not a read with side effects, because it causes an OUTBOUND
 * request to a configured provider under the user's stored credential. Nothing in
 * this client may call it without a user gesture behind it.
 */
export async function fetchItem(
  origin: string,
  token: string,
  pageUrl: string,
  doFetch: FetchLike = fetch,
): Promise<
  { ok: true; outcome: FetchOutcome } | { ok: false; reason: FetchError; scopeGap?: RawScopeGap }
> {
  let res: Response;
  try {
    res = await postJson(
      doFetch,
      origin,
      "itemsFetch",
      { url: pageUrl },
      { authorization: `Bearer ${token}` },
      FETCH_TIMEOUT_MS,
    );
  } catch (err) {
    return { ok: false, reason: isAbortError(err) ? "timeout" : "unreachable" };
  }
  if (res.status === 200) {
    const outcome = parseFetchBody(await readJson(res));
    return outcome === null ? { ok: false, reason: "server_error" } : { ok: true, outcome };
  }
  return await scopedRouteFailure(res);
}
