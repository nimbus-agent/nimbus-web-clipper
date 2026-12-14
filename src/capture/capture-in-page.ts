// src/capture/capture-in-page.ts
import { Readability } from "@mozilla/readability";
import {
  type CanonicalRejection,
  type CanonicalResult,
  declaredCanonicalHref,
  resolveCanonical,
} from "../shared/canonical.ts";
import type { CaptureResult, ClipSource } from "../shared/types.ts";
import { fallbackBody } from "./fallback.ts";
import { readFullPageText } from "./full-page.ts";
import { parsePublishedAt, readPageMeta } from "./page-meta.ts";

function metaDescription(doc: Document): string | undefined {
  const el = doc.querySelector('meta[name="description"]');
  const content = el?.getAttribute("content") ?? undefined;
  return content !== undefined && content.trim() !== "" ? content : undefined;
}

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

function sourcePart(source: ClipSource | undefined): { source?: ClipSource } {
  return source === undefined ? {} : { source };
}

function pageOnly(page: ClipSource): ClipSource | undefined {
  return Object.keys(page).length === 0 ? undefined : page;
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

type CanonicalPart = ReturnType<typeof canonicalPartOf>;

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
  const desc = metaDescription(document);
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

/** The page's visible text; no Readability parse, so only the page's own tags. */
function captureFullPage(
  url: string,
  title: string,
  canonicalPart: CanonicalPart,
  pageMeta: ClipSource,
): CaptureResult {
  const text = readFullPageText(document);
  if (text === "") {
    return fallbackResult(url, title, canonicalPart, pageMeta, null);
  }
  return {
    url,
    ...canonicalPart,
    ...sourcePart(mergeSource(pageMeta, null)),
    title,
    mode: "article",
    body: text,
    readableFound: true,
  };
}

function capture(mode: string, shape?: string): CaptureResult {
  const url = location.href;
  const title = document.title;
  const canonicalPart = canonicalPartOf(resolveCanonical(declaredCanonicalHref(document), url));
  const pageMeta = readPageMeta(document, url);

  if (mode === "selection") {
    const body = (window.getSelection()?.toString() ?? "").trim();
    // No Readability parse on this path — it returns before one happens — so
    // the page's own tags are all there is to go on.
    return {
      url,
      ...canonicalPart,
      ...sourcePart(pageOnly(pageMeta)),
      title,
      mode: "selection",
      body,
      readableFound: body !== "",
    };
  }

  if (shape === "full") {
    return captureFullPage(url, title, canonicalPart, pageMeta);
  }

  // Readability mutates the DOM it parses — give it a clone. document.cloneNode(true)
  // is Mozilla's documented entry: `new Readability(document.cloneNode(true)).parse()`.
  const clone = document.cloneNode(true) as Document;
  const article = new Readability(clone).parse();
  const text = article?.textContent?.trim() ?? "";
  if (text === "") {
    return fallbackResult(url, title, canonicalPart, pageMeta, article);
  }
  const articleTitle = article?.title;
  return {
    url,
    ...canonicalPart,
    ...sourcePart(mergeSource(pageMeta, article)),
    title:
      articleTitle !== undefined && articleTitle !== null && articleTitle !== ""
        ? articleTitle
        : title,
    mode: "article",
    body: text,
    readableFound: true,
  };
}

(
  globalThis as unknown as {
    __nimbusCapture: (mode: string, shape?: string) => CaptureResult;
  }
).__nimbusCapture = capture;
