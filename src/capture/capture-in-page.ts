// src/capture/capture-in-page.ts
import { Readability } from "@mozilla/readability";
import {
  type CanonicalRejection,
  type CanonicalResult,
  declaredCanonicalHref,
  resolveCanonical,
} from "../shared/canonical.ts";
import type { CaptureResult, ClipSource, TranscriptSource } from "../shared/types.ts";
import { fallbackBody } from "./fallback.ts";
import { readFullPageText } from "./full-page.ts";
import { chooseTrack, mainVideo, readTrack, trackSeam } from "./html5-track.ts";
import { parsePublishedAt, readPageMeta } from "./page-meta.ts";
import { cleanCueText, joinTranscript } from "./transcript-text.ts";
import {
  isWatchPage,
  readYoutubeTranscript,
  rememberTranscript,
  type TranscriptMemory,
  videoIdOf,
} from "./youtube-transcript.ts";

/** The most one transcript attempt may wait, in ms. */
const TRANSCRIPT_WAIT_MS = 5_000;
/** How long YouTube's segment count must hold still before it is read, in ms. */
const YOUTUBE_SETTLE_MS = 300;

/**
 * Whether a watch page's head still describes the previous video: YouTube is a
 * single-page app and need not refresh `<link rel=canonical>` or `og:url` on an
 * in-app navigation. Either one naming another `v` than the address bar's means
 * the canonical and the video-specific page meta are someone else's, and a clip
 * filed under them would overwrite the previous video's.
 */
function staleWatchHead(doc: Document, pageUrl: string): boolean {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return false;
  }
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

/** What a capture reads off the page before anything else: re-read after a wait. */
interface PageContext {
  readonly url: string;
  readonly title: string;
  readonly canonicalPart: CanonicalPart;
  readonly pageMeta: ClipSource;
}

function readPageContext(): PageContext {
  const url = location.href;
  const pageMeta = readPageMeta(document, url);
  if (staleWatchHead(document, url)) {
    // No canonical at all: the clip falls back to the address bar.
    return { url, title: document.title, canonicalPart: {}, pageMeta: siteWide(pageMeta) };
  }
  return {
    url,
    title: document.title,
    canonicalPart: canonicalPartOf(resolveCanonical(declaredCanonicalHref(document), url)),
    pageMeta,
  };
}

function fallbackFor(ctx: PageContext, article: ReadabilityMeta | null): CaptureResult {
  return fallbackResult(ctx.url, ctx.title, ctx.canonicalPart, ctx.pageMeta, article);
}

/** A URL with its `#fragment` dropped: an in-page anchor is not a navigation. */
function withoutFragment(href: string): string {
  const hash = href.indexOf("#");
  return hash === -1 ? href : href.slice(0, hash);
}

/**
 * The result of a transcript attempt that waited. The page is read AGAIN: an
 * SPA navigation during the wait (YouTube moving to the next video) means the
 * pieces belong to a page that is no longer there, so the result is the NEW
 * page's bookmark — its address is what `captureTab`'s url-changed check needs
 * to see. A fragment-only change (a chapter or timestamp link) is not a move;
 * the result then keeps the start URL. Otherwise the joined pieces, or `start`'s bookmark when there are none.
 */
function afterTranscriptWait(
  start: PageContext,
  pieces: readonly string[],
  source: TranscriptSource,
  article: ReadabilityMeta | null,
): CaptureResult {
  if (withoutFragment(location.href) !== withoutFragment(start.url)) {
    return fallbackFor(readPageContext(), null);
  }
  const body = joinTranscript(pieces);
  if (body === "") {
    return fallbackFor(start, article);
  }
  return {
    url: start.url,
    ...start.canonicalPart,
    ...sourcePart(pageOnly(start.pageMeta)),
    // The page's own title (YouTube's "<video> - YouTube"), as for every page.
    title: document.title,
    mode: "article",
    body,
    readableFound: true,
    transcript: source,
  };
}

/**
 * The page's main video's caption track, when Readability found nothing. A null
 * `trackSeam` (no `TextTrack` behind the element) is no track at all.
 */
