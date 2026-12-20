// src/capture/capture-in-page.ts
import { isProbablyReaderable, Readability } from "@mozilla/readability";
import {
  type CanonicalRejection,
  type CanonicalResult,
  declaredCanonicalHref,
  resolveCanonical,
} from "../shared/canonical.ts";
import { wantedLanguages } from "../shared/transcript-lang.ts";
import type {
  CaptureFallback,
  CaptureResult,
  ClipSource,
  TranscriptSource,
} from "../shared/types.ts";
import { fallbackBody } from "./fallback.ts";
import { isRendered, isThin, readFullPageText, readVisibleText } from "./full-page.ts";
import { chooseTrack, mainVideo, preferredTrack, readTrack, trackSeam } from "./html5-track.ts";
import { gatherLandmarks, type Landmarks, mainSection } from "./main-section.ts";
import { parsePublishedAt, readPageMeta } from "./page-meta.ts";
import { SETTLE_MAX_MS, SETTLE_QUIET_MS, waitForSettle } from "./settle.ts";
import { cleanCueText, joinTranscript } from "./transcript-text.ts";
import {
  isWatchPage,
  readYoutubeTranscript,
  rememberTranscript,
  sameTexts,
  type TranscriptMemory,
  videoIdOf,
} from "./youtube-transcript.ts";

/** The most one transcript attempt may wait, in ms. */
const TRANSCRIPT_WAIT_MS = 5_000;
/**
 * How long YouTube's transcript panel must hold still before it is read, in
 * ms: its segment count on the default read, its segment texts on a language
 * switch and its restore.
 */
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

