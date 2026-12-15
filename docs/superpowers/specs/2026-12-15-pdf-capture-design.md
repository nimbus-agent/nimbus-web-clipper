# PDF capture — browser side

Status: draft, 2026-12-15, revised after review. Gateway side: Nimbus#2432
(`POST /v1/clips/pdf`, scope `pdf`, invariant I65), whose spec is
`docs/superpowers/specs/2026-12-14-clip-pdf-fetch-design.md` in the Nimbus repo.

## Intent

Clipping a PDF today saves nothing useful. In Chrome, capture runs Readability over the PDF
viewer's host document, finds no article and saves a **bookmark** (title and URL). In Firefox,
the built-in pdf.js viewer does not let an extension inject a script, so the popup says "Nimbus
can't clip browser system or store pages", and the hotkey flashes the error badge.

After this change, clipping a tab showing a web PDF asks the gateway to download the PDF and save
its text. When the gateway cannot (sign-in wall, scan, old gateway, missing permission), the clip
still lands as a bookmark, as it does today in Chrome, and the user is told why.

## Owner decisions already taken (2026-12-14)

- The **gateway** downloads the PDF; the extension never fetches it. The extension's only
  network destination stays the loopback gateway; `host_permissions` and every other manifest
  key are unchanged.
- The gateway reaches public `https` hosts plus hosts the owner lists in `nimbus.toml`
  (`[clips] pdf_hosts`).
- A login-protected PDF answers `auth_required`, distinct from `not_pdf`.

## Goals

1. **Detect a PDF tab** from the popup's "Clip page" and "Clip selection", the clip hotkeys and
   the clip context-menu items.
2. **Clip it through `POST /v1/clips/pdf`** with `{ url, title, tags, capturedAt }`, and report
   the page count, saying when the text was truncated.
3. **Fall back to a bookmark** whenever retrying the same request soon would not help, and say
   why.
4. **Explain every refusal** the route can give, branching on the `error` code, never on the
   status alone.
5. **Keep the old-gateway path working:** a plain 404 (no route) means an older gateway, which
   gets today's bookmark and a line saying a gateway update adds PDF text. No version floor.

## Non-goals

- **Local PDFs** (`file:` URLs). The gateway only downloads from the web. The extension detects
  them (see Detection), says so and sends nothing.
- **Selection clips inside a PDF.** Neither viewer lets a script read the selection.
- **The panel's Save, and the palette's clip, on a PDF tab.** The panel and the palette cannot
  open in Firefox's viewer at all; in Chrome their clip keeps today's behaviour (a bookmark). The
  palette's `quick-clip` message comes from a content script, so it must not reach the PDF path
  (see Security). A ROADMAP line records both.
- **Offline queueing of PDF clips.** The queue holds `/v1/clips` payloads. A PDF clip that cannot
  reach the gateway says so and is not queued (see "Why no queue").
- **Reading the PDF in the browser.** The roadmap's old "bundle a small extractor" line is
  superseded by the owner's gateway decision and is reworded.

## Anti-goals

- **A web page must never be able to make the gateway download a URL.** The gateway's download
  is an outbound request from the owner's network. A content script can send the worker any
  message, so the PDF path is reachable only from the extension's own pages and from the
  worker's own hotkey and context-menu handlers, and the URL is always read from the tab by the
  worker, never taken from a message (see "Security").
- **No silent loss.** Every path ends in a saved item (text or bookmark) or a visible line
  saying nothing was saved — within what each surface can show (see Surfaces: Firefox's viewer
  can only show the toolbar badge).
- **No wrong blame.** `auth_required` is the PDF's host asking for a sign-in; it must never read
  as the user's pairing failing, which is `unauthorized` (401) and keeps its existing wording.

## Detection

`detectPdf(tabId, url)` answers one of `"pdf"`, `"local-pdf"`, `"not-pdf"` or `"unknown"`:

1. **The probe.** A one-line function injected with `chrome.scripting.executeScript({ func })`
   returns `document.contentType`. It needs no new permission: the `activeTab` grant that lets
   capture inject covers it. `null` when the probe cannot run.
