/** Placing the current page: resolve, recognise and fetch, with the guards over the gateway's answers. */

import { CONNECTOR_STATES, type ConnectorHealth } from "../connector-health.ts";
import { isObject } from "../is-object.ts";
import { isSendableBranch } from "../services.ts";
import {
  AGENT_LANES,
  type AgentLane,
  type FetchError,
  type FetchOutcome,
  FILE_MISS_REASONS,
  type FileResolution,
  RESOLVE_MATCH_KINDS,
  type Recognition,
  type ResolveCandidate,
  type ResolvedItem,
  type ResolveError,
  type ResolveOutcome,
  type ScopeGap,
} from "../types.ts";
import { isScopeGap } from "./shared-guards.ts";

export interface ResolveRequest {
  readonly kind: "resolve";
  readonly pageUrl: string;
  readonly title?: string;
}

export interface FetchRequest {
  readonly kind: "fetch";
  readonly pageUrl: string;
}

/**
 * Classify a URL — nothing more. The panel sends this while watching for a
 * client-side navigation, to learn whether the tab is still showing the item its
 * header names.
 *
 * Deliberately NOT a resolve: `handleRecognise` runs the pure recogniser and
 * makes no gateway call, so a navigation check costs no network and no token.
 */
export interface RecogniseRequest {
  readonly kind: "recognise";
  readonly pageUrl: string;
}

export type ResolveResponse =
  | {
      readonly kind: "resolve";
      readonly ok: true;
      readonly recognition: Recognition;
      readonly outcome: ResolveOutcome;
      /**
       * The health of the connector behind a recognised DASHBOARD, and only there —
       * absent on every other surface, because only the service lanes are gated on it.
       * `unknown` covers both "the read failed" and "the gateway listed no row for this
       * connector", which are indistinguishable from here and mean the same thing to the
       * panel: do not claim to know.
       */
      readonly connector?: ConnectorHealth;
      /**
       * The lanes the paired gateway can actually serve on THIS page — the roster
       * it publishes, narrowed by the version floor the item arm needs.
       *
       * ABSENT means "filter nothing", and the panel must read it as exactly that.
       * It never means "no lanes": withholding everything because a capability read
       * failed is a far larger claim than the one we failed to check. Same
       * fail-open as `connector`, above.
       *
       * Except for a SUMMONED lane (`huddle`, `excellence`), which absent HIDES: it never
       * rendered before the roster existed, so not knowing is no reason to offer it.
       *
       * Absent is NOT the same as "we did not learn", though, and reading it that
       * way is how the wrong lanes get offered. A roster read that failed outright
       * still sends a PRESENT, narrowed list on a surface whose lanes need an arm
       * only a new enough gateway serves (`issue`, `incident`) — the lanes we could
       * not confirm are withheld, the rest are not — and on an unrecognised page,
       * paired, it is always present (`offeredOnAnyPage`). It is `offeredLanes`
       * (`background/agents-capability.ts`) that decides which of the two a failed
       * read produces, per surface, and the reasoning lives there.
       */
      readonly offeredLanes?: readonly AgentLane[];
      /**
       * What the file probe learned, on a `file` surface and only there.
       *
       * Absent on every other surface. Unlike `offeredLanes`, absence here is NOT
       * fail-open: the panel offers file lanes only on `{ kind: "found" }`, so an
       * absent value withholds. That asymmetry is deliberate — a lane list we failed
       * to narrow is still a list we may offer, but a file we failed to place has no
       * subject to answer about at all.
       */
      readonly file?: FileResolution;
    }
  | {
      readonly kind: "resolve";
      readonly ok: false;
      readonly recognition: Recognition;
      readonly reason: ResolveError;
      readonly scopeGap?: ScopeGap;
    };

/**
 * The outer `ok` is not ceremony. The route's own `catch` — a `chrome.storage`
 * read failing in `getOrigins()` — has no recognition to report, and inventing
 * one would be indistinguishable from a legitimately unrecognised page. The
 * watcher that consumes this must be able to tell "there is no item here" from
 * "I could not look", because reading the second as the first raises a notice
 * claiming the user navigated away when they did not. Same reason
 * `ResolveResponse` and `FetchResponse` carry one.
 */
