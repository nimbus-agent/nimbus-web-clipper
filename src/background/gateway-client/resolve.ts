/** Placing a page or a file in the index, and reading the answers. */

import { isObject } from "../../shared/is-object.ts";
import { isSendableBranch } from "../../shared/services.ts";
import {
  FILE_MISS_REASONS,
  type FileMissReason,
  type FileResolution,
  RESOLVE_MATCH_KINDS,
  type ResolveCandidate,
  type ResolvedItem,
  type ResolveError,
  type ResolveMatchKind,
  type ResolveOutcome,
  type SavedClip,
} from "../../shared/types.ts";
import { type RawScopeGap, readJson, scopedRouteFailure } from "../http-json.ts";
import { type FetchLike, getJson, RESOLVE_TIMEOUT_MS } from "./transport.ts";

function isMatchKind(v: unknown): v is ResolveMatchKind {
  return typeof v === "string" && (RESOLVE_MATCH_KINDS as readonly string[]).includes(v);
}

/** Optional on the wire, so a malformed one is dropped, never a reason to refuse the row. */
function parseSavedClip(v: unknown): SavedClip | undefined {
  if (!isObject(v) || (v["mode"] !== "article" && v["mode"] !== "selection")) {
    return undefined;
  }
  const tags = v["tags"];
  return Array.isArray(tags) && tags.every((t): t is string => typeof t === "string")
    ? { mode: v["mode"], tags }
    : undefined;
}

/** The wire's candidate shape. Metadata only — resolve never returns a body. */
function parseCandidate(v: unknown): ResolveCandidate | null {
  if (
    !isObject(v) ||
    typeof v["id"] !== "string" ||
    typeof v["service"] !== "string" ||
    typeof v["type"] !== "string" ||
    typeof v["title"] !== "string" ||
    !(v["url"] === null || typeof v["url"] === "string")
  ) {
    return null;
  }
  const clip = parseSavedClip(v["clip"]);
  return {
    id: v["id"],
    service: v["service"],
    type: v["type"],
    title: v["title"],
    url: v["url"],
    ...(clip === undefined ? {} : { clip }),
  };
}

/**
 * A candidate plus freshness, and the page's branch when the gateway has one.
 * `modified_at` is the ONLY snake_case field on the wire, and this is the only
 * place it is spelled that way.
 *
 * `branch` (gateway v10.13.0+: the row's `metadata.branch`, a PR's source
 * branch or a CI run's) is what the deploy verdict sends as `target_ref`. It is
 * optional on the wire, so one this client could not send — empty, over
 * `MAX_BRANCH_LEN`, not a string — is dropped, never a reason to refuse the item.
 */
function parseItem(v: unknown): ResolvedItem | null {
  const base = parseCandidate(v);
  if (base === null || !isObject(v) || typeof v["modified_at"] !== "number") {
    return null;
  }
  const branch = v["branch"];
  return {
    ...base,
    modifiedAt: v["modified_at"],
    ...(isSendableBranch(branch) ? { branch } : {}),
  };
}

/**
 * Narrows a 200 body into one of the four outcomes, or null when the gateway sent
 * something this client does not model.
 *
 * Returning null (=> server_error) rather than a "miss" is deliberate: an
 * unrecognised body must never render as a confident "not indexed".
 */
function parseResolveBody(data: unknown): ResolveOutcome | null {
  if (!isObject(data)) {
    return null;
  }
  if (data["found"] === true) {
    const item = parseItem(data["item"]);
    return item !== null && isMatchKind(data["matchKind"])
      ? { kind: "found", item, matchKind: data["matchKind"] }
      : null;
  }
  if (data["found"] !== false || typeof data["fetchable"] !== "boolean") {
    return null;
  }
  const fetchable = data["fetchable"];
  const reason = data["reason"];
  if (reason === "not_indexed") {
    return { kind: "not-indexed", fetchable };
  }
  if (reason === "unresolvable_url") {
    return { kind: "unresolvable", fetchable };
  }
  if (reason !== "ambiguous" || typeof data["truncated"] !== "boolean") {
    return null;
  }
  const raw = data["candidates"];
  if (!Array.isArray(raw)) {
    return null;
  }
  const candidates: ResolveCandidate[] = [];
  for (const c of raw) {
    const parsed = parseCandidate(c);
    if (parsed === null) {
      return null;
    }
    candidates.push(parsed);
  }
  return {
    kind: "ambiguous",
    fetchable,
    candidates,
    truncated: data["truncated"],
  };
}

