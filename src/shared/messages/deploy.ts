/** The deploy-readiness read on a pull-request or build page. */

import {
  type DeployPreflightResult,
  isRefBasis,
  parseDeployPreflight,
  type RefBasis,
} from "../deploy.ts";
import { isDeployRisk } from "../deploy-risk.ts";
import { isObject } from "../is-object.ts";
import { isProduct } from "../origins.ts";
import { sendableId } from "../services.ts";
import type { Product, ScopeGap } from "../types.ts";
import { isScopeGap } from "./shared-guards.ts";

/** The reasons the worker can refuse a deploy-readiness request. Closed, and
 *  single-sourced so the guard reads this rather than a second literal list. */
export const DEPLOY_REFUSALS = [
  "unbound",
  "unknown_service",
  "unreachable",
  "server_error",
  "malformed",
] as const;
export type DeployRefusal = (typeof DEPLOY_REFUSALS)[number];

export interface DeployPreflightRequest {
  readonly kind: "deploy-preflight";
  readonly product: Product;
  /**
   * The matched `ConfiguredOrigin.origin` (`Recognition.origin`). Part of the
   * binding identity alongside `product`/`scope` — see `ServiceBinding.origin`'s
   * doc comment for why two self-hosted instances of one product must not share
   * a binding. Untrusted, like `scope` below — it arrives from a content script.
   */
  readonly origin: string;
  /** The recogniser's repo-level scope. Untrusted — it arrives from a content
   *  script — so it is guarded here like every other page-supplied value. */
  readonly scope: string;
  /**
   * The page's own branch — `item.branch` on the resolve answer the panel
   * already has (gateway v10.13.0+). This is §4.3's first rung: the worker has
   * no way to resolve the page itself at this point, so a request without it
   * falls to the binding's `defaultBranch`.
   *
   * Untrusted, like `scope` — it arrives from a content script. The guard checks
   * only that it is a string; the handler sends it only when `isSendableBranch`
   * (`1..MAX_BRANCH_LEN`) and otherwise falls back to the binding's default.
   */
  readonly targetRef?: string;
}

/**
 * What asking `GET /v1/services/resolve` produced, as STRUCTURE — never prose.
 * `deploy-view.ts` owns every English string; the tempting shortcut is to have
 * the worker return the note it already knows, and that is the layering this
 * repo keeps everywhere else.
 *
 * `ambiguous` carries `serviceId` ALONGSIDE the candidates because the gateway
 * answers both (`docs/architecture/deploy-readiness.md`, "`services/resolve` seeds the bind form
 * from the worker, never the panel": `service` is `candidates[0]`, never null,
 * when ambiguous) — so no view ever indexes into `candidates` to find its seed.
 *
 * `silent` folds 404, `unauthorized`, `rate_limited`, `unreachable` and
 * `server_error` together AT THIS BOUNDARY, because the panel renders them
 * identically: the guess, and no sentence. The distinctions are not lost —
 * they live on `ServiceResolveError`, and the Options check reads them —
 * they are merely not carried into a surface that would say nothing with them.
 */
export type ServiceResolutionOutcome =
  | { readonly kind: "resolved"; readonly serviceId: string }
  | {
      readonly kind: "ambiguous";
      readonly serviceId: string;
      readonly candidates: readonly string[];
    }
  | { readonly kind: "unclaimed" }
  | { readonly kind: "forbidden"; readonly scopeGap?: ScopeGap }
  | { readonly kind: "silent" };

export type DeployPreflightResponse =
  | {
      readonly kind: "deploy-preflight";
      readonly ok: true;
      /**
       * The bound id the verdict was computed for. Read by the section's DORA
       * link (C10.2): the page must open for the id the BINDING resolved to, not
       * one the page happened to guess.
       */
      readonly serviceId: string;
      /** Where `preflight.target_ref` came from; only the worker knows. */
      readonly refBasis: RefBasis;
      readonly preflight: DeployPreflightResult;
    }
  | {
      readonly kind: "deploy-preflight";
      readonly ok: false;
      readonly reason: "unbound";
      /**
       * REQUIRED, unlike the optional field this replaced: `guessServiceId()`
       * returns `string` and never `undefined`, so the optional marker only ever
       * forced a `?? ""` at the one call site that reads it.
       */
      readonly guessServiceId: string;
      readonly resolution: ServiceResolutionOutcome;
    }
  | {
      readonly kind: "deploy-preflight";
      readonly ok: false;
      /** The bound id is not one the gateway has configured. */
      readonly reason: "unknown_service";
      readonly serviceId: string;
    }
  | {
      readonly kind: "deploy-preflight";
      readonly ok: false;
      readonly reason: Exclude<DeployRefusal, "unbound" | "unknown_service">;
    };

