# PDF clips from the panel and the palette — design

Status: draft, 2026-12-20; revised after Antigravity's review (14 findings, all taken —
see Review dispositions). Client only: no gateway change, no new permission, no new
gateway route. ROADMAP § Capture · client only, "PDF capture, the rest" (its panel
and palette half; Firefox viewer feedback stays out). Builds on PDF capture
(`docs/architecture.md` § PDF capture).

## Intent

On a tab showing a web PDF, the popup, the hotkeys and the clip menu save the PDF's
text: the gateway downloads it (`POST /v1/clips/pdf`). The panel's **Save a copy** /
**Update this copy** and the palette's **clip** save a bookmark instead, because both
run as content scripts and the worker refuses the PDF route to any content-script
sender (architecture.md § PDF capture, "The sender gate"). After this change they save
the text too, with the same outcome, wording and fallbacks as the hotkey.

## Ruling (2026-12-20, the owner chose it over "keep the bookmark")

**The sender gate gets one narrow exception.** The gate exists so a web page can
never make the gateway download a URL from the owner's network. A content-script
request may take the PDF path only when **all four** hold:

1. **Top frame.** The sender is a content script in the tab's top frame:
   `!isExtensionPage`, `frameId === 0`, `tabId` defined (`isTopFrameContentScript`).
2. **The worker says PDF, from the document itself.** The worker's own probe of
   `sender.tabId` returns exactly `application/pdf` at the time of the request
   (`strictPdf`). The URL-path fallback `classifyPdf` uses when the probe cannot run
   (`isPdfPath`) never qualifies a content-script sender: a content script is already
   running in that frame, so a probe that cannot run means the worker could not
   verify the document, and the path is today's.
3. **The URL is the tab's.** As everywhere on the PDF path, `clipPdf` reads it through
   `tabInfo(sender.tabId)`, never from the message. The panel's pinned URL travels only
   as `expectedUrl`, compared fragment-free with the live tab (`tab_changed` on a
   mismatch).
4. **A real gesture.** The in-page control that sends it acts only on
   `event.isTrusted`. The palette already does for every action; the panel's
   **Save a copy**, **Update this copy** and the PDF confirm's **Send** gain the check.
   This is enforced in the content script — the worker cannot see the event — and is
   load-bearing, not redundant (next paragraph).

Why this is safe enough: on a Chrome PDF tab the top document is the browser's viewer
shell, and an isolated-world content script cannot be impersonated by a page. But that
shell inherits the PDF URL's origin, so a same-origin page that opened the PDF with
`window.open()` holds a live reference to it and could script its DOM — including
dispatching `.click()` on the panel's controls. Such synthetic clicks are
`isTrusted === false` and do nothing; a real click is the user's. A page that merely
embeds a PDF (`<embed>`, `<iframe>`) is an HTML document whose probe is not
`application/pdf`, and a sub-frame never qualifies. Cost if wrong: a script that could
produce a trusted click on the panel of a PDF tab could make the gateway download that
tab's own URL — the page the user is viewing — at most 6 a minute per token.

Firefox: the panel and the palette cannot open in Firefox's PDF viewer at all, so
nothing changes there.

## Goals

1. The panel's Save / Update on a Chrome PDF tab saves the PDF's text through the
   gateway. With the 1.3 confirm on, the confirm step is the popup's PDF confirm (the
   PDF's URL the gateway will download), not a capture preview.
2. The palette's clip on a Chrome PDF tab saves the PDF's text; its result is the same
   toast the hotkey shows on a PDF (including `PDF_SELECTION_TEXT` for a selection
   clip, and `PDF_LOCAL_TEXT` for a local PDF).
3. Every refusal, fallback bookmark, scope gap and wording is the hotkey's or the
   popup's, from `PDF_CLIP_ERRORS`, `pdf.ts`'s line composer and `clip-messages.ts`.
4. Every other tab is captured exactly as today.

## Non-goals

