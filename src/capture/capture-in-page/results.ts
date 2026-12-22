/** Building the capture result: the source fields, the text result and the bookmark fallback. */

import type { CaptureFallback, CaptureResult, ClipSource } from "../../shared/types.ts";
import { fallbackBody } from "../fallback.ts";
import { parsePublishedAt } from "../page-meta.ts";
import {
  type CanonicalPart,
  metaDescription,
  type PageContext,
  staleWatchHead,
} from "./page-context.ts";

/**
 * What this file needs off a Readability parse, spelled out structurally
 * rather than imported, so a nullability mismatch under `strict` cannot get
 * papered over with an `any`.
 *
 * The keys are REQUIRED and their types carry `undefined`, which is how
 * Readability declares them — not optional keys. Under
 * `exactOptionalPropertyTypes` those are different types, and `byline?:
 * string | null` would not accept what `parse()` actually returns.
 */
interface ReadabilityMeta {
  readonly byline: string | null | undefined;
  readonly siteName: string | null | undefined;
  readonly lang: string | null | undefined;
  readonly publishedTime: string | null | undefined;
}

/** A Readability parse: its metadata, and the title and text the chain reads. */
export interface ReadabilityArticle extends ReadabilityMeta {
  readonly title: string | null | undefined;
  readonly textContent: string | null | undefined;
}

function clean(v: string | null | undefined): string | undefined {
  const trimmed = v?.trim() ?? "";
  return trimmed === "" ? undefined : trimmed;
}

/**
 * Readability first, `readPageMeta` filling the gaps.
 *
 * Readability wins where it has an opinion because it already consults JSON-LD
 * and OpenGraph internally and picks between them; re-deciding that here would
 * be a second, worse ranking. It has no image field at all, so `leadImage`
 * only ever comes from the page meta.
 *
 * Returns `undefined` rather than `{}` when the page said nothing — an empty
 * object on the wire is noise the gateway would only have to strip.
 */
function mergeSource(page: ClipSource, article: ReadabilityMeta | null): ClipSource | undefined {
  const author = clean(article?.byline);
  const siteName = clean(article?.siteName);
  const lang = clean(article?.lang);
  const publishedAt = parsePublishedAt(clean(article?.publishedTime));
  const merged: ClipSource = {
    ...page,
    ...(author === undefined ? {} : { author }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    ...(siteName === undefined ? {} : { siteName }),
    ...(lang === undefined ? {} : { lang }),
  };
  return Object.keys(merged).length === 0 ? undefined : merged;
}

export function sourcePart(source: ClipSource | undefined): { source?: ClipSource } {
  return source === undefined ? {} : { source };
}

export function pageOnly(page: ClipSource): ClipSource | undefined {
  return Object.keys(page).length === 0 ? undefined : page;
}

/**
 * No usable text: the meta description, else the URL. `article` is whatever a
 * Readability parse produced — `null` on the full-page path, which runs none.
 */
function fallbackResult(
  url: string,
  title: string,
  canonicalPart: CanonicalPart,
  pageMeta: ClipSource,
  article: ReadabilityMeta | null,
): CaptureResult {
  const desc = staleWatchHead(document, url) ? undefined : metaDescription(document);
  return {
    url,
    ...canonicalPart,
    // On the readable path `article` is still in scope, and merging it costs
    // nothing since the parse is already paid for. It is worth LESS than it
    // looks, though: measured against @mozilla/readability 0.6.0, `parse()`
    // returns null outright when it finds no body — metadata included — so on a
    // genuinely unreadable page there is nothing here to merge. What this does
    // catch is the narrow case where Readability found a body and that body
    // trimmed to empty. Free, so take it; just do not read it as JSON-LD
    // coverage for hard pages.
    ...sourcePart(mergeSource(pageMeta, article)),
    title,
    mode: "article",
    body: fallbackBody(desc !== undefined ? { description: desc, url } : { url }),
    readableFound: false,
  };
}

export function fallbackFor(ctx: PageContext, article: ReadabilityMeta | null): CaptureResult {
  return fallbackResult(ctx.url, ctx.title, ctx.canonicalPart, ctx.pageMeta, article);
}

/**
 * A text clip: the article, a fallback's visible text, or the full shape's page.
 * Source and title as for an article — Readability's where a parse produced
 * them, the page's own otherwise (`article` is `null` on the full shape).
 */
export function textResult(
  ctx: PageContext,
  article: ReadabilityArticle | null,
  body: string,
  fallback?: CaptureFallback,
): CaptureResult {
  return {
    url: ctx.url,
    ...ctx.canonicalPart,
    ...sourcePart(mergeSource(ctx.pageMeta, article)),
    // An empty Readability title falls back to the page's, like a missing one.
    title: article?.title || ctx.title,
    mode: "article",
    body,
    readableFound: true,
    ...(fallback === undefined ? {} : { fallback }),
  };
}