async function captureTrack(
  ctx: PageContext,
  article: ReadabilityMeta | null,
  interactive: boolean,
): Promise<CaptureResult> {
  const video = mainVideo(document);
  const track = video === null ? null : chooseTrack(video, document.documentElement.lang);
  const seam = track === null ? null : trackSeam(track);
  if (seam === null) {
    return fallbackFor(ctx, article);
  }
  const pieces = await readTrack(seam, {
    interactive,
    timeoutMs: TRANSCRIPT_WAIT_MS,
    clean: cleanCueText,
  });
  return afterTranscriptWait(ctx, pieces, "track", article);
}

/**
 * `opts` comes from the worker (`runCapture`); anything but an explicit
 * `interactive: false` is interactive, the default.
 */
function isInteractive(opts: unknown): boolean {
  return !(
    typeof opts === "object" &&
    opts !== null &&
    "interactive" in opts &&
    opts.interactive === false
  );
}

async function capture(mode: string, shape?: string, opts?: unknown): Promise<CaptureResult> {
  const ctx = readPageContext();
  const { url, title, canonicalPart, pageMeta } = ctx;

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

  const interactive = isInteractive(opts);

  // A watch page's own text (comments, recommendations) is never what the user
  // means, in either shape: the transcript, or the bookmark.
  if (isWatchPage(location)) {
    const videoId = videoIdOf(url);
    const pieces = await readYoutubeTranscript(document, {
      interactive,
      timeoutMs: TRANSCRIPT_WAIT_MS,
      settleMs: YOUTUBE_SETTLE_MS,
      videoId,
      last: captureGlobal.__nimbusYoutubeLast,
    });
    const result = afterTranscriptWait(ctx, pieces, "youtube", null);
    if (result.transcript === "youtube") {
      captureGlobal.__nimbusYoutubeLast = rememberTranscript(videoId, pieces);
    }
    return result;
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
    // A page that IS an article keeps it, video or not; only a page with no
    // readable text has its caption track read.
    return captureTrack(ctx, article, interactive);
  }
  return {
    url,
    ...canonicalPart,
    ...sourcePart(mergeSource(pageMeta, article)),
    // An empty Readability title falls back to the page's, like a missing one.
    title: article?.title || title,
    mode: "article",
    body: text,
    readableFound: true,
  };
}

/**
 * The isolated world's global, which outlives each re-injection of capture.js
 * (a module-level variable would not: every injection re-runs this file).
 */
interface CaptureGlobal {
  __nimbusCapture: (mode: string, shape?: string, opts?: unknown) => Promise<CaptureResult>;
  /** In-flight interactive article runs, keyed `readable` / `full` / `watch`. */
  __nimbusCaptureInFlight: Map<string, Promise<CaptureResult>> | undefined;
  /** This document's last successful YouTube transcript read (`TranscriptMemory`). */
  __nimbusYoutubeLast: TranscriptMemory | undefined;
}

const captureGlobal = globalThis as unknown as CaptureGlobal;

/**
 * One identical article capture at a time per page: an interactive article call
 * that arrives while one of the same shape is running gets that one's result
 * rather than starting a second, which would find the first one's opened panel
 * or switched track and "restore" the wrong state. Off a watch page the slot is
 * keyed by shape (`readable` / `full`, an absent shape counting as readable), so
 * a call never gets a result made in the other shape. On a watch page both
 * shapes take the same transcript path, open and restore the same panel, and so
 * share one slot (`watch`) whatever the shape. A selection never waits and
 * touches nothing, so it neither uses nor sets a slot — it must never be handed
 * an article result. Nor does a non-interactive capture (a research brief): it
 * only reads, so it cannot disturb a run, and joining one could make it wait out
 * that run's click. A slot is cleared, by the run that owns it only, when that
 * run settles, either way, so a rejection cannot wedge the captures after it.
 */
captureGlobal.__nimbusCapture = (mode, shape, opts) => {
  if (mode !== "article" || !isInteractive(opts)) {
    return capture(mode, shape, opts);
  }
  // A previous build's value (a lone promise) is not a slot map: start afresh.
  if (!(captureGlobal.__nimbusCaptureInFlight instanceof Map)) {
    captureGlobal.__nimbusCaptureInFlight = new Map();
  }
  const inFlight = captureGlobal.__nimbusCaptureInFlight;
  const key = isWatchPage(location) ? "watch" : shape === "full" ? "full" : "readable";
  const pending = inFlight.get(key);
  if (pending !== undefined) {
    return pending;
  }
  const run = capture(mode, shape, opts).finally(() => {
    if (inFlight.get(key) === run) inFlight.delete(key);
  });
  inFlight.set(key, run);
  return run;
};