- Firefox's viewer (nothing can be injected there).
- A queue for PDF clips (architecture.md § PDF capture, "Why no queue").
- `unknown` tabs (Firefox's viewer on a URL with no `.pdf`): only the popup offers
  "Clip as PDF", because only the user knows the tab is one.
- Tag memory: the panel and the palette send no tags, and `clip-pdf-page` remembers
  none (`rememberTags: false`), as their bookmark clips never did.

## Anti-goals

- **No URL from a message.** No new message carries a URL the worker would send.
- **No PDF path from a sub-frame, ever**, and none from a document that is not itself
  `application/pdf`.
- **No silent widening.** The exception lives in two named pure functions
  (`isTopFrameContentScript`, `contentScriptPdfAllowed`) with their own tests; every
  other content-script sender keeps `allowPdf: false`.

## Design

### Sender information

`MessageSender` in `src/browser/runtime.ts` gains `readonly frameId?: number`, copied
from `chrome.runtime.MessageSender` and omitted when undefined (as `tabId` is, under
`exactOptionalPropertyTypes`). `service-worker.ts` drops its duplicate `SenderInfo`
alias and uses `MessageSender`.

### The exception (pure, in `src/background/pdf-clip.ts` or a sibling)

- `isTopFrameContentScript(sender): boolean` — condition 1.
- `strictPdf(probe: string | null): boolean` — condition 2's probe test: true only for
  `application/pdf`.
- `contentScriptPdfAllowed(sender, probe): boolean` = both.

### Panel: the `capture` route

`handleCapture`, for a sender that `isTopFrameContentScript`, first reads
`tabInfo(tabId)`:

- `null` or `isRestrictedUrl(url)` → `{ ok: false, reason: "restricted" }` (today's
  vocabulary), with no probe.
- `stripFragment(url) !== stripFragment(req.pageUrl)` → `{ ok: false, reason:
  "url-changed" }`. A fragment-only change (Chrome's viewer writes `#page=N`) is not a
  change.
- Then it probes. `strictPdf` → the new arm `{ kind: "capture", ok: true, pdf: { url:
  stripFragment(url) }, preview: boolean }`, without running `capture.js`. A probe of
  `application/pdf` on a `file:` URL → `{ ok: false, reason: "local-pdf" }`, a new
  `CaptureError` whose `CAPTURE_MESSAGES` line is `PDF_LOCAL_TEXT` (the hotkey and
  popup refuse local PDFs; the panel now does too). Anything else → today's capture.
- Any other sender (sub-frame) → today's capture, no probe.

`previewEnabled()` failing reads as `true` (`.catch(() => true)`), the documented
fail-safe, for the PDF arm and today's arm alike.

### Panel: the `clip-pdf-page` route

New message `{ kind: "clip-pdf-page", expectedUrl: string }`; its guard rebuilds the
message from `expectedUrl` alone (any `tabId`, `url`, `tags` field is ignored).

- **Synchronous refusal:** a sender that is not `isTopFrameContentScript` gets no reply
  and causes no work — the route returns `false` before any `await`.
- **Once async work starts, it always answers**, with a `ClipPdfResponse`
  (`kind: "clip-pdf"`, so `carriesUnauthorized`'s exemption and `postClipPdfTracked`'s
  pinned `markStale` hold, and the panel reuses `isClipPdfResponse`). It re-probes:
  not `strictPdf` → `{ ok: false, reason: "tab_changed" }`, no gateway call, no
  bookmark. Otherwise `clipPdf(pdfClipDeps(false), sender.tabId, [], false,
  expectedUrl)`, so the bookmark fallback, `removeSameItem` of a queued same-page
  bookmark and the 25 s timeout are the existing ones.
- A content-script `clip-pdf` stays refused exactly as today.

### Palette: the `quick-clip` route

`routePalette` passes `allowPdf = isTopFrameContentScript(sender)` to `quickClip`,
which already probes and takes the PDF path only on `pdf`. `quickClip` gains a
`strictPdf` flag passed through to its detection, so that a content-script sender
requires the strict probe (condition 2); the hotkey and menu keep today's detection.
No `expectedUrl` for the palette: it closes on navigation (`navTimer`) and a full
navigation unloads it, and `clipPdf` reads the live tab either way. A selection clip
on a PDF shows `PDF_SELECTION_TEXT`; a local PDF shows `PDF_LOCAL_TEXT` — the
hotkey's toasts.

### Panel: the view

- `pdfConfirm` moves from `src/popup/pdf-view.ts` to `src/shared/pdf-view.ts` (the
  popup imports it from there); the panel renders it in its shadow DOM, and
  `panel-in-page.ts`'s `STYLES` gains `.preview__pdf` spacing (`:host { all: initial }`
  strips paragraph margins).
- A `requireTrusted` option on `panel-view.ts`'s `actionButton` (passing the
  `MouseEvent`), applied to `onCapture`, `onRecapture` and the confirm's Send. Existing
  jsdom tests that `.click()` those controls dispatch a trusted-looking event through
  a test helper instead (jsdom's `.click()` is `isTrusted: false`).
- In flight: the status line is `PDF_DOWNLOADING_TEXT`; the `capturing` latch holds
  for the whole wait (no double send); after the await, a `generation` change or a
  closed panel discards the reply. Cancel on the PDF confirm, and `reread()`, clear
  the pending PDF state and release the latch.
- Outcomes:
  - `ok: true` → `captureState` success line (the hotkey's PDF success wording), then
    `loadHeader()` re-resolves, as after a clip.
  - A saved or queued bookmark → `captureState` with the composed line ("… saved as a
    bookmark"); **no** re-resolve, so the reason stays readable.
  - Nothing saved (`busy`, `rate_limited`, `timeout`, `unreachable`, `unauthorized`,
    `not_paired`, `tab_changed`, `server_error`, or a bookmark that failed) →
    `captureRefusal`, so the header and its Save stay reachable for a retry.
  - `insufficient_scope` → the composed line plus the pasteable
    `nimbus clip scopes` command through `panel-view.ts`'s `appendScopeGuidance`
    (not `scope-hint.ts`, which is the dismissible pre-review/incident hint). The
    scope gap rides beside the line in a new optional field of the panel's capture
    state; with no valid `scopeGap`, the line alone.

## Testing

Unit (pure, injected deps; node unless DOM):

- `isTopFrameContentScript`, `strictPdf`, `contentScriptPdfAllowed`: each condition
  false on its own → false; all true → true; an extension page → false; a `null` probe
  on a `.pdf` URL → false.
- `runtime.ts` `addMessageListener`: forwards `frameId: 0` and `1`, omits it when
  undefined.
- `messages.ts`: `isCaptureResponse` accepts the `pdf` arm and the `local-pdf` reason,
  and rejects `{ capture, pdf }` hybrids and malformed `pdf`; `isClipPdfPageRequest`
  requires a string `expectedUrl` and the rebuilt message drops extra fields.
- `handleCapture`: top-frame + `application/pdf` → `pdf` arm, `capture.js` not run;
  sub-frame → today's; null / `.pdf`-path-only probe → today's; restricted or
  unreadable tab → `restricted`, no probe; different URL → `url-changed`; `#page=2`
  only → still the `pdf` arm; `file:` PDF → `local-pdf`; `previewEnabled` rejecting →
  `preview: true` (both arms).
- `clip-pdf-page` route: no reply and no work for an extension page or a sub-frame;
  `tab_changed` (no gateway call, no bookmark) when the re-probe is not
  `application/pdf`; `tab_changed` when the live URL differs from `expectedUrl`; the
  URL sent is `tabInfo`'s; `recordTags` never called; a 200 removes a queued
  same-page bookmark; a 401 does not trigger the unpinned `markStale`.
- `quick-clip` route: top-frame content script → `allowPdf` true with strict
  detection; sub-frame → false; selection on a PDF → `PDF_SELECTION_TEXT`; a
  `.pdf`-path-only probe from the palette → today's capture.
- Panel (jsdom): untrusted clicks on Save, Update and Send do nothing; the `pdf` arm
  with preview on shows the PDF confirm and Send posts `clip-pdf-page` with the pinned
  URL; preview off posts at once; `PDF_DOWNLOADING_TEXT` while in flight and a second
  click sends nothing; Cancel releases the latch; `reread()` or close during the wait
  discards the late reply; each outcome lands in `captureState` or `captureRefusal`
  as listed; `insufficient_scope` with and without a valid `scopeGap`; success
  re-resolves, a bookmark does not.

E2E: none. A PDF tab's viewer is not drivable by Playwright's extension harness (the
same reason PDF capture has none); `development.md` gains manual steps for both
surfaces in Chrome, labelled human-only.

## Docs

architecture.md § PDF capture: "The sender gate" states the exception, its four
conditions and the `window.open` reasoning; "Surfaces and their bounds" drops "in
Chrome their clip keeps bookmarking". ROADMAP "PDF capture, the rest" keeps only
Firefox viewer feedback. CHANGELOG `[Unreleased]` › Added. `development.md` manual
steps.

## Stated bounds

- Chrome only: Firefox's viewer hosts neither surface.
- A tab the worker cannot verify as `application/pdf` from the document keeps today's
  bookmark from both surfaces (the popup still offers "Clip as PDF").
- No selection clip on a PDF.

## Review dispositions

Antigravity (read-only) reviewed the first draft on 2026-12-20; every finding was
checked against the code and taken.

| # | Finding | Disposition |
| --- | --- | --- |
| 1 | An async route cannot "not reply" after returning `true` | Split: synchronous no-reply for a bad sender; once async, always `tab_changed` |
| 2 | Palette `expectedUrl` claimed but not plumbed | Dropped for the palette (it closes on navigation; `clipPdf` reads the live tab) |
| 3 | `routePalette` cannot call a predicate needing the probe | `isTopFrameContentScript` split out; `quickClip` probes with strict detection |
| 4 | `window.open` same-origin scripting; `.pdf`-path fallback | Rationale corrected (`isTrusted` load-bearing); strict `application/pdf` probe required |
| 5 | `local-pdf` behaviour contradictory | The panel refuses with `PDF_LOCAL_TEXT` (new `local-pdf` capture reason), as hotkey and popup |
| 6 | Probe before URL/restricted checks | `tabInfo` first: restricted → `restricted`, URL mismatch → `url-changed`, fragment ignored |
| 7 | `previewEnabled` rejection not fail-safe | `.catch(() => true)` |
| 8 | Wrong scope-hint component; refusal vs state placement; re-resolve erasing reasons | `appendScopeGuidance`; outcome placement table; re-resolve only on `ok` |
| 9 | Title unused by `pdfConfirm`; popup import from panel; styles | Title dropped; `pdfConfirm` moved to `src/shared/`; `.preview__pdf` styles |
| 10 | In-flight text, latch, Update control, jsdom `.click()` | `PDF_DOWNLOADING_TEXT`, latch + generation/closed checks, `requireTrusted` on all three, test helper |
| 11 | Response kind unspecified | `ClipPdfResponse`, `kind: "clip-pdf"` |
| 12 | `SenderInfo` duplicate; optional `frameId` | `MessageSender.frameId`, omitted when undefined; alias removed |
| 13 | Palette selection wording | `PDF_SELECTION_TEXT`, matching the hotkey |
| 14 | Testing gaps | Added to Testing |
