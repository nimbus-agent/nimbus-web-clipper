# The clip pipeline

Part of [Architecture](../architecture.md).

One pipeline serves **both** entry points — the popup's `clip` message and the
quick-clip route (context menu / `Alt+Shift+D` hotkey). Both build the same
`clipDeps`, call the same `handleClip` and reconcile through the same
`reconcileAfterClip`, so their behavior can never drift.

```
gesture (popup button │ context menu │ hotkey)
      │
      ▼
capture-in-page.ts  ──►  CaptureResult { url, canonicalUrl?, canonicalRejected?, source?, title, mode, body, readableFound, shape?, transcript?, fallback? }
      │                    (a video transcript, Readability, the main section or page text, full-page text, or fallback.ts bookmark; page-meta.ts for source)
      ▼
handleClip(deps)  ──►  clip.ts builds ClipPayload  ──►  postClip → gateway POST /v1/clips
      │
      ├─ 2xx            → respond ok { status: "created" | "updated" }
      ├─ transient      → enqueue + respond { ok:false, queued:true }   (unreachable / 429 / 5xx)
      └─ terminal       → respond { ok:false, queued:false }            (400 invalid / 413 too-large)
      │
      ▼
reconcileAfterClip()  → syncQueueState(): repaint toolbar badge; arm/clear the flush alarm
                        (never fails the clip; if it breaks, a queued clip still gets the alarm)
```

`canonicalUrl` is present only when the page declared a `<link rel="canonical">`
and [`resolveCanonical`](../../src/shared/canonical.ts) accepted it; `canonicalRejected`
is set instead — never both — when it refused the declaration (cross-origin,
a site-wide collapse to the homepage, an unparseable value, or a non-web
scheme). Either way `canonicalRejected` never reaches the gateway: `ClipPayload`
has no such field, it exists purely so the pre-send preview can say the
declaration was overridden, and why.

`source` is the page's own account of itself — author, publish date, site name,
language, lead image — read by [`page-meta.ts`](../../src/capture/page-meta.ts) and
merged under Readability's own reading on the article path. It is the only field
on `CaptureResult` that is **page-controlled and unbounded**:
[`buildClipPayload`](../../src/shared/clip.ts) rebuilds it from the five known
fields under the gateway's own caps (`buildClipSource`), and nothing forwards the
object the page returned. That is the client half of the gateway's **I32** rule,
and it is why the `source` rung in both cross-boundary guards
(`isSourceShape`) is deliberately shallow: a malformed byline is dropped during
the rebuild rather than costing the user the whole capture — and at the offline
queue, where `clip-queue-store.ts` reads with `value.filter(isQueuedClip)`, a
per-member rejection would discard the entire clip rather than the field.
`source` needs the **gateway release that added it, 2.12.0**, or later; older
gateways drop it with no error. That is a floor from an old release line — the
gateway's own version has since passed **7.5.0** — not a claim that 2.12.0 is
recent.

## Two page shapes: readable and full page

An `article` capture has two shapes, `CaptureShape = "readable" | "full"`
(`src/shared/types.ts`). **Readable** is Readability on a clone of the page, then
the fallback chain ([Hard pages](./hard-pages.md)). **Full page** is the live `document.body.innerText`
(read through open shadow roots when the page has any — see [Hard pages](./hard-pages.md)), run
through the pure `normaliseFullPageText` in
[`full-page.ts`](../../src/capture/full-page.ts) (C0 controls and DEL stripped, line endings to `\n`, runs of
spaces/tabs to one space, spaces around a newline dropped, three or more newlines
to two, trimmed). `innerText` follows layout, so `<script>`, `<style>` and
`display:none` text stay out; a `null` body, a body that is not rendered (the HTML
standard makes `innerText` return `textContent` there, scripts included — the
check also covers a hidden `<html>` and uses `checkVisibility` when present) or
text that is empty after normalising falls through to the same fallback chain, so
a full-page clip reports `readableFound: false` only when the page truly had no
text. It exists for the pages Readability keeps the wrong block of or nothing from
(dashboards, runbooks, wiki tables).

- **Sent as `article`.** The locked contract accepts `mode: "article" |
  "selection"` only, and an `article` clip's identity is its canonical URL alone,
  so re-clipping a page in the other shape *updates the same item* — one page, one
  clip, the latest shape wins. `shape` is never in `ClipPayload`;
  `buildClipPayload` does not copy it.
