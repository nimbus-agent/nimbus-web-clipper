# PDF capture

Part of [Architecture](../architecture.md).

Clipping a tab that shows a web PDF asks the **gateway** to download the PDF and
save its text (`POST /v1/clips/pdf`, scope `pdf`, Nimbus#2432, gateway v12.8.0). The extension never
fetches the PDF: its one network destination stays the loopback gateway, and no
manifest key changed.

- **Detection** ([`pdf.ts`](../../src/shared/pdf.ts) `classifyPdf`,
  [`pdf-clip.ts`](../../src/background/pdf-clip.ts) `detectPdf`). A one-line injected
  probe returns `document.contentType`; it needs no permission beyond the
  `activeTab` grant capture already uses. Answers: `pdf`, `local-pdf`, `not-pdf`,
  `unknown`. On `http:`/`https:` a probe of `application/pdf` is `pdf`, any other
  answer is `not-pdf` (an HTML page at `…/report.pdf` is clipped as HTML), and a
  probe that cannot run falls back to the URL's path (`isPdfPath`: last segment,
  percent-decoded, ends in `.pdf`) — `pdf` on a match, else `unknown`. On `file:` the
  same probe says `local-pdf` (or the path test does when it cannot run), refused
  with a line and nothing sent, because the gateway downloads only from the web.
  Restricted schemes are refused before the probe. `unknown` is Firefox's viewer
  on a URL with no `.pdf` (arXiv's `/pdf/<id>`): it keeps today's error, and the
  popup alone then offers **Clip as PDF**, because only the user knows the tab is
  one. The probe's answer is page-controlled, which is harmless: a hostile page can
  only get its own URL sent, which the gateway refuses as `not_pdf`. It is a
  separate probe, not a field on `CaptureResult`, because a PDF must skip
  Readability and the clip body altogether; `capture.js` knows nothing of PDFs.
  The cost is one more `executeScript` round-trip before every clip.
- **Where the gateway downloads from** is the gateway's rule, not the client's:
  public `https` hosts plus the hosts the owner lists under `[clips] pdf_hosts`
  in `nimbus.toml`. A refusal is `host_not_allowed`, whose line names that rule
  and does not echo the `host` the body may carry (the user is on that page).
- **The sender gate.** `clip-pdf` is routed only when `sender.isExtensionPage`
  is true; a content script's copy gets no reply. `quickClip` takes
  `allowPdf`: the hotkey and context-menu handlers pass `true`. A web page must
  never be able to make the gateway download a URL from the owner's network, so
  the panel and the palette, which are injected content scripts, get one narrow
  exception, never `clip-pdf` itself. A content script may save **its own tab's**
  PDF (`clip-pdf-page`, and the palette's `quick-clip`, whose `allowPdf` is
  `isTopFrameContentScript(sender)` and `strict` is `true`) only when all four
  hold: (1) the sender is not an extension page, is frame 0 and has a tab id
  (`isTopFrameContentScript`); (2) the worker's own probe of that tab returns
  exactly `application/pdf` (`strictPdf` — never the `isPdfPath` fallback, which
  a page could satisfy with a `.pdf` URL); (3) the URL sent is `tabInfo(tabId)`'s,
  never a message field, and the panel's pinned URL is only `expectedUrl`
  (`tab_changed` on a mismatch); (4) the sending control acts only on
  `event.isTrusted`. A sender that fails a condition keeps its ordinary
  non-PDF path.
  Why condition (4) is load-bearing. On a Chrome PDF tab the top document is the
  browser's viewer shell, and an isolated-world content script cannot be
  impersonated by a page. But that shell inherits the PDF URL's origin, so a
  same-origin page that opened the PDF with `window.open()` holds a live reference
  to it and can script its DOM, including calling `.click()` on the panel's
  controls. Such a synthetic click has `isTrusted === false`, so the panel's Save
  a copy, Update this copy and every confirm's Send (capture preview, fetch
  preview, PDF confirm) act only on trusted clicks; a real click is the user's, though a same-origin opener could still restyle the
  page around the panel to trick a real click, which is why the cost bound below
  (that tab's own URL, at most 6 a minute) is the backstop, not the gesture alone.
  The worker cannot see the event, so this is enforced in the content script. A
  page that merely embeds a PDF (`<embed>`, `<iframe>`) is an HTML document whose
  probe is not `application/pdf`, so it never qualifies, and a sub-frame never
  qualifies either. Cost if the check were defeated: a script that could produce
  a trusted click on the panel of a PDF tab could make the gateway download that
  tab's own URL, at most the gateway's PDF download limit (6 a minute) per token. Only a real Chrome PDF viewer can show the
  reasoning holds, so a human checks it (the
  [PDF capture checklist](../manual-verification/clip-content.md#manual-verification--pdf-capture)).
  The panel's `capture` for a top-frame content script reads the tab, refuses a
  restricted or changed URL, probes, and answers `pdf` on `http(s)` (the panel then
  shows the PDF confirm), `local-pdf` on `file:` (the `PDF_LOCAL_TEXT` line,
  nothing sent) and an ordinary capture for `blob:` and `data:`. Every top-frame
  panel save therefore costs one tab read and one probe before capture; a PDF save
  probes again when `clip-pdf-page` runs, and `clipPdf` reads the tab again.
  `clip-pdf-page` returns `false` before any await, with no reply and no work,
  for a sender that is not a top-frame content script, and once async work has
  started it always answers a `clip-pdf` response: a re-probe that does not find
  exactly `application/pdf` is `tab_changed`, with no gateway call and no
  bookmark. It remembers no tags, as the panel's and the palette's bookmark clips
  never did. The palette sends no `expectedUrl` (it closes on navigation, and
  `clipPdf` reads the live tab); a selection clip on a PDF shows
  `PDF_SELECTION_TEXT`.
- **The URL is read from the tab, never from a message.** The worker's
  `tabInfo(tabId)` supplies it, scheme-checked, fragment removed
  (`pdfRequestUrl`, at most 2,048 UTF-16 units; longer is `url_too_long`, a
  bookmark). The popup's `expectedUrl` is only compared with the live tab, so a
  tab that changed under the confirm answers `tab_changed` and sends nothing. The
  title is cut to 300 UTF-16 units without splitting a surrogate pair, because the
  gateway checks `title.length`.
- **One read of the reply** ([`pdf-client.ts`](../../src/background/pdf-client.ts)).
  The body is read once, inside the 25 s timeout (Chrome stops an extension service worker whose
  `fetch()` response takes more than 30 s, so the client gives up first; the
  gateway keeps working, which is why the `timeout` line says the PDF may still
  be saved), and `signal.aborted` is checked
  after the read so a stalled body reads as `timeout`. Where several refusals share a status, the
  `error` code tells them apart, and a 403 never goes through
  `scopeRefusal` (nor `scopedRouteFailure`), which would read the consumed body again: `host_not_allowed`
  is that refusal, any other 403 is `insufficient_scope` carrying the parsed gap.
  `auth_required` (the PDF's host wants a sign-in) is its own reason and never
  reads as `unauthorized` (the pairing), which keeps its wording. A plain 404 is
  `unsupported`: an older gateway.
- **One table.** `PDF_CLIP_ERRORS` is a `Record<PdfClipError, { bookmark, text }>`
  in `pdf.ts`, so a new code is a type error until it has a row. A row with
  `bookmark: true` is one where retrying soon would not help (sign-in, not a PDF,
  no text, an unreadable PDF, too large, a download failure, a refused host, a proxy, no sandbox, a
  missing scope, an old gateway, a URL too long); the line is its reason followed
  by the bookmark's own outcome in the wording every clip uses
  ([`clip-messages.ts`](../../src/shared/clip-messages.ts)). The rows without one
  (`busy`, `rate_limited`, `unauthorized`, `not_paired`, `unreachable`, `timeout`,
  `tab_changed`, `server_error`) save nothing and say so.
- **The bookmark is an ordinary clip.** `clipPdf` sends the fragment-free URL as a
  `CaptureResult` (`mode: "article"`, `body` the URL, `readableFound: false`)
  through the worker's existing clip path with all its side effects:
  `markClipSuccess`, `reconcileAfterClip` and tag memory (the popup only). A later
  PDF clip of the same URL updates that item, because both routes key it on the
  gateway's canonical URL in `article` mode. The worker wraps the post as
  `postClipPaced` wraps `postClip`: `markStale()` on `unauthorized` on every path,
  the hotkey's included, and `markClipSuccess` on a 200 — both pinned to the
  pairing the request was sent with.
- **A PDF save drops the same page's queued bookmark.** A bookmark that failed
  transiently sits in the offline queue, and replaying it after a later PDF save
  of the same page would overwrite the text with the URL. So a 200 from the PDF
  route removes every queued `article` entry whose `canonicalUrl ?? url`,
  fragment stripped, equals the PDF's URL (`removeSameItem` in
  [`queue.ts`](../../src/shared/queue.ts)), then repaints the badge. A bookmark
  already mid-flight in a flush is not stopped — the window is the one post.
- **Why no queue.** The offline queue replays `/v1/clips` payloads under a backoff
  and a rate-limit pause built for them. A PDF clip costs a download (6 a minute
  per token, one at a time); replaying it unattended would spend the owner's
  download budget and egress without them watching. An unreachable gateway sends
  nothing, says so, and the user clips again.
- **Surfaces and their bounds.** The popup's *Clip page* runs detection and
  shows a confirm in the 1.3 preview when it is on; its *Clip selection* refuses a
  PDF (neither viewer lets a script read a selection). The hotkeys and menu items
  read the tab through `tabInfo` so an unfocused window's context-menu click still
  has its URL, and pass that URL, fragment-free, to `clipPdf` as `expectedUrl`, as
  the popup does: a tab that navigated between detection and the post answers
  `tab_changed` instead of sending another page down the PDF path. Chrome's viewer hosts the injected toast, which cannot carry a
  pasteable command, so `insufficient_scope` there reads "Nimbus needs the pdf permission — saved as a
  bookmark. Clip from the toolbar button to see how to grant it." when the
  bookmark saved, and otherwise the shared failure line. **Firefox's viewer cannot
  host an injected script, so there the hotkey's only feedback is the toolbar
  badge** — a bound of that viewer the popup does not share. The panel and the
  palette cannot open in Firefox's viewer at all, so Firefox is unchanged. In
  Chrome both save the PDF's text: the palette's clip as the hotkey does, the
  panel's Save through the PDF confirm (`pdfConfirm`, shared with the popup) and
  `clip-pdf-page`, which sends no tags. Its outcomes: saved, the header
  re-resolves; a bookmark kept, the panel stays on its capture line with the
  reason; nothing saved, a refusal line; `insufficient_scope`, the
  `nimbus clip scopes` command.
- **No e2e.** Every surface that reaches the PDF path is one Playwright cannot
  drive (the popup's active tab is the popup page, a hotkey cannot be pressed,
  the panel and the palette cannot be injected into a PDF viewer), so
  the unit tests carry the behaviour and the checklist is not yet automated.
