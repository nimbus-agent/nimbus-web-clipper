/** The two page shapes, readable and full: which text is taken and when to wait for it. */

import { isProbablyReaderable, Readability } from "@mozilla/readability";
import type { CaptureResult } from "../../shared/types.ts";
import { isRendered, isThin, readFullPageText, readVisibleText } from "../full-page.ts";
import { gatherLandmarks, type Landmarks, mainSection } from "../main-section.ts";
import { type PageContext, readPageContext, settledContext } from "./page-context.ts";
import { fallbackFor, type ReadabilityArticle, textResult } from "./results.ts";
import { captureTrack } from "./transcripts.ts";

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
export async function captureReadable(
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
export async function captureFullPage(
  start: PageContext,
  interactive: boolean,
): Promise<CaptureResult> {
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
