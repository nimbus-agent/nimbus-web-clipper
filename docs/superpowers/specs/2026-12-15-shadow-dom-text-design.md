# Shadow DOM text — design

Status: draft, 2026-12-15. Client only: no gateway change. ROADMAP § Capture · client
only, "Hard pages, the rest" (its shadow-DOM third; scroll-loaded content and iframes
stay open). Builds on Hard pages (`docs/architecture.md` § Hard pages).

## Intent

Hard pages taught a page clip to fall back from the article to the page's main section,
then its visible text. Both fallbacks read the page with `innerText` and find the main
section with `querySelectorAll`, and neither sees inside a **shadow root**. Measured
2026-12-15 in Playwright's Chromium and Firefox: on a page whose body holds light text, a
host with an open shadow root holding a `<main>`, a closed root, and a custom element
that slots light children, `document.body.innerText` is `"light text slotted light"` in
both browsers. The open root's text, the closed root's text and the custom element's own
shadow text are all missing, and `document.querySelectorAll("main")` finds nothing.

Apps built from web components render almost everything inside shadow roots: ServiceNow's
Next Experience, Salesforce Lightning in native-shadow orgs, Home Assistant, many in-house
design systems (Lit, Stencil, Shoelace). Those are the internal tools capture exists for.
Today such a page clips as a bookmark, or as its outer chrome only.

After this change the readable shape's main-section and page-text fallbacks, and the full
shape, read the page as it is **rendered**: open shadow roots included, light children
placed where their slots put them, and nothing a slot does not render.

## Ruling (2026-12-15)

**Open shadow roots only; closed roots are never read.** A content script can open a
closed root (`chrome.dom.openOrClosedShadowRoot` in Chrome, `element.openOrClosedShadowRoot`
in Firefox), but the main page-level users of closed roots are other extensions' injected
UI (a password manager's inline autofill menu, which shows the user's usernames), and a
closed root is the page's or that extension's explicit choice to hide its internals. An
open root is already readable by any script on the page. Cost if wrong: an app that renders
its content in closed roots stays as uncaptured as it is today; reading them later is one
added lookup.

## Goals

1. A page clip of a page whose content lives in open shadow roots saves that content, by
   the existing chain: its main section when one is marked (inside a shadow root or not),
   else its visible text.
2. The full shape saves the same rendered text.
3. A page with no shadow roots is captured exactly as today: same text, same speed.
4. The hard-pages corpus gains shadow-DOM fixtures, so the "Capture success" measure
   covers them.

## Non-goals

- Closed shadow roots (the ruling above).
- Readability on shadow content. Readability parses `document.cloneNode(true)`, and a
  clone carries no shadow roots; `isProbablyReaderable` walks the light DOM. A page whose
  article sits in a shadow root is not readerable, and is captured by the main-section or
  page-text fallback. Rebuilding a flattened clone for Readability is a larger change, with
  no evidence yet that it is needed.
- Selections inside a shadow root (`getSelection()` does not expose them in Chrome without
  `getComposedRanges`); iframes; content that loads on scroll or behind a click.
- Site-specific extractors.

## Anti-goals

- **No slower common case.** Finding no shadow host costs one tree walk, and then the text
  is `innerText` as today.
- **No other extension's UI, and none of ours.** No closed root is read. The extension's
  own hosts (the four ids it mints: panel, toast, cue, palette) are never read and never
  observed, even if a page re-parents one into the body.
- **No page change.** Nothing is attached, opened, clicked or written.

## Definitions

