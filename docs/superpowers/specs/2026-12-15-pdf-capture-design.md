# PDF capture — browser side

Status: draft, 2026-12-15. Gateway side: Nimbus#2432 (`POST /v1/clips/pdf`, scope `pdf`,
invariant I65), whose spec is
`docs/superpowers/specs/2026-12-14-clip-pdf-fetch-design.md` in the Nimbus repo.

## Intent

Clipping a PDF today saves nothing useful. In Chrome, capture runs Readability over the PDF
viewer's host document, finds no article and saves a **bookmark** (title and URL). In Firefox,
the built-in pdf.js viewer does not let an extension inject a script, so the popup says "Nimbus
can't clip browser system or store pages", and the hotkey shows the same error.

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

1. **Detect a PDF tab** from the popup's "Clip page", the clip hotkey and the "Clip page"
   context-menu item.
2. **Clip it through `POST /v1/clips/pdf`** with `{ url, title, tags, capturedAt }`, and report
   the page count, saying when the text was truncated.
3. **Fall back to a bookmark** whenever retrying the same request soon would not help, and say
   why in one line.
4. **Explain every refusal** the route can give, branching on the `error` code, never on the
   status alone.
5. **Keep the old-gateway path working:** a plain 404 (no route) means an older gateway, which
   gets today's bookmark and a line saying a gateway update adds PDF text. No version floor.

## Non-goals

- **Local PDFs** (`file:` URLs). The gateway only downloads from the web. The extension says so
  and sends nothing.
- **Selection clips inside a PDF.** Neither viewer lets a script read the selection. "Clip
  selection" on a PDF tab says "Selecting text in a PDF can't be clipped — use Clip page."
- **The panel's Save on a PDF tab.** The panel cannot open in Firefox's viewer at all; in Chrome
  its Save keeps today's behaviour (a bookmark). A ROADMAP line records it.
- **Offline queueing of PDF clips.** The queue holds `/v1/clips` payloads. A PDF clip that cannot
  reach the gateway says so and is not queued (see "Why no queue").
- **Reading the PDF in the browser.** The roadmap's old "bundle a small extractor" line is
  superseded by the owner's gateway decision and is reworded.

## Anti-goals

- **A web page must never be able to make the gateway download a URL.** The gateway's download
  is an outbound request from the owner's network. A content script can send the worker any
  message, so the PDF clip request is accepted only from the extension's own pages, and the URL
  is read from the tab by the worker, never taken from a message (see "Security").
- **No silent loss.** Every path ends in a saved item (text or bookmark) or a visible line
  saying nothing was saved.
- **No wrong blame.** `auth_required` is the PDF's host asking for a sign-in; it must never read
  as the user's pairing failing, which is `unauthorized` (401) and keeps its existing wording.

## Detection

A tab is a **PDF tab** when its URL is `http:` or `https:` and either:

1. **The page says so.** A one-line probe, injected with `chrome.scripting.executeScript({ func })`
   before capture, returns `document.contentType`. `application/pdf` means a PDF tab. This
   catches PDFs whose URL has no `.pdf` (arXiv's `/pdf/<id>`, many CMS download links) in any
   browser that lets the probe run.
2. **The probe cannot run and the URL path ends in `.pdf`** (case-insensitive, after
   percent-decoding the last path segment). This is Firefox's pdf.js viewer, which refuses
   injection. Query and fragment are ignored for the test.

When the probe runs and returns anything else, the tab is not a PDF tab and capture runs as
today, whatever the URL says (an HTML page at `…/report.pdf` is clipped as HTML).

When the probe cannot run and the path does not end in `.pdf`, the popup keeps today's message
and **adds a "Clip as PDF" button** when the URL is `http:`/`https:`. That covers Firefox on an
arXiv-style URL, where only the user knows it is a PDF. The hotkey and context menu have no room
for a question and keep today's error toast. If the button is used on a page that is not a PDF,
the gateway answers `not_pdf` and the bookmark fallback applies.

The probe adds one `executeScript` round-trip before every page clip. It needs no new permission:
the same `activeTab` grant that lets capture inject covers it.

**Why a probe and not a field on `CaptureResult`.** Capture runs Readability and builds a clip
body; a PDF must skip both. A separate probe keeps `capture.js` and `CaptureResult` unchanged,
and the result is page-controlled anyway: a hostile HTML page can make the probe say
`application/pdf`, which only sends its own URL to the gateway, where it is downloaded under the
gateway's rules and refused as `not_pdf` (an HTML body fails the `%PDF-` check), then bookmarked.
That is the same outcome as the "Clip as PDF" button on a non-PDF page.

## The request

- `url`: the tab's URL with its fragment removed (`#page=3` is viewer state, not part of the
  document). At most 2,048 characters; a longer URL is not sent and the clip falls back to a
  bookmark with the line "This PDF's address is too long for Nimbus to download."
