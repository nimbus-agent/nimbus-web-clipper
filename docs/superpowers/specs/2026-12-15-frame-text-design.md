# Frame text — design

Status: approved 2026-12-20 (drafted 2026-12-15). Client only: no gateway change, no new permission. ROADMAP §
Capture · client only, "Hard pages, the rest" (its iframe third; scroll-loaded content
stays open). Builds on Hard pages and Shadow DOM text (`docs/architecture.md` § Hard pages).

## Intent

A page clip reads the top frame only. Text inside an `<iframe>` or a `<frame>` is never
captured, and a **frameset** page (`<frameset>` instead of `<body>`) clips as a bookmark,
always: `innerText` of a `<frameset>` is empty. Those are the internal tools capture exists
for: a legacy admin console built on framesets, Javadoc-style documentation, an app shell
that renders its content in a same-origin iframe, a runbook or report embedded in a wiki.

After this change the readable shape's main-section and page-text fallbacks, the full
shape and the still-rendering test read **same-origin** frames as part of the page, their
text placed where the frame sits.

## Ruling (2026-12-15)

**Same-origin frames only, read from the top frame's capture script.** A frame is read
when its `contentDocument` is reachable from the capture script: same origin as the page,
or an `about:blank` / `srcdoc` frame the page wrote. A cross-origin frame (a YouTube embed,
a third-party widget, an ad) is never read: reaching it needs `allFrames` injection and a
host permission for the frame's origin, and its content is someone else's, not the page
the user chose to clip. No permission changes; no `allFrames`. Cost if wrong: a page whose
content sits in a cross-origin frame (a docs portal on a different subdomain) stays as
uncaptured as today.

**Verified 2026-12-15 in Chromium** with a throwaway MV3 extension whose content script
runs in the top frame's isolated world: a same-origin iframe's `contentDocument` is
readable (its text, its window's `getComputedStyle`, `defaultView.frameElement`);
`frameBody instanceof HTMLElement` is `false` there while the `Node.prototype` `nodeType`
getter works on it; a cross-origin iframe's and a `sandbox` (no `allow-same-origin`)
iframe's `contentDocument` are both `null`. Firefox is not verified (the e2e harness cannot
load an extension there): see Testing.

## Goals

1. A frameset page clips its frames' text instead of a bookmark.
2. A page whose content sits in a same-origin iframe clips that content, by the existing
   chain: its main section when one is marked, else its visible text.
3. The full shape includes same-origin frame text.
4. A page with no same-origin frame is captured exactly as today: same text, same speed.
5. The hard-pages corpus gains frame fixtures.

## Non-goals

- Cross-origin frames (the ruling).
- Readability on frame content: it parses a clone of the top document, which carries no
  frame documents. A frame's article is captured as a main section or page text.
- Selections inside a frame; video transcripts inside a frame (ROADMAP's "Video
  transcripts, the rest" owns embedded players).
- Waiting for a frame that has not loaded yet beyond the existing settle wait.

## Anti-goals

- **No slower common case.** A page with no frame pays nothing beyond the joint pass the
  shadow-DOM reader already makes.
- **No foreign content.** A frame whose document cannot be reached is skipped silently; the
  extension never asks for more access to reach one.
- **No page change.** Nothing is loaded, reloaded, scrolled or written in any frame.

## Definitions

- **Frame element:** an element in the HTML namespace whose local name is `iframe` or
  `frame` (tested by `localName` and `namespaceURI`, never `instanceof`; see Realms).
- **Frame document:** the frame element's `contentDocument`, read through the
  `HTMLIFrameElement.prototype` / `HTMLFrameElement.prototype` getter. `null` (cross-origin,
  sandboxed without `allow-same-origin`, not loaded) means the frame is skipped. A frame
  document whose `documentElement` is not in the HTML namespace (an SVG or XML document
  shown in a frame) is skipped.
- **Readable frame:** a frame element that is rendered (`isRendered`), has a non-zero
  box, and has a frame document. Zero-size and hidden frames (trackers, preloaders,
  same-origin `about:blank` helper frames) are skipped.
- **Frame content:** the frame document's `body` (a `<body>` or, for a nested frameset, a
  `<frameset>`), read through the existing safe `bodyOf`.