- **Capped at 200,000 characters** (`MAX_FULL_PAGE_CHARS`, `src/shared/types/capture.ts`),
  and so is every other clip body: `buildClipPayload` (`src/shared/clip.ts`) cleans and
  caps the body of every mode and shape with the same two functions
  (`src/shared/body-cap.ts`), because a long readable article, a long selection or a
  long transcript met the same `413` after the preview had said "All of it is sent."
  The gateway answers a request over 1 MiB with a terminal, unqueued `413`; 200,000
  UTF-16 units is at most ~600 KB at 3 UTF-8 bytes each (a surrogate pair is two
  units for four bytes), and the normaliser strips control characters and turns
  lone surrogates into U+FFFD, so none costs a 6-byte JSON escape — leaving room
  for metadata, and far more than the store keeps. The cap never splits a
  surrogate pair (it keeps the pair whole, one unit over), and a capped body ends
  with `…`; so a capped body is always longer than the cap and an uncapped one
  never is, which is how the preview's "Cut" row tells them apart. The row names
  what was cut: the page's text, the selection or the transcript.
- **The worker sets the shape, not the page.** `runCapture(tabId, mode, shape, opts?)`
  attaches the shape it *requested* to an `article` result and omits it on
  `selection`. There is one `isCaptureResult` (`src/shared/messages/capture.ts`), imported
  by `src/browser/scripting.ts`; it accepts `shape` absent or a valid value.
- **Known bounds.** Injected into the top frame only (no `allFrames`): a
  same-origin iframe's or frame's text is read from there, where the frame sits
  (see [Hard pages](./hard-pages.md)), and a cross-origin frame's never; only the DOM as currently rendered (a virtualised list yields what is
  on screen); rendered `aria-hidden` text such as icon ligatures is kept; a browser
  PDF viewer has no text body, so a PDF is routed away from capture to the
  gateway's PDF route ([PDF capture](./pdf-capture.md)) and only reaches the URL
  bookmark when that route cannot help; the panel's Save and the palette's clip on
  a PDF tab in Chrome take that route too, under the content-script exception in
  [PDF capture](./pdf-capture.md)'s sender gate.
- **Who reads the remembered default** ([`capture-shape-pref.ts`](../../src/background/capture-shape-pref.ts),
  key `capture-shape`, any other stored value reads `readable`, as does a failed
  read): the popup's "Clip page" (its Readable / Full page control writes the
  default), `quickClip(…, "article")` — shortcut, context menu and palette — and
  the panel's "Save a copy" / "Update this copy". **Never** the pref: `selection`
  clips, research briefs and the panel's Ask (`briefDeps.capture` and
  `panelBriefDeps.capture` are always `readable`) — a brief source is research
  text, and the toggle is about what a *clip* stores. The preview's Mode row reads
  `article (full page)` /
  `article (readable)`, and the quick-clip toast adds "(full page)" to a created or
  updated result.

The gateway's status codes are mapped to a small, closed set of typed reasons in
[`gateway-client.ts`](../../src/background/gateway-client.ts): `unreachable`,
`unauthorized`, `rate_limited` (429 + `Retry-After`), `payload_too_large` (413),
`invalid_request` (400), `server_error`. **The distinction between transient and
terminal is the whole game** — it decides whether a failed clip is queued for
retry or reported and dropped.

## Tag memory: the worker writes, the popup reads

The popup's Tags field offers the user's own recent tags back as chips. The
history is the key `tag-history` in `chrome.storage.local`, `{ v: 1, tags: string[] }`,
most recent first, capped at 50; at most 8 are offered.

- **One predicate, on write and on read.** `isRememberableTag`
  ([`tag-history.ts`](../../src/shared/tag-history.ts)): a string of 1-64 characters,
  equal to its trim, with no comma and no control, format/bidi or line/paragraph
  separator character. `parseTagHistory` re-applies it to what storage returns
  (type narrow, runtime wide), so a hand-edited value reads as at most 50 valid
  tags. A longer or odd tag is still sent with its clip; it is just not remembered.
  Tags dedupe case-sensitively, because the gateway stores them verbatim.
- **Only the worker writes.** [`tag-history-store.ts`](../../src/background/tag-history-store.ts)
  keeps one `createWriteChain()`, and the chain is in-memory and per-context, so a
  second writer would lose updates. `recordTags` reads storage directly rather than
  through `readTagHistory`: a failed read must abort the write, not overwrite the
  history with a merge onto nothing. Array order is the recency (no timestamps): a
  clip's tags go to the front in the order sent, their older copies removed.
  `clearTagHistory` removes the key rather than setting an empty value, so it
  works even when storage is full. The popup reads through the storage seam, as
  `getCaptureShape` does, never `sendMessage`. Unpair keeps the history; it is the
  user's vocabulary, not the gateway's data.
