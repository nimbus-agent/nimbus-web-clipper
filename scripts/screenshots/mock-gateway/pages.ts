// The pages the mock serves to be clipped: the sample articles, the video
// fixtures and the hard-pages corpus.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * `canonicalHref` is parametric so the "good" and "bad" sample pages below
 * cannot drift from each other in anything but the one line that matters.
 *
 * The default page's declaration is deliberately **relative** (`/sample`),
 * not an absolute `http://127.0.0.1/sample` pinned to port 80. The mock
 * listens on an ephemeral port, so a port-80 declaration is cross-origin to
 * whatever port the mock actually bound — after Task 1's `resolveCanonical`
 * that is a REJECTION, not the resolved value every e2e spec that touches
 * this page expects. A relative href instead resolves correctly against
 * whatever port the mock lands on, and it is what exercises the
 * absolutise-against-the-page-URL path — the exact bug this slice exists to
 * fix — on every run rather than a rejection nothing asserts on.
 *
 * The same reasoning governs `og:image` below: it is relative for the same
 * ephemeral-port reason, and it is what gives `test/e2e/metadata.e2e.ts` an
 * absolutise path to assert on in a real browser.
 *
 * Its paragraphs are long enough for `isProbablyReaderable` to call it an
 * article, so a readable clip of it is Readability's article — two short
 * paragraphs alone would not be, and would be clipped as the page's text (see
 * docs/architecture/hard-pages.md, "Hard pages").
 */
