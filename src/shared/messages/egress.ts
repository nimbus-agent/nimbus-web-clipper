/** The activity page's reads of the gateway's egress ledger. */

import type {
  EgressError,
  EgressPartition,
  EgressProof,
  EgressVerdict,
  LedgerOutcome,
} from "../egress.ts";
import { isObject } from "../is-object.ts";
import type { ScopeGap } from "../types.ts";

/**
 * Read a page of the gateway's egress ledger. Read-only; causes no egress of its
 * own, and persists nothing — every row rendered comes from the gateway on that
 * read.
 */
export interface EgressWindowRequest {
  readonly kind: "egress-window";
  /** Cursor: return rows older than this ledger id. Absent means the newest page. */
  readonly before?: number;
}

export interface EgressVerifyRequest {
  readonly kind: "egress-verify";
}

export interface EgressProveRequest {
  readonly kind: "egress-prove";
  readonly since?: number;
  readonly until?: number;
}

/** Every way a ledger read can fail, plus the one the client raises itself. */
export type EgressFailure = EgressError | "not_paired";

export type EgressWindowResponse =
  | {
      readonly kind: "egress-window";
      readonly ok: true;
      readonly partition: EgressPartition;
      /** This browser's own device label — the one the partition was computed
       *  with, so the page names other clients without guessing at ours. */
      readonly ourLabel: string;
      /**
       * How each action ended, keyed by that action's own `rowHash`.
       *
       * A missing key means the outcome was NOT RECORDED — never that the fetch
       * is still running. A gateway older than the outcome marker writes rows
       * indistinguishable from ones whose marker was lost.
       */
      readonly outcomes: Readonly<Record<string, LedgerOutcome>>;
      readonly rowsTotal: number;
      readonly rowsTruncated: boolean;
    }
  | {
      readonly kind: "egress-window";
      readonly ok: false;
      readonly reason: EgressFailure;
      readonly scopeGap?: ScopeGap;
    };

export type EgressVerifyResponse =
  | { readonly kind: "egress-verify"; readonly ok: true; readonly verdict: EgressVerdict }
  | {
      readonly kind: "egress-verify";
      readonly ok: false;
      readonly reason: EgressFailure;
      readonly scopeGap?: ScopeGap;
    };

export type EgressProveResponse =
  | { readonly kind: "egress-prove"; readonly ok: true; readonly proof: EgressProof }
  | {
      readonly kind: "egress-prove";
      readonly ok: false;
      readonly reason: EgressFailure;
      readonly scopeGap?: ScopeGap;
    };

/** A ledger id from a page script: absent, or a non-negative integer. */
function isOptionalLedgerId(v: unknown): boolean {
  return v === undefined || (typeof v === "number" && Number.isInteger(v) && v >= 0);
}

export function isEgressWindowRequest(v: unknown): v is EgressWindowRequest {
  return isObject(v) && v["kind"] === "egress-window" && isOptionalLedgerId(v["before"]);
}

/**
 * Is this a well-formed successful window response?
 *
 * `sendMessage` is typed `unknown` at the seam, and a hand-rolled
 * `typeof res === "object"` check does NOT reject `null` — `typeof null` is
 * `"object"`, so a null reply reached `res.kind` and threw. A malformed success
 * (`ok: true` with no partition) threw at the destructure instead.
 */
export function isEgressWindowSuccess(
  v: unknown,
): v is Extract<EgressWindowResponse, { ok: true }> {
  if (!isObject(v) || v["kind"] !== "egress-window" || v["ok"] !== true) {
    return false;
  }
  const partition = v["partition"];
  if (!isObject(partition)) {
    return false;
  }
  for (const bucket of ["ours", "others", "unattributable"]) {
    if (!Array.isArray(partition[bucket])) {
      return false;
    }
  }
  return typeof v["rowsTruncated"] === "boolean" && isObject(v["outcomes"]);
}

export function isEgressVerifyRequest(v: unknown): v is EgressVerifyRequest {
  return isObject(v) && v["kind"] === "egress-verify";
}

export function isEgressProveRequest(v: unknown): v is EgressProveRequest {
  return (
    isObject(v) &&
    v["kind"] === "egress-prove" &&
    isOptionalLedgerId(v["since"]) &&
    isOptionalLedgerId(v["until"])
  );
}
