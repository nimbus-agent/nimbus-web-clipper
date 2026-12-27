/** What is read off the page before anything else, and whether the page has moved on since. */

import {
  type CanonicalRejection,
  type CanonicalResult,
  declaredCanonicalHref,
  resolveCanonical,
} from "../../shared/canonical.ts";
import type { ClipSource } from "../../shared/types.ts";
import { readPageMeta } from "../page-meta.ts";
import { SETTLE_MAX_MS, SETTLE_QUIET_MS, waitForSettle } from "../settle.ts";
import { isWatchPage, videoIdOf } from "../youtube-transcript.ts";

/**
 * Whether a watch page's head still describes the previous video: YouTube is a
 * single-page app and need not refresh `<link rel=canonical>` or `og:url` on an
 * in-app navigation. Either one naming another `v` than the address bar's means
 * the canonical and the video-specific page meta are someone else's, and a clip
 * filed under them would overwrite the previous video's.
 */
export function staleWatchHead(doc: Document, pageUrl: string): boolean {
  const page = new URL(pageUrl);
  if (!isWatchPage(page)) return false;
  const v = page.searchParams.get("v");
  const ogUrl = doc.querySelector('meta[property="og:url" i]')?.getAttribute("content")?.trim();
  return [declaredCanonicalHref(doc), ogUrl].some(
    (href) => href !== undefined && href !== "" && videoIdOf(href, pageUrl) !== v,
  );
}

/** Of a stale watch head's meta, only what is true of the whole site survives. */
function siteWide(meta: ClipSource): ClipSource {
  return {
    ...(meta.siteName === undefined ? {} : { siteName: meta.siteName }),
    ...(meta.lang === undefined ? {} : { lang: meta.lang }),
  };
}

export function metaDescription(doc: Document): string | undefined {
  const el = doc.querySelector('meta[name="description"]');
  const content = el?.getAttribute("content") ?? undefined;
  return content !== undefined && content.trim() !== "" ? content : undefined;
}

/**
 * The canonical fields a capture carries: the resolved address, the refusal
 * reason, or neither. Spread into the result, so "none" contributes no key at
 * all rather than an explicit `undefined` — `exactOptionalPropertyTypes` treats
 * those as different things.
 */
function canonicalPartOf(
  canonical: CanonicalResult,
): { canonicalUrl: string } | { canonicalRejected: CanonicalRejection } | Record<string, never> {
  if (canonical.kind === "resolved") {
    return { canonicalUrl: canonical.url };
  }
  if (canonical.kind === "rejected") {
    return { canonicalRejected: canonical.reason };
  }
  return {};
}

export type CanonicalPart = ReturnType<typeof canonicalPartOf>;

/** What a capture reads off the page before anything else: re-read after a wait. */
export interface PageContext {
  readonly url: string;
  readonly title: string;
  readonly canonicalPart: CanonicalPart;
  readonly pageMeta: ClipSource;
}

/** The most of a heading that stands in for a missing title. */
const HEADING_TITLE_MAX = 200;

/**
 * The first `HEADING_TITLE_MAX` units of a heading, one fewer when the cut would split a
 * surrogate pair: the title stays within the limit and is never left with half a character.
 */
function clipHeading(text: string): string {
  if (text.length <= HEADING_TITLE_MAX) return text;
  // Read at the last unit kept: a whole pair starting there reads above the basic plane, and
  // a high surrogate with no partner reads as itself. Either way the cut moves back one.
  const last = text.codePointAt(HEADING_TITLE_MAX - 1) ?? 0;
  const splitsPair = last > 0xffff || (last >= 0xd800 && last <= 0xdbff);
  return text.slice(0, splitsPair ? HEADING_TITLE_MAX - 1 : HEADING_TITLE_MAX).trim();
}

/**
 * The page's title, and for a page that has none (plain text, many generated
 * pages, a server's bare "not found") its first heading that has text, else
 * its address. The gateway refuses a clip with an empty title, so a capture
 * never carries one.
 */
export function pageTitle(doc: Document, url: string): string {
  if (doc.title.trim() !== "") return doc.title;
  for (const h of doc.querySelectorAll("h1")) {
    const text = (h.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text !== "") return clipHeading(text);
  }
  return url;
}

export function readPageContext(): PageContext {
  const url = location.href;
  const pageMeta = readPageMeta(document, url);
  const title = pageTitle(document, url);
  if (staleWatchHead(document, url)) {
    // No canonical at all: the clip falls back to the address bar.
    return { url, title, canonicalPart: {}, pageMeta: siteWide(pageMeta) };
  }
  return {
    url,
    title,
    canonicalPart: canonicalPartOf(resolveCanonical(declaredCanonicalHref(document), url)),
    pageMeta,
  };
}

/** A URL with its `#fragment` dropped: an in-page anchor is not a navigation. */
function withoutFragment(href: string): string {
  const hash = href.indexOf("#");
  return hash === -1 ? href : href.slice(0, hash);
}

/** Whether the page moved away from `start` (a fragment-only change is not a move). */
export function hasMoved(start: PageContext): boolean {
  return withoutFragment(location.href) !== withoutFragment(start.url);
}

/**
 * Waits for a still-rendering page to settle, then reads its context again — a
 * hydrating app often fills in its title, canonical and meta late. `null` when
 * the page moved during the wait: the caller files the NEW page's bookmark.
 * Otherwise the fresh context, at the start URL.
 */
export async function settledContext(start: PageContext): Promise<PageContext | null> {
  await waitForSettle(document, { quietMs: SETTLE_QUIET_MS, maxMs: SETTLE_MAX_MS });
  return hasMoved(start) ? null : { ...readPageContext(), url: start.url };
}
