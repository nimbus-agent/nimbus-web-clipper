import {
  CLIP_ERROR_TEXT,
  NOT_PAIRED_TEXT,
  QUEUED_TEXT,
  RATE_LIMITED_TEXT,
  UNAUTHORIZED_TEXT,
  UNREACHABLE_TEXT,
} from "./clip-messages.ts";
import type { ClipResponse } from "./messages.ts";

const MAX_URL_UNITS = 2048;
const MAX_TITLE_UNITS = 300;

export const PDF_LOCAL_TEXT =
  "Nimbus can only clip PDFs from the web, not ones saved on this computer.";
export const PDF_SELECTION_TEXT = "Selecting text in a PDF can't be clipped — use Clip page.";
export const PDF_DOWNLOADING_TEXT = "Nimbus is downloading the PDF…";
export const PDF_CONFIRM_TEXT = "Nimbus will download this PDF and save its text:";
export const PDF_SCOPE_HOTKEY_TEXT =
  "Nimbus needs the pdf permission — saved as a bookmark. Clip from the toolbar button to see how to grant it.";

/** True when the URL's last path segment, percent-decoded, ends in `.pdf`. */
export function isPdfPath(url: string): boolean {
  let segment: string;
  try {
    const path = new URL(url).pathname;
    segment = path.slice(path.lastIndexOf("/") + 1);
  } catch {
    return false;
  }
  try {
    segment = decodeURIComponent(segment);
  } catch {
    // keep the raw segment
  }
  return segment.toLowerCase().endsWith(".pdf");
}

export function stripFragment(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.href;
  } catch {
    return url;
  }
}

/** The URL sent to the PDF route: no fragment, and null when unparseable or too long. */
export function pdfRequestUrl(url: string): string | null {
  try {
    new URL(url);
  } catch {
    return null;
  }
  const stripped = stripFragment(url);
  return stripped.length > MAX_URL_UNITS ? null : stripped;
}

export function clampPdfTitle(title: string): string | undefined {
  const t = title.trim();
  if (t === "") {
    return undefined;
  }
  if (t.length <= MAX_TITLE_UNITS) {
    return t;
  }
  const last = t.codePointAt(MAX_TITLE_UNITS - 1);
  const isHighSurrogate =
    last !== undefined && (last > 0xffff || (last >= 0xd800 && last <= 0xdbff));
  return t.slice(0, isHighSurrogate ? MAX_TITLE_UNITS - 1 : MAX_TITLE_UNITS);
}

export type PdfDetection = "pdf" | "local-pdf" | "not-pdf" | "unknown";

const PDF_CONTENT_TYPE = "application/pdf";

function classifyHttpPdf(url: string, probe: string | null): PdfDetection {
  if (probe === null) {
    return isPdfPath(url) ? "pdf" : "unknown";
  }
  return probe === PDF_CONTENT_TYPE ? "pdf" : "not-pdf";
}

function classifyFilePdf(url: string, probe: string | null): PdfDetection {
  const isPdf = probe === null ? isPdfPath(url) : probe === PDF_CONTENT_TYPE;
  return isPdf ? "local-pdf" : "not-pdf";
}

/** The spec's detection table. The caller has already refused restricted schemes. */
export function classifyPdf(url: string, probe: string | null): PdfDetection {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return "not-pdf";
  }
  if (protocol === "http:" || protocol === "https:") {
    return classifyHttpPdf(url, probe);
  }
  if (protocol === "file:") {
    return classifyFilePdf(url, probe);
  }
  return "not-pdf";
}

export type PdfClipError =
  | "busy"
  | "rate_limited"
  | "unauthorized"
  | "not_paired"
  | "unreachable"
  | "timeout"
  | "tab_changed"
  | "server_error"
  | "auth_required"
  | "not_pdf"
  | "no_text"
  | "extract_failed"
  | "too_large"
  | "fetch_failed"
  | "host_not_allowed"
  | "proxy_configured"
  | "extract_unavailable"
  | "insufficient_scope"
  | "unsupported"
  | "url_too_long";

/** Non-bookmark rows carry the whole line; bookmark rows carry the reason. */
export const PDF_CLIP_ERRORS: Record<
  PdfClipError,
  { readonly bookmark: boolean; readonly text: string }