- `title`: the tab title, trimmed, at most 300 characters (cut at a code-point boundary). Omitted
  when empty. The gateway uses it only when the PDF has no title of its own.
- `tags`: the popup's tags (hotkey and context menu: none), validated by the same `parseTags` as
  every clip.
- `capturedAt`: epoch ms.

Bearer-authed with the paired token, timeout **90 s** (the gateway can spend up to about 80 s on
the download and extraction together). `GATEWAY_PATHS` gains `clipsPdf: "/v1/clips/pdf"`.

## Replies and what the user sees

The client branches on the `error` code. Statuses are named only to say which arm parses them.

| Reply | Bookmark | Line (popup status, hotkey toast) |
|---|---|---|
| 200 `{ id, status, pages, truncated }` | — | "Saved PDF text to Nimbus (N pages)." / "Updated PDF text in Nimbus (N pages)."; with `truncated`: "… — the first part only." |
| 502 `auth_required` | yes | "This PDF needs a sign-in, so Nimbus saved it as a bookmark." |
| 422 `not_pdf` | yes | "The site sent a web page, not the PDF (often a sign-in page) — saved as a bookmark." |
| 422 `no_text` | yes | "This PDF has no text to read (it may be a scan) — saved as a bookmark." |
| 422 `extract_failed` | yes | "Nimbus couldn't read this PDF — saved as a bookmark." |
| 413 `too_large` | yes | "This PDF is over 10 MB — saved as a bookmark." |
| 502 `fetch_failed` | yes | "Nimbus couldn't download this PDF — saved as a bookmark." |
| 403 `host_not_allowed` | yes | "Nimbus only downloads PDFs from public https sites, or hosts listed under [clips] pdf_hosts in nimbus.toml — saved as a bookmark." |
| 503 `proxy_configured` | yes | "Nimbus can't download PDFs while it runs behind a proxy — saved as a bookmark." |
| 503 `extract_unavailable` | yes | "This Nimbus can't read PDFs safely here (it needs its sandbox) — saved as a bookmark." |
| 403 scope gap naming `pdf` | yes | "Saved as a bookmark. To save PDF text, grant this browser the pdf permission:" plus the pasteable command when `scopeCommand` vouches for it, else the generic `nimbus clip status` / `nimbus clip scopes` guidance |
| 404 (no route) | yes | "Your Nimbus doesn't read PDFs yet — saved as a bookmark. Updating Nimbus adds PDF text." |
| 429 `busy` | no | "Nimbus is reading another PDF — try again in a few seconds." |
| 429 `rate_limited` | no | "Too many PDF clips in a minute — try again shortly." |
| 401 | no | the existing "Pairing expired — re-pair in Options." |
| not paired | no | the existing "Pair a browser first (Options)." |
| network failure / timeout | no | the existing "Can't reach Nimbus — is the gateway running?" |
| 400 `invalid_request`, 500, any other status or an unparseable body | no | "Nimbus had an error saving this PDF." |

`host_not_allowed` carries `host` only for the requested URL's own host. The line does not echo
it: the user is on that page already.

**The bookmark** is an ordinary clip through the existing `handleClip`: a `CaptureResult` with
the same `url` (fragment removed), the trimmed title (the URL when empty), `mode: "article"`,
`body` = the URL (as `fallbackBody` gives a page with no description) and `readableFound: false`.
It therefore queues offline like any clip and remembers the popup's tags like any clip.

Each bookmark row's line is built from two parts: the **reason** (the part before "— saved as a
bookmark", e.g. "This PDF needs a sign-in.") and the **bookmark's own outcome**, in the existing
clip wording: "Saved as a bookmark." when accepted, "Saved offline — will sync when Nimbus is
back." when queued, or the existing error line ("Pairing expired — re-pair in Options.", …) when
it failed. The table shows the accepted case. A later
successful PDF clip of the same URL updates that item, because both reach the gateway's
`ingestClip` with the same URL.

**Why no queue.** The queue replays `/v1/clips` payloads with a backoff and a rate-limit pause
built for them. A PDF clip is a different request with a different cost (a download, 6 per
minute per token, one at a time). Replaying it unattended would spend the owner's download budget
and egress without them watching. When the gateway is unreachable, nothing is sent and the line
says so; the user clips again when it is back.

## Surfaces

- **Popup, "Clip page".** Runs detection. On a PDF tab, the shape toggle (readable / full page)
  does not apply and is left as it is. When the 1.3 preview is on, the preview section shows a
  short confirm instead of the clip preview: "Nimbus will download this PDF and save its text:"
  followed by the URL, with the same Send / Cancel buttons. Tags are disabled while it is open,
  as for any preview. On success the "Clip page" button becomes "Update clip", as today.