2. **The path test**, `isPdfPath(url)`: the URL's last path segment, percent-decoded, ends in
   `.pdf` (case-insensitive). Query and fragment are ignored.

| Scheme | Probe says `application/pdf` | Probe says something else | Probe cannot run |
|---|---|---|---|
| `http:` / `https:` | `pdf` | `not-pdf` (an HTML page at `…/report.pdf` is clipped as HTML) | `pdf` when `isPdfPath`, else `unknown` |
| `file:` | `local-pdf` | `not-pdf` | `local-pdf` when `isPdfPath`, else `not-pdf` |
| anything else | `not-pdf` | `not-pdf` | `not-pdf` |

Restricted schemes (`isRestrictedUrl`) are refused before the probe, as capture is today.

- `pdf` → the PDF path.
- `local-pdf` → "Nimbus can only clip PDFs from the web, not ones saved on this computer." Nothing
  is sent.
- `not-pdf` → capture, as today.
- `unknown` (Firefox's viewer on a URL with no `.pdf`, such as arXiv's `/pdf/<id>`; also any
  other page that refuses injection) → today's error. In the popup only, after a failed "Clip
  page", a **"Clip as PDF"** button appears next to that line, because only the user knows the
  tab is a PDF. Used on a page that is not a PDF, the gateway answers `not_pdf` and the bookmark
  fallback applies.

The probe adds one `executeScript` round-trip before every clip.

**Why a probe and not a field on `CaptureResult`.** Capture runs Readability and builds a clip
body; a PDF must skip both. A separate probe keeps `capture.js` and `CaptureResult` unchanged.
The probe's answer is page-controlled: a hostile HTML page can make it say `application/pdf`.
That only sends the page's own URL — which the worker reads from the tab — to the gateway, which
downloads it under its own rules and refuses it as `not_pdf`; the clip becomes a bookmark. That
is the same outcome as "Clip as PDF" on a non-PDF page.

## The request

- `url`: `pdfRequestUrl(tabUrl)` — the tab's URL with its fragment removed (`#page=3` is viewer
  state). At most 2,048 characters (UTF-16 units, as the gateway counts); a longer URL is not
  sent to the PDF route and fails as `url_too_long` (a bookmark row).
- `title`: the tab title, trimmed, then cut to at most **300 UTF-16 code units** (the gateway
  checks `title.length`), stepping back one unit when the cut would split a surrogate pair.
  Omitted when empty. The gateway uses it only when the PDF has no title of its own.
- `tags`: the popup's tags (hotkey and context menu: none), parsed by the same `parseTags` as
  every clip.
- `capturedAt`: epoch ms.

Bearer-authed with the paired token, timeout **25 s**: Chrome stops an extension service worker whose `fetch()` response takes
more than 30 s, so the client gives up first (the gateway can spend up to about 80 s on the
download and extraction together, and keeps working after the client disconnects). `GATEWAY_PATHS` gains `clipsPdf: "/v1/clips/pdf"`.

**Reading the reply.** The client reads the body **once**, inside the timeout, and checks
`signal.aborted` after the read (a stalled body that the timer aborts must read as `timeout`,
not as an unparseable body). It then branches on status and the already-parsed body. For 403 it
must not call `scopedRouteFailure`/`scopeRefusal`, which would read the consumed body again: a
body with `error: "host_not_allowed"` is that refusal, and any other 403 is `insufficient_scope`
carrying `parseScopeGap(body)` when it parses. 401 and 404 map as `scopedRouteFailure` does
(`unauthorized`, `unsupported`).

## Replies and what the user sees

The client branches on the `error` code; statuses only say which arm parses them.

**Outcome without a bookmark:**