/**
 * `GET /v1/items/resolve?url=` — a bearer read under the `resolve` scope.
 *
 * Sends the page URL as the recogniser normalised it and lets the gateway's
 * canonicalizeUrl + match ladder do the rest; this client does no canonicalisation
 * of its own (see shared/recognise/index.ts).
 *
 * The 403 mapping is the load-bearing one: LEGACY_SCOPES is ["clip","briefs"], so
 * every browser paired before scopes lacks `resolve` and lands here first. Folding
 * it into server_error would blame the gateway for a grant the owner simply has
 * not made yet.
 */
export async function resolveItem(
  origin: string,
  token: string,
  pageUrl: string,
  doFetch: FetchLike = fetch,
): Promise<
  | { ok: true; outcome: ResolveOutcome }
  | { ok: false; reason: ResolveError; scopeGap?: RawScopeGap }
> {
  let res: Response;
  try {
    res = await getJson(
      doFetch,
      origin,
      "resolve",
      { url: pageUrl },
      { authorization: `Bearer ${token}` },
      RESOLVE_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (res.status === 200) {
    const outcome = parseResolveBody(await readJson(res));
    return outcome === null ? { ok: false, reason: "server_error" } : { ok: true, outcome };
  }
  return await scopedRouteFailure(res);
}

function parseFileResolution(v: unknown): FileResolution | null {
  if (!isObject(v)) {
    return null;
  }
  if (v["ok"] === true) {
    return typeof v["path"] === "string" ? { kind: "found", path: v["path"] } : null;
  }
  if (v["ok"] !== false) {
    return null;
  }
  const reason = v["reason"];
  const repo = v["repo"];
  if (typeof reason !== "string" || typeof repo !== "string") {
    return null;
  }
  return FILE_MISS_REASONS.has(reason)
    ? { kind: "miss", reason: reason as FileMissReason, repo }
    : null;
}

/**
 * `GET /v1/items/resolve-file` — a bearer read under the `resolve` scope.
 *
 * Sends the coordinate the recogniser carried, UNSPLIT. The gateway holds the
 * repository's file list and splits ref from path against it; a browser cannot,
 * because a branch name may contain slashes.
 *
 * The 404 mapping is the load-bearing one and is NOT an error: it means a gateway
 * older than this route, which is also a gateway we cannot confirm serves the forge
 * arm. It resolves to `unsupported`, the panel withholds the lanes, and nothing is
 * said — the same fail-quiet the roster read makes.
 */
export async function resolveFile(
  origin: string,
  token: string,
  service: string,
  repo: string,
  refAndPath: string,
  doFetch: FetchLike = fetch,
): Promise<
  | { ok: true; resolution: FileResolution }
  | { ok: false; reason: ResolveError; scopeGap?: RawScopeGap }
> {
  let res: Response;
  try {
    res = await getJson(
      doFetch,
      origin,
      "resolveFile",
      { service, repo, refAndPath },
      { authorization: `Bearer ${token}` },
      RESOLVE_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (res.status === 200) {
    const resolution = parseFileResolution(await readJson(res));
    return resolution === null ? { ok: false, reason: "server_error" } : { ok: true, resolution };
  }
  // An ANSWER, not a failure — so it is checked before the shared ladder, whose
  // generic 404 arm it would otherwise fall into.
  if (res.status === 404) {
    return { ok: true, resolution: { kind: "unsupported" } };
  }
  return await scopedRouteFailure(res);
}