- **Realms.** A frame document's nodes belong to another window's realm, so
  `node instanceof HTMLElement` (the top window's `HTMLElement`) is `false` for them. Every
  type test the capture readers make on a page node becomes realm-independent: `nodeType`
  (through the `Node.prototype` getter) plus, for elements, `namespaceURI` and `localName`;
  `ShadowRoot` by `nodeType === DOCUMENT_FRAGMENT_NODE` and a non-null `host`. Prototype
  getters from the top realm work on other-realm nodes of the same interface (WebIDL brand
  checks are per interface, not per realm).
- **Styles.** `getComputedStyle` is called on the element's own window: the
  `ownerDocument`'s `defaultView` (safe getters), never the top document's. `isRendered`'s
  fallback, and every `display` / `white-space` / `visibility` read, take the element's own
  document.
- **Composed parent** crosses a frame boundary: a frame document's `documentElement` has
  as its composed parent the frame element (`defaultView.frameElement`, safe getter;
  `null` across origins, where the walk never is), so a `display: none` iframe hides its
  content in the fallback too.

## Composed walk

A **readable frame** is a joint. Its composed children are its frame content (one
element). Everything else in the shadow-DOM reader — pieces, separators, visibility,
own hosts, the explicit stack — applies unchanged inside frame documents. An iframe is
block-level for separation (a newline before and after its text) whatever its computed
`display`; a `<frameset>`'s frames are separated the same way.

**Bounds on the walk:** at most **20** frame documents are entered per walk
(`MAX_FRAMES`), in composed order; frames past that are skipped. A text read's joint and
text passes share one budget; the landmark walk and the settle wait each have their own. Nesting is followed to any
depth within that count. Cost: a page with more than 20 same-origin frames loses the later
ones.

## Main section

`gatherLandmarks` walks into readable frames, so a `<main>` / `[role="main"]` / `<article>`
inside a same-origin frame is a candidate, ranked in composed order with the top page's.
Its box (`getBoundingClientRect`) is in its frame's viewport; only "non-zero" is tested, so
that is sufficient.

## Settling

`waitForSettle` also observes, with the same single observer and options, the frame
content of every readable frame reachable when the wait starts (each document once, in an
`observed` set beside the shadow roots). A frame inserted during the wait is observed with the
document it has at insertion. A frame that navigates during the wait is not observed, because its
new document replaces the one observed. The 3 s ceiling bounds the miss.

## Frameset pages

`document.body` is the `<frameset>`. It has no box of its own text; it is a joint whose
composed children are its `<frame>` (and nested `<frameset>`) elements. `readFullPageText`
and the page-text fallback read it through the composed walk; a frameset page with no
readable frame still ends at the bookmark, as today. The confirm step labels a frameset
clip "page text" (`fallback: "page"`) through the existing wording.

## What the user sees

Nothing new: a clip that drew on frames is labelled "main section" or "page text", as
before.

## Testing

Unit (jsdom: an `<iframe>` gets its own window and realm — verified 2026-12-15:
`frameBody instanceof topWindow.HTMLElement` is `false`, `frameElement` and top-realm
prototype getters work on it; jsdom does not load `srcdoc`, so tests write into the
frame's `contentDocument` — so `instanceof` against the top window is `false` there — every test that
touches frame content proves realm independence by construction):

- an iframe's text appears where the iframe sits, set off by newlines; a cross-origin-like
  frame (stub `contentDocument` → `null`) is skipped; a zero-box frame and a `display:
  none` frame are skipped; an SVG document frame is skipped;
- a frameset document: the clip is its frames' text in order; nested framesets;
- a `<main>` inside an iframe is found by `mainSection` and ranked with the top page's;
- `isRendered` fallback on an element inside a frame whose iframe is `display: none`
  returns `false` (composed parent crosses the frame);
- styles come from the frame's own window (stub that window's `getComputedStyle` to
  prove it is the one called);
- `MAX_FRAMES`: the 21st readable frame is not entered;
- the existing shadow-DOM tests still pass with the realm-independent type tests (a
  shadow root inside a frame document is read);
- `waitForSettle` stays unsettled while a frame document's body mutates, and observes
  each frame document once;
- no frame on the page → output identical to today (sentinel, as the shadow-DOM fast path
  test).

E2E (the hard-pages corpus, real Chromium, the built extension): fixtures

- `frameset-console`: a frameset of a nav frame and a content frame (both same-origin,
  served by the mock gateway) → `page`, the content marker present;
- `iframe-app`: an app shell whose content sits in a same-origin `<iframe>` holding a
  `<main>` → `main`, the main marker present, the shell's sidebar marker absent;
- `cross-origin-frame`: a page with enough light text and an iframe from a different
  origin (the mock gateway on its other host name, e.g. `127.0.0.1` vs `localhost`)
  holding a marker → `page`, that marker absent.

Firefox: the e2e harness is Chromium only. `development.md` gains a manual step for the
frameset fixture in Firefox (a content script's access to a same-origin frame's document
there goes through Xray wrappers; the step confirms it).

## Docs

`docs/architecture.md` § Hard pages: frames in the composed walk, the same-origin ruling,
realms, styles per window, `MAX_FRAMES`, the observer change, the frameset rule and the
stated bounds. ROADMAP "Hard pages, the rest" drops iframes. CHANGELOG `[Unreleased]` ›
Added. `development.md`'s manual Firefox step, labelled human-only.

## Stated bounds

- Cross-origin frames are never read: beyond a `null` `contentDocument`, a frame is read
  only when its window's `origin` equals the frame element's window's, and never when it is
  opaque (`"null"`, sandboxed) — Firefox can hand an extension's content script a frame on a
  host it holds permission for. Cost: a frame made same-origin only by relaxing
  `document.domain` keeps its own `origin` and is not read.
- A frame's article is captured as a main section or page text, never by Readability.
- More than 20 same-origin frames: the later ones are skipped.
- A frame that navigates during the settle wait is not watched after the navigation.
- Text selected inside a frame is not a selection clip.
- A page with a visible, non-zero-size, same-origin `about:blank` iframe (an ad slot, an
  editor's helper frame) leaves the `innerText` fast path though the frame adds no text: its
  body goes through the composed assembly, so separators there can differ from `innerText`'s.