- **Safe DOM reads.** The page's DOM is not ours to trust: on a `<form>`, a control named
  `id`, `parentElement`, `shadowRoot`, `childNodes` or `innerText` replaces that property
  (verified 2026-12-15 in Chromium and Firefox: `form.shadowRoot` and `form.parentElement`
  return the `<input>`, `form.childNodes` is not a list). Every read below goes through
  prototype getters, in one module (`src/capture/dom-read.ts`): `Element.prototype`'s
  `shadowRoot` getter (the result kept only if it is a `ShadowRoot`), `getAttribute`,
  `localName`, `matches`; `Node.prototype`'s `childNodes` and `parentNode` getters;
  `HTMLSlotElement.prototype.assignedNodes`; `HTMLElement.prototype`'s `innerText` getter;
  `Element.prototype.getBoundingClientRect`; `Document.prototype`'s `defaultView`,
  `documentElement` and `body` getters (a `Document` has named properties too: an
  `<img name="defaultView">` replaces `document.defaultView`).
  The existing `isRendered` fallback loop (`node.parentElement`) is moved onto these too: on
  such a form it loops forever today.
- **Shadow root of an element:** the open root from the safe `shadowRoot` getter, or
  `null`. Closed roots are never looked up.
- **Own host:** an element whose `id` attribute is exactly one of the four the extension
  mints — `nimbus-related-host` (panel), `nimbus-toast-host`, `nimbus-cue-host`,
  `nimbus-palette-host` (`OWN_HOST_IDS` in `src/shared/panel-host.ts`). An own host, and
  everything in it, light or shadow, contributes nothing and is never observed. A page's
  own element whose id merely starts `nimbus-` (Nimbus Note, a theme) is the page's: a
  prefix rule would erase it, on pages with no shadow DOM too.
- **Slot:** a `<slot>` whose root node is a `ShadowRoot`. A `<slot>` in the light DOM is
  an ordinary element.
- **Composed children** of a node, the rendered (flat-tree) order:
  - an element with a shadow root: the root's child nodes (its light children are rendered
    only where a slot places them);
  - a slot: `assignedNodes()`, or its own child nodes (the fallback content) when
    nothing is assigned. One level at a time, never `flatten: true`: flattening
    replaces a nested slot by what it places and loses that slot's own style;
  - anything else: its child nodes.
- **Composed walk:** depth-first over composed children. Every rule that "walks the page"
  below means this walk, skipping own hosts.
- **Composed parent** (for the `isRendered` fallback): the safe `parentNode`; when that is
  a `ShadowRoot`, its `host`; stop at anything that is not an `Element`.
- **Joint:** the start element, or an element under it, that is a shadow host, a slot or an
  own host, or that has a joint among its composed children. Joints are found in **one
  bottom-up pass** of the composed walk into a `Set`, then looked up; never by a per-node
  subtree search (that is quadratic on deep component trees). Below a joint, `innerText`
  is not the rendered text: it follows DOM children, so it misses shadow content, reads
  unassigned light children, and reads an own host's light text.

## Visible text

`readVisibleText(el, doc)` still returns `""` for an own host or an element that is not
rendered, and normalises and caps what it returns. What changes is how the raw text is
gathered.

- **No joint** (the start element is not one; this is every page without web components
  or a re-parented own host): the start element's `innerText` when it is a string, as
  today, else `""`.
- **Otherwise** the rendered text is assembled from pieces, walking composed children:
  - **a container** — a joint, or any element whose computed `display` is `contents` —
    contributes its composed children's pieces, in order. A **boxless** container (a slot,
    or a `display: contents` element) contributes nothing only when its computed `display`
    is `none`: it has no box, and `checkVisibility()` is `false` for both (verified
    2026-12-15 in Chromium and Firefox) while what they place is rendered. Any other
    container has a box and must be rendered (`isRendered`, so `checkVisibility` when the
    browser has it: a closed `<details>`, a `content-visibility: hidden` subtree, a
    `visibility: hidden` host drop out). The start element, when it is a joint, follows the
    same rule, with `display: none` tested on it and every composed ancestor for a boxless
    one;
  - **an `HTMLElement` that is not a container:** its `innerText` when it is rendered
    (`isRendered`) and the value is a string, else nothing; a rendered `<br>` is a line
    break (its `innerText` is empty);
  - **any other element that is not a joint** (an `svg`, a `math`): its `textContent`,
    whitespace collapsed, when `checkVisibility` says it is rendered, else nothing;
  - **a text node** among a container's composed children: nothing when the container's
    computed `visibility` is not `visible`; else its data, each run of ASCII whitespace
    collapsed to one space, unless the container's computed `white-space` is `pre`,
    `pre-wrap`, `pre-line` or `break-spaces`;
  - `script`, `style`, `template`, `noscript` and own hosts: nothing.

  An element's piece that is not empty is set off by a newline **before and after** when
  its computed `display` is not inline-level (`inline`, `inline-block`, `inline-flex`,
  `inline-grid`, `inline-table`, `contents`, `ruby`); an inline piece is joined as is. With
  no `defaultView` every element counts as a block. The whole goes through the existing
  normaliser and the cap, once. Words and their order match the rendered page; the exact
  whitespace at a joint is an approximation of `innerText`'s. The assembly runs on an
  explicit stack, not recursion: a page can nest deeper than the call stack.
