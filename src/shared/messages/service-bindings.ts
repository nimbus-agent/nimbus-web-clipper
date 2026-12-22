/** The bindings between a repository and a Nimbus service: list, bind, unbind and check. */

import { sendableId } from "../deploy.ts";
import { isObject } from "../is-object.ts";
import { isProduct } from "../origins.ts";
import { isServiceBinding, type ServiceBinding } from "../services.ts";
import type { Product } from "../types.ts";

export interface ServiceBindingsListRequest {
  readonly kind: "service-bindings-list";
}

export type ServiceBindingsListResponse =
  | {
      readonly kind: "service-bindings-list";
      readonly ok: true;
      readonly bindings: readonly ServiceBinding[];
    }
  | { readonly kind: "service-bindings-list"; readonly ok: false };

export interface ServiceBindRequest {
  readonly kind: "service-bind";
  readonly binding: ServiceBinding;
}

export interface ServiceUnbindRequest {
  readonly kind: "service-unbind";
  readonly product: Product;
  /** See `DeployPreflightRequest.origin` — part of the binding identity. */
  readonly origin: string;
  readonly scope: string;
}

export type ServiceBindResponse =
  | { readonly kind: "service-bind"; readonly ok: true }
  | {
      readonly kind: "service-bind";
      readonly ok: false;
      readonly reason: "unknown_service" | "unreachable" | "server_error" | "malformed";
    };

export function isServiceBindingsListRequest(v: unknown): v is ServiceBindingsListRequest {
  return isObject(v) && v["kind"] === "service-bindings-list";
}

export function isServiceBindRequest(v: unknown): v is ServiceBindRequest {
  return isObject(v) && v["kind"] === "service-bind" && isServiceBinding(v["binding"]);
}

export function isServiceUnbindRequest(v: unknown): v is ServiceUnbindRequest {
  return (
    isObject(v) &&
    v["kind"] === "service-unbind" &&
    isProduct(v["product"]) &&
    typeof v["origin"] === "string" &&
    v["origin"] !== "" &&
    typeof v["scope"] === "string" &&
    v["scope"] !== ""
  );
}

export function isServiceBindingsListResponse(v: unknown): v is ServiceBindingsListResponse {
  if (!isObject(v) || v["kind"] !== "service-bindings-list") {
    return false;
  }
  if (v["ok"] === true) {
    const list = v["bindings"];
    return Array.isArray(list) && list.every(isServiceBinding);
  }
  return v["ok"] === false;
}

export function isServiceBindResponse(v: unknown): v is ServiceBindResponse {
  if (!isObject(v) || v["kind"] !== "service-bind") {
    return false;
  }
  if (v["ok"] === true) {
    return true;
  }
  const reason = v["reason"];
  return (
    v["ok"] === false &&
    (reason === "unknown_service" ||
      reason === "unreachable" ||
      reason === "server_error" ||
      reason === "malformed")
  );
}

export interface ServiceBindingsCheckRequest {
  readonly kind: "service-bindings-check";
}

// Mirrors `ServiceResolveError` (background/deploy-client.ts) member for
// member. "malformed" is NOT here because it is not there: a body the guard
// rejects maps to `server_error`, so no branch can produce it, and a state no
// code can reach is a branch a reader will write and never exercise.
//
// Declared as a runtime list, and `CheckUncheckedReason` derived from it below,
// rather than importing `ServiceResolveError` itself: `src/shared/` is the
// layer `src/background/` consumes, never the reverse. The two types stay
// structurally identical, so a `ServiceResolveError` value still assigns
// straight into `unchecked.reason` — and if `ServiceResolveError` ever gains a
// seventh member, that assignment stops compiling until this list is updated
// to match, which is the right outcome.
const CHECK_UNCHECKED_REASONS = [
  "unauthorized",
  "insufficient_scope",
  "unsupported",
  "rate_limited",
  "unreachable",
  "server_error",
] as const;
/**
 * Exported because `bindings-view.ts` renders a sentence per member, keyed by
 * a `Record<CheckUncheckedReason, string>` — a seventh member is then a
 * compile error there until it is given words, which is the whole reason this
 * type is finer-grained than the bind form's single `silent`.
 */
export type CheckUncheckedReason = (typeof CHECK_UNCHECKED_REASONS)[number];

export type BindingCheckStatus =
  | { readonly state: "agrees" }
  | { readonly state: "disagrees"; readonly proposedServiceId: string }
  | { readonly state: "unclaimed" }
  | { readonly state: "ambiguous"; readonly candidates: readonly string[] }
  | { readonly state: "unchecked"; readonly reason: CheckUncheckedReason };

export interface ServiceBindingCheckRow {
  readonly binding: ServiceBinding;
  readonly status: BindingCheckStatus;
}

export type ServiceBindingsCheckResponse =
  | {
      readonly kind: "service-bindings-check";
      readonly ok: true;
      readonly rows: readonly ServiceBindingCheckRow[];
    }
  | {
      readonly kind: "service-bindings-check";
      readonly ok: false;
      readonly reason: "not_paired" | "server_error";
    };

const CHECK_STATES = ["agrees", "disagrees", "unclaimed", "ambiguous", "unchecked"] as const;

function isBindingCheckStatus(v: unknown): v is BindingCheckStatus {
  if (!isObject(v)) return false;
  const state = v["state"];
  if (typeof state !== "string" || !(CHECK_STATES as readonly string[]).includes(state)) {
    return false;
  }
  // Bounded ids and a real ambiguity, the same contract
  // `isServiceResolutionOutcome` above restates from `parseServiceResolution`.
  // No membership check here: this status carries no `serviceId` to be a member
  // OF — the row's own binding holds the stored id, and the check exists
  // precisely because the gateway may no longer name it.
  if (state === "disagrees") return sendableId(v["proposedServiceId"]);
  if (state === "ambiguous") {
    const c = v["candidates"];
    return Array.isArray(c) && c.length > 1 && c.every(sendableId);
  }
  if (state === "unchecked") {
    const r = v["reason"];
    return typeof r === "string" && (CHECK_UNCHECKED_REASONS as readonly string[]).includes(r);
  }
  return true;
}

/**
 * Validates EVERY ROW — the binding through `isServiceBinding`, the status
 * through its own closed sets. `Array.isArray(rows)` alone, or
 * `typeof reason === "string"`, would type-narrow far more than it checks: the
 * recurring defect in this codebase is a guard that accepts `string` for a
 * closed union, or a validator that passes the caller's object through.
 */
export function isServiceBindingsCheckResponse(v: unknown): v is ServiceBindingsCheckResponse {
  if (!isObject(v) || v["kind"] !== "service-bindings-check") return false;
  if (v["ok"] === true) {
    const rows = v["rows"];
    return (
      Array.isArray(rows) &&
      rows.every(
        (r) => isObject(r) && isServiceBinding(r["binding"]) && isBindingCheckStatus(r["status"]),
      )
    );
  }
  return v["ok"] === false && (v["reason"] === "not_paired" || v["reason"] === "server_error");
}

export function isServiceBindingsCheckRequest(v: unknown): v is ServiceBindingsCheckRequest {
  return isObject(v) && v["kind"] === "service-bindings-check";
}
