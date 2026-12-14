# Full page vs. readable — the capture-shape toggle

Status: design, 2026-12-14. Roadmap: § Not tied to a gateway phase → Capture →
"Full-page vs. readable toggle — choose the capture shape per clip, remembered as
a default." Client only; no gateway change.

## Intent

"Clip page" always runs Mozilla Readability and keeps only what it judges to be
the article. On the pages this extension exists for — internal tools, dashboards,
runbooks, wiki tables, settings pages — Readability often keeps the wrong block
or nothing (then the clip falls back to the meta description or the bare URL).
The owner wants a second shape: **the whole page's visible text**, chosen per
clip and remembered as the default for next time.

## Goals

- Two capture shapes for page clips: **Readable** (today's behaviour, the
  default) and **Full page** (the page's visible text).
- The popup shows the choice beside "Clip page"; changing it is remembered and
  becomes the default every page-clip gesture uses.
- Every other page-clip gesture uses the remembered default, so a user who
  prefers full page sets it once: the keyboard shortcut, the "Clip page"
  context-menu entry, the command palette's "Clip page" row, and the panel's
  "Save a copy to Nimbus" / "Update this copy".

## Non-goals

- **No change to selection clips, Ask, briefs or "Add to brief".** They keep
  Readability or the selection; a brief source is research text, and the toggle
  is about what a *clip* stores.
- **No new wire mode.** The locked contract accepts `mode: "article" |
  "selection"` only (gateway `clip-ingest.ts` rejects anything else). A full-page
  clip is sent as `mode: "article"`.
- No per-site memory of the shape, no HTML/markdown body (the body stays plain
  text by contract), no figures.

## Anti-goals

- A full-page clip that silently carries the page's hidden text: scripts, styles,
  templates, CSS-hidden elements. (Bound, stated honestly: `innerText` follows
  layout, not the accessibility tree, so *rendered* `aria-hidden` text — icon
  ligatures, line numbers — is kept.)
- A full-page clip that fails outright (413) or fills the offline queue because
  the page is huge.
- A toggle that changes what Ask/briefs read, so a user's research quietly
  changes shape.
- Two indexed items for one page because the shape changed.

## Constraints from the gateway (verified on Nimbus origin/main)

- `mode` must be `"article"` or `"selection"`.
- An `article` clip's identity is its canonical URL alone (`externalIdFor`); a
  `selection` clip's adds a body hash. So re-clipping a page in the other shape
  **updates the same item** (`status: "updated"`), which is the wanted behaviour:
  one page, one clip, the latest shape wins.
- `POST /v1/clips` rejects a request over **1 MiB** (`MAX_BODY_BYTES_ARTICLE`,
  `http-write-routes/constants.ts`) with a terminal `413` that is not queued; the
  store then clamps a body to the clip type's cap (`bodyCapForItemType`, 16,384
  characters today) and reports the source word count. A full page is the first
  capture that can approach 1 MiB, so the client caps it (below).

## Design

### The shape

`type CaptureShape = "readable" | "full"` in `src/shared/types.ts`.

`__nimbusCapture(mode, shape)` gains a second argument, used only when `mode` is
`"article"`:

