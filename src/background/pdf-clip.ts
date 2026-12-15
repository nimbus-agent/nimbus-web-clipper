// src/background/pdf-clip.ts
// The PDF clip orchestrator: read the tab, post it to the gateway, and on a
// refusal the gateway's own text cannot recover from, fall back to a bookmark
// through the ordinary clip path. Pure over injected deps.

import type { ClipPdfResponse, ClipRequest, ClipResponse } from "../shared/messages.ts";
import {
  clampPdfTitle,
  classifyPdf,
  PDF_CLIP_ERRORS,
  type PdfClipError,
  type PdfDetection,
  pdfRequestUrl,
  stripFragment,
} from "../shared/pdf.ts";
import type { CaptureResult, Connection } from "../shared/types.ts";
import { withLabel } from "./http-json.ts";
import type { PdfClipBody, PdfPostResult } from "./pdf-client.ts";

export interface DetectDeps {
  probe: (tabId: number) => Promise<string | null>;
}

export async function detectPdf(
  deps: DetectDeps,
  tabId: number,
  url: string,
): Promise<PdfDetection> {
  return classifyPdf(url, await deps.probe(tabId));
}

export interface PdfClipDeps {
  getConnection: () => Promise<Connection | null>;
  recordTags: (tags: readonly string[]) => Promise<void>;
  tabInfo: (tabId: number) => Promise<{ url: string; title: string } | null>;
  postClipPdf: (origin: string, token: string, body: PdfClipBody) => Promise<PdfPostResult>;
  clip: (req: ClipRequest) => Promise<ClipResponse>;
  nowMs: () => number;
}

/** A body-less capture: the URL is the whole clip, so the index can find the page again. */
export function bookmarkCapture(url: string, title: string): CaptureResult {
  return { url, title: title.trim() || url, mode: "article", body: url, readableFound: false };
}

function refusal(reason: PdfClipError): ClipPdfResponse {
  return { kind: "clip-pdf", ok: false, reason };
}

function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** Save a bookmark row's page through the clip path; a rejection leaves it out. */
async function saveBookmark(
  deps: PdfClipDeps,
  reason: PdfClipError,
  url: string,
  title: string,
  tags: string[],
  scopeGap?: ClipPdfScopeGap,
): Promise<ClipPdfResponse> {
  let bookmark: ClipResponse | undefined;
  if (PDF_CLIP_ERRORS[reason].bookmark) {
    bookmark = await deps
      .clip({ kind: "clip", capture: bookmarkCapture(url, title), tags })
      .catch(() => undefined);
  }
  return {
    kind: "clip-pdf",
    ok: false,
    reason,
    ...(bookmark === undefined ? {} : { bookmark }),
    ...(scopeGap === undefined ? {} : { scopeGap }),
  };
}

type ClipPdfScopeGap = NonNullable<Extract<ClipPdfResponse, { ok: false }>["scopeGap"]>;

export async function clipPdf(
  deps: PdfClipDeps,
  tabId: number,
  tags: string[],
  rememberTags: boolean,
  expectedUrl?: string,
): Promise<ClipPdfResponse> {
  const conn = await deps.getConnection();
  if (conn === null) {
    return refusal("not_paired");
  }
  const tab = await deps.tabInfo(tabId);
  if (tab === null || !isWebUrl(tab.url)) {
    return refusal("tab_changed");
  }
  const bare = stripFragment(tab.url);
  if (expectedUrl !== undefined && bare !== stripFragment(expectedUrl)) {
    return refusal("tab_changed");
  }
  const url = pdfRequestUrl(tab.url);
  if (url === null) {
    return saveBookmark(deps, "url_too_long", bare, tab.title, tags);
  }
  const title = clampPdfTitle(tab.title);
  const result = await deps.postClipPdf(conn.origin, conn.token, {
    url,
    capturedAt: deps.nowMs(),
    ...(tags.length > 0 ? { tags } : {}),
    ...(title === undefined ? {} : { title }),
  });
  if (result.ok) {
    if (rememberTags && tags.length > 0) {
      await deps.recordTags(tags).catch(() => undefined);
    }
    return { kind: "clip-pdf", ok: true, success: result.value };
  }
  return saveBookmark(
    deps,
    result.reason,
    url,
    tab.title,
    tags,
    withLabel(conn.label, result.scopeGap),
  );
}