> = {
  busy: {
    bookmark: false,
    text: "Nimbus is reading another PDF — try again in a few seconds.",
  },
  rate_limited: {
    bookmark: false,
    text: "Too many PDF clips in a minute — try again shortly.",
  },
  unauthorized: { bookmark: false, text: UNAUTHORIZED_TEXT },
  not_paired: { bookmark: false, text: NOT_PAIRED_TEXT },
  unreachable: { bookmark: false, text: UNREACHABLE_TEXT },
  timeout: {
    bookmark: false,
    text: "Nimbus didn't answer in time — the PDF may still be saved; check again in a minute.",
  },
  tab_changed: {
    bookmark: false,
    text: "The tab changed before the clip was sent — nothing was saved.",
  },
  server_error: { bookmark: false, text: "Nimbus had an error saving this PDF." },
  auth_required: { bookmark: true, text: "This PDF needs a sign-in." },
  not_pdf: {
    bookmark: true,
    text: "The site sent a web page, not the PDF (often a sign-in page).",
  },
  no_text: { bookmark: true, text: "This PDF has no text to read (it may be a scan)." },
  extract_failed: { bookmark: true, text: "Nimbus couldn't read this PDF." },
  too_large: { bookmark: true, text: "This PDF is over 10 MB." },
  fetch_failed: { bookmark: true, text: "Nimbus couldn't download this PDF." },
  host_not_allowed: {
    bookmark: true,
    text: "Nimbus only downloads PDFs from public https sites, or hosts listed under [clips] pdf_hosts in nimbus.toml.",
  },
  proxy_configured: {
    bookmark: true,
    text: "Nimbus can't download PDFs while it runs behind a proxy.",
  },
  extract_unavailable: {
    bookmark: true,
    text: "This Nimbus can't read PDFs safely here (it needs its sandbox).",
  },
  insufficient_scope: {
    bookmark: true,
    text: "Nimbus needs the pdf permission to save PDF text.",
  },
  unsupported: {
    bookmark: true,
    text: "Your Nimbus doesn't read PDFs yet — updating it adds PDF text.",
  },
  url_too_long: {
    bookmark: true,
    text: "This PDF's address is too long for Nimbus to download.",
  },
};

export type PdfClipSuccess = {
  status: "created" | "updated";
  pages: number;
  truncated: boolean;
};

export function isPdfClipSuccess(v: unknown): v is PdfClipSuccess {
  if (typeof v !== "object" || v === null) {
    return false;
  }
  const o = v as Record<string, unknown>;
  return (
    (o.status === "created" || o.status === "updated") &&
    typeof o.pages === "number" &&
    Number.isInteger(o.pages) &&
    o.pages >= 0 &&
    typeof o.truncated === "boolean"
  );
}

/** The gateway's 200 body: the success shape plus the item id. */
export function isPdfClipWireSuccess(v: unknown): v is PdfClipSuccess & { id: string } {
  return isPdfClipSuccess(v) && typeof (v as { id?: unknown }).id === "string";
}

export function isPdfClipError(v: unknown): v is PdfClipError {
  return typeof v === "string" && Object.hasOwn(PDF_CLIP_ERRORS, v);
}

export function pdfSuccessLine(s: PdfClipSuccess): string {
  const verb = s.status === "updated" ? "Updated PDF text in Nimbus" : "Saved PDF text to Nimbus";
  const pages = s.pages === 1 ? "1 page" : `${s.pages} pages`;
  return `${verb} (${pages})${s.truncated ? " — the first part only." : "."}`;
}

/** The bookmark's own outcome, in the order the clip wording is checked everywhere. */
export function bookmarkOutcomeLine(res: ClipResponse): string {
  if (res.ok) {
    return res.status === "updated" ? "Updated the bookmark." : "Saved as a bookmark.";
  }
  if (res.reason === "rate_limited") {
    return RATE_LIMITED_TEXT;
  }
  if (res.queued === true) {
    return QUEUED_TEXT;
  }
  return CLIP_ERROR_TEXT[res.reason] ?? "Couldn't save this page.";
}

export function pdfFailureLine(error: PdfClipError, bookmark: ClipResponse | null): string {
  const row = PDF_CLIP_ERRORS[error];
  if (!row.bookmark) {
    return row.text;
  }
  const outcome = bookmark === null ? "Couldn't save a bookmark." : bookmarkOutcomeLine(bookmark);
  return `${row.text} ${outcome}`;
}