- `isRendered`'s fallback (a browser without `checkVisibility`, and jsdom) walks composed
  parents, so a `display: none` host hides its shadow content there too.

## Main section

Candidates come from **one composed walk from `doc.documentElement`** (own hosts skipped),
testing each `HTMLElement` with the safe `matches` against tier 1 (`main, [role="main"]`)
and tier 2 (`article`) in the same pass. Composed order is the tie order, so slotted
`<main>`s rank where their slots put them, and a light `<main>` no slot renders is not a
candidate. The rules are unchanged: rendered, non-zero box, visible text (above) not
thin; most text wins, composed order breaks a tie.

`hasMainElement` and `mainStillLoading` in `capture-in-page.ts` use the same gathered
tier-1 list (`hasMainElement` keeps counting one that is hidden or thin), so a `<main>`
inside a shadow root counts as the page having marked its main section, and a thin one
there still triggers the settle wait. `pick()` gathers once per call and hands the list
to all three, rather than walking the page three times.

## Settling

`waitForSettle` today observes `document.body` only, and a mutation inside a shadow root
is not delivered to an observer on the light tree. The **same single observer** also
observes, with the same options, each open shadow root not already in an `observed` set:

- every one reachable by a composed walk from `document.body` when the wait starts;
- every one under an element a record adds during the wait (each added node is checked
  for being an own host itself before its subtree is walked; non-elements are ignored).

One `disconnect()` on every exit stops all of them, as now. A root attached during the
wait to an element that was already in the page (no insertion) is not seen; the 3 s
ceiling bounds the miss.

## The chain

Unchanged in order and in its decisions. Readability, the readerable test and the
YouTube transcript rule are untouched. The difference is only what the main-section,
page-text, full-page and still-rendering steps can see.

## What the user sees

Nothing new: a shadow-DOM page clip is labelled "main section" or "page text" by the
existing wording, from `fallback-wording.ts`.

## Testing

Unit (jsdom, which implements `attachShadow`, slots and `assignedNodes({ flatten: true })`
but has no `innerText` and no `checkVisibility`; both are stubbed per element, as
`main-section.test.ts` already does):

- open root with text under the body → included; closed root → excluded; an own host,
  light or with a root, re-parented into the body → excluded;
- slot ordering: shadow text before and after a slot, light children placed at the slot;
  an unassigned light child excluded; fallback content used when nothing is assigned;
  nested roots (a host inside a root);
- no shadow host on the page → the result equals today's `innerText` path (the fast path
  is taken: the per-piece reader is never called);
- `mainSection` finds a `<main>` inside a root, prefers the richer of a light and a shadow
  `<main>`, and breaks a tie in composed order;
- `hasMainElement` / `mainStillLoading` see a shadow `<main>`;
- `waitForSettle` stays unsettled while a shadow root mutates, sees a root under an added
  node, ignores an own host's root, and disconnects every observer on exit;