- `readable` — unchanged: Readability on a clone, then the fallback chain.
- `full` — `document.body.innerText` on the live document (innerText is layout-
  aware: it skips `display:none`, `<script>`, `<style>`, and keeps line breaks
  between blocks), then normalised by a pure `normaliseFullPageText(raw)` in
  `src/capture/full-page.ts`, in this order: C0 controls (bar `\t`, `\n`,
  `\r`) and DEL stripped; `\r\n`/`\r` → `\n`; runs of
  spaces/tabs → one space; spaces/tabs around a newline removed; three or more
  newlines → two; trimmed. Then **capped at 200,000 characters**
  (`MAX_FULL_PAGE_CHARS`, in UTF-16 units — ≤ ~600 KB at 3 UTF-8 bytes per unit,
  with control characters stripped so none costs a 6-byte JSON escape, so a
  request stays under the 1 MiB limit with room for metadata; far beyond what the
  store keeps). A capped body ends with "…" and the preview says it was cut.
  - `document.body` is `null` (XML, SVG, frameset) → the fallback chain.
  - The body is not rendered (`getComputedStyle(body).display === "none"`), where
    the HTML standard makes `innerText` return `textContent` (scripts included) →
    treated as empty → the fallback chain.
  - Empty after normalising → the fallback chain (meta description, else URL).
  - `readableFound` is `true` when the normalised text is non-empty and `false`
    only on the fallback chain, so a full-page clip reports "Saved"/"Updated",
    never "Saved as a bookmark", unless the page truly had no text. Title, canonical URL
  and source metadata come from the same code as today (`readPageMeta`; for
  `full` no Readability parse runs, so `mergeSource` gets `null` for the article
  side, as the selection path already does).

The page-side function stays untrusted: a page that rewrites `__nimbusCapture`
can return anything, as today. `CaptureResult` gains `readonly shape?:
CaptureShape`, but the **worker sets it**, not the page: `runCapture(tabId, mode,
shape)` attaches the shape it *requested* to an `article` result and omits it on
`selection` (spread-omit under `exactOptionalPropertyTypes`, never
`shape: undefined`). The two `isCaptureResult` copies became one, exported
from `src/shared/messages.ts` (used by `isClipRequest`/`isCaptureResponse`) and
imported by `src/browser/scripting.ts`; it accepts `shape` absent or one of the
two values (via `isCaptureShape`). `shape` is never sent: `ClipPayload` is the wire
shape and `buildClipPayload` does not copy it (tested).

**Known bounds.** Top frame only (`executeScript` without `allFrames`), so iframe
content — common on dashboards — is not captured; only the currently rendered DOM
(a virtualised list gives what is on screen); a browser PDF viewer has no text
body and falls back to the URL until PDF capture ships.

### The remembered default

`src/background/capture-shape-pref.ts`, beside `preview-pref.ts` and the same
pattern: `getCaptureShape(): Promise<CaptureShape>` (default `"readable"`; any
stored value that is not one of the two reads as `"readable"`), and
`setCaptureShape(shape): Promise<void>`. Stored under `capture-shape` in
`chrome.storage.local` (kebab-case, like the five sibling pref modules).

### Where the shape is chosen

- **Popup.** A two-option segmented control "Readable · Full page" directly under
  the "Clip page" button, preselected from the stored default. Changing it writes
  the default immediately (so closing the popup keeps it). "Clip page" captures
  in the selected shape; "Clip selection" ignores it. Two races are closed:
  `clip("article")` awaits the initial read before reading the control, and a
  late initial read never overwrites a choice the user already made. While a
  preview is open, `setComposerEnabled(false)` disables the control with the
  rest of the composer, so the shape cannot disagree with the pending clip.
- **Shortcut, context menu and palette "Clip page"** all reach
  `quickClip(…, "article")`; the worker reads the stored default there.
  `QuickClipRequest` keeps carrying only `mode` — a shape never comes from a
  content script.
- **Panel "Save a copy to Nimbus" / "Update this copy"** (`routeCapturePair` →
  `handleCapture` → `captureTab`): the worker reads the stored default too.
  `captureTab` gains a `shape` parameter, defaulting to `"readable"`.
- **Preview** (popup and panel share `buildClipPreview`): `buildClipPreview`
  takes the shape as an optional argument and the existing "Mode" row reads
  `article (full page)` / `article (readable)`; no new `ClipPreview` field, so
  `isClipPreview` and both preview renderers are unchanged.
- **Quick-clip toast:** the existing vocabulary, suffixed for a full-page success
  — "Saved to Nimbus (full page)." / "Updated in Nimbus (full page)."; bookmark,
  offline, rate-limited and error toasts unchanged.
