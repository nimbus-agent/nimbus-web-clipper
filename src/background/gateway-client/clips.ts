/** Posting a clip and asking for related items. */

import type { ClipPayload } from "../../shared/clip.ts";
import { isObject } from "../../shared/is-object.ts";
import { parseRelatedHit, type RelatedQuery } from "../../shared/related.ts";
import type { ClipPostResult, RelatedError, RelatedHit } from "../../shared/types.ts";
import { readJson } from "../http-json.ts";
import { type FetchLike, parseRetryAfterMs, postJson } from "./transport.ts";

const CLIP_TIMEOUT_MS = 10_000;
const RELATED_TIMEOUT_MS = 8_000;

export async function postClip(
  origin: string,
  token: string,
  payload: ClipPayload,
  doFetch: FetchLike = fetch,
): Promise<ClipPostResult> {
  let res: Response;
  try {
    res = await postJson(
      doFetch,
      origin,
      "ingest",
      payload,
      { authorization: `Bearer ${token}` },
      CLIP_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (res.status === 200) {
    const data = await readJson(res);
    if (isObject(data) && (data["status"] === "created" || data["status"] === "updated")) {
      return { ok: true, status: data["status"] };
    }
    return { ok: false, reason: "server_error" };
  }
  if (res.status === 401) {
    return { ok: false, reason: "unauthorized" };
  }
  if (res.status === 400) {
    return { ok: false, reason: "invalid_request" };
  }
  if (res.status === 413) {
    return { ok: false, reason: "payload_too_large" };
  }
  if (res.status === 429) {
    return {
      ok: false,
      reason: "rate_limited",
      retryAfterMs: parseRetryAfterMs(res.headers.get("retry-after")),
    };
  }
  return { ok: false, reason: "server_error" };
}

export async function postRelated(
  origin: string,
  token: string,
  query: RelatedQuery,
  doFetch: FetchLike = fetch,
): Promise<{ ok: true; items: RelatedHit[] } | { ok: false; reason: RelatedError }> {
  let res: Response;
  try {
    res = await postJson(
      doFetch,
      origin,
      "related",
      query,
      { authorization: `Bearer ${token}` },
      RELATED_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (res.status === 200) {
    const data = await readJson(res);
    if (isObject(data) && Array.isArray(data["items"])) {
      const parsed = data["items"].map(parseRelatedHit);
      if (parsed.every((h): h is RelatedHit => h !== null)) {
        return { ok: true, items: parsed };
      }
    }
    return { ok: false, reason: "server_error" };
  }
  if (res.status === 401) {
    return { ok: false, reason: "unauthorized" };
  }
  return { ok: false, reason: "server_error" };
}
