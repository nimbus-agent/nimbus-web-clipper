# Hard pages

Part of [Architecture](../architecture.md).

A page clip of an internal tool — a homegrown wiki, an admin console, a dashboard,
a runbook in an app shell — saves its text, not a bookmark. Those are the pages
Readability handles worst, and the ones no connector reaches. Client only: the
gateway sees an ordinary `article` clip. The pieces are
[`main-section.ts`](../../src/capture/main-section.ts),
[`settle.ts`](../../src/capture/settle.ts), `readVisibleText` / `isThin` in
[`full-page.ts`](../../src/capture/full-page.ts), the shadow-DOM and frame reader in
[`composed-text.ts`](../../src/capture/composed-text.ts) over the composed tree in
[`composed-tree.ts`](../../src/capture/composed-tree.ts) and the prototype-safe reads in
[`dom-read.ts`](../../src/capture/dom-read.ts), and the chain in
[`capture-in-page.ts`](../../src/capture/capture-in-page.ts). Nothing here clicks,
switches or writes anything on the page. There are no site-specific extractors:
a page a connector covers is synced, never scraped harder, so the chain applies
no special rule to one.

- **Thin.** Under **200** characters (`THIN_CHARS`) once every run of whitespace is
  collapsed to one space and the ends trimmed. One measure for Readability's text,
  a main section's and the body's.
- **Readerable.** Whether the page reads as an article at all is Readability's
  own `isProbablyReaderable` (the cue Firefox uses to offer Reader View: enough
  visible `p` / `pre` / `article` text in blocks of 140 characters or more), with
  "visible" meaning rendered, as everywhere else in the chain — a paragraph a
  stylesheet hides does not vote. It matters because on a page that is not an
  article, `Readability.parse()` still returns text, and that text is the wrong
  thing: measured against 0.6.0, it is the **whole body** (menus and sidebar
  first) when nothing scores, or the **one stray paragraph** that does (a legal
  footer, a cookie banner) — in either case usually long enough not to be thin.
  Readability itself counts a parse under **500** characters (its default
  `charThreshold`, `READABILITY_FAILED_BELOW` here) as a failure and returns the
  longest failed attempt.
- **The pick** (`pick()` in `capture-in-page/modes.ts`), the head of the chain:
  - a **readerable** page: Readability's article unless thin — exactly as before
    this feature;
  - a page that is **not**: the **main section** (below) wins outright
    (`fallback: "main"`) and Readability's text is not used. With no main section,
    Readability's text only when the page has no `main` / `[role="main"]` element
    at all — one too thin or hidden to count still says Readability's text is the
    chrome — and that text is at least 500 characters; otherwise nothing is
    picked.