| Reply | Result | Popup line |
|---|---|---|
| 200 `{ id, status, pages, truncated }` | `ok` | "Saved PDF text to Nimbus (N pages)." or "Updated PDF text in Nimbus (N pages)."; "1 page" when N is 1; with `truncated`, the period becomes " — the first part only.", e.g. "Saved PDF text to Nimbus (12 pages) — the first part only." |
| 429 `busy` | `busy` | "Nimbus is reading another PDF — try again in a few seconds." |
| 429 any other body | `rate_limited` | "Too many PDF clips in a minute — try again shortly." |
| 401 | `unauthorized` | "Pairing expired — re-pair in Options." (existing) |
| not paired | `not_paired` | "Pair a browser first (Options)." (existing) |
| fetch rejects | `unreachable` | "Can't reach Nimbus — is the gateway running?" (existing) |
| the 25 s timer fires | `timeout` | "Nimbus didn't answer in time — the PDF may still be saved; check again in a minute." |
| tab gone or navigated (see Surfaces) | `tab_changed` | "The tab changed before the clip was sent — nothing was saved." |
| 413 with any body but `too_large`, 400, 500, any other status, an unparseable 200 | `server_error` | "Nimbus had an error saving this PDF." |

**Outcome with a bookmark.** Each row has a **reason**; the line is the reason followed by the
bookmark's own outcome, in the wording `handleClip`'s result already gets everywhere, checked in
the existing order: accepted → "Saved as a bookmark." (or "Updated the bookmark." for
`status: "updated"`); `rate_limited` → "Nimbus is busy — queued, will retry shortly."; queued →
"Saved offline — will sync when Nimbus is back."; any other failure → the existing clip error
line for its reason.

| Reply | Error | Reason |
|---|---|---|
| 502 `auth_required` | `auth_required` | "This PDF needs a sign-in." |
| 422 `not_pdf` | `not_pdf` | "The site sent a web page, not the PDF (often a sign-in page)." |
| 422 `no_text` | `no_text` | "This PDF has no text to read (it may be a scan)." |
| 422 `extract_failed`, or 422 with any other body | `extract_failed` | "Nimbus couldn't read this PDF." |
| 413 `too_large` | `too_large` | "This PDF is over 10 MB." |
| 502 `fetch_failed`, or 502 with any other body | `fetch_failed` | "Nimbus couldn't download this PDF." |
| 403 `host_not_allowed` | `host_not_allowed` | "Nimbus only downloads PDFs from public https sites, or hosts listed under [clips] pdf_hosts in nimbus.toml." |
| 503 `proxy_configured` | `proxy_configured` | "Nimbus can't download PDFs while it runs behind a proxy." |
| 503 `extract_unavailable`, or 503 with any other body | `extract_unavailable` | "This Nimbus can't read PDFs safely here (it needs its sandbox)." |
| 403, any other body | `insufficient_scope` | "Nimbus needs the pdf permission to save PDF text." |
| 404 | `unsupported` | "Your Nimbus doesn't read PDFs yet — updating it adds PDF text." |
| URL over 2,048 | `url_too_long` | "This PDF's address is too long for Nimbus to download." |

For `insufficient_scope`, the popup adds the grant guidance below the line: the pasteable command
from `scopeCommand` (via `withLabel`) when it vouches for it, else the generic "run nimbus clip
status to find this device, then nimbus clip scopes to add pdf to its scopes".

`host_not_allowed` may carry `host`; the line does not echo it (the user is on that page).

The two tables are one `Record<PdfClipError, { bookmark: boolean; text: string }>` in
`src/shared/pdf.ts`, so a new code is a type error until it has a row.

**The bookmark** is an ordinary clip: a `CaptureResult` with the same fragment-free `url`, the
trimmed title (the URL when empty), `mode: "article"`, `body` = the URL (as `fallbackBody` gives
a page with no description) and `readableFound: false`, sent through the worker's existing clip
path, **including its side effects**: `markClipSuccess` on success, `reconcileAfterClip` (badge
count and flush alarm when it queued), and tag memory when the caller is the popup. A later
successful PDF clip of the same URL updates that item: both routes key the item on the gateway's
`canonicalizeUrl(url)` in `article` mode.

**Why no queue.** The queue replays `/v1/clips` payloads with a backoff and a rate-limit pause
built for them. A PDF clip is a different request with a different cost (a download, 6 per
minute per token, one at a time). Replaying it unattended would spend the owner's download budget
and egress without them watching. When the gateway is unreachable, nothing is sent and the line
says so; the user clips again when it is back.

## Worker side effects