- **Popup, "Clip selection".** On a PDF tab, says the selection line from Non-goals and sends
  nothing.
- **Popup, "Clip as PDF".** Shown only in the case Detection names; runs the PDF clip directly.
- **Clip hotkey and "Clip page" context menu** (`quickClip`). Run detection; on a PDF tab, clip
  through the PDF path and show the line as the toast. Firefox's pdf.js page cannot host the
  toast, so there the result shows as the action badge, as the restricted-page path already does
  (`showFeedback(…, restricted = true)`).

Tag history: the popup's tags are remembered after a PDF clip succeeds, and after a bookmark
fallback is accepted or queued, exactly as for any popup clip. The hotkey sends no tags.

## Security

- **New message `clip-pdf`**, routed only when `sender.isExtensionPage` is true. A content
  script's `clip-pdf` is dropped without a reply body beyond the router's existing refusal.
- **The URL comes from the tab.** The message carries the tab id; the worker reads the tab's URL
  itself and checks the scheme (`http:`/`https:`) before anything is sent. The hotkey path is
  worker-internal and reads the active tab the same way.
- **No new network destination, no permission change.** The request goes to the paired loopback
  origin through the same client code as every other gateway call. `store-listing.test.ts`
  stays green with no edit to the permission justifications.
- The bearer token and pairing code are never logged; no `console.*` is added.

## Code shape (for the plan)

- `src/shared/gateway.ts`: `GATEWAY_PATHS.clipsPdf`.
- `src/shared/pdf.ts` (new, pure): `isPdfPath(url)`, `pdfRequestUrl(url)` (fragment strip and
  length check), the reply guard for the 200 body, the closed `PdfClipError` union and its
  `Record<PdfClipError, …>` table of bookmark flag and line. A `Record`, so a new code is a type
  error until it has a row.
- `src/background/pdf-client.ts` (new): `postClipPdf(origin, token, body, fetch)` with the status
  ladder above and the shared `scopedRouteFailure` for 401/403/404.
- `src/background/pdf-handlers.ts` (new): `handleClipPdf(deps, req, rememberTags)` — reads the
  tab URL, posts, and on a bookmark row calls the existing clip path.
- `src/browser/scripting.ts`: `probeContentType(tabId): Promise<string | null>` (null when the
  probe cannot run).
- `src/shared/messages.ts`: `ClipPdfRequest` / `ClipPdfResponse` and guards.
- `src/background/quick-clip.ts` and `src/popup/popup.ts`: detection and the new lines.
- Docs: `docs/architecture.md` (a "PDF capture" section: detection, the sender gate, why no
  queue), `CLAUDE.md` (the route in the locked contract list, `pdf` among the scopes not in
  `LEGACY_SCOPES`, the new files in Layout), `ROADMAP.md` (reword the PDF line to the shipped
  shape's remaining gaps: panel Save and Firefox non-`.pdf` URLs from the hotkey),
  `CHANGELOG.md`, `docs/development.md` (a manual checklist: a public PDF, an arXiv URL, a
  sign-in PDF, a scan, an old gateway, the missing scope, Firefox's viewer), and
  `store/privacy-policy.md` (clipping a PDF makes your gateway download it from its site; the
  extension itself still talks only to your gateway).

## Testing

- `isPdfPath`: `.pdf`, `.PDF`, `%2Epdf`, a query and a fragment after `.pdf`, `.pdf/` (no), a
  host named `pdf` (no), non-http schemes (no).
- `pdfRequestUrl`: fragment removed; 2,048 accepted, 2,049 refused.
- The client: every row of the replies table, including a 429 `busy` versus `rate_limited`
  split on the body, a 403 scope gap versus a 403 `host_not_allowed` split on the body, a 502
  `auth_required` versus `fetch_failed`, a 404 with any body as `unsupported`, a 200 with a
  malformed body as a server error, and the 90 s timeout.
- The handler: a content-script sender is refused; a non-http tab URL sends nothing; each
  bookmark row posts exactly one `/v1/clips` bookmark with the fragment-free URL and
  `readableFound: false`; non-bookmark rows post nothing more; tags are remembered only on
  success or on an accepted or queued bookmark.
- Detection: probe says PDF with a non-`.pdf` URL → PDF path; probe says HTML with a `.pdf` URL →
  capture; probe fails with a `.pdf` URL → PDF path; probe fails otherwise → today's error (and
  the popup's button).
- The `Record` table: deleting a row fails `typecheck`.
- e2e: one Playwright case serving a small PDF from the test server against the mock gateway's new
  `/v1/clips/pdf` stub, clipped from the popup in Chromium; `development.md` gets its
  `<!-- e2e:<id> -->` marker.

## What is left to the builder

Names of private helpers, the exact split of popup code, and the CSS of the confirm and the
"Clip as PDF" button, within the popup's existing styles.