- **Always readable, never the pref:** `briefDeps.capture` (research briefs, and
  the panel's "Ask about this page", which spreads `briefDeps`). `passage-collect`
  captures `selection` and is untouched. The never-clip-twice lookup does not
  capture at all.

### Options

No Options control: the popup is where the choice is made and remembered, which
is what the roadmap asks for. The "What we send, and when." copy (Options stage
4, `options.html`) gains one sentence: a full-page clip sends the page's visible
text, capped.

## Testing

- Unit (node): `normaliseFullPageText` on raw strings — `\r\n`, tabs, blank
  lines holding spaces, 3+ newlines, trim — and the 200,000-character cap.
- Unit (jsdom, which has no `innerText`): define `innerText` on `document.body`
  to test the `full` wiring only — null body, non-rendered body, empty text →
  fallback chain with `readableFound:false`; non-empty → `readableFound:true`
  with the page's title/source metadata; `readable` unchanged.
- Unit: `capture-shape-pref` default, round-trip, garbage → readable; both
  `isCaptureResult` copies accept absent/valid `shape` and reject others;
  `runCapture` attaches the requested shape to `article` only; `buildClipPayload`
  drops `shape`; `quickClip` reads the pref for `article` and not `selection`;
  `handleCapture` (panel) reads the pref; `briefDeps.capture` passes `readable`
  whatever the pref; the popup control preselects, persists, is locked while a
  preview is open, and wins over a late initial read; the preview's Mode row; the
  toast suffix on created/updated and none on bookmark.
- The real `innerText` behaviour (hidden elements, `<script>`/`<style>`, block
  breaks) is asserted in the e2e, which runs a real browser.
- E2E (mock gateway): `test/e2e/capture-shape.e2e.ts`, `COVERS` `capture-shape`
  — Playwright opens the popup as its own tab, so it cannot clip from the popup
  (the popup's active tab would be itself). The suite (a) opens `popup.html`,
  selects Full page, reopens it and finds Full page still selected; (b) clips a
  fixture page — an article Readability keeps, a sidebar it drops, a `<script>`
  marker, a `display:none` marker — through the panel's "Save a copy", once per
  stored default: readable lacks the sidebar; full has it, has neither marker,
  and the mock records `mode:"article"` with no `shape`. A matching `<!-- e2e:capture-shape -->` step in
  `development.md`.

## Docs

`architecture.md` § clip pipeline: the two shapes, why full page is sent as
`article` (contract + identity), the 200,000-character cap and why, the known
bounds, why only clips use the pref. `ROADMAP.md`: drop
the bullet. `CHANGELOG.md` `[Unreleased]` → Added. `store/listing.md` feature
list: one clause if it describes "Clip page". `CLAUDE.md` Layout: the new pref
file and `src/capture/full-page.ts`; "the five `*-pref(s).ts` toggles" becomes six.

## Left to the builder

The control's markup and CSS (follow `popup.css`), exact toast/preview wording
beyond the strings above, and test fixture pages.

## Review dispositions

Antigravity, round 1 (2026-12-14) — 16 findings, all accepted: the 1 MiB request
cap (client cap at 200,000 characters); jsdom has no `innerText` (pure normaliser
+ e2e for real layout); `readableFound` defined for `full`; the panel's "Save a
copy" path and the palette row classified; the shape set by the worker and
guarded in both `isCaptureResult` copies; null/non-rendered body; the
`aria-hidden` claim corrected; preview via the Mode row; toast vocabulary kept;
popup races and preview lock; normaliser order; non-pref callers corrected; key
`capture-shape`; known bounds stated; Options and `CLAUDE.md` pointers fixed.

Antigravity, plan round (2026-12-14) — the e2e cannot clip from the popup in
Playwright; it clips through the panel and checks the popup's memory separately.
