# Hard pages — design

Status: draft, 2026-12-15, revised after review. Client only: no gateway change. ROADMAP § Capture · client only,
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
- Waiting on pages that already have content; waiting in multi-tab research briefs (which capture
  non-interactively). The panel's "Ask about this page" captures interactively and does wait.
- Infinite scroll, "load more" clicks, expanding collapsed sections, shadow DOM, iframes.
- Changing the selection shape, or the video-transcript rules.

## Anti-goals

- **No page change.** Unlike transcripts, nothing here clicks or switches anything.
- **No slower common case.** A page whose first read is not thin is captured exactly as today.
- **No surprise content.** A fallback clip is labelled as one; the user can cancel at the
  confirm step.

## Definitions

- **Thin:** fewer than **200** characters (`THIN_CHARS = 200`) after collapsing every run of
  whitespace to one space and trimming. The same measure applies to Readability's text, a main
  section's text and the body's text.
- **Rendered:** `el.checkVisibility({ visibilityProperty: true })` when the browser has it;
  otherwise walk `el` and each `parentElement` up to `documentElement`, and the element is not
  rendered if any has computed `display: none` or `visibility: hidden`.
- **Visible text of an element:** `""` when the element is not rendered or `innerText` is not a
  string (jsdom has none); else `innerText` through the existing full-page normaliser and cap
  (`normaliseFullPageText`). It lives in `full-page.ts` as `readVisibleText(el: HTMLElement,
  doc: Document): string`, and `readFullPageText(doc)` becomes `readVisibleText(doc.body, doc)`
  (with today's `null` body → `""`).
- **Main section** (`mainSection(doc): HTMLElement | null`, in a new
  `src/capture/main-section.ts`): tier 1 is the `HTMLElement`s matching `main, [role="main"]`;
  tier 2 the `article` elements. In each tier keep the candidates that are rendered, have a
  non-zero bounding box, and whose visible text is not thin; pick the one with the most visible
  text, document order breaking ties (strict `>`). Tier 1 empty → tier 2; both empty → none. The
  bounding-box check lives here only, never in `readVisibleText`.

## The chain (readable shape)

`capture()` in `capture-in-page.ts`, an `article`-mode capture, not a YouTube watch page (the
transcript rule there is unchanged):

1. **Read.** Readability on a clone, as today. Not thin → the article, as today. Done.
2. **Wait when thin (interactive only).** `waitForSettle` (below). Then:
   - URL changed (fragment ignored, as for transcripts) → the bookmark of the new page, built from
     a fresh `readPageContext()`.
   - Otherwise refresh the page context (`readPageContext()`: title, canonical, page meta, which a
     hydrating app often fills in late), keeping the start URL, and run Readability again on a
     fresh clone. Not thin → the article.
3. **Caption track.** When the readable text is still thin and the page has a main video with a
   usable track → the transcript rules of video transcripts (today this step runs only when the
   text is empty; it now runs when thin). A transcript → the transcript. The URL changed during
   the track wait → the new page's bookmark, as today. No transcript → **fall through** to step 4
   (today it returned the bookmark).
4. **Main section.** `mainSection(document)` → its visible text, `fallback: "main"`.
5. **Whole page.** The body's visible text, not empty → it, `fallback: "page"`.
6. **Bookmark**, as today.

Worst case on a thin page with a caption track: 3 s settle + 5 s track wait = **8 s**.

**Full shape:** read the body's visible text; if thin and interactive, `waitForSettle`, then the
same URL re-check and context refresh as step 2, and read again; not empty → it (no `fallback`
marker — the user asked for the whole page); empty → bookmark.

**Non-interactive** (multi-tab research briefs): no wait; steps 1, 3 (non-interactive track
rules), 4, 5, 6.

**Coalescing.** The in-flight slot from video transcripts is keyed by `shape` and `interactive`
(`"readable|true"`, …): only identical article calls share a run. This also retires the
transcripts bound where a "full" call could ride a "readable" run. Non-interactive calls never
use the slot (they neither wait nor touch the page).

The source metadata (`source`) and title follow today's rules: Readability's when a parse
produced metadata, the page's own otherwise.

## Waiting for the page to settle

- A `MutationObserver` on `document.body` (`childList`, `subtree`, `characterData`); no body →
  no wait. Records whose target or added/removed nodes are the extension's own hosts (ids
  starting `nimbus-`: the panel, toast, cue and palette hosts mount on `documentElement`, so
  they are outside `body` anyway; the filter guards any that a page re-parents) are ignored.
- Settled = no mutation for **500 ms** (`SETTLE_QUIET_MS`). Give up waiting at **3,000 ms**
  (`SETTLE_MAX_MS`) from the start of the wait and read whatever is there.
- The observer is disconnected and every timer cleared on every exit.
- A page that never stops changing (a clock, a ticker) costs the full 3 s, once.
- Lives in a new `src/capture/settle.ts`: `waitForSettle(doc: Document, opts: { quietMs: number;
  maxMs: number }): Promise<void>`.

## The clip

- `mode: "article"`, `readableFound: true` for a main-section or whole-page clip (it has text).
- `body`: the visible text through the full-page normaliser and 200,000 cap.
- `CaptureResult` gains `fallback?: "main" | "page"` — never sent. `isCaptureResult` accepts it
  only as one of those two values and rejects a result carrying both `fallback` and
  `transcript`. `runCapture` drops it from a selection result and from a full-shape result.
  `buildClipPayload` never copies it.

