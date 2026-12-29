/** Sending a clip: the captured page, or the PDF the tab shows. */

import { isTagsField } from "../clip.ts";
import { isObject } from "../is-object.ts";
import {
  isPdfClipError,
  isPdfClipSuccess,
  type PdfClipError,
  type PdfClipSuccess,
} from "../pdf.ts";
import type { CaptureResult, ClipError, ScopeGap } from "../types.ts";
import { isCaptureResult } from "./capture.ts";
import { isScopeGap } from "./shared-guards.ts";

export interface ClipRequest {
  readonly kind: "clip";
  readonly capture: CaptureResult;
  /** Absent: the clip names no tags, and the gateway keeps the ones the saved copy has. Empty: remove them. */
  readonly tags?: readonly string[];
}

export interface ClipPdfRequest {
  readonly kind: "clip-pdf";
  readonly tabId: number;
  /** The fragment-free URL the user confirmed; the worker refuses a tab that has moved. */
  readonly expectedUrl: string;
  /** Absent: the clip names no tags, and the gateway keeps the ones the saved copy has. Empty: remove them. */
  readonly tags?: readonly string[];
}

/**
 * The in-page panel asking to save the PDF its own tab shows. It
 * carries no tab id and no URL to clip: the worker takes both from the sender
 * and the tab, and `expectedUrl` is only the page the user was looking at.
 */
export interface ClipPdfPageRequest {
  readonly kind: "clip-pdf-page";
  readonly expectedUrl: string;
}

export type ClipResponse =
  | {
      readonly kind: "clip";
      readonly ok: true;
      readonly status: "created" | "updated";
      readonly bookmarked: boolean;
    }
  | {
      readonly kind: "clip";
      readonly ok: false;
      readonly reason: ClipError;
      readonly queued?: boolean;
      /** Number displaced and the oldest title. Never include clip bodies. */
      readonly dropped?: { readonly count: number; readonly title: string };
    };

export type ClipPdfResponse =
  | { readonly kind: "clip-pdf"; readonly ok: true; readonly success: PdfClipSuccess }
  | {
      readonly kind: "clip-pdf";
      readonly ok: false;
      readonly reason: PdfClipError;
      readonly bookmark?: ClipResponse;
      readonly scopeGap?: ScopeGap;
    };

export function isClipRequest(v: unknown): v is ClipRequest {
  return (
    isObject(v) && v["kind"] === "clip" && isCaptureResult(v["capture"]) && isTagsField(v["tags"])
  );
}

export function isClipResponse(v: unknown): v is ClipResponse {
  if (!isObject(v) || v["kind"] !== "clip") {
    return false;
  }
  if (v["ok"] === true) {
    return (
      v["dropped"] === undefined &&
      (v["status"] === "created" || v["status"] === "updated") &&
      typeof v["bookmarked"] === "boolean"
    );
  }
  const dropped = v["dropped"];
  return (
    v["ok"] === false &&
    typeof v["reason"] === "string" &&
    (v["queued"] === undefined || typeof v["queued"] === "boolean") &&
    (dropped === undefined ||
      (v["queued"] === true &&
        isObject(dropped) &&
        typeof dropped["title"] === "string" &&
        typeof dropped["count"] === "number" &&
        Number.isSafeInteger(dropped["count"]) &&
        dropped["count"] > 0))
  );
}

export function isClipPdfRequest(v: unknown): v is ClipPdfRequest {
  return (
    isObject(v) &&
    v["kind"] === "clip-pdf" &&
    typeof v["tabId"] === "number" &&
    Number.isInteger(v["tabId"]) &&
    typeof v["expectedUrl"] === "string" &&
    isTagsField(v["tags"])
  );
}

export function isClipPdfPageRequest(v: unknown): v is ClipPdfPageRequest {
  return isObject(v) && v["kind"] === "clip-pdf-page" && typeof v["expectedUrl"] === "string";
}

/** The request as the worker uses it: the two known fields, nothing a sender added. */
export function rebuildClipPdfPageRequest(r: ClipPdfPageRequest): ClipPdfPageRequest {
  return { kind: "clip-pdf-page", expectedUrl: r.expectedUrl };
}

export function isClipPdfResponse(v: unknown): v is ClipPdfResponse {
  if (!isObject(v) || v["kind"] !== "clip-pdf") {
    return false;
  }
  if (v["ok"] === true) {
    return isPdfClipSuccess(v["success"]);
  }
  return (
    v["ok"] === false &&
    isPdfClipError(v["reason"]) &&
    (v["bookmark"] === undefined || isClipResponse(v["bookmark"])) &&
    (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
  );
}