- **When it records.** `handleClip` records after `created` / `updated`, and after
  the queue write resolves for a queued clip. It is awaited (the MV3 worker must
  not suspend first) inside `.catch(() => undefined)`, so it can never fail a
  clip. Validation errors, 413, other failures and a throwing queue write record
  nothing.
- **Only extension pages record or clear.** The message seam's `MessageSender` carries
  `isExtensionPage` next to `tabId`: the sender's URL starts with
  `chrome.runtime.getURL("")`. A tab id cannot tell the two apart, because Options
  opens in a tab and its messages carry one. A `clip` from a content script (the
  panel) never records, whatever tags it sends, and the quick-clip path passes
  `false`. The `tag-history-clear` message (Options' *Forget tag history*, Stage 4)
  is refused from anything else.
- **Matching** ([`tag-suggestions.ts`](../../src/popup/tag-suggestions.ts)):
  `suggestTags` and `appendTag` share one matcher (the trailing fragment, trimmed
  and lower-cased with `toLowerCase`, is empty or a prefix of the tag). The popup
  reads history once per `DOMContentLoaded`, discards a stale read by generation,
  renders from the live field value, and disables the chips with the composer.
- **The saved copy's tags** ([`tag-box.ts`](../../src/popup/popup/tag-box.ts)): the
  `clip-lookup` answer carries `savedTags`, the tags of a page clip of exactly this
  address, and the popup puts them in the box. A clip then names the box's tags; an
  empty box sends `[]` (remove them) only when saved tags were shown in it, and
  otherwise names none, which the gateway reads as "keep what the copy has". Tags the
  box could not send back unchanged (one with a comma, one the gateway masked) are not
  shown. The quick clip and the panel have no tag box and never name tags.
- **Why not tags from related items.** `POST /v1/clips/related` returns no tags,
  so that half waits for the gateway ([ROADMAP](../../ROADMAP.md)).

## Showing what leaves (Phase 1.3 / C4.2)

Several outbound requests get a confirm step, among them the popup's clip and
the panel's targeted fetch. They share **one pure builder module**
([`shared/preview.ts`](../../src/shared/preview.ts)) and **one pure renderer**
([`shared/preview-view.ts`](../../src/shared/preview-view.ts)); the popup and the
panel each supply only their own DOM around them.

```
ClipPayload  ──► buildClipPreview  ──┐
                                     ├──► renderPreview(doc, …) ──► popup DOM │ panel Shadow DOM
FetchTarget  ──► buildFetchPreview ──┘
```

- **One builder per request shape, both fed the real thing.** `buildClipPreview`
  takes the `ClipPayload` the popup is *about to send* — not a second
  description assembled for display — so the preview cannot describe one request
  while another goes out. `buildFetchPreview` does the same for `FetchTarget`.
  A drift between what is shown and what is sent would need a change to the send
  path itself, which is the point.
- **Fields are listed explicitly, never iterated off the object.** This is the
  defence of the one hard invariant here: *the bearer token must never appear in
  a preview.* An `Object.keys(payload)` loop would faithfully render whatever a
  future caller happened to pass in — which is exactly how a secret reaches a
  screen. Adding a field to the preview is a deliberate line of code; inheriting
  one is not possible. (The token is not in `ClipPayload` today. This holds the
  property by construction rather than by remembering to re-check.)
- **The excerpt is cut; the reported length is not.** `bodyLength` is the length
  of the **whole** body even when only `EXCERPT_CHARS` of it is shown, because
  the user is agreeing to send the whole body. A preview that quietly reported
  only the part it displayed would understate what leaves — the same failure
  mode as no preview at all, wearing a preview's clothes.
- **Only clips get an off switch** (the popup's and the panel's Save). `preview-pref.ts`
  stores `preview-enabled` and **defaults to on, including when the read fails**
  — fail safe, not fail quiet: showing a preview the user turned off is an
  annoyance, while sending without one because storage returned something odd is
  precisely what this surface exists to prevent. The fetch confirm has no switch
  at all; it is an I13 write under the user's stored provider credential.
- **Quick-clip has no preview, deliberately.** The context menu and
  `Alt+Shift+D` are *one-gesture* paths — there is no popup DOM to render into,
  and interposing a confirm step would defeat the gesture. They report in the
  toast afterwards, and the trust panel says so in those words rather than
  implying every clip is confirmed.