## What the user sees

- **Confirm step** (`buildClipPreview` takes the fallback; `notices` as transcripts introduced):
  - `main`: "No article found on this page. This is the page's main section."
  - `page`: "No article found on this page. This is all of the page's visible text, menus
    included."
  - Mode row: "article (main section)" / "article (whole page)".
  - The "Cut" row (`wasCut`) also applies to a fallback clip capped at 200,000 characters:
    `shape === "full" || fallback !== undefined`.
- **Popup result:** "Saved the page's main section to Nimbus." / "Updated the page's main section
  in Nimbus."; "Saved the page's text to Nimbus." / "Updated the page's text in Nimbus."
- **Hotkey toast:** the same lines; `toToastState` checks `fallback` before it appends
  " (full page)", and never appends it to these lines.
- **Panel Save:** "Saved the main section of “<title>” to Nimbus." / "Saved the text of “<title>”
  to Nimbus."
- Strings live in a new `src/shared/fallback-wording.ts`. Call sites: `buildClipPreview` (both
  callers, `popup.ts` and `handlers.ts`, pass `capture.fallback`), `toToastState`/`quickClip`,
  the popup result lines, the panel Save line.

## The corpus

A fixed local corpus of hard pages, run in CI by Playwright (real layout, real `innerText`):

- `test/e2e/fixtures/hard-pages/<slug>.html`, served by the mock gateway at `/hard/<slug>`; the
  route accepts only `^[a-z0-9-]+$` slugs from a fixed list and 404s anything else.
- Each fixture names its expected outcome in `<meta name="nimbus-expect" content="article|main|
  page|bookmark">`, a marker the saved body must contain (`nimbus-expect-text`; for a bookmark,
  the page's `<meta name="description">` text) and optionally one it must not contain
  (`nimbus-expect-absent`).
- Fixtures: a plain article (article); an app shell with `<main>` and a long sidebar (main,
  sidebar absent); a dashboard with no `<main>` but table text (page); a late-rendering page
  (article, after the wait); a page whose `<main>` is thin but body is not (page); an empty shell
  (bookmark); a page whose `<main>` sits in a `display:none` wrapper (not chosen → page).
- **Late render, deterministically:** the fixture exposes `window.__startLateRender()`, which
  adds its content 400 ms later; the test calls it via `page.evaluate`, asserts the body is still
  thin, then clicks Save.
- **Verifying the outcome:** the ingested body (from the mock gateway's `onClipIngest`) contains
  `nimbus-expect-text` and not `nimbus-expect-absent`; the confirm step's mode row and notice
  distinguish `main` / `page` from `article`; a bookmark's body is the description; the wire
  never carries `fallback`.
- One `test(...)` per fixture over a shared harness (`beforeAll`/`afterAll`), so no test nears
  the 30 s Playwright timeout. An `afterAll` prints "capture success N/M". `COVERS` + a
  `development.md` marker as for other suites.

## Testing (unit, jsdom)

`innerText` and layout are stubbed (jsdom has neither), as the existing full-page tests do.
Existing `capture-in-page.test.ts` tests of thin/sparse pages and caption tracks now pass through
the settle wait: they run with fake timers (`advanceTimersByTimeAsync`) or `interactive: false`,
and the track URL-change test dispatches its `load` only after the settle wait has ended.

- `readVisibleText`: hidden element → `""`; normalised and capped.
- `mainSection`: `main` over `article`; most text wins; ties → first; `[role=main]`; a hidden
  ancestor or `visibility:hidden` ignored; zero-box ignored; a thin `main` falls through to
  `article`; `<svg role="main">` ignored.
- `waitForSettle`: resolves after 500 ms quiet; a mutation resets the quiet timer; resolves at
  3,000 ms under constant mutation; a mutation of a `nimbus-` host does not reset it; no body →
  resolves at once; no observer/timer left after.
- The chain: not thin → no wait (assert no observer); thin → wait → article; thin → wait → still
  thin → main; → page; → bookmark; non-interactive → no wait; URL change during the wait →
  bookmark of the new page; full shape thin → wait → URL re-check → text; context refreshed after
  the wait (late title); track tried when thin, and no transcript falls through to main/page;
  coalescing keyed by shape and interactive; non-interactive bypasses the slot.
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
- A page that keeps changing costs 3 s; a thin page with a caption track up to 8 s.
- Closing the popup during the wait drops that clip, as for transcripts.

## Review log

Antigravity reviewed the first draft (11 findings, all accepted): `innerText` absent in jsdom and
the existing tests that now wait; a deterministic late-render fixture; observing `body`, not
`documentElement`, so the extension's own hosts do not reset the quiet timer; the URL re-check
and context refresh after every wait; hidden ancestors and `visibility:hidden`; the track step
falling through, the 8 s worst case and Ask's interactivity; coalescing keyed by shape and
interactive; the `fallback`/`transcript` guard and full-shape strip; `wasCut` for fallback clips;
how the corpus verifies outcomes, its timeout and route; thin measured on collapsed whitespace,
tier fall-through, and the wording module and call sites.
