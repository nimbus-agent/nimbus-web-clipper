/** What the index already holds: related items and the popup's never-clip-twice read. */

import { isObject } from "../is-object.ts";
import { isRelatedHit } from "../related.ts";
import type { RelatedError, RelatedHit } from "../types.ts";

export interface RelatedRequest {
  readonly kind: "related";
  readonly title?: string;
  readonly canonicalUrl?: string;
  readonly selection?: string;
  /** The indexed item the panel has already resolved this page to. Untrusted —
   *  it arrives from a content script — so it is guarded here like every other
   *  cross-boundary value. */
  readonly itemId?: string;
}

/**
 * Never-clip-twice (architecture.md, "never-clip-twice"): is the page the popup is open on already in
 * Nimbus? One `/v1/items/resolve` read, for ANY http(s) page — unlike
 * `resolve`, which answers only on a recognised product page and also starts
 * the roster and connector-health reads.
 */
export interface ClipLookupRequest {
  readonly kind: "clip-lookup";
  readonly pageUrl: string;
}

/**
 * Three closed states. Every failure — unpaired, no `resolve` scope, an older
 * gateway, an unreachable one, a miss, an ambiguous match — is `none`: the
 * popup line is a hint, never an error, and never blocks a clip.
 */
export type ClipLookupResponse =
  | { readonly kind: "clip-lookup"; readonly state: "clipped"; readonly modifiedAt: number }
  | {
      readonly kind: "clip-lookup";
      readonly state: "indexed";
      readonly service: string;
      readonly modifiedAt: number;
    }
  | { readonly kind: "clip-lookup"; readonly state: "none" };

/** A page URL longer than this is not one worth asking about — and a bound keeps a
 *  page-sized string from crossing into the worker's request. */
const MAX_LOOKUP_URL_LEN = 8192;

export function isClipLookupRequest(v: unknown): v is ClipLookupRequest {
  return (
    isObject(v) &&
    v["kind"] === "clip-lookup" &&
    typeof v["pageUrl"] === "string" &&
    v["pageUrl"].length <= MAX_LOOKUP_URL_LEN
  );
}

export function isClipLookupResponse(v: unknown): v is ClipLookupResponse {
  if (!isObject(v) || v["kind"] !== "clip-lookup") return false;
  const at = v["modifiedAt"];
  const stamped = typeof at === "number" && Number.isFinite(at);
  if (v["state"] === "none") return true;
  if (v["state"] === "clipped") return stamped;
  if (v["state"] === "indexed") return stamped && typeof v["service"] === "string";
  return false;
}

export type RelatedResponse =
  | { readonly kind: "related"; readonly ok: true; readonly items: RelatedHit[] }
  | { readonly kind: "related"; readonly ok: false; readonly reason: RelatedError };

export function isRelatedRequest(v: unknown): v is RelatedRequest {
  return (
    isObject(v) &&
    v["kind"] === "related" &&
    (v["title"] === undefined || typeof v["title"] === "string") &&
    (v["canonicalUrl"] === undefined || typeof v["canonicalUrl"] === "string") &&
    (v["selection"] === undefined || typeof v["selection"] === "string") &&
    (v["itemId"] === undefined || typeof v["itemId"] === "string")
  );
}

export function isRelatedResponse(v: unknown): v is RelatedResponse {
  if (!isObject(v) || v["kind"] !== "related") {
    return false;
  }
  if (v["ok"] === true) {
    return Array.isArray(v["items"]) && v["items"].every(isRelatedHit);
  }
  if (v["ok"] === false) {
    return typeof v["reason"] === "string";
  }
  return false;
}
