// src/background/pdf-client.ts
// `POST /v1/clips/pdf` — the gateway downloads a PDF itself and ingests its
// text. One exchange, one body read: the body is read ONCE, inside the timeout,
// and every status arm branches on that already-parsed body. That is why the 403
// arm does not call `scopeRefusal` (it would read the consumed body again).

import { endpointUrl } from "../shared/gateway.ts";
import { isObject } from "../shared/is-object.ts";
import { isPdfClipWireSuccess, type PdfClipError, type PdfClipSuccess } from "../shared/pdf.ts";
import { parseScopeGap, type RawScopeGap, readJson, withTimeout } from "./http-json.ts";

// Chrome stops an extension service worker whose fetch() response takes more
// than 30 s to arrive, so the client gives up first. The `timeout` line ("the PDF
// may still be saved; check again in a minute") stays true: the gateway keeps
// working after the client disconnects.
export const PDF_CLIP_TIMEOUT_MS = 25_000;

export interface PdfClipBody {
  url: string;
  capturedAt: number;
  tags?: string[];
  title?: string;
}

export type PdfPostResult =
  | { ok: true; value: PdfClipSuccess }
  | {
      ok: false;
      reason: Exclude<PdfClipError, "not_paired" | "tab_changed" | "url_too_long">;
      scopeGap?: RawScopeGap;
    };

type Failure = Extract<PdfPostResult, { ok: false }>;

function fail(reason: Failure["reason"]): Failure {
  return { ok: false, reason };
}

function errorCode(body: unknown): unknown {
  return isObject(body) ? body["error"] : undefined;
}

function forbidden(body: unknown): Failure {
  if (errorCode(body) === "host_not_allowed") return fail("host_not_allowed");
  const gap = parseScopeGap(body);
  return gap === null
    ? fail("insufficient_scope")
    : { ok: false, reason: "insufficient_scope", scopeGap: gap };
}

function unprocessable(body: unknown): Failure {
  const code = errorCode(body);
  if (code === "not_pdf" || code === "no_text") return fail(code);
  return fail("extract_failed");
}

function interpret(status: number, body: unknown): PdfPostResult {
  const code = errorCode(body);
  switch (status) {
    case 200:
      return isPdfClipWireSuccess(body)
        ? { ok: true, value: { status: body.status, pages: body.pages, truncated: body.truncated } }
        : fail("server_error");
    case 401:
      return fail("unauthorized");
    case 403:
      return forbidden(body);
    case 404:
      return fail("unsupported");
    case 413:
      return fail(code === "too_large" ? "too_large" : "server_error");
    case 422:
      return unprocessable(body);
    case 429:
      return fail(code === "busy" ? "busy" : "rate_limited");
    case 502:
      return fail(code === "auth_required" ? "auth_required" : "fetch_failed");
    case 503:
      return fail(code === "proxy_configured" ? "proxy_configured" : "extract_unavailable");
    default:
      return fail("server_error");
  }
}

export async function postClipPdf(
  origin: string,
  token: string,
  body: PdfClipBody,
  doFetch: typeof fetch = fetch,
): Promise<PdfPostResult> {
  const payload: PdfClipBody = { url: body.url, capturedAt: body.capturedAt };
  if (body.tags !== undefined) payload.tags = body.tags;
  if (body.title !== undefined) payload.title = body.title;

  return await withTimeout(PDF_CLIP_TIMEOUT_MS, async (signal): Promise<PdfPostResult> => {
    let res: Response;
    try {
      res = await doFetch(endpointUrl(origin, "clipsPdf"), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      });
    } catch {
      return fail(signal.aborted ? "timeout" : "unreachable");
    }
    const parsed = await readJson(res);
    if (signal.aborted) return fail("timeout");
    return interpret(res.status, parsed);
  });
}