function samplePage(canonicalHref: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Designing local-first software</title>
  <link rel="canonical" href="${canonicalHref}" />
  <meta name="author" content="Ada Lovelace" />
  <meta property="og:site_name" content="Example Journal" />
  <meta property="article:published_time" content="2024-03-11T09:30:00Z" />
  <meta property="og:image" content="/img/hero.jpg" />
</head>
<body style="max-width:680px;margin:40px auto;font:16px/1.6 system-ui,sans-serif">
  <h1>Designing local-first software</h1>
  <p>Local-first software keeps your data on your own machine while still
  supporting collaboration and sync. This sample page exists so the related
  panel has a real article context to render against.</p>
  <p>The extension reads the page title and canonical URL, asks the local Nimbus
  gateway for related items, and shows them in an on-demand side panel.</p>
  <p>Because the primary copy lives on the device, the network becomes an
  optimisation rather than a dependency: reading, searching and editing all keep
  working on a train or in a basement, and a sync engine reconciles the copies
  later, merging the rare edits that collide by rules the user can understand.</p>
</body>
</html>
`;
}

const SAMPLE_PAGE = samplePage("/sample");

/**
 * Same body, a canonical declared for a different origin entirely —
 * `resolveCanonical` refuses this as `cross-origin`. Exists so
 * `test/e2e/canonical.e2e.ts` can assert the refusal path against a real
 * page in a real browser, the one thing the unit tests (which drive
 * `capture-in-page.ts`/`panel-in-page.ts` through jsdom, not a live DOM) do
 * not cover.
 */
const SAMPLE_PAGE_BAD_CANONICAL = samplePage("https://elsewhere.example/stolen");

/**
 * A page whose readable article and whole-page text differ, for
 * `test/e2e/capture-shape.e2e.ts`: a long `<article>` Readability keeps, a
 * short sidebar it drops (the full-page shape keeps it), a `<script>` and a
 * `display:none` block neither shape may send.
 */
const SHAPE_PARAGRAPH =
  "Local-first software keeps your data on your own machine while still supporting collaboration and sync, so the work stays yours even when the network is gone, the vendor retires the service, or the account is closed.";
const SHAPE_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Shape fixture</title>
</head>
<body style="max-width:680px;margin:40px auto;font:16px/1.6 system-ui,sans-serif">
  <article>
    <h1>Shape fixture</h1>
${Array.from({ length: 8 }, () => `    <p>${SHAPE_PARAGRAPH}</p>`).join("\n")}
  </article>
  <aside class="sidebar"><ul><li>SIDEBAR-MARK</li></ul></aside>
  <div style="display:none">HIDDEN-MARK</div>
  <script>var scriptMark = "SCRIPT-MARK";</script>
</body>
</html>
`;

/**
 * A video page with no article text and a same-origin captions track, for
 * `test/e2e/video-transcript.e2e.ts`. The `<video>` has no `src` (a track
 * loads without one) and an explicit size, because the capture only reads a
 * video with a rendered area. The `.vtt` has three cues, one with a `<v>`
 * voice tag the capture must strip.
 */
const VIDEO_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Video fixture</title>
</head>
<body>
  <video width="640" height="360">
    <track kind="captions" srclang="en" src="/sample-video.vtt" />
  </video>
</body>
</html>
`;
const VIDEO_VTT = `WEBVTT

00:00.000 --> 00:02.000
CUE-ONE local-first software keeps your data.

00:02.000 --> 00:04.000
<v Speaker>CUE-TWO the network can go away.</v>

00:04.000 --> 00:06.000
CUE-THREE and the work stays yours.
`;

/**
 * A video page with two same-origin caption tracks, English (the page's
 * default) and Hebrew, for the transcript-language e2e. The Hebrew `.vtt` is
 * served as UTF-8.
 */
const VIDEO_MULTILANG_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Two-language video fixture</title>
</head>
<body>
  <video width="640" height="360">
    <track kind="captions" srclang="en" src="/sample-video-multilang.en.vtt" default />
    <track kind="captions" srclang="he" src="/sample-video-multilang.he.vtt" />
  </video>
</body>
</html>
`;
const VIDEO_MULTILANG_EN_VTT = `WEBVTT

00:00.000 --> 00:02.000
EN-ONE local-first software keeps your data.

00:02.000 --> 00:04.000
EN-TWO the network can go away.
`;
const VIDEO_MULTILANG_HE_VTT = `WEBVTT

00:00.000 --> 00:02.000
HE-ONE תוכנה מקומית קודם שומרת על הנתונים שלך.

00:02.000 --> 00:04.000
HE-TWO הרשת יכולה להיעלם.
`;

const HTML_TYPE = "text/html; charset=utf-8";
const VTT_TYPE = "text/vtt; charset=utf-8";
/** Static video fixtures, path -> content type and body. */
const VIDEO_FIXTURES: Readonly<Record<string, { type: string; body: string }>> = {
  "/sample-video": { type: HTML_TYPE, body: VIDEO_PAGE },
  "/sample-video.vtt": { type: VTT_TYPE, body: VIDEO_VTT },
  "/sample-video-multilang": { type: HTML_TYPE, body: VIDEO_MULTILANG_PAGE },
  "/sample-video-multilang.en.vtt": { type: VTT_TYPE, body: VIDEO_MULTILANG_EN_VTT },
  "/sample-video-multilang.he.vtt": { type: VTT_TYPE, body: VIDEO_MULTILANG_HE_VTT },
};

/**
 * The hard-pages corpus (`test/e2e/hard-pages.e2e.ts`), served at
 * `GET /hard/<slug>`; the suite runs every slug listed here. Only these slugs
 * and `HARD_PAGE_PARTS`', matched whole, are ever read: anything else — `../`, an unknown name — is a
 * 404, so the route cannot be walked out of the fixture directory. The directory is resolved from this module's own
 * location, never the cwd, so the route works from any working directory.
 */
export const HARD_PAGES: readonly string[] = [
  "article",
  "article-in-main",
  "app-shell",
  "stray-footer",
  "dashboard",
  "late-render",
  "chrome-first",
  "thin-main",
  "empty-shell",
  "hidden-main",
  "shadow-console",
  "shadow-app",
  "closed-shadow",
  "frameset-console",
  "iframe-app",
  "cross-origin-frame",
];
/**
 * The pages a corpus fixture loads into its frames (`frameset-console`'s two
 * frames, `cross-origin-frame`'s foreign document). Served at `/hard/<slug>`
 * under the same whole-slug match, but not run by the suite: each is a part of
 * a fixture, not a page with an outcome of its own.
 */
export const HARD_PAGE_PARTS: readonly string[] = [
  "frameset-nav",
  "frameset-content",
  "foreign-frame",
];
const HARD_PAGES_DIR = fileURLToPath(
  new URL("../../../test/e2e/fixtures/hard-pages/", import.meta.url),
);
const HARD_PAGE_PATH = /^\/hard\/([a-z0-9-]+)$/;

async function hardPage(pathname: string): Promise<Response> {
  const slug = HARD_PAGE_PATH.exec(pathname)?.[1];
  if (slug === undefined || !(HARD_PAGES.includes(slug) || HARD_PAGE_PARTS.includes(slug))) {
    return new Response(null, { status: 404 });
  }
  return new Response(await readFile(join(HARD_PAGES_DIR, `${slug}.html`), "utf8"), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function htmlPage(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": HTML_TYPE },
  });
}

const PAGES: ReadonlyMap<string, string> = new Map([
  ["/sample", SAMPLE_PAGE],
  ["/sample-shape", SHAPE_PAGE],
  ["/sample-bad-canonical", SAMPLE_PAGE_BAD_CANONICAL],
]);

/** The reply for a GET of a fixture page; `null` when the path is not one. */
export async function pageResponse(pathname: string): Promise<Response | null> {
  const page = PAGES.get(pathname);
  if (page !== undefined) {
    return htmlPage(page);
  }
  const fixture = VIDEO_FIXTURES[pathname];
  if (fixture) {
    return new Response(fixture.body, { status: 200, headers: { "content-type": fixture.type } });
  }
  return pathname.startsWith("/hard/") ? hardPage(pathname) : null;
}