export function isDeployPreflightRequest(v: unknown): v is DeployPreflightRequest {
  if (!isObject(v) || v["kind"] !== "deploy-preflight") {
    return false;
  }
  const ref = v["targetRef"];
  return (
    isProduct(v["product"]) &&
    typeof v["origin"] === "string" &&
    v["origin"] !== "" &&
    typeof v["scope"] === "string" &&
    v["scope"] !== "" &&
    // Only the type is checked here: an empty or over-long ref is not a reason
    // to refuse the request — the handler's `isSendableBranch` drops it and
    // falls back to the binding's default branch.
    (ref === undefined || typeof ref === "string")
  );
}

const RESOLUTION_KINDS = ["resolved", "ambiguous", "unclaimed", "forbidden", "silent"] as const;

/**
 * The SAME contract `parseServiceResolution` (`../service-resolution.ts`) enforces on the
 * `GET /v1/services/resolve` body this outcome is derived from — one shape, two
 * boundaries, and they must not disagree.
 *
 * Every id is bounded by `MAX_SERVICE_ID_LEN` through the same `sendableId`
 * the parser uses, never a second inline spelling of the bound: an id longer than
 * the gateway's limit can never be sent back to it, so it must not be readable
 * back as though it could. `ambiguous` additionally asserts what the word
 * means — at least two candidates, and the nominated `serviceId` among them.
 * A bare `typeof === "string"` here let a message the wire parser would have
 * rejected through, and the panel rendered the impossible choice it described:
 * an ambiguous picker offering one option, or a seed no chip can re-select
 * after a failed bind.
 */
function isServiceResolutionOutcome(v: unknown): v is ServiceResolutionOutcome {
  if (!isObject(v)) return false;
  const kind = v["kind"];
  if (typeof kind !== "string" || !(RESOLUTION_KINDS as readonly string[]).includes(kind)) {
    return false;
  }
  if (kind === "resolved") return sendableId(v["serviceId"]);
  if (kind === "ambiguous") {
    const c = v["candidates"];
    // The same contract `parseServiceResolution` enforces on the wire body this
    // outcome is derived from, restated at the message boundary — see
    // `isServiceResolutionOutcome`'s doc comment.
    return (
      sendableId(v["serviceId"]) &&
      Array.isArray(c) &&
      c.length > 1 &&
      c.every(sendableId) &&
      c.includes(v["serviceId"])
    );
  }
  if (kind === "forbidden") {
    return v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]);
  }
  return true;
}

/**
 * The worker sends the PARSED preflight, and `parseDeployPreflight` reads the
 * wire shape: over a parsed `risk` it returns no member at all, so it would
 * accept any value there. The parsed risk is checked by its own guard instead,
 * and an absent one is fine — an older gateway sends none.
 */
function parsedRiskOk(preflight: unknown): boolean {
  if (!isObject(preflight) || preflight["risk"] === undefined) return true;
  return isDeployRisk(preflight["risk"]);
}

export function isDeployPreflightResponse(v: unknown): v is DeployPreflightResponse {
  if (!isObject(v) || v["kind"] !== "deploy-preflight") {
    return false;
  }
  if (v["ok"] === true) {
    return (
      typeof v["serviceId"] === "string" &&
      isRefBasis(v["refBasis"]) &&
      parseDeployPreflight(v["preflight"]) !== null &&
      parsedRiskOk(v["preflight"])
    );
  }
  if (v["ok"] !== false || typeof v["reason"] !== "string") {
    return false;
  }
  if (!(DEPLOY_REFUSALS as readonly string[]).includes(v["reason"])) {
    return false;
  }
  if (v["reason"] === "unbound") {
    return typeof v["guessServiceId"] === "string" && isServiceResolutionOutcome(v["resolution"]);
  }
  if (v["reason"] === "unknown_service") {
    return typeof v["serviceId"] === "string";
  }
  return true;
}