- **The chain, readable shape** (off a YouTube watch page, whose rule is
  [the transcript's](./video-transcripts.md)):
  1. Readability on a clone and the pick. An article or a main section → it, with
     no wait: a page with content is captured at the old speed.
  2. Interactive, and **still rendering** — nothing picked, or a page that is not
     readerable whose every `main` / `[role="main"]` is still thin (the chrome
     rendered first, the content is loading) → **wait for the page to settle**,
     then pick again. If the address moved during the wait (fragment ignored)
     the result is the **new** page's bookmark; otherwise the page context
     (title, canonical, page meta, which a hydrating app often fills in late) is
     read afresh, keeping the start URL. There is one wait at most.
  3. Nothing picked → the **caption track** ([Video transcripts](./video-transcripts.md)). A transcript → the
     transcript; the page moved during the track wait → the new page's bookmark;
     otherwise the chain goes on.
  4. The **main section**'s visible text (`fallback: "main"`) — reached only on a
     readerable page whose article is thin, since on any other page the pick
     already tried it.
  5. The body's visible text, when it is not empty (`fallback: "page"`).
  6. The **bookmark** (`fallback.ts`), only for a page with no text at all.
- **What "No article found" means.** The notice (below) appears when the page
  does not read as an article, or its article is thin — not only when Readability
  returned nothing.
- **The cost.** Some real articles fail the heuristic: prose in short paragraphs
  (each under about 140 characters). Inside a `<main>` they get the main section
  instead of Readability's cut — the same prose plus whatever else the `<main>`
  holds (comments, breadcrumbs, a page toolbar), labelled "main section", so the
  label stays honest. With no `main` element at all, they keep Readability's
  article when it is 500 characters or more, and otherwise get the page text, menus included —
  which is also what a short real article (an outage notice, a status post) on
  such a page now gets, where it used to be saved as the article. A readerable
  page (news, blogs, docs) behaves as before; the gate costs one
  `isProbablyReaderable` pass, a `querySelectorAll("p, pre, article")` walk that
  stops early — far cheaper than the parse.
- **Full shape.** The body's visible text; when thin and interactive, the same
  settle wait, address re-check and context refresh, then a second read. Not empty
  → it, with no `fallback` marker (the user asked for the whole page); empty → the
  bookmark.
- **Non-interactive** (research briefs): never waits; steps 1, 3 (with the
  non-interactive track rules), 4, 5, 6.
- **Main section.** The richest rendered `main` / `[role="main"]` — rendered
  (`checkVisibility`, else no composed ancestor `display: none` /
  `visibility: hidden`), with a non-zero box and a visible text that is not thin;
  the most text wins, composed order breaks a tie. None → the same rule over
  `article` elements. None of either → no main section. Its visible text comes
  back with it, read once. The candidates come from **one composed walk** from
  `<html>` (`gatherLandmarks`, below), so a `<main>` inside an open shadow root
  counts, slotted `<main>`s rank where their slots put them, a `<main>` inside a
  same-origin frame (below) ranks where the frame sits, and a light `<main>`
  no slot renders is not a candidate. `pick()` gathers once and hands the list
  to the main section, the "marks a main" test and the "main still loading" test.
- **Visible text.** `innerText` of a rendered element (so no `<script>`, no
  `display: none` text) through the full-page normaliser and the 200,000-character
  `MAX_FULL_PAGE_CHARS` cap; an element that is not rendered has none, and one of
  the extension's own hosts has none either. Below a **joint** (next) the text is
  assembled instead.
- **Shadow DOM.** Apps built from web components (ServiceNow's Next Experience,
  Salesforce Lightning on native shadow DOM, Home Assistant, Lit / Stencil / Shoelace design systems)
  render almost everything inside shadow roots, and `innerText` and
  `querySelectorAll` do not see into a shadow root. The main-section and
  page-text fallbacks, the full shape and the still-rendering test read the page
  as it is **rendered**:
  - **Open shadow roots only.** A closed root is never looked up, though a
    content script could open one: the main page-level users of closed roots are
    other extensions' injected UI (a password manager's inline menu, which shows
    the user's usernames), and a closed root is its owner's explicit choice to
    hide its internals. An open root is already readable by any script on the
    page.
  - **Composed walk.** A host's children are its open root's (its light children
    render only where a slot places them); a `<slot>` in a shadow root contributes
    its `assignedNodes()`, or its own children (the fallback content) when nothing
    is assigned — one level at a time, never `flatten: true`, so a nested slot is
    walked as a slot and its own `display: none` still hides what it places;
    anything else, its child nodes. The extension's own hosts — the
    four ids it mints, `OWN_HOST_IDS` in `src/shared/panel-host.ts`, exactly, not
    a `nimbus-` prefix (a page's own `nimbus-app` is the page's) — are skipped,
    light or shadow, even when a page re-parents one into the body.
  - **Joints.** A shadow host, a slot, an own host, a readable frame (below), or
    an element with a joint among its composed children — found in one bottom-up
    pass. With no joint at the start element (every page without web components
    or same-origin frames) the text is its
    `innerText`, as before. Otherwise it is assembled piece by piece, on an
    explicit stack: a container — a joint, or any `display: contents` element —
    contributes its composed children. A slot or a `display: contents` element
    has no box and `checkVisibility()` is `false` for it while its content
    renders (measured 2026-12-15 in Chromium and Firefox), so only `display: none` drops it; any other container must be
    rendered (`checkVisibility`, so a closed `<details>` or a
    `content-visibility: hidden` subtree drops out). Any other HTML element
    contributes its `innerText` when rendered (a `<br>`, a line break); an
    `svg` / `math` its text content, whitespace collapsed, when rendered; a text
    node among a container's children its data, whitespace collapsed unless the
    container's `white-space` keeps it, and nothing when the container's
    `visibility` is not `visible`; `script`, `style`, `template`, `noscript`
    nothing. A piece that is not inline-level is set off by a newline before and
    after; the whole goes through the normaliser and the cap once.
  - **Prototype-safe reads.** On a `<form>`, a control named `id`,
    `parentElement`, `shadowRoot`, `childNodes` or `innerText` replaces that
    property. Every read the walk makes goes through the prototype getters in
    `dom-read.ts` (with the `Document`'s `defaultView`, `documentElement` and
    `body`, which named elements can replace too, and a main candidate's
    `getBoundingClientRect`), and `isRendered`'s fallback walks composed parents
    (across a shadow root to its host) the same way — it used to loop forever on
    such a form.
- **Frames.** A frameset console (an old Jenkins, Javadoc, a vendor admin page)
  has no `<body>`, only a `<frameset>`, whose `innerText` is empty: it used to
  clip as a bookmark, always. An app that shows its content in an `<iframe>`
  clipped its shell. The same composed walk now reads frames:
  - **Same origin only.** A frame is read when its `contentDocument` is
    reachable from the top frame's capture script: same origin as the page, or an
    `about:blank` / `srcdoc` frame the page wrote. A cross-origin frame (a
    YouTube embed, a third-party widget, an ad) and a `sandbox` frame without
    `allow-same-origin` have a `null` `contentDocument` and are skipped
    silently. Reaching one would need `allFrames` injection and a host
    permission for the frame's origin, and its content is someone else's, not
    the page the user chose to clip — so no permission changes and no
    `allFrames`. Verified 2026-12-15 in Chromium; Firefox, where a content
    script reaches a frame's document through Xray wrappers, is a manual step in the
    [hard-pages checklist](../manual-verification/clip-content.md#manual-verification--hard-pages)
    (the e2e harness is Chromium only).
  - **The origin check.** A `null` `contentDocument` is Chromium's guarantee,
    not Firefox's: there a content script's expanded principal can reach a
    frame on a host the extension holds permission for (`127.0.0.1`,
    `localhost`, any page-access host the user granted). So a frame is read
    only when its document's window `origin` equals the frame element's own
    window `origin`, and never when that origin is opaque (`"null"`: a sandboxed
    frame). `origin` is read like `frameElement` (the window's own getter, then
    `Window.prototype`'s); a getter that throws or returns no string reads as
    not readable. `about:blank` and `srcdoc` frames inherit their parent's
    origin and pass. Cost: a frame made same-origin only by relaxing
    `document.domain` (a sibling subdomain) keeps its own `origin` and is no
    longer read.
  - **A readable frame** is an `<iframe>` or `<frame>` in the HTML namespace,
    rendered, with a non-zero box, whose document is HTML and has a body (a
    `<body>` or a nested `<frameset>`), and is not the frame's own document or
    one it is framed in (a cycle). It is a **joint**: its one composed child is
    its frame content, so a frame's text lands where the frame sits, set off by
    a newline before and after whatever its computed `display`; a
    `<frameset>`'s frames are separated the same way. `<noframes>` is skipped
    like `<noscript>`. Zero-size and hidden frames (trackers, preloaders) are
    skipped.
  - **Realms.** A frame document's nodes belong to another window's realm, so
    `node instanceof HTMLElement` is `false` for them. No capture reader uses
    `instanceof` on a page node: types are `nodeType` through the
    `Node.prototype` getter plus `namespaceURI` / `localName` for elements, and a
    shadow root is a fragment with a host. Top-realm prototype getters work on
    other-realm nodes of the same interface (WebIDL brand checks are per
    interface, not per realm).
  - **Styles per window.** Every `getComputedStyle` (`display`, `white-space`,
    `visibility`, `isRendered`'s fallback) is called on the element's own
    window, its `ownerDocument`'s `defaultView`, never the top document's. The
    composed parent of a frame document's root is the frame element
    (`defaultView.frameElement`), so a `display: none` iframe hides its content
    in the fallback too.
  - **`MAX_FRAMES` = 20** frame documents are entered per walk, in composed
    order: a text read's joint and text passes share one budget; the landmark
    walk and the settle wait each have their own (and each landmark candidate's
    text read its own). Nesting is followed to any depth within that count, and
    a skipped frame never spends it.
  - **The fast path.** A page with no readable frame and no shadow host keeps
    `innerText`, byte for byte. A page with a visible, non-zero-size,
    same-origin `about:blank` iframe (an ad slot, an editor's helper frame) now
    leaves that path even though the frame adds no text: its body goes through
    the composed assembly, so separators there can differ from `innerText`'s.
  - **Frameset pages.** `document.body` is the `<frameset>`, a joint whose
    composed children are its frames; the page-text fallback and the full shape
    read it through the walk, and the confirm step labels the clip `article (whole
    page)` (`fallback: "page"`). A frameset with no readable frame still ends at the
    bookmark.
- **Settling.** A `MutationObserver` on `document.body` (`childList`, `subtree`,
  `characterData`; no body → no wait). A mutation inside a shadow root or a
  frame's document is not delivered to an observer on the light tree, so the
  **same observer** also watches every open shadow root and every readable
  same-origin frame's content reachable by a composed walk from the body when
  the wait starts, and every one under an element added during the wait (an
  added own host is not walked); each root and frame document is observed once.
  A frame that loads or navigates during the wait is not watched: its new
  document replaces the one observed. Settled = no mutation for **500 ms**
  (`SETTLE_QUIET_MS`); the wait gives up at **3,000 ms** (`SETTLE_MAX_MS`) and the
  capture reads whatever is there. Records that only touch the extension's own
  hosts (the four ids in `OWN_HOST_IDS`: panel, toast, cue, palette) are ignored — those
  mount on `documentElement`, outside `body`, so the filter guards one a page
  re-parents. The observer is disconnected — the body and every root and frame document with it —
  and both timers cleared on every exit.
  Only interactive captures wait.
- **Title and source.** A main-section or page-text clip takes its title and
  `source` the way an article clip does: Readability's when the parse produced
  metadata, the page's own otherwise.
- **A page with no title.** The gateway refuses an empty title, so a capture never
  carries one: `pageTitle` (`capture-in-page/page-context.ts`) falls back to the
  page's first `h1` that has text (whitespace collapsed, 200 characters at most,
  never ending in half a surrogate pair),
  then to the address. `buildClipPayload` repeats the last step for a result
  that still has a blank title, since the result comes from the page.
- **`fallback` never travels.** `CaptureResult.fallback` is `"main" | "page"`;
  `isCaptureResult` accepts only those and refuses a result carrying both
  `fallback` and `transcript`; `runCapture` drops it from a selection and a
  full-shape result, and `buildClipPayload` never copies it. It exists so the
  confirm step (a notice — "No article found on this page. This is the page's
  main section." — and the mode row `article (main section)` / `article (whole
  page)`, plus the "Cut" row when the cap applied), the popup, the shortcut toast
  and the panel's Save line can say which part of the page was saved, from one
  wording module, [`fallback-wording.ts`](../../src/shared/fallback-wording.ts).
- **Coalescing.** The in-flight slot is the transcripts' (see *One interactive
  article capture per shape at a time per page* in [Video transcripts](./video-transcripts.md)): only interactive article calls
  in the same shape share a run, and a non-interactive capture never uses it.
- **The corpus.** `test/e2e/hard-pages.e2e.ts` runs a fixed local corpus of hard
  pages (`test/e2e/fixtures/hard-pages/`, served by the mock gateway at
  `/hard/<slug>` from a fixed slug list) through the panel's Save in a real
  Chromium. Each fixture is a realistic page of its kind — no paragraph planted to
  steer Readability — and names its expected outcome (`nimbus-expect`: article,
  main, page or bookmark), the marker its saved body must contain and, where it
  matters, one it must not (a sidebar, a stray footer) — when that one lives in
  a frame (`cross-origin-frame`), `nimbus-expect-frame-text` names it again and
  the suite first checks the frame marked `data-nimbus-expect-frame` shows it, since an absent marker proves
  nothing if the frame never loaded. The frame fixtures load their frames from
  `/hard/<slug>` too (`HARD_PAGE_PARTS`, served but not run), and the foreign
  frame from the mock gateway under its other host name, `localhost` — another
  origin than `127.0.0.1`. The panel mounts and saves on a frameset page too
  (`frameset-console`; observed 2026-12-20 in Chromium). Each fixture's head
  comment says why it gets that outcome. The late fixtures start rendering only once the panel is
  up, behind an animated loading line, and the suite checks the content landed
  well after the worker called the capture, so only the settle wait can have seen
  it. Each fixture is its own test, so one failure does not stop the rest, and
  the suite prints `capture success N/M` once every fixture has an outcome,
  naming the ones that failed. That is the ROADMAP's "Capture success" measure —
  in CI, never as telemetry.
- **Stated bounds.** "Main section" depends on the page marking it (`main`,
  `role="main"`, `article`); a page that marks nothing gets its whole visible
  text, menus included, and the confirm step says so. Content that loads on
  scroll or behind a click is not captured, nor is the content of a closed
  shadow root. Same-origin frames are read; a cross-origin frame never is. A
  frame's article is captured as a main section or page text, never by
  Readability (which parses a clone of the top document, and a clone carries no
  frame documents); past 20 same-origin frames the later ones are skipped; a
  frame that loads or navigates during the settle wait is not watched; text
  selected inside a frame is not a selection clip. An article inside a shadow root is captured as a main
  section or page text, never by Readability (which parses a clone, and a clone
  carries no shadow roots); text selected inside a shadow root is not a selection
  clip; whitespace where a shadow root meets its host's light content is
  approximated; a shadow root attached during the settle wait to an element
  already in the page is not watched; text nodes directly in the light DOM of an
  element with a closed root, beside a joint, can be read though the closed root
  does not render them (the page's own text, never the closed root's; its light
  child elements are tested with `checkVisibility` and drop out when unslotted);
  a `visibility: visible` descendant of a `visibility: hidden` joint that has a
  box is dropped, where `innerText` keeps it; and a shadow host whose `:host` is
  `display: contents` has a zero box, so it is never the main section (its
  content is still in the page text). A page
  that never stops changing (a clock, a ticker) costs the full 3 s, once; a thin
  page with a caption track up to 8 s (3 s settle + 5 s track wait). A page that
  is idle while it fetches — no DOM change for 500 ms, or content revealed by
  toggling an attribute (`hidden`, a class, `aria-busy`) on nodes already there,
  which the observer does not watch — may be read before its data arrives. A
  real article in short paragraphs inside a fuller `<main>` is saved as the main
  section (see *The cost*). Closing the popup during the wait drops that clip,
  as for transcripts.
