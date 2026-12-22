/** The requests every gateway call is made with: a timeout, and the body read inside it. */

import { endpointUrl, type GatewayEndpoint } from "../../shared/gateway.ts";
import { withTimeout } from "../http-json.ts";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export const RESOLVE_TIMEOUT_MS = 8_000;

const DEFAULT_RETRY_AFTER_MS = 60_000; // the gateway's full rate-limit window
const MAX_RETRY_AFTER_MS = 120_000;

/**
 * Parse a `Retry-After` delta-seconds header into ms.
 *
 * Strict digits only. We deliberately do NOT accept the HTTP-date form: the only
 * writer is the loopback gateway (no proxy or CDN can interpose), and resolving a
 * date would depend on the browser and gateway clocks agreeing — the very thing
 * that makes `X-RateLimit-Reset` unusable here. Anything unparseable waits out the
 * full window; anything absurd is clamped so a bad header cannot wedge the queue.
 */
export function parseRetryAfterMs(header: string | null): number {
  if (header === null || !/^\d+$/.test(header.trim())) {
    return DEFAULT_RETRY_AFTER_MS;
  }
  return Math.min(Number(header.trim()) * 1000, MAX_RETRY_AFTER_MS);
}

/** Statuses the `Response` constructor refuses a body for — none of today's
 *  routes send them, but rebuilding with `text` anyway would throw instead
 *  of reaching the caller's status branches. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/**
 * Read `res`'s body to text and rebuild a `Response` from it, status and
 * headers intact. Called from inside `postJsonAt`/`getJsonAt`'s `withTimeout`
 * callback, before the abort timer is cleared, so a body that never finishes
 * is cut off exactly like a response whose headers never arrive — not left
 * to hang past the timeout the route's doc comment promises.
 */
async function bufferBody(res: Response): Promise<Response> {
  const text = await res.text();
  return new Response(NULL_BODY_STATUSES.has(res.status) ? null : text, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

/**
 * The URL-taking core of a POST. Extracted so routes with a path parameter
 * (`/v1/agents/{agent}`) can supply a caller-built URL while everything else
 * keeps going through `postJson`'s `GatewayEndpoint` lookup — one timeout/abort
 * implementation, not a parallel one for agents.
 *
 * The timeout bounds the wait for HEADERS **and** the body: the body is read
 * to text under the same deadline before this returns, via `bufferBody`, so a
 * route's later `await readJson(res)` just parses already-buffered text and
 * can never hang on a gateway that answers and then stalls its body stream.
 */
export async function postJsonAt(
  doFetch: FetchLike,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<Response> {
  return await withTimeout(timeoutMs, async (signal) => {
    const res = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
    });
    return await bufferBody(res);
  });
}

export async function postJson(
  doFetch: FetchLike,
  origin: string,
  endpoint: GatewayEndpoint,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<Response> {
  return postJsonAt(doFetch, endpointUrl(origin, endpoint), body, headers, timeoutMs);
}

/** The URL-taking core of a GET — see `postJsonAt`'s doc comment. */
export async function getJsonAt(
  doFetch: FetchLike,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<Response> {
  return await withTimeout(timeoutMs, async (signal) => {
    const res = await doFetch(url, {
      method: "GET",
      headers,
      signal,
    });
    return await bufferBody(res);
  });
}

export async function getJson(
  doFetch: FetchLike,
  origin: string,
  endpoint: GatewayEndpoint,
  query: Record<string, string>,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<Response> {
  const qs = new URLSearchParams(query).toString();
  return getJsonAt(doFetch, `${endpointUrl(origin, endpoint)}?${qs}`, headers, timeoutMs);
}