export type RecognitionResponse =
  | { readonly kind: "recognition"; readonly ok: true; readonly recognition: Recognition }
  | { readonly kind: "recognition"; readonly ok: false; readonly reason: "server_error" };

export type FetchResponse =
  | {
      readonly kind: "fetch";
      readonly ok: true;
      readonly recognition: Recognition;
      readonly outcome: FetchOutcome;
    }
  | {
      readonly kind: "fetch";
      readonly ok: false;
      readonly recognition: Recognition;
      readonly reason: FetchError;
      readonly scopeGap?: ScopeGap;
    };

export function isResolveRequest(v: unknown): v is ResolveRequest {
  return (
    isObject(v) &&
    v["kind"] === "resolve" &&
    typeof v["pageUrl"] === "string" &&
    (v["title"] === undefined || typeof v["title"] === "string")
  );
}

export function isFetchRequest(v: unknown): v is FetchRequest {
  return isObject(v) && v["kind"] === "fetch" && typeof v["pageUrl"] === "string";
}

export function isRecogniseRequest(v: unknown): v is RecogniseRequest {
  return isObject(v) && v["kind"] === "recognise" && typeof v["pageUrl"] === "string";
}

function isCandidate(v: unknown): v is ResolveCandidate {
  return (
    isObject(v) &&
    typeof v["id"] === "string" &&
    typeof v["service"] === "string" &&
    typeof v["type"] === "string" &&
    typeof v["title"] === "string" &&
    (v["url"] === null || typeof v["url"] === "string")
  );
}

export function isResolvedItem(v: unknown): v is ResolvedItem {
  if (!isCandidate(v)) {
    return false;
  }
  const item = v as { modifiedAt?: unknown; branch?: unknown };
  // `branch` is optional, but present means sendable: `parseItem` drops any
  // other, so one arriving here was not written by this client.
  return (
    typeof item["modifiedAt"] === "number" &&
    (item["branch"] === undefined || isSendableBranch(item["branch"]))
  );
}

/**
 * Guards the DOMAIN outcome crossing the SW→panel boundary — not the wire shape.
 * The wire's `modified_at` is renamed in gateway-client.ts and never reaches here.
 */
function isResolveOutcome(v: unknown): v is ResolveOutcome {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "found") {
    return (
      isResolvedItem(v["item"]) &&
      typeof v["matchKind"] === "string" &&
      (RESOLVE_MATCH_KINDS as readonly string[]).includes(v["matchKind"])
    );
  }
  if (v["kind"] === "not-indexed" || v["kind"] === "unresolvable") {
    return typeof v["fetchable"] === "boolean";
  }
  if (v["kind"] !== "ambiguous") {
    return false;
  }
  return (
    typeof v["fetchable"] === "boolean" &&
    typeof v["truncated"] === "boolean" &&
    Array.isArray(v["candidates"]) &&
    v["candidates"].every(isCandidate)
  );
}

function isForgeFile(v: unknown): boolean {
  // ABSENT is valid — every non-file recognition omits it. Present-but-malformed is not:
  // this value reaches a gateway query string, so a non-string here would be coerced into
  // one silently.
  if (v === undefined) {
    return true;
  }
  return isObject(v) && typeof v["repo"] === "string" && typeof v["refAndPath"] === "string";
}

function isRecognition(v: unknown): v is Recognition {
  if (!isObject(v)) {
    return false;
  }
  if (v["ok"] === true) {
    return (
      typeof v["product"] === "string" &&
      typeof v["kind"] === "string" &&
      typeof v["label"] === "string" &&
      typeof v["ref"] === "string" &&
      typeof v["resolveUrl"] === "string" &&
      isForgeFile(v["forgeFile"]) &&
      (v["scope"] === undefined || typeof v["scope"] === "string") &&
      (v["origin"] === undefined || typeof v["origin"] === "string")
    );
  }
  return v["ok"] === false && typeof v["reason"] === "string";
}