- hostile DOM: a form whose controls are named `id`, `shadowRoot`, `parentElement`,
  `childNodes`, `innerText` does not break the walk, the own-host check or the
  `isRendered` fallback (which today loops forever on it);
- a slot and a `display: contents` wrapper whose stubbed `checkVisibility` is `false` still
  contribute their content, and a `display: none` slot does not;
- the start element itself a host (a `<x-main role="main">` whose root holds plain `<p>`s);
- block separation: `<span>Hello</span><p>World</p>` under a joint keeps the words apart;
  a formatted text node's source newlines collapse, a `pre` one's are kept;
- a re-parented light own host on a page with no shadow roots is excluded (it is a joint);
- `mainSection` ranks two slotted `<main>`s in slot order, not DOM order, and ignores an
  unassigned light `<main>`.

E2E (the hard-pages corpus, real Chromium): three fixtures, realistic of their kind and
with the existing `nimbus-expect` markers:

- a web-component console whose `<main>` sits in an open shadow root → `main`;
- a web-component app with no `<main>` → `page`, its shadow text present and its
  unassigned light text absent;
- a page whose content is in a closed root → whatever its light text gives, never the
  closed text (the marker the body must not contain).

## Docs

`docs/architecture.md` § Hard pages: the composed-walk rule, the open-only ruling and its
reason, the deep main-section gathering, the observer change, and the stated bounds (closed
roots, Readability on shadow content, shadow selections). ROADMAP's "Hard pages, the rest"
drops shadow DOM from its list. CHANGELOG `[Unreleased]` › Added.

## Stated bounds

- Closed shadow roots are not read.
- An article inside a shadow root is captured as a main section or page text, never by
  Readability.
- Text selected inside a shadow root is not a selection clip.
- Whitespace where a shadow root meets its host's light content is approximated.
- A shadow root attached during the settle wait to an element that was already in the page
  is not watched.
- An element with a closed root looks like an ordinary element to a script, so when one of
  its light children is a joint, the text nodes directly in its light DOM are read even if
  its closed root never renders them (a page's own text, never the closed root's). Its
  light child elements are each tested with `checkVisibility`, which is `false` for one the
  closed root does not slot, so those drop out.
- A `visibility: visible` descendant of a `visibility: hidden` slot or `display: contents`
  element is kept, as `innerText` keeps it; under a `visibility: hidden` joint that has a
  box it is dropped with the joint, where `innerText` would keep it.
- A shadow host whose `:host` is `display: contents` (a common Lit / Stencil idiom) has a
  zero box, so it is never the main section; its content is still in the page text.

## Review log

- 2026-12-15, Antigravity (spec): 4 Critical, 6 Important, 1 Minor. All taken. Verified in
  Chromium and Firefox before revising: `checkVisibility()` is `false` for a slot and a
  `display: contents` element; a form's named controls replace `parentElement`,
  `shadowRoot` and `childNodes`. Revised: joints test only `display: none`; prototype-safe
  reads in one module (and the existing `isRendered` loop moved onto them); the start
  element and own hosts count as joints; separators before and after blocks and collapsed
  text-node whitespace; composed-parent fallback; one-pass joint set; one composed walk for
  main-section candidates, shared by `pick()`; one observer with an observed-root set; the
  closed-host light-text and hidden-joint bounds stated.
- 2026-12-15, whole-branch review: 3 Important taken. Own hosts are the four minted ids,
  not the `nimbus-` prefix; a non-joint `display: contents` element is a container; only
  boxless containers skip `checkVisibility`, and a container's text nodes need `visibility:
  visible`. Minors taken: `Document` and `getBoundingClientRect` reads through the
  prototype, `<br>` as a line break, an iterative assembly.
- 2026-12-15, CodeRabbit on #175: two Minor findings, both taken. Slots are read one
  level at a time (a nested `display: none` slot hid nothing under `flatten: true`), and
  the main section is looked for afresh after a caption-track wait (reversing the
  implementer's ruling to reuse `pick()`'s landmarks there).
