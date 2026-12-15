# Hard pages — design

Status: draft, 2026-12-15. Client only: no gateway change. ROADMAP § Capture · client only,
"Hard pages". Builds on video transcripts (async capture, `{ interactive }`, `notices`).

## Intent

Capture exists for the internal tools no Nimbus connector reaches: a team wiki on a homegrown
stack, an admin console, a dashboard, a runbook page in an app shell. Those are exactly the pages
the readable-article step (Mozilla Readability) handles worst. Today, when it finds no article the
clip is a bookmark — the URL and the page's description — so the thing the user wanted to keep
is not in Nimbus at all. And a single-page app clipped a moment early yields its loading skeleton.

After this change a page clip of such a page saves its text: the article when there is one, else
the page's main section, else the page's visible text; a bookmark only for a page with no text.
A page still rendering when the clip starts is given a moment to finish.

A connectored page is synced, never scraped harder: nothing here applies a special rule to a
page a connector covers.

## Owner decisions (2026-12-15)

1. **Fallback chain:** article → main section → whole visible page text → bookmark. The
   confirm step and the result say which one was used.
2. **Wait only when thin:** if the first read finds little or no text, wait until the page stops
   changing (quiet for 500 ms), up to 3 s, then read again. Pages with content capture at today's
   speed.

## Goals

1. A readable-shape page clip whose article is thin saves the page's main section, or else its
   visible text, instead of a bookmark.
2. A page that renders its content late is read after it settles, when the first read is thin.
3. The user can see which fallback was used, before (confirm step) and after (result line).
4. Capture success can be measured against a fixed local corpus of hard pages (ROADMAP's
   "Capture success" measure), in CI, never as telemetry.

## Non-goals

- Site-specific extractors (Confluence, Grafana, …): those have connectors or recognisers.
- Waiting on pages that already have content; waiting in research briefs.
- Infinite scroll, "load more" clicks, expanding collapsed sections, shadow DOM, iframes.
- Changing the selection shape, or the video-transcript rules.

## Anti-goals

- **No page change.** Unlike transcripts, nothing here clicks or switches anything.
- **No slower common case.** A page whose first read is not thin is captured exactly as today.
- **No surprise content.** A fallback clip is labelled as one; the user can cancel at the
  confirm step.

## Definitions

- **Thin:** fewer than **200** characters after trimming (`THIN_CHARS = 200`).
- **Visible text of an element:** the element's `innerText` through the existing full-page
  normaliser and cap (`normaliseFullPageText`), with the same "not rendered → `""`" rule
  `readFullPageText` applies to the body. `readFullPageText(doc)` becomes a call of a new
  `readVisibleText(el: HTMLElement, doc: Document)` with `doc.body`.
- **Main section:** among visible elements matching `main, [role="main"]`, the one with the most
  visible text; if none matches, among visible `article` elements, the one with the most visible
  text; else none. "Visible" = rendered per the rule above and a non-zero bounding box. A main
  section that is thin counts as none.

## The chain (readable shape)

`capture()` in `capture-in-page.ts`, an `article`-mode capture, not a YouTube watch page (the
transcript rule there is unchanged):

1. **Read.** Readability on a clone, as today. Not thin → the article, as today. Done.
2. **Wait when thin (interactive only).** Wait for the page to settle (below), then run
   Readability again on a fresh clone. Not thin → the article. If the URL changed during the
   wait (fragment ignored, as for transcripts) → the bookmark of the new page.
3. **Caption track.** When the readable text (after the wait) is thin and the page has a main
   video with a usable track → the transcript rules of video transcripts. A transcript found →
   the transcript. (Today this step runs only when the text is empty; it now runs when thin.)
4. **Main section.** A main section exists → its visible text. `fallback: "main"`.
5. **Whole page.** The body's visible text, not empty → it. `fallback: "page"`.
6. **Bookmark**, as today.

**Full shape:** read the body's visible text; if thin and interactive, wait and read again; not
empty → it (as today, no `fallback` marker — the user asked for the whole page); empty → bookmark.

**Non-interactive** (research briefs): no wait; steps 1, 3 (non-interactive track rules), 4, 5, 6.

The source metadata (`source`) and title follow today's rules: Readability's when a parse
produced metadata, the page's own otherwise.

## Waiting for the page to settle