/** A Readability parse: its metadata, and the title and text the chain reads. */
interface ReadabilityArticle extends ReadabilityMeta {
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

/** Whether the page moved away from `start` (a fragment-only change is not a move). */
function hasMoved(start: PageContext): boolean {
  return withoutFragment(location.href) !== withoutFragment(start.url);
}

/**
 * A text clip: the article, a fallback's visible text, or the full shape's page.
 * Source and title as for an article — Readability's where a parse produced
 * them, the page's own otherwise (`article` is `null` on the full shape).
 */
function textResult(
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

/**
 * Waits for a still-rendering page to settle, then reads its context again — a
 * hydrating app often fills in its title, canonical and meta late. `null` when
 * the page moved during the wait: the caller files the NEW page's bookmark.
 * Otherwise the fresh context, at the start URL.
 */
async function settledContext(start: PageContext): Promise<PageContext | null> {
  await waitForSettle(document, { quietMs: SETTLE_QUIET_MS, maxMs: SETTLE_MAX_MS });
  return hasMoved(start) ? null : { ...readPageContext(), url: start.url };
}

/**
 * The result of a transcript attempt that waited. The page is read AGAIN: an
 * SPA navigation during the wait (YouTube moving to the next video) means the
 * pieces belong to a page that is no longer there, so the result is the NEW
 * page's bookmark — its address is what `captureTab`'s url-changed check needs
 * to see. A fragment-only change (a chapter or timestamp link) is not a move;
 * the result then keeps the start URL. Otherwise the joined pieces, or `null`
 * when there are none — the caller decides what a page with no transcript gets.
 */
function afterTranscriptWait(
  start: PageContext,
  pieces: readonly string[],
  source: TranscriptSource,
  lang?: string,
): CaptureResult | null {
  if (hasMoved(start)) {
    return fallbackFor(readPageContext(), null);
  }
  const body = joinTranscript(pieces);
  if (body === "") {
    return null;
  }
  return {
    url: start.url,
    ...start.canonicalPart,
    ...sourcePart(pageOnly(lang === undefined ? start.pageMeta : { ...start.pageMeta, lang })),
    // The page's own title (YouTube's "<video> - YouTube"), as for every page.
    title: document.title,
    mode: "article",
    body,
    readableFound: true,
    transcript: source,
  };
}

/**
 * The page's main video's caption track, when neither an article nor a main
 * section was found (see `pick`). `null` when there is no track (a null
 * `trackSeam` — no `TextTrack` behind the element — is none) or it gave no
 * transcript and the page did not move: the chain then goes on to the main
 * section and the page text.
 */
async function captureTrack(
  ctx: PageContext,
  interactive: boolean,
  wanted: readonly string[],
): Promise<CaptureResult | null> {
  const video = mainVideo(document);
  if (video === null) {
    return null;
  }
  const preferred = preferredTrack(video, wanted);
  if (preferred !== null) {
    const pieces = await readElementTrack(preferred, interactive);
    const lang = preferred.getAttribute("srclang")?.trim() || undefined;
    const result = pieces === null ? null : afterTranscriptWait(ctx, pieces, "track", lang);
    if (result !== null) {
      return result;
    }
  }
  const track = chooseTrack(video, document.documentElement.lang);
  if (track === null || track === preferred) {
    return null;
  }
  const pieces = await readElementTrack(track, interactive);
  return pieces === null ? null : afterTranscriptWait(ctx, pieces, "track");
}

/** The cleaned cue texts of one `<track>`; `null` when no `TextTrack` is behind it. */
async function readElementTrack(
  track: HTMLTrackElement,
  interactive: boolean,
): Promise<string[] | null> {
  const seam = trackSeam(track);
  if (seam === null) {
    return null;
  }
  return readTrack(seam, { interactive, timeoutMs: TRANSCRIPT_WAIT_MS, clean: cleanCueText });
}

/** No article and no transcript: the main section's visible text, the page's, or the bookmark. */
function captureVisible(ctx: PageContext, article: ReadabilityArticle | null): CaptureResult {
  const main = mainSection(document);
  if (main !== null) {
    return textResult(ctx, article, main.text, "main");
  }
  const page = readFullPageText(document);
  return page === "" ? fallbackFor(ctx, article) : textResult(ctx, article, page, "page");
}

/** Readability on a clone of the page, as it stands now. */
function parseReadable(): ReadabilityArticle | null {
  // Readability mutates the DOM it parses — give it a clone. document.cloneNode(true)
  // is Mozilla's documented entry: `new Readability(document.cloneNode(true)).parse()`.
  const clone = document.cloneNode(true) as Document;
  return new Readability(clone).parse();
}

function readableText(article: ReadabilityArticle | null): string {
  return article?.textContent?.trim() ?? "";
}

/**
 * Readability's own failure bar (its default `charThreshold`): a parse with
 * less text than this is, by Readability's logic, the longest of its failed
 * attempts — on a page that is not an article, usually a footer, a banner or a
 * status line.
 */
const READABILITY_FAILED_BELOW = 500;

/**
 * Whether the page reads as an article: Readability's own `isProbablyReaderable`
 * (the cue Firefox uses to offer Reader View), with "visible" meaning rendered,
 * as everywhere else in the chain — a paragraph a stylesheet hides does not vote.
 */
function isReaderable(): boolean {
  return isProbablyReaderable(document, {
    visibilityChecker: (node) => node instanceof HTMLElement && isRendered(node),
  });
}

/** What the readable shape found on the page, before the track and the page text. */
interface Pick {
  readonly readerable: boolean;
  /** The parse, for its title and metadata, whichever text is saved. */
  readonly article: ReadabilityArticle | null;
  /** The text to save — the article's, or the main section's — or `null` for none yet. */
  readonly found: { readonly body: string; readonly fallback: "main" | undefined } | null;
  /** The page's mains and articles, gathered once — only on a page that is not readerable. */
  readonly landmarks?: Landmarks;
}

/**
 * The article or the main section. A readerable page keeps Readability's
 * article, unless it is thin. On a page that is not, Readability's text is the
 * whole body or a stray paragraph, so the main section wins outright; with no
 * main section, Readability's text counts only when the page has no `main` /
 * `[role="main"]` element at all and the text clears Readability's own failure bar.
 */
function pick(): Pick {
  const readerable = isReaderable();
  const article = parseReadable();
  const text = readableText(article);
  if (readerable) {
    return {
      readerable,
      article,
      found: isThin(text) ? null : { body: text, fallback: undefined },
    };
  }
  // One composed walk serves the main section, the "marks a main" test, and
  // `stillRendering`'s "main still loading" test.
  const landmarks = gatherLandmarks(document);
  const main = mainSection(document, landmarks);
  if (main !== null) {
    return { readerable, article, found: { body: main.text, fallback: "main" }, landmarks };
  }
  // A page that marks a main section, even one too thin or hidden to count, has
  // said where its content is: Readability's text there is its chrome.
  const passes =
    !hasMainElement(landmarks) && text.replace(/\s+/g, " ").length >= READABILITY_FAILED_BELOW;
  return {
    readerable,
    article,
    found: passes ? { body: text, fallback: undefined } : null,
    landmarks,
  };
}

/**
 * Whether the page has any `main` / `[role="main"]` element, rendered or not —
 * inside an open shadow root too.
 */
function hasMainElement(landmarks: Landmarks): boolean {
  return landmarks.mains.length > 0;
}

/**
 * Whether the page has a `main` / `[role="main"]` and every one of them is
 * still thin: an app whose chrome rendered first while its content loads.
 */
function mainStillLoading(landmarks: Landmarks): boolean {
  const { mains } = landmarks;
  return mains.length > 0 && mains.every((el) => isThin(readVisibleText(el)));
}

/**
 * Whether an interactive capture should wait for the page to settle: nothing
 * found yet, or a page that is not an article whose main section has not
 * rendered its content yet.
 */
function stillRendering(p: Pick): boolean {
  return (
    p.found === null ||
    (!p.readerable && p.landmarks !== undefined && mainStillLoading(p.landmarks))
  );
}

/**
 * The readable shape: the article or, on a page that is not one, the main
 * section (see `pick`); when interactive and the page is still rendering, the
 * same once it settles; else the caption track, the main section, the page
 * text, and the bookmark, in that order. A non-interactive capture never waits.
 */
async function captureReadable(
  start: PageContext,
  interactive: boolean,
  wanted: readonly string[],
): Promise<CaptureResult> {
  let ctx = start;
  let picked = pick();
  if (interactive && stillRendering(picked)) {
    const settled = await settledContext(start);
    if (settled === null) {
      return fallbackFor(readPageContext(), null);
    }
    ctx = settled;
    picked = pick();
  }
  const { article, found } = picked;
  if (found !== null) {
    return textResult(ctx, article, found.body, found.fallback);
  }
  // A page whose article or main section is found keeps it, video or not; only
  // a page with neither has its caption track read.
  // The track wait can take seconds, so the main section is looked for afresh:
  // a `<main>` the page rendered meanwhile must count.
  return (await captureTrack(ctx, interactive, wanted)) ?? captureVisible(ctx, article);
}

/**
 * The full shape: the page's visible text, read again once the page settles
 * when it is thin and the capture interactive. No Readability parse, so only the
 * page's own tags; no `fallback` marker — the user asked for the whole page.
 */
async function captureFullPage(start: PageContext, interactive: boolean): Promise<CaptureResult> {
  let ctx = start;
  let text = readFullPageText(document);
  if (interactive && isThin(text)) {
    const settled = await settledContext(start);
    if (settled === null) {
      return fallbackFor(readPageContext(), null);
    }
    ctx = settled;
    text = readFullPageText(document);
  }
  return text === "" ? fallbackFor(ctx, null) : textResult(ctx, null, text);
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

/** The page's `transcriptLang` setting as the worker sent it, untouched. */
function transcriptLangOf(opts: unknown): unknown {
  return typeof opts === "object" && opts !== null && "transcriptLang" in opts
    ? opts.transcriptLang
    : undefined;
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
  const wanted = interactive ? wantedLanguages(transcriptLangOf(opts), navigator.languages) : [];

  // A watch page's own text (comments, recommendations) is never what the user
  // means, in either shape: the transcript, or the bookmark.
  if (isWatchPage(location)) {
    const videoId = videoIdOf(url);
    const read = await readYoutubeTranscript(document, {
      interactive,
      timeoutMs: TRANSCRIPT_WAIT_MS,
      settleMs: YOUTUBE_SETTLE_MS,
      videoId,
      last: captureGlobal.__nimbusYoutubeLast,
      wanted,
    });
    const result =
      afterTranscriptWait(ctx, read.pieces, "youtube", read.lang) ?? fallbackFor(ctx, null);
    if (result.transcript === "youtube") {
      // After a switch, both reads: the panel may be left holding either.
      const switched = sameTexts(read.pieces, read.defaultPieces) ? undefined : read.pieces;
      captureGlobal.__nimbusYoutubeLast = rememberTranscript(videoId, read.defaultPieces, switched);
    }
    return result;
  }

  return shape === "full"
    ? captureFullPage(ctx, interactive)
    : captureReadable(ctx, interactive, wanted);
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
  const interactive = isInteractive(opts);
  if (mode !== "article" || !interactive) {
    return capture(mode, shape, opts);
  }
  // A previous build's value (a lone promise) is not a slot map: start afresh.
  if (!(captureGlobal.__nimbusCaptureInFlight instanceof Map)) {
    captureGlobal.__nimbusCaptureInFlight = new Map();
  }
  const inFlight = captureGlobal.__nimbusCaptureInFlight;
  const shapeKey = shape === "full" ? "full" : "readable";
  const key = isWatchPage(location) ? "watch" : shapeKey;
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