/**
 * Unlike `parseConnectorHealth` (which COERCES an unrecognised upstream state to
 * `"unknown"`, because that side reads the gateway's own HTTP body), this guard
 * REJECTS a `state` outside `CONNECTOR_STATES` outright. The producer here is our
 * own service worker, not an external gateway, so a `connector.state` this guard
 * has never seen means a bug in this client, not an older or unfamiliar gateway —
 * and a bug is exactly what a boundary guard must refuse, not paper over.
 */
function isConnectorHealth(v: unknown): v is ConnectorHealth {
  if (!isObject(v) || typeof v["state"] !== "string") {
    return false;
  }
  if (!(CONNECTOR_STATES as readonly string[]).includes(v["state"])) {
    return false;
  }
  return (
    v["lastSuccessfulSyncMs"] === undefined ||
    (typeof v["lastSuccessfulSyncMs"] === "number" && Number.isFinite(v["lastSuccessfulSyncMs"]))
  );
}

/** Every entry a lane this build knows, or the whole field is refused. An unknown
 *  name would key the panel's lane-state map with an id nothing can render.
 *
 *  The cast is on the KNOWN list, never on the datum — the same shape
 *  `isConnectorHealth` uses two functions up. `Array.isArray` narrows only to
 *  `any[]`, so casting each element to `AgentLane` would assert the very thing
 *  this guard exists to check. Widening `AGENT_LANES` to `readonly string[]`
 *  keeps the guard honest: the cast lands on the known list rather than the
 *  unknown datum, so the guard cannot be quietly weakened by someone widening
 *  the union later. */
function isAgentLaneList(v: unknown): v is readonly AgentLane[] {
  return Array.isArray(v) && v.every((x) => (AGENT_LANES as readonly string[]).includes(x));
}

function isFileResolution(v: unknown): v is FileResolution {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "found") {
    return typeof v["path"] === "string";
  }
  if (v["kind"] === "miss") {
    // REJECTS a reason outside the closed set rather than coercing it, matching
    // isConnectorHealth's own rule: the producer here is our own service worker,
    // and a reason it did not send is a bug, not an upstream variation.
    return (
      typeof v["reason"] === "string" &&
      FILE_MISS_REASONS.has(v["reason"]) &&
      typeof v["repo"] === "string"
    );
  }
  return v["kind"] === "unsupported";
}

/** The recognition is required on BOTH arms: a gateway failure must not erase
 *  the fact that the client knows what page this is. */
export function isResolveResponse(v: unknown): v is ResolveResponse {
  if (!isObject(v) || v["kind"] !== "resolve" || !isRecognition(v["recognition"])) {
    return false;
  }
  if (v["ok"] === true) {
    return (
      isResolveOutcome(v["outcome"]) &&
      (v["connector"] === undefined || isConnectorHealth(v["connector"])) &&
      (v["offeredLanes"] === undefined || isAgentLaneList(v["offeredLanes"])) &&
      (v["file"] === undefined || isFileResolution(v["file"]))
    );
  }
  return (
    v["ok"] === false &&
    typeof v["reason"] === "string" &&
    (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
  );
}

export function isRecognitionResponse(v: unknown): v is RecognitionResponse {
  if (!isObject(v) || v["kind"] !== "recognition") {
    return false;
  }
  if (v["ok"] === true) {
    return isRecognition(v["recognition"]);
  }
  return v["ok"] === false && typeof v["reason"] === "string";
}

/**
 * Guards the DOMAIN outcome crossing the SW→panel boundary — not the wire shape.
 * The wire's `status` field is parsed in gateway-client.ts and never reaches here.
 */
function isFetchOutcome(v: unknown): v is FetchOutcome {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "indexed") {
    return typeof v["itemId"] === "string";
  }
  return (
    v["kind"] === "unfetchable" || v["kind"] === "not-configured" || v["kind"] === "rate-limited"
  );
}

/** The recognition is required on BOTH arms, mirroring `isResolveResponse`: a
 *  gateway failure must not erase the fact that we know what page this is. */
export function isFetchResponse(v: unknown): v is FetchResponse {
  if (!isObject(v) || v["kind"] !== "fetch" || !isRecognition(v["recognition"])) {
    return false;
  }
  if (v["ok"] === true) {
    return isFetchOutcome(v["outcome"]);
  }
  return (
    v["ok"] === false &&
    typeof v["reason"] === "string" &&
    (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
  );
}