The worker wraps `postClipPdf` the way `postClipPaced` wraps `postClip`: `markStale()` on
`unauthorized` (on every path, the hotkey's included, which does not pass through
`wrapRespond`), and `markClipSuccess(now)` on a 200. `ClipPdfResponse` keeps `reason` at the top
level on failure, so `wrapRespond`'s `carriesUnauthorized` also sees it.

## Surfaces

**Popup.**

- **"Clip page"** runs detection. On `pdf`:
  - The shape toggle does not apply and is left as it is.
  - With the 1.3 preview on, the preview section shows a short confirm instead of the clip
    preview: "Nimbus will download this PDF and save its text:" followed by the URL, with the same
    Send / Cancel buttons. Tags are disabled while it is open, as for any preview.
  - While the request is in flight, "Clip page", "Clip selection" and "Clip as PDF" are disabled
    and the status reads "Nimbus is downloading the PDF…". They are enabled again when the reply
    arrives.
  - The item now exists after a 200 **or an accepted or queued bookmark**: "Clip page" becomes
    "Update clip" in both cases.
  - When the bookmark queued, the popup refreshes its queue list.
- **"Clip selection"** runs detection. On `pdf`: "Selecting text in a PDF can't be clipped — use
  Clip page." On `local-pdf`: the local line. Nothing is sent. It never shows "Clip as PDF".
- **"Clip as PDF"** appears only after a "Clip page" that ended `unknown` on an `http:`/`https:`
  tab. It runs the PDF path exactly as "Clip page" does on `pdf` (preview confirm included, with
  the popup's tags), and is hidden when clicked or when another clip starts.
- **The tab must not change under a confirm.** The popup sends `{ kind: "clip-pdf", tabId,
  expectedUrl, tags }`. The worker reads the live tab with `tabInfo(tabId)`; when the tab is gone
  or `pdfRequestUrl` of its URL differs from `expectedUrl`, it answers `tab_changed` and sends
  nothing. `expectedUrl` is only compared, never downloaded.

**Hotkeys and the clip context-menu items** (`quickClip`, worker-internal).

- Read the target tab with `tabInfo(tabId)` (`chrome.tabs.get`), so a context-menu click in a
  window that is not focused still has its URL and title.
- Page mode: detection, then the PDF path on `pdf`, the local line on `local-pdf`, capture on
  `not-pdf`, today's error on `unknown`.
- Selection mode: on `pdf`, "Selecting text in a PDF can't be clipped — use Clip page."; on
  `local-pdf`, the local line.
- **Feedback channel.** Chrome's viewer can host the toast (`pointer-events: none`, 2.5 s, 320 px
  wide), so the line is shown there. A command cannot be pasted from it, so for
  `insufficient_scope` the toast reads "Nimbus needs the pdf permission — saved as a bookmark.
  Clip from the toolbar button to see how to grant it." Firefox's viewer cannot host the toast,
  so there the result is the toolbar badge (✓, …, !) and nothing else — a stated bound of that
  viewer, which the popup does not share.

**Palette and panel.** Unchanged; see Non-goals.

## Security

- **New message `clip-pdf`**, routed only when `sender.isExtensionPage` is true. A content
  script's `clip-pdf` gets no reply and does nothing.
- **`quickClip` takes `allowPdf: boolean`.** The hotkey and context-menu handlers pass `true`;
  the palette's `quick-clip` route, whose sender is a content script, passes `false`, and that
  path never probes or calls the PDF route.
- **The URL comes from the tab.** Every PDF request's URL is the worker's own `tabInfo` read,
  scheme-checked (`http:`/`https:`) before anything is sent.
- **No new network destination, no permission change.** The request goes to the paired loopback
  origin with the same fetch seam as every other gateway call. `store-listing.test.ts` stays
  green with no edit to the permission justifications.
- The bearer token and pairing code are never logged; no `console.*` is added.

## Code shape (for the plan)

- `src/shared/gateway.ts`: `GATEWAY_PATHS.clipsPdf`.
- `src/shared/pdf.ts` (new, pure): `isPdfPath`, `pdfRequestUrl`, `clampPdfTitle`, the 200-body
  guard, the closed `PdfClipError` union and its `Record` table, the line composer (reason +
  bookmark outcome), and the success line.