- A `MutationObserver` on `document.documentElement` (`childList`, `subtree`, `characterData`).
- Settled = no mutation for **500 ms** (`SETTLE_QUIET_MS`). Give up waiting at **3,000 ms**
  (`SETTLE_MAX_MS`) from the start of the wait and read whatever is there.
- The observer is disconnected and every timer cleared on every exit.
- A page that never stops changing (a clock, a ticker) costs the full 3 s, once.
- Lives in a new `src/capture/settle.ts`: `waitForSettle(doc: Document, opts: { quietMs: number;
  maxMs: number }): Promise<void>`.

## The clip

- `mode: "article"`, `readableFound: true` for a main-section or whole-page clip (it has text).
- `body`: the visible text through the full-page normaliser and 200,000 cap.
- `CaptureResult` gains `fallback?: "main" | "page"` — never sent; `isCaptureResult` accepts only
  those two values; `runCapture` drops it from a selection result; `buildClipPayload` never copies
  it. A result never carries both `fallback` and `transcript`.

## What the user sees

- **Confirm step** (`buildClipPreview` takes the fallback; `notices` as transcripts introduced):
  - `main`: "No article found on this page. This is the page's main section."
  - `page`: "No article found on this page. This is all of the page's visible text, menus
    included."
  - Mode row: "article (main section)" / "article (whole page)".
- **Popup result:** "Saved the page's main section to Nimbus." / "Updated the page's main section
  in Nimbus."; "Saved the page's text to Nimbus." / "Updated the page's text in Nimbus."
- **Hotkey toast:** the same lines.
- **Panel Save:** "Saved the main section of “<title>” to Nimbus." / "Saved the text of “<title>”
  to Nimbus."
- Strings live in `src/shared/capture-wording.ts` (or beside `transcript-wording.ts` in it).

## The corpus

A fixed local corpus of hard pages, run in CI by Playwright (real layout, real `innerText`):

- `test/e2e/fixtures/hard-pages/*.html`, served by the mock gateway at `/hard/<name>`.
- Each fixture names its expected outcome in a `<meta name="nimbus-expect" content="...">`:
  `article | main | page | bookmark`, plus `<meta name="nimbus-expect-text">` (a marker the body
  must contain) and optionally `nimbus-expect-absent` (a marker it must not contain).
- At least: a plain article (article); an app shell with `<main>` and a sidebar (main, sidebar
  absent); a dashboard with no `<main>` but table text (page); a page that renders its content
  400 ms after load (article or main, after the wait); a page whose `<main>` is thin but body is
  not (page); an empty shell (bookmark); a page with a hidden `<main>` (not chosen).
- One e2e suite saves each through the panel's Save and asserts the outcome; it prints a
  "capture success N/M" line. `COVERS` + a `development.md` marker as for other suites.

## Testing (unit, jsdom)

`innerText` and layout are stubbed (jsdom has neither), as the existing full-page tests do.

- `readVisibleText`: hidden element → `""`; normalised and capped.
- `mainSection`: `main` over `article`; most text wins; `[role=main]`; hidden ignored; zero-box
  ignored; thin → none.
- `waitForSettle`: resolves after 500 ms quiet; a mutation resets the quiet timer; resolves at
  3,000 ms under constant mutation; no observer/timer left after.
- The chain: not thin → no wait (assert no observer); thin → wait → article; thin → wait → still
  thin → main; → page; → bookmark; non-interactive → no wait; URL change during the wait →
  bookmark of the new page; full shape thin → wait → text; track tried when thin (not only empty).
- Guards, payload, preview notices and mode rows, popup/toast/panel lines.

## Docs

`docs/architecture.md` ("Hard pages": the chain, thin, settle, bounds), `CLAUDE.md`
(`src/capture/` layout), `ROADMAP.md` (the bullet becomes what is left: scroll-loaded content,
shadow DOM, iframes; the "Capture success" measure now has its corpus), `CHANGELOG.md`,
`docs/development.md` (the corpus suite marker; a manual step on a real internal tool).

## Stated bounds

- "Main section" depends on the page marking it (`main`, `role=main`, `article`); a page that
  marks nothing gets its whole visible text, menus included.
- Content that loads on scroll, behind a click, in shadow DOM or in an iframe is not captured.
- A page that keeps changing costs 3 s.