- `src/background/pdf-client.ts` (new): `postClipPdf(origin, token, body, fetch)`, with the
  single-read reply ladder above.
- `src/background/pdf-clip.ts` (new): `clipPdf(deps, tab, tags)` — post, and on a bookmark row
  run the existing clip; `detectPdf(deps, tabId, url)`.
- `src/browser/scripting.ts`: `probeContentType(tabId): Promise<string | null>`.
- `src/browser/tabs.ts`: `tabInfo(tabId): Promise<{ url: string; title: string } | null>`.
- `src/shared/messages.ts`: `ClipPdfRequest` / `ClipPdfResponse` and guards.
- `src/background/quick-clip.ts`, `src/background/service-worker.ts` (the `clip-pdf` route, the
  `allowPdf` flag, the wrapped post) and `src/popup/popup.ts` (+ `popup.html` for the button).
- Docs: `docs/architecture.md` (a "PDF capture" section: detection, the sender gate, why no
  queue), `CLAUDE.md` (the route in the locked contract list, `pdf` among the scopes not in
  `LEGACY_SCOPES`, the new files in Layout), `ROADMAP.md` (reword the PDF line to what is still
  missing: panel and palette clips on a PDF tab, and badge-only feedback in Firefox's viewer),
  `CHANGELOG.md`, `docs/development.md` (a manual checklist: a public PDF, an arXiv URL in both
  browsers, a sign-in PDF, a scan, an old gateway, the missing scope, a local file), and
  `store/privacy-policy.md` (clipping a PDF makes your gateway download it from its site; the
  extension itself still talks only to your gateway).

## Testing

- `isPdfPath`: `.pdf`, `.PDF`, `%2Epdf`, a query and a fragment after `.pdf`, `.pdf/` (no), a
  host named `pdf` (no).
- `pdfRequestUrl`: fragment removed; 2,048 accepted, 2,049 refused.
- `clampPdfTitle`: 300 units kept; 301 cut; an emoji straddling unit 300 is dropped whole; result
  never over 300 units.
- `detectPdf`: every cell of the detection table.
- The client: every row of both tables, including 429 `busy` vs other, 403 `host_not_allowed`
  vs a scope gap (and that the gap's command data survives — the body is read once), 502
  `auth_required` vs `fetch_failed`, 413 `too_large` vs `payload_too_large`, 404 with any body,
  a malformed 200, a fetch rejection, and the 25 s timeout firing during the body read.
- The line composer: each bookmark row against each of the four bookmark outcomes; "1 page";
  the truncated wording.
- The clip: each bookmark row posts exactly one `/v1/clips` bookmark with the fragment-free URL
  and `readableFound: false`; non-bookmark rows post nothing more; `tab_changed` posts nothing;
  tags are remembered only on success or an accepted or queued bookmark, and only for the popup.
- Security: a content-script `clip-pdf` is dropped; the palette's `quick-clip` on a PDF tab never
  calls the PDF client; a non-http tab URL never reaches it.
- Side effects: `unauthorized` marks the connection stale on the hotkey path; a 200 marks the
  clip success; a queued bookmark runs `reconcileAfterClip`.
- The `Record` table: deleting a row fails `typecheck`.
- **No e2e suite.** Every surface that reaches the PDF path is one Playwright cannot drive: the
  popup cannot clip (its active tab is the popup page itself, as `tag-memory.e2e.ts` notes), a
  hotkey cannot be pressed, and the palette and panel are excluded by design. The
  `development.md` checklist steps are labelled "not yet automated" with that reason, and the
  unit tests carry the behaviour.

## What is left to the builder

Names of private helpers, the exact split of popup code, and the CSS of the confirm and the
"Clip as PDF" button, within the popup's existing styles.

## Review log

Antigravity reviewed the first draft (13 findings, all accepted): the palette's content-script
route into `quickClip`; the 403 body read twice; 413 `payload_too_large`; title length in UTF-16
units; `file:` PDFs not actually caught; `tabInfo` for unfocused context-menu clicks; the tab
changing under a confirm; the worker's clip side effects; the toast and badge limits; the
bookmark wording composer; five popup behaviours left open; the timeout during the body read;
"1 pages".
