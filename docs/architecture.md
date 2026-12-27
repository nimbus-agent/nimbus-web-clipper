# Architecture

How the Nimbus Companion is built today. This is a reference for *what is* —
the roadmap ([`../ROADMAP.md`](../ROADMAP.md)) is *what's next*. It is also
where a shipped slice's reasoning lives: each per-feature design spec under
`docs/superpowers/specs/` is pruned once its feature ships,
after what still holds has moved here, so a spec survives there only while its
work is in flight. When code and this document disagree, the code wins — fix
the document.

## What it is

A Chrome + Firefox **Manifest V3** extension that clips the readable article or
the current selection of a web page into the user's local-first
[Nimbus](https://github.com/nimbus-agent/Nimbus) index, and surfaces related
indexed items in an on-demand panel. Phases C1–C10 added the rest of what is
documented below: page recognition, the agent lanes, targeted fetch, research
briefs, the activity page over the gateway's egress ledger, the item and file
lanes, typed lane answers with links, and deploy readiness.

It is a **thin client** over a locked HTTP contract. It talks to exactly one
place — a Nimbus gateway on `127.0.0.1` — and holds exactly one secret, the
bearer token minted at pairing. There are no cloud calls and no telemetry.

## Four load-bearing decisions

Everything else follows from these. Each is an invariant, not a preference.

### 1. Loopback only

The only network destination is the gateway on `127.0.0.1` / `localhost`.
`host_permissions` is restricted to those origins — never `<all_urls>`, never a
remote host. Origin validation lives in [`src/shared/gateway.ts`](../src/shared/gateway.ts)
and rejects anything else, so a mistyped or malicious gateway URL fails closed
rather than exfiltrating a clip. This is the client-side counterpart to the
gateway's invariant **I6** (the gateway binds `127.0.0.1` only) — not an
implementation of it; it is *why* the tool can call itself private.

### 2. The bearer token is the only secret

The token lives in extension storage (`chrome.storage.local`), is held by the
background service worker, and is **never logged and never placed in a page DOM**.
The pairing code is treated the same. Pairing is **fail-closed** (invariant
**I30**): the gateway only mints a token inside a short, owner-opened window, and
the extension redeems a 6-digit code against `/v1/clips/pair/confirm`. Because the
token is the *only* secret, revocation is simple — unpair locally, or
`nimbus clip revoke` on the gateway.

### 3. Bundled, no runtime dependencies

[`esbuild.mjs`](../esbuild.mjs) bundles each entry point (`background`, `popup`,
`options`, `capture`, the injected panel/toast/cue/palette, and the `brief`, `ledger`
and `dora` pages) into `dist/<target>/` as a fully-inlined IIFE. `@mozilla/readability` is
a *devDependency* inlined into the capture bundle. The shipped extension has **no `node_modules`** — which keeps it
bundle-size-honest and auditable, the same discipline the proposed Nimbus SDK is
expected to inherit.

### 4. One manifest, two targets

[`src/manifest/manifest.ts`](../src/manifest/manifest.ts) exposes
`composeManifest(target, version)`. Chrome gets `background.service_worker`;
Firefox gets `background.scripts` + `browser_specific_settings.gecko.id`.
Everything else is shared, and because the manifest is *typed TypeScript* rather
than static JSON, a drift between the two targets is a compile error, not a
runtime surprise. `scripts/check-build.mjs` then asserts each `dist/<target>` is a
complete, loadable MV3 extension.

## Layer map

The codebase is deliberately split so that **pure logic never touches a
`chrome.*` API directly** — which is what keeps the interesting parts unit-testable
in a node environment.

```
┌─────────────────────────────────────────────────────────────────┐
│  Entry points (each bundled independently)                       │
│                                                                   │
│  popup/        options/        capture.js      panel.js           │
│  clip · tags   pair · connms   (injected)      cue.js · toast.js  │
│  brief/        ledger/         dora/           (injected)         │
│  briefs page   activity page   DORA page                          │
│     │              │                    │                 │       │
│     └──────────────┴─── chrome.runtime messaging ─────────┘       │
│                              │                                     │
│                    ┌─────────▼──────────┐                          │
│                    │  background/ (SW)   │  owns token + all I/O   │
│                    │  service-worker.ts  │  routes every message   │
│                    └─────────┬──────────┘                          │
│                              │                                     │
│   ┌──────────────────────────┼───────────────────────────────┐   │
│   │  background pure core (deps injected, no chrome.* import)  │   │
│   │  handlers · gateway-client · queue-flush · rate-limit-...  │   │
│   └──────────────────────────┼───────────────────────────────┘   │
│                              │                                     │
│                    ┌─────────▼──────────┐                          │
│                    │  browser/ seam      │  the ONLY place         │
│                    │  storage tabs ...   │  chrome.* is touched    │
│                    └─────────┬──────────┘                          │
└──────────────────────────────┼───────────────────────────────────┘
                               │ HTTP (bearer on every scoped route)
                    ┌──────────▼───────────┐
                    │  Nimbus gateway       │  127.0.0.1 only
                    │  POST /v1/clips        │
                    │  POST /v1/clips/pair/confirm  ← redeems a code, no token yet
                    │  POST /v1/clips/related
                    │  GET  /v1/items/resolve · resolve-file · resolve-ids
                    │  POST /v1/items/fetch  ← WRITE, see below
                    │  POST /v1/agents/{agent} · GET /v1/agents/runs/{id} · GET /v1/agents
                    │  /v1/briefs (5 routes) · /v1/egress (4 reads)
                    │  GET  /v1/services/resolve
                    │  POST /v1/prereview  ← a read over POST, `prereview` scope
                    │  GET  /v1/incidents?url=  ← `incidents` scope (never `data`)
                    │  GET  /v1/health · /v1/connectors              ← public, no token
                    │  GET  /v1/preflight/deploy                     ← public, no token
                    └───────────────────────┘
```

`GATEWAY_PATHS` in [`../src/shared/gateway.ts`](../src/shared/gateway.ts) is the
single list of routes this client calls; the box above is a summary of it, so
check that constant rather than this diagram when the two could disagree.

- **`src/manifest/`** — typed manifest compose (`composeManifest`).
- **`src/background/`** — the MV3 service worker and its pure core (see below).
- **`src/browser/`** — the thin typed seam over `chrome.*` (`storage`, `tabs`,
  `scripting`, `runtime`, `action`, `alarms`, `context-menus`, `commands`,
  `permissions`). The only module layer that imports WebExtension APIs.
- **`src/capture/`** — page capture injected into the tab: `capture-in-page.ts`
  (Readability / main section / full-page text / selection → `CaptureResult`) with a pure
  `fallback.ts` (meta-description/URL bookmark when the page has no text to save),
  `full-page.ts` (visible text, the thin measure, the full-page normaliser and cap),
  `main-section.ts` (the page's marked main section), `settle.ts` (the wait for a
  still-rendering page) and
  `page-meta.ts` (the page's own author/date/site metadata), plus the injected
  `toast` (result feedback) view.
- **`src/panel/`** — the other injected surfaces: the related-items + agent-lane
  panel (`panel-in-page.ts`, the entry that toggles it; its parts in
  `panel-in-page/`, one module per concern, wired by `panel-controller.ts`;
  pure `panel-view.ts`, its builders in `panel-view/`) with its per-lane findings
  renderers (`findings/`, Phase C8), its deploy-readiness section (`deploy/`,
  Phase C10), its Pre-review section (`prereview/`, N8.1) and Incident record
  section (`incident/`, N8.2) with the scope hint they share (`scope-hint.ts`),
  and the ambient cue (`cue-in-page.ts`, pure `cue-view.ts`).
- **`src/popup/`**, **`src/options/`** — the toolbar popup (clip / clip-selection
  + tags + status + queue view, plus the never-clip-twice line: on open it sends
  one `clip-lookup` that the worker answers — for a valid http(s) URL on a
  paired browser, and only then — with a single `/v1/items/resolve` read, for
  ANY such page — `resolve` itself declines unrecognised pages —
  folding every failure into a silent `none` but one: a refused token is
  `unauthorized`, the popup says "Pairing expired — re-pair in Options." before
  anything is clipped, and the worker marks the pairing as needing re-pairing)
  and the options page (gateway URL + 6-digit
  pairing form + connection management, plus the surfaces / shortcuts /
  disclosure-log / activity-summary / service-bindings views it composes).
- **`src/brief/`**, **`src/ledger/`**, **`src/dora/`** — the full-tab extension
  pages: the research-briefs composer + report, the activity page over the
  gateway's egress ledger, and the delivery-metrics page. Each is an HTML/CSS pair copied verbatim by `esbuild.mjs` plus a
  bundle and a pure view module.
A large module in any of these is a file plus a folder of the same name: the
file stays the path everything imports, and the parts are private to it.

- **`src/shared/`** — pure modules shared across every entry: `types.ts`
  (cross-module types), `clip.ts` (tag parsing + payload builder), `gateway.ts`
  (endpoints + loopback origin validation), `messages.ts` (typed envelope +
  guards), `queue.ts`, `related.ts`, `origins.ts` + `recognise/` (page
  recognition — one module per product, its hosts, connector id, display name
  and path matcher, behind the one registry table; see below), and one module
  per later surface (`canonical.ts`, `preview.ts`, `brief.ts`, `passage.ts`,
  `egress.ts`, …). `ls src/shared` is the current list; this sentence is a
  sketch of it.

## The message envelope

The popup, options page, and injected panel are separate bundles; they reach the
service worker only through `chrome.runtime` messaging. Every message crossing
that boundary is **`unknown` until a type guard narrows it** — never `any`.
[`src/shared/messages.ts`](../src/shared/messages.ts) defines the request/response
unions (`ExtensionRequest` / `ExtensionResponse`) and a guard per request kind
(`isClipRequest`, `isPairRequest`, `isRelatedRequest`, the queue trio,
`isConnectionStatusRequest`, `isUnpairRequest`, and their later siblings) —
with one exception: most `brief-*` kinds carry at most an `id`, and
`isBriefShaped` in `service-worker/brief-routes.ts` narrows them together;
`brief-start` and the panel's two (`brief-panel-*`) get guards of their own.

The worker's listener is a dispatcher over a table typed by request kind
(`service-worker/router.ts`), so a kind without a route does not compile. Each
route's guard gates a call to a **pure handler**
with its dependencies injected, and every route that replies returns `true` (async response)
and **fails closed** — a rejected handler still sends a well-formed error response
rather than leaving the caller hanging:

```ts
if (isClipRequest(message)) {
  clipThenReply(message, respond).catch(() => {
    respond({ kind: "clip", ok: false, reason: "server_error" });
  });
  return true;
}
```

Failing closed covers the clip's OWN failure, not the bookkeeping after it.
`clipThenReply` answers with the clip's real outcome even when the badge +
flush-alarm reconcile that follows it fails — by then a saved clip is saved and
a queued one is persisted, so `server_error` would misreport both — and a clip
that queued falls back to arming the plain periodic flush alarm, since the
failed reconcile may never have reached its alarm step (`reconcileAfterClip`,
which the quick-clip route shares).

## Discovery, connection health, and the trust panel

Setup used to mean typing a gateway URL before Nimbus could say anything about
the page you were on. This closes that gap: the extension finds a local
gateway itself, tells the truth about whether the connection is actually
healthy, and answers "where does my data go?" from real settings rather than a
fixed blurb.

### Discovery is two candidates, never a scan

[`DISCOVERY_CANDIDATES`](../src/shared/discovery.ts) is a frozen two-element
array — `http://127.0.0.1:7474`, then `http://localhost:7474` — not a port
range. A sweep is slow, it is the one behavior in this extension that would
look like malware to anyone watching the socket table, and it buys a case the
manual URL field already covers (a gateway on a nonstandard port). `127.0.0.1`
goes first because it is the literal address invariant **I6** binds the
gateway to; `localhost` is the fallback, and deliberately never probed first,
because on Windows it can resolve to `::1` under dual-stack resolution — an
address a gateway bound to IPv4 loopback only refuses. `handleDiscover`
(`src/background/handlers/queue.ts`) probes the two candidates **sequentially**,
stopping at the first hit: concurrent probing would always dial a candidate
expected to fail, for a tiebreak between two routes to the same gateway that
buys nothing. Each `probeReachable` call is guarded with `.catch(() => false)`
so one candidate's rejection can never cost the next one its turn.
`pickReachable` returning `null` is not a failure state — it means "ask the
user," and the manual URL field never goes away.

### The health probe runs before there is a connection, and repeats the loopback check

`probeHealth` (`src/background/gateway-client/pairing.ts`) — `GET /v1/health`, an
800ms timeout — runs during discovery, before any connection exists. It is not
the only call without a bearer: pairing's own `POST /v1/clips/pair/confirm`
cannot carry one, and `GET /v1/connectors` and C10's `GET /v1/preflight/deploy`
carry none either, because upstream serves them on its public read-only table.
But the pairing request goes
to an origin `handlePair` has just checked with `isLoopbackOrigin`, and the others
go to the paired connection's origin, which passed that same check before it was
ever stored.
The health probe has no connection to inherit that discipline from,
which is exactly why it re-asserts `isLoopbackOrigin` itself rather than
trusting its caller.
Today `DISCOVERY_CANDIDATES` is a frozen constant, so the check can never
actually fail — it is asserted anyway, for whoever makes that list
configurable later, so **I6** stays enforced at the one place nothing else is
enforcing it. A non-loopback origin never reaches `fetch` at all.

### `stale` is set from one wrap around `respond`, not a hook per route

A response carrying `reason: "unauthorized"` means the gateway rejected the
stored token, and every route that can 401 must react the same way — flip
`stale`, so Options can say "Needs re-pairing" instead of leaving the user to
guess. The worker does this in exactly one place: the message
listener wraps `rawRespond` in a local `respond` that checks
`carriesUnauthorized(res)` before every send, rather than a hook wired into
each handler. A per-handler hook would drift the moment someone added a new
route and forgot it; wrapping the one function every route already calls means
the check cannot drift, and a future route inherits the behavior for free
just by calling `respond`.

The write this triggers — `markStale()` — and every other writer of the
connection record (`setConnection`, `clearConnection`, and `markClipSuccess`,
whose working clip clears the flag again) go through **one serialised write
chain** in [`connection-store.ts`](../src/background/connection-store.ts) rather than
writing `chrome.storage.local` directly. The obvious reason is the usual
lost-update guard: a clip success and a 401 arriving together would both read
the pre-change record, and the second write would drop the first one's edit.
The less obvious reason is why `setConnection` and `clearConnection` — which
replace the whole record, called from `handlePair` and `handleUnpair` — go
through the same chain rather than writing directly: without it, a queue flush
that 401s while the user is re-pairing can interleave as *read-modify-write
reads the OLD record → `setConnection` writes the NEW one → the read-modify-write
writes back its transform of the old one*, silently reverting a fresh token to
the dead one it just replaced and telling the user to re-pair a browser they
have just re-paired. Narrow window, severe outcome — closed by putting every
writer on one chain. The chain is in-memory only, and that is sufficient: it
orders overlapping writes within one service-worker lifetime, and MV3 runs
exactly one service-worker instance at a time — across an eviction there is no
chain, and no other writer alive to race with either.

The chain orders the writes; it does not say whose response a mark belongs to.
A reply that lands after a re-pair is the OLD pairing's, so `markStale` and
`markClipSuccess` take an optional `sentWith` (`{ origin, token }`), compared
against the record read inside the chain: on a mismatch the mark writes
nothing. `postClipPaced`'s 401 and every PDF-clip mark (`postClipPdfTracked`,
the bookmark fallback, which pins one read of the pairing for its post) pass
it, and `carriesUnauthorized` skips `clip-pdf` replies, whose 401 was already
noted that way. The `respond` wrap and `clipThenReply`'s success marker still
mark whatever is stored — they never see the request's token.

### Staged Options: locking is for never-configured, never for broken

`stagesFrom` (`src/options/setup-view.ts`) drives four ordered Options
stages — connect, connection, sites, trust — and the rule that decides which
are open is deliberate: **locking is for never-configured, never for
broken.** An unpaired browser locks stages 2 and 3; a *paired* browser with a
stale token or an unreachable gateway flags stage 1 as needing attention but
leaves 2 and 3 open. The reason is concrete, not a general principle:
**Unpair lives in stage 2**, and re-locking a broken connection's stage 2
would hide the only control that fixes the very condition that caused the
lock. Stage 4 — the trust panel — is **always** open regardless of pairing
state, because "where does my data go?" has to be answerable before you
commit to pairing, not only after. Locked stages are dimmed and inert in the
CSS, never removed from the DOM — a hidden stage is indistinguishable from a
missing feature, and a locked one at least tells you it exists. `healthLine`
checks `stale` before `reachable` for the same never-broken-silently reason: a
revoked token and a stopped gateway look identical from the outside, and only
one of them has a fix the user can act on — telling someone to check whether
their gateway is running when the real answer is "re-pair" is exactly the
silent failure this ordering exists to end.

## The clip pipeline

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
and [`resolveCanonical`](../src/shared/canonical.ts) accepted it; `canonicalRejected`
is set instead — never both — when it refused the declaration (cross-origin,
a site-wide collapse to the homepage, an unparseable value, or a non-web
scheme). Either way `canonicalRejected` never reaches the gateway: `ClipPayload`
has no such field, it exists purely so the pre-send preview can say the
declaration was overridden, and why.

`source` is the page's own account of itself — author, publish date, site name,
language, lead image — read by [`page-meta.ts`](../src/capture/page-meta.ts) and
merged under Readability's own reading on the article path. It is the only field
on `CaptureResult` that is **page-controlled and unbounded**:
[`buildClipPayload`](../src/shared/clip.ts) rebuilds it from the five known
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

### Two page shapes: readable and full page

An `article` capture has two shapes, `CaptureShape = "readable" | "full"`
(`src/shared/types.ts`). **Readable** is Readability on a clone of the page, then
the fallback chain ([Hard pages](#hard-pages)). **Full page** is the live `document.body.innerText`
(read through open shadow roots when the page has any — see [Hard pages](#hard-pages)), run
through the pure `normaliseFullPageText` in
[`full-page.ts`](../src/capture/full-page.ts) (C0 controls and DEL stripped, line endings to `\n`, runs of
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
  (see [Hard pages](#hard-pages)), and a cross-origin frame's never; only the DOM as currently rendered (a virtualised list yields what is
  on screen); rendered `aria-hidden` text such as icon ligatures is kept; a browser
  PDF viewer has no text body, so a PDF is routed away from capture to the
  gateway's PDF route ([PDF capture](#pdf-capture)) and only reaches the URL
  bookmark when that route cannot help; the panel's Save and the palette's clip on
  a PDF tab in Chrome take that route too, under the content-script exception in
  [PDF capture](#pdf-capture)'s sender gate.
- **Who reads the remembered default** ([`capture-shape-pref.ts`](../src/background/capture-shape-pref.ts),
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
[`gateway-client.ts`](../src/background/gateway-client.ts): `unreachable`,
`unauthorized`, `rate_limited` (429 + `Retry-After`), `payload_too_large` (413),
`invalid_request` (400), `server_error`. **The distinction between transient and
terminal is the whole game** — it decides whether a failed clip is queued for
retry or reported and dropped.

### Tag memory: the worker writes, the popup reads

The popup's Tags field offers the user's own recent tags back as chips. The
history is the key `tag-history` in `chrome.storage.local`, `{ v: 1, tags: string[] }`,
most recent first, capped at 50; at most 8 are offered.

- **One predicate, on write and on read.** `isRememberableTag`
  ([`tag-history.ts`](../src/shared/tag-history.ts)): a string of 1-64 characters,
  equal to its trim, with no comma and no control, format/bidi or line/paragraph
  separator character. `parseTagHistory` re-applies it to what storage returns
  (type narrow, runtime wide), so a hand-edited value reads as at most 50 valid
  tags. A longer or odd tag is still sent with its clip; it is just not remembered.
  Tags dedupe case-sensitively, because the gateway stores them verbatim.
- **Only the worker writes.** [`tag-history-store.ts`](../src/background/tag-history-store.ts)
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
- **Matching** ([`tag-suggestions.ts`](../src/popup/tag-suggestions.ts)):
  `suggestTags` and `appendTag` share one matcher (the trailing fragment, trimmed
  and lower-cased with `toLowerCase`, is empty or a prefix of the tag). The popup
  reads history once per `DOMContentLoaded`, discards a stale read by generation,
  renders from the live field value, and disables the chips with the composer.
- **The saved copy's tags** ([`tag-box.ts`](../src/popup/popup/tag-box.ts)): the
  `clip-lookup` answer carries `savedTags`, the tags of a page clip of exactly this
  address, and the popup puts them in the box. A clip then names the box's tags; an
  empty box sends `[]` (remove them) only when saved tags were shown in it, and
  otherwise names none, which the gateway reads as "keep what the copy has". Tags the
  box could not send back unchanged (one with a comma, one the gateway masked) are not
  shown. The quick clip and the panel have no tag box and never name tags.
- **Why not tags from related items.** `POST /v1/clips/related` returns no tags,
  so that half waits for the gateway ([ROADMAP](../ROADMAP.md)).

### Video transcripts

A page clip of a video page saves what is said in the video. Client only: the
gateway sees an ordinary `article` clip. The readers are
[`youtube-transcript.ts`](../src/capture/youtube-transcript.ts) (YouTube's own
transcript panel), [`html5-track.ts`](../src/capture/html5-track.ts) (a page's
`<track>` captions) and [`transcript-text.ts`](../src/capture/transcript-text.ts)
(cue cleaning and paragraphs), all bundled into `capture.js`.

- **The page loads its own captions (owner's rule).** The extension never fetches
  a caption file: no `fetch`, no XHR, no `<track src>` it invents, so the loopback
  gateway stays its only network destination. It asks the page to load what the
  page already offers: it switches a page-declared caption track from `disabled`
  to `hidden` (the browser then loads the track's file, as if the user had picked
  it in the player), or it clicks YouTube's own *Show transcript* button (YouTube's
  code then loads the transcript, as for the user's click). The page is left as it
  was found, on every exit: the track's `mode` is put back (unless the user
  changed it during the wait: their choice stands), a panel this capture opened
  is closed, a description it expanded is collapsed.
- **Detection order, `article` mode only.** (1) Before the shape branch, a desktop
  YouTube watch page (`www.youtube.com`, path `/watch`) tries the transcript in
  **either** shape, and without one is the **bookmark**: a watch page's own text
  (comments, recommendations) is never what the user means. (2) After Readability,
  readable shape only: when neither an article nor a main section was found (see
  [Hard pages](#hard-pages)) and the page has a main video with a usable track, the
  track; no transcript → the rest of the hard-pages chain (main section, page text,
  bookmark), unless the page moved during the track wait. An article with a
  video in it keeps its article, and the full-page shape on any other page is
  unchanged. The main video is the largest laid-out `<video>` (area > 0) with a
  usable track (`kind` captions or subtitles, absent `kind` counting as subtitles,
  non-empty `src`), ties to document order. A preferred track (see *Transcript
  language*) is tried first; failing that, today's choice: the first track whose
  `srclang` primary subtag matches a non-empty `<html lang>`, else the `default`
  one, else the first.
- **Loading a track.** A `disabled` track is switched to `hidden`; unless the
  element is already settled, the capture waits for its `load` or `error` event,
  up to 5 s, re-checking `readyState` once the listeners are attached (it may
  have changed in between). Only a `LOADED` (2) track with non-null `cues` is
  read, and only cues with a string `text` (a `VTTCue`; `TextTrackCue` has none)
  count. An error, a timeout or no cues yields nothing for that track. On YouTube, the description's expander is clicked only when
  the *Show transcript* button is not rendered and the expander itself is — a
  hidden expander means the description is already open, and clicking it would
  collapse the user's own view on restore.
- **YouTube reads only an open panel's new segments.** YouTube keeps a closed
  transcript panel, with the previous video's segments, in the DOM, so the panel
  is open only when its `visibility` is `ENGAGEMENT_PANEL_VISIBILITY_EXPANDED`, and
  after the click only segments not present before it, in any panel, count. The
  wait watches what holds the page's engagement panels (their parents) with a
  `MutationObserver` (a background tab's timers are throttled, so no timer
  poll), so a transcript that opens in another panel than the one found before
  the click, and a panel YouTube swaps for a new element, are followed rather
  than waited out; it reads once the segment count has
  held for 300 ms. A panel that closes, or empties, mid-wait starts that settle
  over, so a replacement batch gets its own 300 ms; the 5 s deadline stands. The selectors are YouTube's, not a contract: they live in one
  table, `YT_SELECTORS`, with the date they were checked.
- **Which panel is the transcript's.** A watch page holds several engagement
  panels, and on 2026-12-25 the live page showed a transcript in three: the
  older one (`engagement-panel-searchable-transcript`, in the page but closed
  and empty), the newer one (`PAmodern_transcript_view`) and one with no
  `target-id` at all ("In this video", with a Transcript tab). Which of the last
  two a click on *Show transcript* opens varied from one page load to the next.
  So `findPanel` chooses by what a panel holds before what it is called: an
  open panel holding segments; else an open panel that is the transcript's own
  by id (still loading); else a closed panel still holding segments; else the
  first of the transcript's own. A segment's text is read from the element
  beside its timestamp in both layouts. Because the panel is known only by
  what it comes to hold, the restore closes it only when no panel with that
  element or that `target-id` was open before the capture: a panel the user
  opened a moment ago, still loading, is read and left open. `bun run check:youtube`
  ([`scripts/check-youtube-live.mjs`](../scripts/check-youtube-live.mjs)) runs
  the reader against the live page in a headless Chromium; it is not part of
  CI.
- **A re-clip of the same video is not stale.** Our own restore closes the panel,
  and YouTube keeps the closed panel's segment elements, so reopening it for the
  same video may show only elements that were there before the click. The
  isolated world's global remembers this document's last successful read — the
  video id (`v`) and a fingerprint of the segment texts (the first three and the
  count) — and the reader accepts the reopened panel's segments at once when the
  address bar's `v` and the texts match. Any other video's segments are still
  stale, as is a panel whose texts differ. The same memory guards a panel that
  is **already open** at the capture: when the address bar's `v` is not the
  remembered video's and the open panel's texts match the remembered
  fingerprint, those segments are the previous video's, so they are not read —
  an interactive capture clicks and waits for new segments as it would for a
  closed panel (and leaves the panel open, as it found it), a non-interactive
  one reads nothing.
- **A watch page's head can describe the previous video.** YouTube need not
  refresh `<link rel=canonical>` or `og:url` on an in-app navigation. When either
  names another `v` than the address bar's, the capture drops the canonical (the
  clip is filed under the address bar) and the video-specific page meta (author,
  date, lead image, the bookmark's description), keeping only the site name and
  language. Both the first page read and the re-read after a wait apply it.
- **Interactive or not.** `__nimbusCapture(mode, shape, opts)` takes
  `{ interactive }` (default `true`). **Only research briefs pass `false`**: a
  brief reads up to 20 tabs the user is not looking at, so it never clicks,
  switches a track or waits. It reads a transcript panel that is already open and
  a track already `showing` or `hidden` and fully loaded (`readyState` 2): one
  still loading holds only the cues parsed so far, and a partial transcript must
  not pass for the whole. The panel's *Ask about this
  page* is interactive (`panelBriefDeps.capture` overrides `briefDeps.capture`):
  the user asked from the tab they are viewing.
- **Transcript language.** An Options setting (stage 4, *Transcript language*;
  [`transcript-lang.ts`](../src/shared/transcript-lang.ts), storage key
  `transcript-lang`) says which language a page clip's video transcript is saved
  in: `browser` (the default, and what any unrecognised value reads as),
  `page` (whatever the page shows) or one of 30 language codes. Nothing is
  translated: the clip is in the wanted language only when the video has
  captions in it.
  - **The wanted list.** `wantedLanguages(pref, navigator.languages)` is a list of
    primary subtags, most wanted first: `browser` maps the browser's languages
    (de-duplicated), a code is just itself, `page` is `[]` ("as the page shows").
    Aliases: `nb`/`nn` → `no`, `iw` → `he`, `in` → `id`, `ji` → `yi`.
  - **Who reads it.** `runCapture` ([`scripting.ts`](../src/browser/scripting.ts))
    reads the setting from storage for an interactive `article` capture and
    passes it to the page as `transcriptLang`; the page computes the list. A
    selection and a non-interactive capture (a research brief) pass none, and the
    wanted list is `[]` there: a brief never touches a menu and never switches.
  - **A `<track>`.** `preferredTrack` takes the first usable track whose `srclang`
    primary subtag is a wanted language, trying the wanted languages in order. A
    preferred track that fails (error, timeout, no cues) is followed by today's
    choice, so a preference never makes a clip worse. Track modes are put back as
    found.
  - **YouTube, two phases.** Phase 1 is the default read described above. Phase 2
    (interactive, a non-empty wanted list and a non-empty default read) finds
    the panel's language menu, picks the best entry with
    [`youtube-language.ts`](../src/capture/youtube-language.ts), clicks it and
    waits for the panel's texts to differ from a snapshot of the whole panel taken
    just before the click, and to hold unchanged for 300 ms (a text wait, not an
    element wait: YouTube may rewrite the same elements in place). Menu items are
    re-found after the menu is opened, since opening may re-render them, and
    labels are compared with their whitespace collapsed (an item may wrap its
    label in nested markup). If the menu already shows a non-auto entry in the
    first wanted language nothing is clicked. When the best entry is the selected
    one but that short-cut does not apply (it is auto-generated, say), nothing is
    chosen either, though a menu that renders its items only while open is opened
    to list them and closed again. Anything missing or failing (no menu, an unreadable selected label,
    no matching entry, a throw) gives the default read; so does a switch still
    unsettled at the 5 s deadline, never a mixed-language clip.
  - **The restore, in order.** The language (re-select the original entry, found
    by its saved label, and wait for the pre-click texts or the default read),
    then the menu (left open if and only if it was open on entry), then the panel
    and the description as before. When the address bar's `v` changed during the
    read, the language re-selection is skipped (the panel's language then belongs
    to another video), and so is re-opening a menu that was open on entry; a menu
    this capture opened is still closed, and the panel and description restore
    runs as ever.
  - **Label matching** (`youtube-language.ts`, pure). A label is normalised
    (format characters dropped, trailing parentheticals such as `(auto-generated)`
    or `（中国）` stripped; the auto marker matches "auto", 自動 and 自动). A wanted
    code's names are its `Intl.DisplayNames` name in the page's UI language
    (`<html lang>`), in English, and the code; `no` also covers `nb`/`nn`. A label
    matches a name exactly or as a prefix followed by a space or `-`. A non-auto
    entry beats an auto-generated one; with no marker to tell entries apart, menu
    order decides. Known limits: only the primary subtag is matched (`pt-BR` and
    `pt` are one language; `zh-Hans` and `zh-Hant` cannot be told apart), and a
    UI language whose name for a language differs from every name tried misses it
    and falls back to the default read.
  - **The menu selectors are a guess, and the live page has no such menu.**
    `YT_SELECTORS.languageMenu` and the three after it are inferred from
    YouTube's JSON names (dated 2026-12-20) for the older panel and were never
    seen live. The panels the live page showed on 2026-12-25 have no menu inside
    them: the newer panel's header has a *Transcript settings* button that opens
    a list in the page's popup container (a *Language* row, then one
    `menuitemradio` per language), and the id-less panel has none at all.
    Nothing drives that list, so on those panels phase 2 finds no menu and the
    clip is the default read: a YouTube transcript is in the language YouTube
    shows it in.
  - **Memory, two fingerprints.** The last-successful-read memory (see *A re-clip
    of the same video is not stale*) holds the default read's fingerprint and,
    after a switch, a second one (`alt`) for the chosen-language clip, so it
    matches whichever the panel is left showing (a restore that raced or failed
    leaves the chosen one).
  - **`source.lang`.** When the transcript's language is known to match a wanted
    one (a chosen `<track>`'s `srclang`; the menu entry's wanted code, also when
    it was already selected), the clip's `source.lang` is that language rather
    than the page's `<html lang>`. Otherwise it is the page's, as before.
  - **The control.** Options labels each code "English name — autonym"
    (`Intl.DisplayNames` pinned to `en` for the first, the code itself for the
    second, the code alone when either throws), so the labels do not follow the
    browser's UI language. A visible hint says it applies only when the video
    offers captions in that language and that nothing is translated. A read
    failure shows "Same as my browser"; a failed write re-reads and shows the
    stored value. YouTube's own auto-translate is not reachable: it lives in the
    player's caption settings, not the transcript panel, and any other route
    means fetching caption files.
- **Capture is asynchronous.** `__nimbusCapture` returns a promise, which
  `chrome.scripting.executeScript` resolves in Chrome and Firefox MV3. A video
  page can take up to 5 s per wait (a YouTube clip with a language switch has three bounded waits, so about 15 s in the worst case); the popup keeps its clip buttons disabled
  from the click until the capture (and, with no preview, the send) settles.
- **One interactive article capture per shape at a time per page.** The
  in-flight runs live on the isolated world's global (it outlives each
  re-injection of `capture.js`), in a `Map` keyed by shape: `readable` (an absent
  shape counts as readable) or `full`, and `watch` on a YouTube watch page, where
  both shapes take the same transcript path and share one run. An `article` call
  that arrives during a run with its key gets **that run's result**: a second run
  would find the first one's opened panel or switched track and "restore" the
  wrong state. A call in the other shape off a watch page runs on its own, so it
  never gets a result made in a shape it did not ask for (the panel's *Ask*,
  readable, beside its *Save*, full page). Only an interactive `article` call
  uses the slot. A non-interactive one (a research brief) neither joins nor sets
  it: it only reads, so it cannot disturb a run, and joining one would make it
  wait out that run's click. The consequence: during an interactive capture's
  language switch a brief's read may see the panel as it stands (the chosen
  language, or mid-rewrite) with no `lang`; the memory stays correct because the
  interactive run writes it last. A `selection` never waits, never touches the page
  and never coalesces; `runCapture` refuses a result whose `mode` differs from
  the one it asked for. A run clears only its own entry when it settles; a
  non-`Map` value left by an older build is replaced.
- **The address after the wait.** The capture re-reads `location.href` after
  every wait. If it moved (a YouTube SPA navigation to the next video), the
  attempt is dropped and the result is the **new** page's bookmark, so
  `captureTab`'s `url-changed` check refuses it for the panel's pinned page and
  nothing is filed under the old address. The comparison ignores the fragment —
  a `#t=` rewrite is not navigation — and the returned `url` is still exact.
- **The clip.** `mode: "article"`, `readableFound: true`, the page's own
  `document.title`, `source` from the page meta. The body joins segments or cues
  with spaces, breaking a paragraph after a `.`, `?` or `!` once it reaches 600
  characters and unconditionally at 1,200 (unpunctuated auto-captions), then goes
  through the full-page normaliser and the 200,000-character `MAX_FULL_PAGE_CHARS`
  cap. Cue markup (`<v Speaker>`, `<c.x>`, inline timestamps) is stripped and
  entities decoded through a detached `DOMParser` document, never rendered.
  Transcript text is page-controlled exactly as article text is: a hostile page
  can fake a panel or a track, which only spoils its own clip.
- **`transcript` never travels.** `CaptureResult.transcript` is
  `"youtube" | "track"`; `isCaptureResult` accepts only those, `runCapture` drops
  it from a selection, and `buildClipPayload` never copies it. It exists so the
  preview ("This is the video's transcript.", the mode row `article
  (transcript)`), the popup, the shortcut toast and the panel's Save line can say
  what was saved, from one wording module,
  [`transcript-wording.ts`](../src/shared/transcript-wording.ts).
- **Stated bounds.** The gateway keeps the first **16,384** characters of a web
  clip (`BODY_MAX_PROSE` upstream); the preview says so over that length.
  Players in another site's iframe (Vimeo, Loom, a YouTube embed) and mobile
  YouTube (`m.youtube.com`, `ytm-*` markup) are not covered; the language is
  chosen only among the captions the video already has (nothing is translated). A
  YouTube markup change silently falls back to the bookmark until the table is
  updated. A video with transcripts disabled, or captions only in the player,
  gets no transcript; a cross-origin caption file served without CORS cannot be
  read — the track is in ERROR (`readyState` 3), which re-hiding it does not
  retry, so the capture treats it as settled and saves the bookmark at once
  rather than waiting out the 5 s. A transcript panel the user opened and closed by hand before any clip of
  that video in this document holds segments nothing remembers, so they stay
  stale: the clip waits out the 5 s and saves the bookmark. The converse: a
  panel opened by hand on one video, never clipped, and still open after an
  in-app navigation to the next holds segments nothing can tie to their video,
  so the first clip there may save them as the new video's transcript. Closing the popup
  during the wait drops that clip, as closing it
  mid-capture always has; the page-side restore still runs.

### Hard pages

A page clip of an internal tool — a homegrown wiki, an admin console, a dashboard,
a runbook in an app shell — saves its text, not a bookmark. Those are the pages
Readability handles worst, and the ones no connector reaches. Client only: the
gateway sees an ordinary `article` clip. The pieces are
[`main-section.ts`](../src/capture/main-section.ts),
[`settle.ts`](../src/capture/settle.ts), `readVisibleText` / `isThin` in
[`full-page.ts`](../src/capture/full-page.ts), the shadow-DOM and frame reader in
[`composed-text.ts`](../src/capture/composed-text.ts) over the composed tree in
[`composed-tree.ts`](../src/capture/composed-tree.ts) and the prototype-safe reads in
[`dom-read.ts`](../src/capture/dom-read.ts), and the chain in
[`capture-in-page.ts`](../src/capture/capture-in-page.ts). Nothing here clicks,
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
- **The chain, readable shape** (off a YouTube watch page, whose rule is the
  transcript's, above):
  1. Readability on a clone and the pick. An article or a main section → it, with
     no wait: a page with content is captured at the old speed.
  2. Interactive, and **still rendering** — nothing picked, or a page that is not
     readerable whose every `main` / `[role="main"]` is still thin (the chrome
     rendered first, the content is loading) → **wait for the page to settle**,
     then pick again. If the address moved during the wait (fragment ignored)
     the result is the **new** page's bookmark; otherwise the page context
     (title, canonical, page meta, which a hydrating app often fills in late) is
     read afresh, keeping the start URL. There is one wait at most.
  3. Nothing picked → the **caption track** (above). A transcript → the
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
    script reaches a frame's document through Xray wrappers, is a manual step in
    `development.md` (the e2e harness is Chromium only).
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
  wording module, [`fallback-wording.ts`](../src/shared/fallback-wording.ts).
- **Coalescing.** The in-flight slot is the one above (see *One interactive
  article capture per shape at a time per page*): only interactive article calls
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

## PDF capture

Clipping a tab that shows a web PDF asks the **gateway** to download the PDF and
save its text (`POST /v1/clips/pdf`, scope `pdf`, Nimbus#2432, gateway v12.8.0). The extension never
fetches the PDF: its one network destination stays the loopback gateway, and no
manifest key changed.

- **Detection** ([`pdf.ts`](../src/shared/pdf.ts) `classifyPdf`,
  [`pdf-clip.ts`](../src/background/pdf-clip.ts) `detectPdf`). A one-line injected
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
  reasoning holds, so a human checks it
  ([`development.md`](./development.md), "Manual verification — PDF capture").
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
- **One read of the reply** ([`pdf-client.ts`](../src/background/pdf-client.ts)).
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
  ([`clip-messages.ts`](../src/shared/clip-messages.ts)). The rows without one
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
  [`queue.ts`](../src/shared/queue.ts)), then repaints the badge. A bookmark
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

## Showing what leaves (Phase 1.3 / C4.2)

Several outbound requests get a confirm step, among them the popup's clip and
the panel's targeted fetch. They share **one pure builder module**
([`shared/preview.ts`](../src/shared/preview.ts)) and **one pure renderer**
([`shared/preview-view.ts`](../src/shared/preview-view.ts)); the popup and the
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

## The recognition pipeline

Capture pushes a page *into* the index. Recognition asks the opposite question —
**what is this page, and is it already in the index?** — and it is the foundation
the roadmap's Phase C2 agent lanes hang off.

```
Alt+Shift+O / popup button
      │
      ▼
panel-in-page.ts  ──{ kind:"resolve", pageUrl: location.href }──►  service worker
                                                                        │
                            getOrigins()  ◄── the user's self-hosted instances (storage)
                                   │
                            recognise(url, origins)     shared/recognise/ — PURE
                                   │
                    ┌──────────────┴───────────────┐
                    │                              │
              not recognised                  recognised
              (no resolve call;         { product, kind, ref, resolveUrl }
               paired: roster only)
                    │                              │
                    │                    resolveItem(resolveUrl)
                    │                    GET /v1/items/resolve?url=
                    │                              │
                    │       ┌──────────┬──────────────────────┬───────────┬──────────┐
                    │     found    not_indexed /            ambiguous   403 / 404
                    │       │     unresolvable_url                │          │
                    ▼       ▼            │                        ▼          ▼
              "unrecog-  "resolved"      ▼                    chooser →   "needs-
               nised"                "not indexed"            "chosen"    scope" /
                                     (one header state for                "can't
                                      both — see note below)              resolve
                                                                          pages yet"
```

Four decisions worth knowing before you change any of it:

- **Recognition runs in the service worker, not the injected panel.** The
  configured origins live in extension storage and the bearer token lives in the
  SW; putting classification in the page would drag both into an injected script
  for no gain. The panel is a dumb renderer that sends one message and renders
  the state it gets back.
- **`location.href` is the recognition input, not the DOM's canonical link.** On
  a self-hosted Jenkins build or a Bitbucket PR the URL *is* the identity, and a
  canonical link is usually absent. The related-items query still reads the DOM
  canonical — a different question, kept separate.
- **The product is declared per origin, never inferred from the path.** Bitbucket,
  Jenkins and Jira are routinely self-hosted, often behind a reverse proxy on a
  sub-path, so origins are matched longest-prefix-wins and the prefix is stripped
  before the product's path pattern is applied. Path matching is case-sensitive
  for the same reason.
- **The gateway owns canonicalisation — the client does identity normalisation
  only.** `resolveUrl` is the address-bar URL with exactly one narrow change: the
  matched path prefix swapped for the matcher's normalised form (Jira upper-cases
  the issue key and Monte Carlo lower-cases its alert UUID; Sentry's and Monte
  Carlo's matches consume the item's sub-path, so their form is the item root —
  see "Incident records" for why). The query string, and every other
  product's sub-tab path segments, are sent as-is; stripping them client-side is
  exactly the duplicate canonicalisation this design removed. `GET /v1/items/resolve?url=` runs the URL
  through its own `canonicalizeUrl` (drops the fragment, `utm_*`/click-ids, a
  trailing slash) and then a bounded match ladder — exact key, then the
  query-stripped key, then up to three trimmed trailing path segments — reporting
  which rung matched as `matchKind`. `path_trimmed` is a weaker claim than the
  other two (part of the URL was discarded to get a hit) and the panel renders it
  as such; `exact` and `query_stripped` are shown with equal confidence. Identity
  normalisation stays client-side because the ladder is case-sensitive — a
  lower-cased Jira key would miss rungs 1 and 2 and then get trimmed away
  entirely on rung 3. The swap needs the address bar to start with the
  parser-normalised base, prefix and matched path; an address not in that form
  (a doubled slash, a host in another case) is sent raw — except where the
  matcher consumes a sub-path, which sends the normalised item root plus the
  query instead, so Sentry's event id never leaves the browser. Tab URLs are
  already browser-normalised, so in practice only a doubled slash reaches this.
  `matchOrigin` compares `url.origin`, which ignores userinfo, so
  `https://user@<host>/…` is recognised on every product. Sent raw, it resolves
  nowhere, since no stored key carries userinfo; but where the matcher consumes a
  sub-path (a Sentry or Monte Carlo sub-page) the rebuilt item root drops the
  userinfo with it, so that address resolves like any other.
- **All four resolve outcomes are HTTP 200 — a miss is an answer, not a
  failure.** `found` (with `item` + `matchKind`), `not_indexed`, `unresolvable_url`
  and `ambiguous` (up to 5 candidates, `truncated` when the gateway held more back
  — see below) are modelled as a closed `ResolveOutcome` union, never as a
  generic 200/404 split. A 403 is `insufficient_scope`: every token paired before
  the gateway grew scopes lacks `resolve` (`LEGACY_SCOPES` is `["clip","briefs"]`),
  and the panel says so by name (`nimbus clip scopes`) rather than reporting a
  Nimbus error — the fix is a re-grant, not a re-pair. A 404 means this gateway
  build has no resolve route at all, and still surfaces as "this gateway can't
  resolve pages yet". Resolution is at most one item — the panel never passes
  ranked related hits off as "the page".
- **`not_indexed` and `unresolvable_url` render as the same header state.** The
  client models both as distinct `ResolveOutcome` arms (`not-indexed` and
  `unresolvable` in `ResolveOutcome`, kept apart because they mean different
  things server-side: one is "we looked and it isn't there", the other is "we
  couldn't even parse the URL you sent"). But `unresolvable_url` can only happen
  if this client sent the gateway a `resolveUrl` its own `canonicalizeUrl` can't
  parse — a bug in `recognise()`, not a fact about the user's page. The panel
  deliberately has no `HeaderState` arm for it: `header-state.ts`'s
  `headerFrom` folds `unresolvable` into `not-indexed` before it ever reaches
  `renderHeader`, so both read as "Not indexed." to the user. A user-facing
  "can't resolve this URL" distinction would be reporting a client bug as if it
  were information about their page.
- **`chosen` is a separate header state from `resolved`, not a rendering of the
  same state.** When the outcome is `ambiguous`, the panel renders a chooser over
  `candidates`; picking one repaints the header as `chosen`. A candidate has no
  `modified_at` — the gateway sends freshness only for a resolved item, never for
  a candidate — so rendering a chosen candidate as `resolved` would mean
  inventing an age for it, which is precisely the invisible staleness this header
  exists to avoid. `truncated` renders no chooser at all: the gateway sends an
  empty candidate list on that arm specifically so the client cannot imply the
  right answer is sitting on a shortened menu.
- **The freshness line says "Updated", not "Indexed", and the distinction is not
  cosmetic.** `modified_at` is the item's own last-modified time as its source
  system reports it — GitHub's `updated_at` for a pull request. It has no relation
  to when the row was written: a targeted fetch can index a PR in under a second
  and be told it was last touched three days ago. The header said "Indexed" until
  the C3.1 manual pass caught it against a real connector item; every unit fixture
  and the earlier manual pass had used web *clips*, whose `modified_at` IS the clip
  time, so the wrong label was accurate by coincidence. When adding a fixture here,
  prefer a connector-sourced item over a clip — the two agree on this field only
  for clips, which is exactly what hid the bug.

### Page access is a different axis from network access

Recognition needs to see the URL of pages that are not the gateway. That is
**page access**, and it is opt-in at runtime (`optional_host_permissions` +
`src/browser/permissions.ts`), granted from the Options page.

Two scopes that are easy to conflate, and deliberately are not the same:

- **Recognition is configured per origin** — scheme + host + port, plus an
  optional path prefix. `https://corp.example/jira` and
  `https://corp.example/jenkins` are two independent entries.
- **The browser permission is granted per host** — `https://corp.example/*`.
  Match patterns carry neither a path constraint we'd want nor a port at all, so
  one grant covers every configured prefix on that host, and revoking it
  withdraws access from all of them. The Options UI says so when a host carries
  more than one entry (`sharedHostNote`). It is inert at install, and it never changes where the extension
can *send* anything — that remains loopback-only (**I6**). Grants are host-scoped
(`https://corp.example/*`) even when the configured origin carries a path prefix,
because the browser's permission warning is per-host either way.

Today the panel works without any grant at all: `Alt+Shift+O` and the popup
button are user gestures, which give `activeTab`. The grant buys gesture-free
recognition, which Phase C2 is the first to need.

### One panel, one page

An injected panel captures `window.location.href` at mount, and re-pins it only
on an explicit re-read — the notice's own **Re-read page** button, described
below. The pinned URL is sent with the messages that carry it, among them resolve,
fetch, `capture` (C3.2), `agent-run` and `agent-state`. Two messages
deliberately do not carry it: `related` carries no URL at all, and `recognise` — the watcher's own
probe, described next — deliberately carries the LIVE `window.location.href`,
because its whole job is comparing the pin against where the tab actually is.

The reason is that the header is painted from one resolve response while the
lanes are expanded later, and GitHub, GitLab and Jira are all SPAs: reading the
live URL per send let a lane answer about the tab's current page under a header
naming the page the panel was opened on. Pinning makes that divergence
unrepresentable rather than unlikely.

A 500 ms watcher (plus `popstate`, and skipped while `document.hidden`) compares
the tab's **item identity** against the pin — `(product, kind, ref)` from
`recognise()`, not the URL, because `resolveUrl` keeps sub-tab segments and the
query string on purpose, so a pull request's Files tab is a different URL and the
same item. On a real change the panel renders a notice naming the item it is
still about, and **Re-read page** re-pins and resets the page-scoped state. It
never re-resolves on its own: nothing in this panel reaches the gateway without
being asked.

Two rules hold the mechanism together. The watcher paints **only when the notice
appears or disappears**, never per tick, because `HeaderState.resolved`'s `nowMs`
is frozen at response time and timer-driven repaints would hide real staleness.
And every `recognise` send takes a `recogniseSeq` ticket: rapid navigation puts
several in flight, and a late answer about an earlier URL would otherwise clear a
notice that a newer answer had just raised.

The classification itself rides on a dedicated `recognise` message
(`handleRecognise`) that runs the pure recogniser and makes **no gateway call and
no token read** — the panel cannot classify a URL itself, because the configured
origins live in the worker, and shipping that list into a content script would
expose the user's internal hostnames to save a message that costs no network.

#### What the related lane asks about

The lane sends `itemId` whenever the panel's header names an item — `resolved`,
or the candidate the user picked on an `ambiguous` page — read from the same
header state the panel renders, so the lane cannot describe a different item than
the header above it. The gateway then queries on that item's own title and drops
it from its own results.

Two rules are deliberately independent. **Precedence for the query text** is
`selection` → `itemId` → `title`, so *What's related to this?* keeps working on a
resolved page. **Self-exclusion** is keyed on the id being *present*, not on it
having won — otherwise selecting a phrase on a pull request would return that
pull request as its own top hit.

`title` is sent even alongside `itemId`: a gateway predating the `itemId` query
ignores the id and falls back to the title, and dropping it would leave that
gateway with an empty query, which it answers with zero hits. `canonicalUrl` is
the one field withheld once an id exists — the gateway uses it to exclude the
whole *host*, which on a working surface throws away exactly the items worth
showing.

**Grouping by service never reorders relevance.** The wire carries rank order
and no score, so `groupHits` (`src/panel/related-groups.ts`) orders the groups
by the position of each service's best hit and keeps hits in ranked order
inside a group. Per-service quotas — over-fetching and keeping the top few per
service, so one service cannot fill the list — were declined rather than
deferred: upstream clamps `limit` to 25, so the over-fetch would rest on a
number the server never honours, and swapping one service's fourth-best hit for
another's weaker one buys variety at the cost of the relevance this lane exists
for. `RELATED_LIMIT` stays 10, and each heading carries its count
(`service · n`), so a list that is all one service reads as that, not as a
truncation. Grouping itself is still on trial: if real data shows the hits
routinely landing one per group, the headings are noise and grouping should be
dropped rather than tuned — the related-lane manual pass in
[`development.md`](./development.md) is where that gets decided.

## The targeted-fetch path

A resolve miss (`not-indexed`) can mean the gateway has a connector for this
service but has never synced *this* item — `fetchable: true` says so. **C3.1**
turns that miss into a button: ask the gateway to go fetch and index that one
item through the connector that already owns it, then re-resolve.

```
not-indexed, fetchable ─{ click "Fetch this from GitHub" }─►  panel-in-page.ts
                                                                     │
                                       { kind:"fetch", pageUrl: location.href }
                                                                     │
                                            service worker → recognise() gate
                                                                     │
                                             fetchItem(origin, token, pageUrl)
                                       POST /v1/items/fetch — under `fetch` scope
                                                                     │
      ┌───────────┬─────────────────────┬───────────────┬───────────┼──────────┐
   indexed    not_found /          not_configured   rate_limited  403      timeout
              unsupported_url /                                 (scope)   (client
              no_targeted_fetch                                            abort)
      │           │                     │                │          │         │
  re-resolve  "unfetchable"      "no connector      "Try again"  needs-    "Still
  (no header  — nothing to        configured on      — safe,     fetch-    working"
   built from  do)                your gateway"       nothing     scope    — re-
   the fetch                                          was sent              resolve,
   response)                                           yet"                 not
                                                                             re-fetch
```

- **`POST /v1/items/fetch` is a WRITE, not a read with side effects.** It is an
  explicit addition to invariant **I13**'s write allowlist (see
  [`src/shared/gateway.ts`](../src/shared/gateway.ts)), because it causes an
  *outbound* request to a real provider (GitHub, Jira, …) under the gateway
  owner's stored credential — a materially different action than `resolve`,
  which only reads the local index. That is why it needs its own explicit user
  gesture (the button click; nothing fetches on panel open) and its own `fetch`
  token scope, distinct from `resolve`. A token that can resolve pages cannot
  fetch one until the owner separately grants `fetch` — repeating `resolve`'s
  scope guidance in that state would be a dead end, so `fetch-blocked` /
  `needs-fetch-scope` gets its own copy in `panel-view/header-offers.ts`.
- **Six wire outcomes collapse to four client-facing ones, deliberately not
  five.** `not_found`, `unsupported_url` and `no_targeted_fetch` differ in *why*
  the gateway declined but are identical in what the user can do about it —
  nothing — so `gateway-client/fetch-item.ts#parseFetchBody` collapses all three into one
  `unfetchable` outcome. `indexed` and `rate_limited` keep their own arms
  because each drives genuinely different client behavior (re-resolve; a safe
  retry). `not_configured` is the one arm that stays separate even though its
  *user-visible result* ("nothing happens") looks like `unfetchable`'s: an
  unconfigured connector must say so **by name** — "No GitHub connector is
  configured on your gateway." — instead of inviting a retry that can only ever
  fail again the same way. Folding it into `unfetchable` would turn a permanent,
  nameable condition into generic "can't fetch this" noise, which is exactly
  what C3.1's done-when ("an unconfigured connector says so plainly instead of
  retrying") rules out.
- **A client-side timeout is not a failure — it is modelled as its own
  `FetchError` arm, never collapsed into `unreachable`.** `fetchItem`'s 30s abort
  firing means *our* wait gave up; it says nothing about whether the gateway's
  outbound call to the provider is still running. Reporting it as a failure
  would assert something we have not established, and a retry there would risk
  a second outbound provider request for work that may already be in flight or
  done. `unreachable` means the connection itself failed — nothing was sent, so
  a retry is unambiguously safe. That is why the `timeout` header
  (`fetch-retry`/`still-working`, "Still working — your gateway may not have
  finished. Nothing was lost.") wires its recovery button to send
  `{kind:"resolve"}`, **not** a second `{kind:"fetch"}`: it re-checks whether the
  item showed up rather than asking the gateway to fetch it again.
- **One fetch per panel — a latch, not a counter.** The panel (`panel-in-page/fetch-flow.ts`) tracks a
  boolean, `fetchSent`, that means "an outbound provider request *may currently
  be in flight*", not merely "a fetch message was sent". Once set it stays true
  for the life of that panel instance — the Fetch button never reappears, even
  if a recovery re-resolve comes back as another miss — because the panel
  cannot distinguish "still fetching" from "the fetch died", and re-offering the
  button in that gap would risk firing a second outbound request for work that
  might still be running. `rate_limited` is the one outcome that clears the
  latch back to false: the gateway returns it **before** any outbound call
  happens, so nothing is in flight and a second click is exactly as safe as the
  first. Reopening the panel is the deliberate escape hatch — a fresh resolve by
  then either finds the item or offers the button again.
- **The confirm step sits in front of the request, and `fetchSent` stays behind
  it.** Clicking Fetch no longer sends anything: it names the target and opens
  the preview (see [Showing what leaves](#showing-what-leaves-phase-13--c42)
  above). The latch is set where it always was — inside the confirmed path, in
  `sendFetch` — and **not** when the preview opens. Opening a preview is not an
  attempt: nothing is in flight, so nothing needs latching. Setting it on open
  would mean a cancelled preview permanently disabled the button, turning "no
  thanks" into "never again" for that panel. Both routes into a fetch (the
  initial button and a `rate_limited` "Try again") go through the same confirm,
  because both fire the same outbound provider request.

## The ambient path (Phase C1.3, the deferred half)

C1.3 shipped the panel **user-summoned** and said why: ambient auto-surfacing
waits until the lanes have real answers. C2 gave them real answers, so this
slice adds the other half — a small cue that tells you the panel would have
something to say, before you ask it.

On a host the user has **granted page access to** and **switched "Surface
automatically" on for**, landing on a page that resolves to exactly one
indexed item mounts a small corner cue naming it. Clicking it opens the
existing panel on that item; dismissing it silences that item in that tab.
Nothing runs — no agent, no lane. Everything that is not a resolved item is
silence: not-indexed, ambiguous, unresolvable, every resolve error, an
unpaired gateway, a restricted page.

```
chrome.tabs.onUpdated (changeInfo.url present)   ← lock #1: the browser omits
      │                                             this field on ungranted hosts
      ▼
addNavigationListener (src/browser/tabs.ts)
      │
      ▼
~600ms debounce, per tab (AMBIENT_DEBOUNCE_MS, service-worker/ambient-watch.ts) — SPA URL churn
      │
      ▼
decideAmbient (src/background/ambient.ts) — PURE, the whole decision
      │
      ├─ tab active? ──────────────────────────────── no ──→ silence
      ├─ host granted AND toggled on? (isAmbientUrl) ─ no ──→ silence   ← lock #2
      ├─ recognise(url, origins)  [pure, no gateway call] ── no ──→ silence
      ├─ already cued for this item, this tab? (sameItem) ─ yes ─→ silence
      ├─ resolve()  [one loopback call]
      │    ├─ found ──→ re-check the tab still exists and is still on this URL
      │    └─ anything else (miss / ambiguous / any error) ──→ silence
      └─ "show" → showCue(tabId, cue) injects cue.js, calls __nimbusCue(state)
```

- **The trigger chain.** `chrome.tabs.onUpdated` (wrapped as
  `addNavigationListener`) fires on history-API navigations too, which is what
  lets an SPA — GitHub, GitLab, Jira all rewrite the URL without a page load —
  reach the listener at all. Each firing resets a ~600ms per-tab debounce
  (`AMBIENT_DEBOUNCE_MS`) before `decideAmbient` runs, so a client-side
  navigation that rewrites the URL twice costs one resolve, not two. On a
  `"show"` decision, the worker calls `showCue` (`src/browser/scripting.ts`),
  which injects `cue.js` and then calls its `__nimbusCue` global — the same
  two-step pattern `toast.js` already uses.

- **Why the decision lives in a pure module, and the worker only wires.**
  `decideAmbient` (`src/background/ambient.ts`) takes every dependency
  injected — `enabledHosts`, `getOrigins`, `lastCued`, `resolve`, `currentUrl`
  — and imports no `chrome.*` API. That is what makes the feature's actual
  behavior a Vitest decision table in a node environment: granted × enabled ×
  active × recognised × each resolve outcome × dedupe × dismissal, run without
  a browser. `service-worker/ambient-watch.ts` supplies the real deps and does exactly the
  two things a pure function cannot: hold a real per-tab debounce timer and
  call `chrome.scripting.executeScript`. This is the same split the rest of
  `src/background/` follows (see "Why the pure core is testable" below) —
  applied here to a decision with more branches than most.

- **The two permission locks.** The first is the browser's own, not ours:
  `chrome.tabs.onUpdated`'s `changeInfo.url` is populated only for tabs the
  extension holds host permission on (`addNavigationListener`'s doc comment
  states this explicitly), so a page on a host the user never granted is
  invisible to the listener by construction — no code of ours runs at all.
  The second is `isAmbientUrl` inside `decideAmbient`, checking the user's
  **"Surface automatically"** toggle. The two are deliberately independent:
  the grant is what makes gesture-free recognition possible; the toggle is
  the separate decision to be interrupted about it. Someone may want the
  first on `github.com` and the second only on their team's Jira. Because the
  first lock is enforced by the platform and the second is enforced by this
  code, only the second is a property this repo can assert in a test — which
  is exactly what keeps the first from silently becoming a coincidence rather
  than a guarantee.

- **Why the dedupe map is in memory, keyed by item rather than URL.**
  `lastCuedByTab` (`service-worker/ambient-watch.ts`, a module-scope `Map<tabId,
  Recognition>`) is cleared on `chrome.tabs.onRemoved` and never written to
  `chrome.storage.local`. Not persisting it is deliberate: a service-worker
  eviction re-cues the same item once, and that is a better failure than a
  suppression that outlives the reason for it. Dismissal rides on the same map
  and the same reasoning: it quiets that item in that tab until the tab moves
  to a different item, and nothing more. Permanent per-item suppression was
  rejected — it would need a capped, evictable store and give no way back
  short of a reset. The map is keyed by `sameItem`
  (`product` + `kind` + `ref`, from `shared/recognise/index.ts`) rather than by
  URL because `resolveUrl` deliberately keeps sub-tab path segments and the
  query string (see "the recognition pipeline" above) — a pull request's *Files
  changed* tab is a different URL and the same item. Keying the dedupe map by
  URL would re-cue on every sub-tab switch, which is precisely the nagging the
  per-item key exists to prevent. The entry is written only **after** `showCue`
  actually mounts the cue, never when an attempt merely starts — so a run
  abandoned because the tab closed or navigated mid-resolve leaves no trace,
  and the very next landing on that item still gets a cue.

- **The generation counter, not cancellation.** A per-tab
  `ambientGeneration` counter increments on every navigation; after the
  `resolve` await returns, `runAmbient` checks its own generation is still
  current and drops the result if a newer navigation has since started. This
  is deliberately not an `AbortController`, because caller-side cancellation
  would mean threading a signal through `resolveItem`/`handleResolve`, a seam the panel
  shares, to save a request whose work the gateway may have already begun.
  What actually matters is correctness, and the generation check plus the
  post-resolve re-check of the tab's URL buys that without the plumbing.

- **Why every non-`found` outcome is silence.** `not_indexed`,
  `unresolvable_url`, `ambiguous`, every `ResolveError`, a throw from the
  resolve route, an unpaired gateway, a restricted page that rejects
  injection — all of them collapse to no cue and no trace. The panel is
  where errors get *spoken*, because the user asked it something directly;
  the ambient path never earned the right to interrupt a page someone is
  reading with a problem report. The deliberate cost: a user who grants,
  toggles on, and is not paired sees nothing and is not told why. That state
  is answered where it lives — the Options row shows the toggle as on, next
  to the existing connection status that already reports the pairing.

- **The cue retracts itself.** Once mounted, `cue-in-page.ts` runs the same
  500ms URL watch the panel already uses (`NAV_CHECK_MS`, mirroring
  `panel-in-page/navigation-watch.ts`) and tears itself down on a URL change — the identical
  defect the panel-page-context slice (2026-08-11) fixed for the panel,
  paid for once here rather than re-learned. It also tears down if the panel
  appears by any other route (the hotkey, the popup button, the context
  menu all inject it directly): a mounted `#nimbus-related-host` means the
  cue has nothing left to add, and two surfaces answering the same question
  is worse than one.

- **Clicking through carries no page URL.** The `cue-open` message
  (`shared/messages.ts`) is a bare signal — the tab id comes from the
  message's own `sender`, never from the payload, because the cue runs in an
  untrusted page and a payload-supplied tab id would be forgeable. The
  worker calls the same `injectPanel` every other entry point uses; the cue
  tears itself down first so the cue and the panel are never on screen
  together.

The Options prerequisite this slice discovered — that `github.com`,
`gitlab.com`, `bitbucket.org` and Jira Cloud had no row at all, and so no way
to be granted page access, because the Grant button lives on a row — is C1.4's
gap, not this feature's. C1.4 closed it with built-in rows in the
**Your sites** list, which carry grant and revoke but no Remove.

## A second way into the panel (Phase C1.5)

C1.3 shipped the panel behind `Alt+Shift+R`, and — as a 2026-08-11 correction
to the old roadmap recorded (git history) — the popup's **Show related** button, which
means the panel was never actually reachable by hotkey alone. What was still
true is that `suggested_key` in the manifest is exactly that, a *suggestion*:
when another extension already holds `Alt+Shift+R`, the browser leaves the
command unbound, reports nothing to the page, and the keystroke goes wherever
the other extension sends it — which is precisely what happened in Chrome
during the Phase C1 manual pass. This slice adds a context-menu entry the
browser cannot silently withhold, and a way for the user to see, rather than
guess, what their browser actually bound.

### `openPanel` — the one path every in-worker trigger converges on

`openPanel(tabId?)` (`service-worker/user-actions.ts`) is the single function the hotkey's
`addCommandListener`, the context menu's `show-related` branch, and the
ambient cue's `cue-open` route all call to inject the panel. (The popup calls
`injectPanel` directly — it is its own bundle and cannot reach a function
defined inside the service worker, so its convergence is on *behavior*, not on
a shared call site.) Routing every in-worker trigger through one function is
not tidying for its own sake: the panel must not behave differently depending
on how it was summoned, and three call sites each carrying their own
"resolve the tab, then inject" logic is exactly how that kind of drift starts
— a fix landing on one path and quietly not reaching the other two.

### `menuAction` returns `null`, not a default

`menuAction` (`src/background/menus.ts`) maps a context-menu id to an action,
and an id it does not recognise returns `null` rather than falling back to
"clip the page." That reads as defensive boilerplate until you look at what it
replaced: the previous handler routed every non-selection menu id as a clip —
`menuItemId === "clip-selection" ? "selection" : "article"` — because there
had only ever been two ids and one of them was the selection case. The moment
a third entry (`show-related`) existed, that logic would have silently
clipped the page on a right-click meant to open the panel. Returning `null`
for an unrecognised id is what makes that latent bug impossible rather than
merely unlikely: an id this module does not know about now does nothing,
which is the only safe default for an action with side effects.

### The shortcut readout exists because the browser will not tell you otherwise

Options stage 2 now lists every command (four, with the palette) with the shortcut the browser
actually bound, via `getAllCommands()` (`src/browser/commands.ts`) — never the
manifest's `suggested_key`. This is the only surface that can say so: an
unbound command reports nothing anywhere else — no error, no empty state,
nothing hinting a shortcut was ever supposed to exist. `Alt+Shift+R` silently
failing to bind in Chrome is the defect the whole slice traces back to.
The other extension was never needed, it turned out: a manual pass on
2026-12-02 found Chromium 159, on a clean profile with nothing else installed,
refusing `Alt+Shift+` A B C N P R T W X Z as a `suggested_key` — so a fresh
install bound neither the panel's `Alt+Shift+R` nor clip-page's `Alt+Shift+C`.
They moved to `Alt+Shift+O` and `Alt+Shift+D`, and `manifest.test.ts` refuses any
suggested key on that list. A user who rebinds by hand is unaffected; this list
is what the browser will not *suggest*.
`shortcutRows` (`src/options/shortcuts-view.ts`) renders an unbound shortcut
as the words **"Not set"**, never a blank cell — a blank cell reads as a
rendering bug, and "Not set" reads as the true state of the world.

### A copyable path, not a link — per target

`shortcutsHint` (`src/options/shortcuts-view.ts`) tells the user where to fix
a binding as prose plus a pasteable path, not an `<a href>` — forced, not
stylistic. Chrome refuses to let an extension page navigate to
`chrome://extensions/shortcuts`; a link there would silently do nothing, which
is a second invisible failure stacked on the one this slice exists to fix.
Firefox's equivalent lives at `about:addons` → the gear menu, a different path
entirely — which is why the hint branches on `isFirefoxRuntime()`
(`src/browser/runtime.ts`, derived from the extension's own URL scheme, never
the spoofable user agent) rather than being one string for both targets.

### Why `registerMenus` isolates each entry in its own try/catch

`registerMenus` (`src/background/menus.ts`) wraps each `create` call in the
`MENU_ITEMS` table individually rather than letting one throw abort the rest
of the loop. `show-related` is deliberately **last** in that table, so without
this, a throw while creating either clip entry would take out precisely the
entry this slice exists to add — and the caller already swallows the whole
registration (`registerContextMenus().catch(() => undefined)`), so that loss
would be silent. Isolating each entry does not make a failure louder; it stops
one bad entry from deleting the rest.

## The agent lanes (Phase C2.1 / C2.3)

On a resolved page (the `resolved` header state) the panel offers three
collapsed lanes below Related — *what breaks if it lands* (`agents.impact`),
*who should review it* (`agents.expert`) and *why does this change exist*
(`agents.why`) — each answered by an agent that already exists behind the
gateway. C2.3 added a second class of lane, gated on a different page kind and
skipping resolve entirely — see "Item lanes vs. service lanes" below. Two
routes, shared by both classes:

```
POST /v1/agents/{agent}        202 { runId }            · 404 unknown agent · 429 busy (Retry-After)
GET  /v1/agents/runs/{id}      200 { status, brief?, failureReason? } · 404 · 410
```

Expanding a lane is the only trigger — nothing runs on panel open, and within
one panel session a second expand of an already-`running`/`done`/`failed` lane
never re-invokes (only its Re-run button does): `onLaneToggle` sends `agent-run`
only while the lane's in-memory state is still `collapsed`. Across a panel
*reopen* that in-memory state is gone and every lane starts `collapsed` again,
so the first expand does send `agent-run` — and the handler's own cache decides:
`running`/`done` short-circuit, `failed` re-invokes (see the store bullet
below).

A `chosen` header — a candidate the user picked out of an ambiguous answer —
gets its lanes too, since **C2.5**. Before that it got none: `agent-run`
carried only `{lane, pageUrl}`, so the handler re-resolved the page, got the
same ambiguous answer back, and `resolveForAgent` refused it as
`not_resolved` — a lane there would have contradicted its own header with a
refusal it could never retry past. `agent-run` now carries the picked id; see
"Lanes that take an input" below for how it is checked before it is trusted.

`impact` receives `recognition.resolveUrl` as
`fileOrPrUrl`; `expert` receives it as `itemUrl` (below the version floor, the item's `title` as `topicOrFile`);
`why` receives the same `recognition.resolveUrl` as `prUrl` — all three request
bodies pass through to the gateway's validator verbatim, so the client sends
exactly the shape each agent's own scope expects, no more.

- **404 and 410 on the poll route collapse into one `stale` state.** Upstream
  distinguishes "unknown, possibly lost to a gateway restart" from "known, but
  past its TTL" — but the client's answer to both is identical: re-issue, never
  keep waiting. Modelling two client-facing reasons for one recovery action
  would be a distinction with no behavioral difference, so `AGENT_ERRORS`
  (`src/shared/types.ts`) has exactly one `stale` member and `getAgentRun`
  (`gateway-client.ts`) folds both statuses into it before the client ever sees
  a difference. `renderLaneBody` gives `stale` a working Re-run button — as it
  does four other reasons: `not_paired`, `unreachable`, `server_error` and
  `agent_failed`, five of the eleven `AGENT_ERRORS` in all. The rule is whether a
  retry *from this panel* can succeed, not whether the fix is local:
  `unreachable`/`server_error`/`stale` are transport blips, `agent_failed`
  reached the agent and may answer differently next time, and `not_paired` is
  fixed in Options but retried here — its copy names pairing first, so the
  button is never the whole instruction. The remaining six (`unauthorized`,
  `insufficient_scope`, `unsupported`, `not_resolved`, `no_term`, `no_resource`)
  get guidance
  and no button: each needs re-authentication, a scope grant, a different
  gateway, a different page or a selection before any retry could do
  anything but fail identically.
- **`chrome.alarms` is the EVICTION NET, not the poll cadence.** The real
  cadence is an in-worker `setTimeout` loop (`tickAgentPoll`/`scheduleAgentPoll`
  in `service-worker/agent-polls.ts`) that backs off from 500ms toward a 2s ceiling while
  the worker is alive — agent runs finish in seconds, and `chrome.alarms` has a
  hard one-minute floor, so alarm-driven polling would turn a two-second answer
  into a minute-long wait. The alarm (`AGENT_POLL_ALARM`) exists only so a run
  whose worker was evicted mid-poll is still picked up: on wake, its handler
  (`resumeAgentPolls`) reads the store's still-running runs and resumes a
  `setTimeout` loop for each, then clears the alarm once nothing is left
  running. `activeAgentPolls` (an in-memory `Set<runId>`) keeps a periodic
  alarm tick — which Chrome fires whether or not an eviction actually
  happened — from spawning a second, uncoordinated backoff loop for a run
  already being polled locally.
- **Runs outlive the panel; the store is what makes that true.** `putRun`
  persists every state transition to `chrome.storage.local`
  (`agent-run-store.ts`), keyed by resolved item id + lane, with a TTL mirroring
  the gateway's own and a bounded, oldest-first eviction cap. Closing and
  reopening the panel — or the worker itself being evicted and restarted mid-run
  — replays from that store through `handleAgentRun`, NOT `handleAgentState`: a
  reopened panel holds no lane state, so every lane starts `collapsed` and the
  first expand sends `agent-run` exactly as a first-ever expand does.
  (`handleAgentState` is only an OPEN panel's ~1s repaint poll — it never
  invokes.) `handleAgentRun` then reads the store and short-circuits on a cached
  `running` or `done`, which is what makes re-expanding a finished lane replay
  the brief instead of spending a second model call. A cached `failed` is
  deliberately NOT short-circuited: a failure is not an answer, `agent-run` only
  ever arrives from an explicit user action, and re-invoking self-heals the
  moment the cause is fixed (a scope granted, a gateway brought back up). Note
  the panel paints one optimistic "Working…" frame on any expand that sends
  `agent-run` — including a cached hit, since the paint precedes the round trip.
  **Persisting `findings` (Phase C8) widens what sits in `chrome.storage.local`
  in kind, not just size** — item ids, person ids, evidence rows, not only a
  paragraph — and that is stated here rather than inherited silently, because
  upstream deliberately does not persist agent briefs to disk at all, calling
  it a privacy expansion; this client already made the opposite call for
  `brief` text, bounded by the same TTL, and extends it to `findings`. Size is
  bounded separately: `putRun` (`agent-run-store.ts`) measures one run's
  `findings` in UTF-8 bytes (`MAX_FINDINGS_BYTES`, 16 KiB) before persisting,
  and over that bound it **drops findings and keeps the run** — storing
  `{ kind: "done", brief, gaps, synthesis }` instead of refusing the write.
  That is the opposite of the passage store's refuse-rather-than-evict rule,
  deliberately: a passage was put there by hand and exists in exactly one
  place, while findings are a cache of something the gateway will re-derive,
  so losing the write would lose the `brief` too.
- **The brief renders as `textContent`, never parsed, never `innerHTML`.** On a
  gateway with an LLM configured, the brief is model output rendered inside a
  Shadow DOM that overlays the user's authenticated session on the page it was
  opened on (e.g. `github.com`). Interpreting any of it as markup — even a
  "safe subset" markdown pass — would be a direct prompt-injection-to-XSS path:
  a brief containing `<img src=x onerror=...>` must create zero elements, only
  a text node. The same rule applies to `failed`'s `failureReason`/`detail` —
  it is free text from the gateway, not from the model, but it is still
  attacker-adjacent (an agent's own explanation of why it failed) and gets the
  identical `textContent` treatment in `renderLaneBody`. This is the line most
  likely to be "optimised" away by someone adding rich formatting later — the
  cost (no headings, no bold, no clickable links) is accepted deliberately, and
  a real safe renderer is its own separate, explicit decision, not a drive-by
  addition here.
  **`brief` is one of two forms of the answer on the same response, and it is
  the lossy one** (Phase C8): the gateway also sends `findings`, the typed
  object `brief` was flattened from, and a run's `synthesis` alongside both —
  both forms ride the same response, always, whether or not this client has a
  renderer for the lane that answered. `findings` narrows into `LaneState.done`
  as a typed `LaneFindings` — one arm per agent — and is rendered by a per-lane
  module under `src/panel/findings/`, never by `panel-view.ts` parsing `brief`
  itself. **All eleven lanes render it as of N8.5**: `why` (C8.1), `glossary`
  and `decisions` (C8.2), `expert`, `impact`, `ownership` and `catchup`
  (C8.3), `oncall` (C11.2), `huddle` (Phase 1.3), `janitor` (Phase 1.4), then `excellence` (N8.5) — see "The typed lane answer: projection, guard, renderer" below for
  how an arm is structured, and "What can be linked, and what cannot" for which
  of the eleven carry a URL, a resolvable id, or neither. The `textContent` rule
  above is unchanged; it now applies **per field** rather than to one blob — a
  `findings` string (`why`'s `title` and `detail`, `glossary`'s `definition`,
  `decisions`' `statement` and `rationale`, and every string field the other
  arms add) is exactly as attacker-adjacent as the paragraph it used to be
  flattened into, and a URL inside `findings` goes through `safeHttpUrl` before
  it is ever allowed to become an `href`, rendering as plain text on rejection
  rather than being dropped. A lane whose `findings` payload fails its guard —
  or, before C8.3, one whose arm this build did not have yet — renders exactly
  the `brief` paragraph described above: the fallback is also the mechanism
  that let `LaneFindings` ship one arm at a time across C8.1–C8.3 without ever
  widening what a malformed payload could break.
- **No `busy` `AgentError` member.** A 429 from the invoke route never
  reaches the panel as a failure. `invokeAgent` (`gateway-client/agent-runs.ts`) reports
  it as `{ ok: false, reason: "busy", retryAfterMs }`; `handlers/agent-lanes.ts`'s
  `invokeWithRetry` is what absorbs it — backing off for the gateway's own
  `Retry-After` (sized at ~1s, because a slot frees when some other run
  finishes) and retrying exactly once. A second `busy` within that window
  means genuine contention a longer wait would not fix, and reports
  `server_error` rather than backing off again — `busy` itself never escapes
  as a stored lane state.
- **Abort is deferred, not shipped.** C2.2 named it in the roadmap, but
  `agents.*` has no upstream cancellation — no `AbortController`, no job
  registry a cancel could target. A UI-only "abort" that just stopped polling
  would claim to cancel a run that is, in fact, still going. A real cancel is
  listed in [`ROADMAP.md`](../ROADMAP.md#upstream-asks)'s upstream asks.

### Which lanes appear where

`LANE_RULES` (`src/shared/types/agent-lanes.ts`) says what each lane needs before it can be
asked anything. It is a discriminated union, not a table of independent fields,
because the arms are exclusive and each carries something the others must not
have:

- `{input: "page", surfaces}` — the lane's whole input comes from the page. Since
  Phase C6, `surfaces` is not a plain list: it is a `LaneSurfaceMap`, one entry
  per `SurfaceKind` the lane belongs on, and the value is the **scope** that
  surface supplies — `"service"`, `"item"` or `"file"`. `impact` maps `pr` to
  `"item"`; `why` and `expert` map `pr`, `issue` and `incident` all to `"item"`;
  `catchup` and `decisions` map `home` to `"service"`; `ownership` maps `home` to
  `"service"` and `issue`/`incident` to `"item"`. See the next section for what
  `"home"` is, and "Item lanes vs. service lanes" below for the item surfaces.
- `{input: "term"}` — the lane's input is a selection the user made, so a surface
  list would be meaningless. `glossary` is the only member.
- `{input: "summoned"}` — the lane takes no input at all and appears only when the
  user asks for it by name. `huddle` and `excellence` are the members; see
  "Summoned lanes" below.
- `{input: "resource"}` — the lane's input is a resource id the user selected and
  explicitly asked about. `janitor` is the only member; see "Resource lanes" below.

Summoned and resource lanes **fail closed** on a roster that could not be read
(`failsClosed`, `src/shared/types/agent-lanes.ts`): page and term lanes rendered before the
roster existed, so not knowing leaves them as they were; these never did.
`huddle` and `janitor` also send something to teammates' gateways; `excellence`
is a local read.

`impact` and `expert` were previously gated on "the page resolved to an item"
alone, so a resolved Jira issue or Jenkins build offered *What breaks if it
lands* and handed that page's URL to `agents.impact` as its `fileOrPrUrl` — a
question that does not apply, from an input the agent was not built for.

The table is keyed by `AgentLane`, so adding a lane without declaring its rule is
a type error, and `LaneSurfaceMap`'s value type is a bare (non-optional) `LaneScope`
under `exactOptionalPropertyTypes`, so a lane that claims a surface without
declaring what supplies its input there is a compile error too — not an absent
entry that silently reads as "not applicable". Surface gating is on the
recogniser's `kind` — a closed union this repo owns — and not on
`ResolvedItem.type`, which is a free-form string from the wire. `scopeForLane`
(`src/shared/types.ts`) is the single reader both the panel's render gate and
`agentParams` (`handlers/agent-params.ts`) use, so "is this lane offered here" and "what does
it send here" can never answer from two different tables — before this table
generalised, that was exactly the hole a fourth item-scope lane could have fallen
into: `agentParams` mapped one lane to one param shape, so a lane offered on two
surfaces with two different inputs (`ownership` on `home` and on `issue`) would
have compiled, rendered and invoked while silently sent the wrong surface's
params.

### Lanes that take an input (C2.5 · glossary · 4.2)

Three optional fields on `agent-run`/`agent-state` carry everything a lane needs
beyond the page (`itemId`, `term`, `resourceRef`), all narrowed in `messages.ts`
because they arrive from a content script. The run and the poll must send identically: they key one cache
entry, so a poll that dropped a field would look up a different subject and
report `collapsed` forever. `src/panel/lane-input.ts` is the single source both
read from, which is what makes that impossible rather than merely unlikely.

**`itemId` — the candidate the user picked.** On an ambiguous page the panel
offers a chooser; before this the answer was thrown away one control later,
because `handleAgentRun` re-resolved for itself, got `ambiguous` again, and
refused with `not_resolved` under a header naming the item just picked.
`resolveForAgent` now honours a supplied id **only after confirming it appears in
the candidate set that resolve produced** — an id the gateway never offered is
refused. The carried item is typed `ResolveCandidate`, not `ResolvedItem`, so
nothing downstream can read a `modifiedAt` that a picked candidate does not have.

**Known limitation: the URL-parametrised lanes still ask about the page.** The
picked id is honoured by the client and is `expert`'s title source on a PR only below the
version floor (at or above it, `expert` sends the page URL too), but
every lane whose request carries a URL sends the **page's** `resolveUrl`: `impact`
and `why` on a PR (`{ prUrl }` / `fileOrPrUrl`), and `why`, `expert` and
`ownership` on an `issue` or an `incident` (`{ itemUrl }`). The gateway
re-resolves that URL, finds it ambiguous again, and answers with a miss or a gap
under a header naming the item the user just picked. Sending
`ResolveCandidate.url` would help only where candidates have distinct URLs —
exactly not the ambiguous case — so the real fix is an upstream **`itemId` arm**
on those agents. It is listed in the roadmap's upstream asks.

**`term` — a selection.** `glossary` skips the recogniser gate and the resolve
call entirely: `POST /v1/agents/glossary` takes `{ term }` and no URL, and the
gate exists to decide which page URLs may reach the gateway. So the lane answers
on any page the panel opens on, including one the recogniser rejects — often
exactly where an unfamiliar term is. Like a service lane, it needs only the
`agents` scope. The term is normalised once, in `shared/term.ts` (whitespace
collapsed, control characters turned into spaces so two lines do not weld into
one word), and anything over 128 characters is **refused, never truncated** —
answering about the first 128 characters of a 3,000-character selection would
look exactly like the feature working. The panel renders that refusal itself,
without a round trip, because it is the side that still has the user in front of
it; the message guard refuses the same input independently.

`RunSubject` (`agent-run-store.ts`) grew an arm for terms, with a
**sub-budget of 6 inside the unchanged 16** — shared, since Phase 1.4, by resource
refs, which are as unbounded as terms: items and services are bounded by
what the user visits, a term is bounded only by what can be selected, so the
unbounded subject must not evict the bounded ones. A PR brief is expensive to
regenerate; a term lookup is cheap and usually asked once.

**Delivery.** Three selection-context menu entries — *Define in Nimbus*, *What's
related to this?* and *Is this resource still used?* — carry `info.selectionText`, which is authoritative in a way
the page is not: the browser captures it when the menu opens, so it survives a
page script that clears the selection, and it includes text selected inside an
`<input>` or `<textarea>`, which `window.getSelection()` reports as empty. The
worker cannot deliver by re-injecting `panel.js` — that entry self-toggles and
would close the panel it is trying to reach — so `deliverIntent`
(`browser/scripting.ts`) calls a hook on the mounted panel's host element and
injects only on a miss. The element id and hook name live in
`src/shared/panel-host.ts` so the two sides cannot drift; a mismatch there fails
silently, which is the worst way for this to fail. A panel also snapshots any
live selection when it mounts, so the lane appears — collapsed — without a menu
entry at all; that is the convenience path, and the menu is the contract.

#### Resource lanes (Phase 1.4 · is this resource still used?)

`janitor` answers "is anyone still using this?" about a selected resource id:
`POST /v1/agents/janitor` with `{ resourceRef }` and nothing else. The gateway does
not look at the cloud: it sends the id to **every paired teammate's gateway**, each
of which checks its own index (by substring over titles and previews) and answers
only "seen, N days ago" or "not seen". So the answer is about mentions by paired
teammates — not the asker's own index, not the cloud — and the copy says so: never
"idle" as a verdict, never a cleanup control. `idleDays`, `cleanupAction` and
`allowGaps` are never sent; the gateway's strict defaults stand.

- **Asked only by an explicit gesture.** The right-click entry *Is this resource still
  used?* (on every selection; Chrome cannot hide an entry by content) or the palette
  row of the same title (last among the lane rows, hinted "Asks your paired
  teammates"). Both send a `selection` intent with `intent: "still-used"`; a bare
  `{kind:"lane", lane:"janitor"}` is refused by `isPanelIntent`, as for a term lane.
- **Validated where the user is** (`shared/resource-ref.ts`): trimmed, 4–512
  characters, `[A-Za-z0-9_:./-]` only — the gateway's probe rule, plus our upper
  bound (the ref keys a cached run). Refused, never truncated; the lane renders why.
- **The panel's resource is its own state** (`ResourceState`), never the term: a
  still-used selection REPLACES a fresh mount's term snapshot, so no Definition lane
  appears beside it.
- **It waits for the header.** Unlike `define`, the intent parks until the roster is
  known; if `janitor` is then not visible (not offered, unreadable, unpaired), the
  panel says so in one line (`PanelState.notice`) and sends nothing. Focus moves onto
  that line: a `role="status"` inserted already holding its text is not reliably
  announced.
- **A new ref supersedes the old one.** Runs and polls carry `resourceSeq`; an answer
  for a question that moved on is dropped, the old poll timer and in-flight mark are
  cleared, and a poll is never sent without a ref.
- **One run per ref**, `RunSubject {kind:"resource", ref}`, shared across pages and
  counted against the term sub-budget.
- **The answer** (`JanitorFindings`) drops each touch's peer id, the echoed ref and
  `cleanupAction`, and keeps `query.idleDays` so the copy names the window the gateway
  used. A touch outranks the brief's `idle` flag; a brief that asked nobody and
  carries no gap says "No teammate could be asked."
- **Its prose is never shown.** The gateway writes the janitor's brief for its CLI
  ("Consider cleanup." and the owner's cleanup command). The lane is the one
  exception to the prose fallback: without a typed answer it says where to read
  one (`nimbus janitor`), and its gaps still render.
- Upstream asks (ROADMAP): check the owner's own index too; count a peer that
  answered with an error object as not clear.

#### Summoned lanes (Phase 1.3 · team catch-up)

`huddle` answers "what has my team been doing?": `POST /v1/agents/huddle` with
`{}`, and the gateway fans out to the owner's paired teammates
(`nimbus team pair`) and returns each one's recent pull requests, tickets and
incidents. Nothing from the page is sent, so the lane belongs on no surface: it
appears when the user picks *What has my team been doing?* in the command palette,
which sends the ordinary `{kind:"lane", lane:"huddle"}` intent. The message guard
(`isPanelIntent`) accepts a page or a summoned lane there; the term and resource
lanes still only cross as a selection. Browser-triggered fan-out was confirmed with the
gateway owner as intended for this agent.

- **It fails closed on an unknown roster.** `offered === null` means "filter
  nothing" to a page or term lane — that is what they rendered before the roster
  existed. A summoned lane never rendered before, so not knowing is no reason to
  offer it: `lanesFor` shows it only when the roster names it, and `offeredLanes`
  withholds it from the list an unreadable roster yields on an item surface.
- **The roster is read on an unrecognised page.** That is where a summoned lane
  is most likely to be asked for, and `offeredLanes` needs a `SurfaceKind` such a
  page does not have, so `handleResolve` returns `offeredOnAnyPage(roster)`
  there — one `GET /v1/agents`, only when paired (it carries the token), and
  still no resolve call. The ambient cue never triggers it: `decideAmbient` stops
  at an unrecognised page before resolving, so only the user opening the panel or
  palette costs the read.
- **One run, shared across pages.** The run is cached under
  `RunSubject {kind:"summoned"}` — no fields, the lane in the key is the whole
  subject — so the fan-out runs once per run TTL, not once per tab. The panel's
  summoned set is per view: `reread()` (a single-page-app navigation) and close
  both clear it, like the term; the answer outlives both in the cache.
- **The answer** follows the C8 pattern. `HuddleFindings` drops each
  contribution's `peerId` in the guard — an opaque federation id is not a name —
  so a contribution shows `who`, or "A paired teammate". Gap text is the
  gateway's own and rendered as sent: a gap about an unreachable teammate with no
  display name names them by peer id, with the error the gateway saw (an upstream
  ask). Items carry no URL and none is built from a title, so there are no links.
  Gaps render from the lane body like every lane's, identical ones once (the
  gateway repeats a gap per namespace it queried). An empty list with no gap
  renders "No activity from your team in the last <window>", the window being the
  gateway's own `query.sinceMs`; with a gap it renders nothing of its own, since
  "no activity" would be a claim about teammates nobody could ask.
- **Bounded.** The gateway sends up to 50 items per teammate per namespace —
  repeated once per namespace — with 280-character snippets. The guard drops the
  repeats, keeps each group's five newest (saying "and N more") and shortens
  snippets to 140 characters; a summoned run's findings budget is 64 KB, not 16,
  which is safe because at most two summoned runs exist (`huddle`, `excellence`),
  so the store's worst case grows by 96 KB (2 x 48 KB) over its 256 KB base. A team past that falls back
  to the prose brief, like any lane over budget.
- **Before it can answer.** Sent `{}`, the gateway asks the namespaces it has
  already learned, and it learns one only from a federation query run with a
  namespace at the terminal. Until then a paired owner sees "no known namespaces
  — pass --namespace <name>": the gateway's words, aimed at the terminal. An
  upstream ask: discover namespaces from grants over HTTP.
- **On a recognised page whose resolve failed** (no `resolve` scope, a timeout)
  the roster is not carried on the failure arm, so the team row is absent there —
  fail-closed, and the user still has it on any other page.
- **Exposure.** Like every lane, the answer renders in the panel's shadow root on
  the page the user summoned it from. Here that is teammates' ticket and incident
  titles, not the reader's own index.
- **A dashboard whose connector is down** still shows a summoned lane: the
  connector-health gate blanks the lanes whose answers come from that connector,
  and a teammate's activity does not.

##### `excellence` (N8.5 · how are my services doing?)

`excellence` is the second summoned lane. The palette's *How are my services
doing?* posts `{}` to `POST /v1/agents/excellence` and renders the gateway's
whole-scope brief: Services, Recent change, DORA, Flags and Incidents. Unlike
`huddle` and `janitor` it sends nothing to anyone: it is a local read of the
owner's own gateway (no federation, no egress). The gateway first released it
in v11.25.0 (Nimbus#2274); there is no version floor, roster presence in
`GET /v1/agents` is the capability signal, and it fails closed on an unreadable
roster like every summoned lane. The palette lists summoned rows in
`AGENT_LANES` order: `excellence` sits right after `huddle`, `janitor` moved
last, and `huddle` stays the default row.

- **What it sends.** `{}` and nothing else: never `service`, `team` or
  `windowDays`. A per-service variant was considered and declined by the owner,
  so there is no scoping, and no page text, URL or selection reaches the agent.
- **Bounds.** The guard (`src/shared/excellence.ts`, the fourth hand-mirrored
  gateway type after `OncallBrief`, `PrereviewBrief` and `IncidentView`) caps services at 50,
  owners per service at 10, change rows at 50 (the `top` rows first, then the
  disclosure rows, then the rest, so a ranked service declared late still
  renders), `top` at 3, DORA services at 10, metrics at 8, incidents at 50
  (non-clean rows first), stale keys at 10, the four flag lists at 20 each and a
  row's gaps/sources/unsynced at 10. Identifier strings (service ids, metric
  names and units, gap codes, owner sources, provider names) are kept exactly
  and any over 256 characters rejects the answer; free text (a lane's `reason`,
  empty-binding lines, owner values, stale keys) is cut at 280 characters plus
  an ellipsis. Drops from services, change rows, incidents, stale keys and the
  four flag lists are counted in `omitted`, and their section ends with "N more
  not shown — run `nimbus excellence` for the full brief." Three cuts are not
  counted: `top` and DORA services/metrics, whose caps the gateway never reaches
  (it ranks at most three services, four metrics each), and a row's own
  gaps/sources/unsynced/owners list, which is marked `cut: true` and ends in "…"
  instead; a
  re-run over its own output is a no-op, so a stored answer re-read by
  `sanitiseState` is byte-identical.
- **Size.** Measured, not estimated: a typical large scope (30 services, two
  owners each, 30 change and incident rows) projects to about 12 KB, well inside
  the 64 KB summoned findings budget. A fully max-bounded answer (every list at
  its cap, every free text at 280) is about 680 KB, so an extreme catalog falls
  back to the prose brief, as any over-budget lane does.
- **Exposure.** The answer (service ids, owner names, stale flag keys) renders in
  the panel's shadow root on whatever page the user summoned it from. Nothing is
  sent to that page or off the machine.
- **Shared failure.** Each section is a gateway `Lane`, ok or a reason. When the
  same reason fails every section (nothing declared), the view
  prints it once rather than four times, and catalog-only services are still
  listed. An incident source that is unsynced, capped or of unknown status never
  reads as "0 open".

#### Capture as the last resort (Phase C3.2)

Capture is the fallback for a page nothing else can help with, not a second way
to get a page nothing else *tried*. Which header states offer it follows
directly: `unrecognised`, a `not-indexed` miss that is `fetchable: false`, and
every terminal `fetch-blocked` arm (`unfetchable`, `not-configured`,
`needs-fetch-scope`) all offer capture, because in each of them the gateway has
nothing left to try. A `not-indexed` miss that **is** fetchable does not — C3.1's
fetch button is the better answer and it is right there, and a scrape would be a
lower-fidelity copy of data the connector already models properly. A *transient*
fetch failure (`rate_limited`) is deliberately not an offer either: a retry beats
a scrape, so the panel renders "Try again," not a capture button, while the
gateway is only busy rather than permanently unable.

**Capture refuses on a pinned-URL mismatch, because the DOM cannot be pinned.**
The panel pins the URL it opened on, but on an SPA the live page can navigate
while a capture is in flight — and capturing that live DOM under the pinned
URL would file the new page's content against the old page's address, a
corrupt index entry that is worse than either capturing the wrong page or
refusing outright. So the check is an equality test against the pinned URL,
run twice: once before injecting `capture.js` (closing the window before
injection starts), and once against `CaptureResult.url` — `location.href` read
*inside* the page at capture time — on the result that comes back (closing the
window opened by the injection round-trip itself, which an SPA can navigate
inside of). Either mismatch yields `url-changed`, never a captured item filed
under the wrong address.

**The scheme guard lives in the worker, not the panel, because the caller is a
content script.** The panel's offer only ever renders on an injectable page, so
a well-behaved panel could never send a `capture` message for `chrome://` or
similar. But the panel is untrusted input the same as every other cross-boundary
sender in this repo — a hostile or compromised page script can send whatever
`capture` message it likes — so `capture-tab.ts` re-checks `isRestrictedUrl`
itself before injecting, rather than trusting that the rendering rule holds.
The guard's correctness does not depend on the offer never being rendered
somewhere it shouldn't be.

**The captured-copy header keys off `service`/`type`, not recency.** A resolved
item with `service: "nimbus"` and `type: "web_clip"` renders as a captured
copy, whichever way the panel arrived at it — capturing it just now, or
opening the panel on it a month later. Flagging the state right after
capturing instead would be wrong: a page captured last week resolves like
anything else on a later visit and would then quietly present as connector
data, the same dishonesty the header exists to prevent, just delayed. Those two
values are `CLIP_SERVICE` and `CLIP_TYPE`, named once in `src/shared/types.ts`
rather than left as a literal buried in a predicate — each with the upstream
`file:line` (`packages/gateway/src/clips/clip-ingest.ts:7-8`) in its comment.
This is a real coupling to a constant this repo does not own, across two
separate repositories with nothing to import from: if the gateway ever renames
either value, the header silently degrades to the ordinary resolved arm rather
than breaking outright — the failure mode worth knowing, not solved locally by
vendoring a shared-constants package the "bundled, no runtime deps" rule
forbids. It is the same class of duplication the proposed Nimbus SDK (see "The
SDK seam" below) exists to absorb.

**The durability that header promises holds only on a recognised page.** A
resolve request is only ever sent for a page the pure recogniser accepts —
`handleResolve` (`src/background/handlers/resolve.ts`) short-circuits to
`not-indexed` on an unrecognised URL, before any resolve call (the one request it
may make there, paired, is the agent roster — which carries no URL), and that gate is
deliberate: it is the C1.4 page-access privacy boundary, and loosening it to
ask the gateway about arbitrary un-configured URLs was considered and
rejected. So a wiki page captured today can never come back as a resolved
`web_clip` item on a later visit — it stays `unrecognised` every time, gateway
untouched. The panel's answer there is not the durable header; it is a
terminal *"Saved a copy of …"* confirmation rendered once, right after a
successful save, which is what makes the unrecognised path honest without
needing the gateway to ever be asked about that URL again.

### Item lanes vs. service lanes (Phase C2.3)

`impact`, `expert` and `why` answer about *this pull request* — a resolved
item, keyed by the gateway's item id. `catchup`, `decisions` and `ownership`
answer about *the whole connector* — everything indexed from one service, e.g.
all of GitHub. That is a coarser scope than any item page can honestly claim,
so it needed a page whose scope actually matches: the product's own dashboard,
recognised as `SurfaceKind: "home"` (GitHub root; GitLab root or `/dashboard`;
Bitbucket `/dashboard/*`; Jira Cloud `/jira/your-work` and Server
`/secure/Dashboard.jspa`; Jenkins instance root, past any configured path
prefix; CircleCI `/pipelines` and `/home`; a Linear workspace's `/inbox` and
`/my-issues`; a Confluence site's `/wiki`, `/wiki/home` and
`/wiki/dashboard.action`, relative to the `/wiki` path prefix on
`*.atlassian.net`; PagerDuty's `/incidents`, and nothing else).

**A service lane makes no resolve call.** `Recognition.product` already IS the
gateway's connector id — the `Product` values are exactly upstream's
per-connector `SERVICE_ID` constants — so `resolveForAgent` (`handlers/lane-subject.ts`)
branches on `recognition.kind === "home"` before ever calling `resolveItem`,
and returns a `service`-scoped result straight from the recogniser. There is no
item to resolve and no `found` outcome to require, which also means a service
lane works on a pairing that never received the `resolve` scope — it needs only
`agents`. Each product's own `ProductRule` (`src/shared/recognise/<product>.ts`)
carries that connector id as its `serviceId` field, and `PRODUCT_SERVICE_ID`
(`src/shared/recognise/registry.ts`) derives the `Product → connector id` map
from those rules with a cast. The cast is safe to write because the coupling
between this client's `Product` union and the gateway's connector ids —
convention between two repositories, not contract — is greppable from both
sides regardless. That buys **discoverability, not enforcement**: the map only checks that
every `Product` has an entry, so an upstream connector rename (e.g.
`"jenkins"` → `"jenkins-ci"`) would keep it typechecking green while every
Jenkins lane quietly answered about a service that no longer exists.

The same `ProductRule` also carries `corpus` (the noun for a dashboard's scope
line — "across all indexed Jenkins builds", read via `productCorpus()`) and
`selfHostable` (whether the product has a self-hosted edition at all — Linear
is the first `false`). Both used to be separate tables a new product could be
added without: `corpus` lived in a standalone `PRODUCT_CORPUS` map in
`panel-view.ts`, and the Options page's self-hosted-instance picker was
hardcoded `<option>` markup. The picker is now `SELF_HOSTABLE_PRODUCTS`
(`PRODUCT_RULES` filtered on `selfHostable`), rendered into the `<select>` on
load. See `src/shared/recognise/registry.ts` for both derivations; this file
does not restate their reasoning.

**One surface kind carries no lane, by construction — and it is not the one it
used to be.** `SurfaceKind` gained `doc` (a Confluence page) and `incident` (a
PagerDuty incident) in the same widening pass that added `issue`, and for a
while `LANE_RULES` named only `pr` and `home`, so all three of `issue`, `doc`
and `incident` rendered exactly what an unrecognised page's header does:
nothing but header, freshness, Related and the `glossary` term lane.

Phase C6 closed that for `issue` and `incident`: both now carry the three item
lanes described below ("Capability discovery and the version floor"). `doc`
still carries none, and that is deliberate, not leftover — a Confluence page
indexes upstream as `type: "page"`, which has no graph entity, and every one of
these lanes answers from graph edges. Offering them on a `doc` page would mean
three lanes that return an empty answer or a gap forever, for a reason no user
could act on; an empty answer reads as "there is nothing", not as "this cannot
be asked". Adding a page-graph populator upstream would light the lanes up with
no client change — the surface list is a one-line table edit — but until that
lands, `doc` gets exactly what it gets today. `SurfaceKind` is itself
now derived from a `SURFACE_KINDS` `as const` array, mirroring `PRODUCT_IDS`,
so a kind added to the array and left out of some `Record<SurfaceKind, …>` is
a compile error rather than a hand-written list that silently under-covers it.

**A `suffix` host may share its host with another product, split by path.**
`HostRule`'s suffix arm can carry a `pathPrefix` — Confluence owns `/wiki` on
the `*.atlassian.net` host Jira takes the rest of — and the split is decided by
`matchOrigin`'s longest-matching-prefix rule, the same rule that already
settles two self-hosted products on one origin; registry key order plays no
part. It can also carry host-level guards, all checked in `suffixEntry`
before any matcher runs. `excludedLabels` names leftmost host labels that are
the vendor's own subdomains, not tenants: `status.pagerduty.com/incidents`
matches PagerDuty's suffix and a recognised dashboard path at once, so
PagerDuty's rule excludes `status` and nineteen other vendor-published names.
`minTenantLabelLength` carries the short ones structurally — PagerDuty
documents a five-character minimum for account subdomains, so its rule declares
`5` and every shorter label (`go`, `app`, `api`, `www`) is refused without
anyone having had to list it. Both are per rule, not shared, because
`www.atlassian.net` is a real Jira Cloud tenant and Atlassian publishes no
length rule — either guard applied there would break a genuine customer's site.
Sentry's `*.sentry.io` rule is the third shape: its `excludedLabels` mirror the
vendor's own published list (`RESERVED_ORGANIZATION_SLUGS` in Sentry's
`src/sentry/constants.py`, plus `status`), and it declares no length floor —
Sentry documents none, and its reserved list itself carries one-letter `a`.
It adds a third guard, `singleLabelTenant`: Sentry's org host is a template
with one `{slug}` placeholder, so a tenant is exactly one label before the
suffix, and a deeper host (`o<n>.ingest.us.sentry.io`, or anything nested under
a vendor host) is refused — otherwise `excludedLabels`, which reads only the
leftmost label, could be walked around. PagerDuty cannot declare it: its EU
tenants are `acmeco.eu.pagerduty.com`.
Nothing downstream backstops them: a vendor host that gets past them is handed
to the matcher as a tenant, so an item-id pattern is not a second line of
defence (a vendor's own ids look like the product's own — PagerDuty's status
page mints `PV31RQ5`), and only the matcher's narrowness stands between that
page and a wrong header.

**The run store keys on scope, not just on an item.** `StoredRun`'s subject is
a `RunSubject` — `{kind:"item", id}` or `{kind:"service", service}`, joined
since by `{kind:"term", term}` (C2.5) and `{kind:"file", repo, refAndPath}`
(C7) — and `agent-run-store.ts`'s `makeKey` encodes the kind alongside the
value, so an item id and a service id can never collide even if they happened
to share a string. One consequence is deliberate: **two self-hosted instances of one
product share a single cached answer.** `jenkins.dev.local` and
`jenkins.prod.local` both recognise as `product: "jenkins"`, so
`catchup { service: "jenkins" }` is one scope and one cache entry — navigating
between them replays the stored answer instead of re-invoking. That mirrors
the gateway's own data model: connector-written item ids carry no host
component, so upstream itself has no per-instance segmentation to preserve
here.

**Cached runs are cleared on unpair, and on a confirmed re-pair.** A stored
brief belongs to the gateway that produced it; either event may point the
extension at a different gateway, so both call the run store's `clearRuns`
(`handlePair` in `handlers/clipping.ts`, `handleUnpair` in `handlers/queue.ts`) rather than let a brief from the
old gateway answer for the new one.

**The panel header for a dashboard is not a miss state.** It names the product
and states the scope ("across all indexed Jenkins builds") — deliberately not
the instance host, which would understate the answer's real, connector-wide
scope — and carries no item link, no freshness line, no fetch button and no
candidate chooser. The related lane is suppressed there too: `/v1/clips/related`
keyed on a dashboard's own title and URL would return noise dressed as recall.
The related *request* still fires in parallel with resolve, before recognition
is known, and its answer is simply discarded — a deliberate trade-off rather
than an oversight, because both fixes
considered cost more than the one wasted loopback call: short-circuiting
`handleRelated` would tax every item-page related request to save a call on the
dashboard path, and checking the URL from the panel would work for the
built-in SaaS hosts and silently not for self-hosted Jenkins/Jira/Bitbucket,
exactly where dashboards matter most.

**The ambient cue (C1.3) stays silent on a dashboard.** Its one contract is
"this page resolves to exactly one indexed item, and here it is"; a dashboard
resolves to none, so it gates closed by the same non-`found`-is-silence rule
every other miss already uses. Dashboards are panel-only — the user summons
the panel, same as C1.3 kept the panel itself user-summoned.

**`ownership` is a known-weak lane.** It derives ownership from git blame over
configured `[[filesystem.roots]]`; with none configured — the normal case for a
browser-first user — the gateway returns a gap-only brief rather than an
answer. The client cannot detect this in advance (there is no read that reports
whether roots are configured), so the lane cannot be hidden when it will not
answer. The gap brief already carries its own remedy (a `nimbus index add`
line), and the client must never pattern-match that free-text brief to add its
own action beside it — briefs are rendered with `textContent` and never parsed,
and a client that greps gateway prose breaks silently the first time upstream
rewords a sentence.

### Item lanes on an issue or an incident (Phase C6)

`why`, `expert` and `ownership` now also belong on `issue` and `incident` —
a Jira issue, a Linear issue, a PagerDuty incident — with the `item` scope,
answering about the one indexed item the page resolves to rather than about a
whole connector. Each sends the gateway's `itemUrl` arm, not the `prUrl` arm
`why` sends on a PR or the title-based `topicOrFile` arm `expert` still sends
there to a gateway below the version floor (see `agentParams` in
`handlers/agent-params.ts`). Because a lane can now answer the same question with different
wording depending on where it is asked, the item surfaces get their own lane
titles — "How did we get here", "Who should I talk to", "Who owns this"
(`ITEM_SURFACE_TITLES` in `lane-input.ts`) — rather than the PR-flavoured
"Why does this change exist" reused on a page that is not a change under
review.

**Capability discovery: the panel asks the gateway, rather than assuming.**
The lane list used to be a hardcoded assertion about a gateway the user might
not be running — an older one answered a lane by failing it, one request and
one visibly broken lane after the panel had already offered it. `resolve` now
also reads `GET /v1/agents` (`agents-capability.ts`'s `fetchAgentRoster`,
already under the `agents` scope every paired token needs for lanes at all)
and returns the published set as `offeredLanes` on the resolve response, and
the panel renders only what that set contains.

**The roster fetch must call the global `fetch` unbound.** The worker hands
`fetchAgentRoster` the global `fetch` itself, and calling it as
`deps.doFetch(...)` runs it with `this === deps`, which a WebExtension context
rejects ("Illegal invocation"). The surrounding `catch` reported that as an
unavailable roster, so for a while every read silently failed and the lanes it
gates were never offered (and `expert` on a pull request never learned the
version it needed to send `itemUrl`). The function destructures `doFetch`
first; any new client taking a fetch dependency should do the same.

**Absent means "filter nothing."** `offeredLanes` is an *optional* field on the
resolve response, deliberately distinct from an empty list: a roster read can
fail for the same reasons the connector-health read can (a 404 from a gateway
older than the route, an unreachable gateway, a timeout, a malformed body), and
the rule in every one of those cases is that the panel renders exactly what it
rendered before this feature existed. An empty `offeredLanes: []` would withhold
every lane on a gateway that simply could not be asked, which is the
connector-health gate's own lesson applied a second time: a gateway that cannot
answer a capability question is not a gateway with no capabilities. `offeredFor`
(`handlers/resolve.ts`) spreads the field in only when `offeredLanes` produced a set,
using `exactOptionalPropertyTypes` to keep an explicit `offeredLanes: undefined`
— a different type from an absent key — off the wire.

**"Exactly what it rendered before" is per surface, and that is why a failed
read is not simply unfiltered.** On `pr`, `home` and every other surface whose
lanes need no floored arm, a failed roster read sends no field and filters
nothing — those pages are byte-identical to what they were. On `issue` and
`incident` it sends a *present* list: this surface's lanes **minus** the three
item-arm ones. Which is the same thing said consistently, because what those
pages rendered before this feature is a header, freshness, Related and
`glossary` — not three item lanes (and, on `incident`, not `oncall` either; see
"The on-call lane" below). Returning "unfiltered" there would have made
the more ignorant state the more permissive one: a roster that answered *without*
a version withholds the three (the floor fails closed), while a roster that did
not answer *at all* would have offered them — to a gateway too old to serve
`GET /v1/agents`, which is precisely the population least likely to serve the
arm. `offeredLanes` (`agents-capability.ts`) makes that decision in one place;
`lanesFor` (`lane-input.ts`) only applies it.

**The version floor gates *arms*, not *names*.** `GET /v1/agents` lists agent
names, and `why`, `expert` and `ownership` have all been published for
releases — so the roster alone cannot say whether *this* gateway accepts an
`itemUrl` for them, only that the agent exists at all. `ITEM_ARM_FLOOR`
(`agents-capability.ts`) is `"7.5.0"`, the first release to carry the upstream
change (Nimbus#1421) that serves that arm, and it rides on the same roster
response rather than a second request: `GET /v1/agents` answers
`{ agents, version }`, so the fact and the check arrive together, evaluated
fresh on every resolve rather than cached with the pairing (a version cached at
pairing time would go stale the moment a user upgrades their gateway without
re-pairing, with nothing on screen to explain why the lanes stayed off). A
gateway that does not report a version at all — including 7.5.0 itself, which
has the arm but predates the version field — fails **closed** and is offered
none of the three item lanes; that costs one release of lag for anyone sitting
exactly on 7.5.0 and is the honest trade, because a gateway that cannot say
what it is has not told the panel it can answer. A development build (`0.0.0`,
or any prerelease of the floor or later) is treated as satisfying any floor, so
a gateway built locally from a feature branch — the ordinary way to run one on
`127.0.0.1` while developing this extension — is not punished for not being a
numbered release. `itemArmPolicy`
(`agents-capability.ts`) is the single table both `offeredLanes` (deciding
whether to WITHHOLD the lane) and `agentParams` (`handlers/agent-params.ts`, deciding which
arm to actually send) read, so a pair required in one place can never be sent
the wrong params in the other. It is a table of `"item-required" |
"item-preferred"`, not a boolean, because those two callers ask genuinely
different questions for one pair: `expert` on a pull request has shipped on
`topicOrFile` for releases, so it is `item-preferred` — `agentParams` sends the
sharper `itemUrl` once the roster proves the gateway meets the floor, but
`offeredLanes` never withholds it, at any version, because a gateway below the
floor still serves it on the arm it always has. Every other item pair (`why`,
`expert` and `ownership` on `issue`/`incident`) is `item-required`: `agentParams`
may send the item arm there unconditionally, because the lane was only offered
in the first place once `offeredLanes` confirmed the floor. A gateway too old to
answer `GET /v1/agents` at all is not second-guessed about the lanes it *did*
serve before: on a pull request or a dashboard the panel renders exactly as it
did, with nothing withheld — and on an issue or an incident the required lanes
are withheld, which is also exactly as it did.

**Live status: the floor now has gateways that clear it.** Upstream `GET
/v1/agents` answers `json({ agents, version }, 200)`
(`packages/gateway/src/ipc/http-server.ts`) since Nimbus#1428 shipped the
version **field** in **v7.7.0** — Nimbus#1421 had already shipped the item
**arm** itself, in v7.5.0. A 7.7.0-or-later gateway therefore reports a version
`meetsFloor` accepts, and the three item lanes run with no client change,
exactly as designed: the client side was written against this day and needed
nothing further when it arrived. 7.5.0 and 7.6.0 sit in between: they have the
arm but predate the field, so they still report no version and still fail
closed — that is not a gap to close, it is the same honest trade the paragraph
above describes, and it costs those two releases the lanes until their owner
upgrades. Do not "fix" that by loosening the floor.

**`agentParams` is now keyed by lane *and* surface, not by lane alone.** Before
this generalisation, `impact`'s render sent one param shape per lane; `why` on
an issue and `why` on a PR now need different arms for the same lane, and
`ownership` on `home` and `ownership` on `issue` already did. See "Which lanes
appear where" above for the `LaneSurfaceMap` table this is built on.

### The on-call lane (Phase C11.2)

`oncall` is offered on `incident` only — a PagerDuty incident page — as
"Who’s on call and what changed", and is second in `AGENT_LANES`, directly after
`glossary` (which keeps first place by its standing rule and does not render
without a selected term, so `oncall` is usually the first lane on an incident
page). Its request body is exactly `{ incidentId: <item id> }` — the resolved
item's id, or the picked candidate's on an ambiguous header — never a PagerDuty
incident number, never `service` or `sinceMs`: the gateway rejects a body
naming both `incidentId` and `service`, and owns the defaults. It uses the
`agents` scope already requested, so no re-pairing and no change to
`GATEWAY_PATHS`.

**An existence-required gate, with no version floor.** `oncall` is a lane no
older gateway serves, so offering it blind would turn into an error under a
lane header. `EXISTENCE_REQUIRED` (`agents-capability.ts`), keyed per
(lane, surface) like `itemArmPolicy`, makes `offeredLanes` withhold it when the
roster read FAILED and offer it on a good roster iff the roster publishes it —
whether or not that roster reports a version. It is deliberately not the
`itemUrl` arm mechanism: that one also demands `meetsFloor`, which would hide
`oncall` from a gateway that publishes it but reports no version, and the
roster's presence is the capability signal (as `resolve-file`'s route is). It is
per surface because on `pr`, `home` and every surface with neither kind of
required lane, an unavailable roster must still answer `null` ("filter
nothing"); a global "some lane is existence-required" test would break that.
`offeredLanes` itself never applies `LANE_RULES`, so on `issue` an unavailable
roster still lists `oncall`; `lanesFor` drops it there.

**The brief type is local: `oncall` and `excellence` are exceptions to the SDK seam.**
The other lanes take their answer types from `@nimbus-dev/sdk`; these two do not
yet, although the SDK publishes `OncallBrief` and `ExcellenceBrief`. (The Pre-review section's `PrereviewBrief` is the other
hand-mirrored type, and the Incident record's `IncidentView` the third; neither is
a lane — see [Pre-review (N8.1)](#pre-review-n81) and
[Incident records](#incident-records-n82-n87-n88).)
`OncallFindings` (`src/shared/findings.ts`) is therefore a *projection* of only
what the renderer reads, validated by a guard in `findings-guards.ts` that
checks closed unions (`status`, `reason`, `source`) against literal arrays and
is idempotent over its own projection, since state sanitising re-runs it on the
stored one. The cost is a copy that can drift; the mitigation is the usual one —
any mismatch falls back to the prose `brief`. Taking `OncallBrief` from the SDK
is a recorded follow-up (`ROADMAP.md` § Not tied to a gateway phase). `itemIdsOf` returns `[]` for it:
its findings carry their own URLs, never item ids to resolve.

**The renderer is focused on purpose** (`src/panel/findings/oncall-view.ts`). It
shows only what the incident page itself lacks. Deliberately not shown: the
incident block (the page repeats it; only `openedAtMs` is kept, to time the
deploy against the alert), the other active incidents, `selection`, the query
and the gateway's timing fields. The rules it keeps: every empty or unknown
case is said in words (no shifts indexed, none covering this service and
nobody on call are three different sentences, never an empty list); the deploy
section's heading says "timing, not a cause", because a deploy shortly before
an alert is a coincidence of the clock until someone shows otherwise; a
lookup the gateway never made is said as such, before any "none" — no
PagerDuty service on the incident (no deploy or earlier-incident lookup), a
PagerDuty service not mapped to a Nimbus service (no deploy or chat lookup),
or no recorded open time (nothing to place a deploy or earlier incident
before), which is why the projection keeps both `binding` ids; a `null` CI
conclusion reads "no result yet", never a pass. Lists show at most three rows
with `(+N more)` computed from the gateway's *pre-cap* `counts`, so a capped
list never hides its total. `counts.priorIncidents` saturates — the gateway
fetches one past its list cap of ten — so a count above the wire list's length
renders "at least N" and "(+M or more)"; `counts.messages` is exact. Every URL goes through `findingLink`; durations reuse
`formatAge` and `formatDuration`. The sync line ("PagerDuty synced N ago") is aged against the render clock from
`lastSyncMs`, not read from the wire's `ageMs`, which is frozen at generation and
would lie under a cache replay; it names PagerDuty only, because `syncFreshness`
is PagerDuty's sync row (JSM shift staleness is `onCallNow.sources[].stale`).
Gaps and provenance belong to the panel shell,
as for every lane. It is read-only — no acknowledge or resolve.

### The file surface (Phase C7)

A GitHub, GitLab or Bitbucket **file** page — `/{owner}/{repo}/blob/{ref}/{path}`,
and Bitbucket's `/src/` equivalent — is its own `SurfaceKind`, `file`. It gains
three lanes, phrased for a file rather than an item: *What breaks if this
changes* (`impact`), *Who knows this file* (`expert`), *Who owns this*
(`ownership`). `SURFACE_LANE_TITLES.file` is a separate object from the item
titles precisely so the two can diverge; do not collapse them because they
happen to share `ownership` today.

**The coordinate crosses the wire unsplit, deliberately.** The recogniser emits
`{ repo, refAndPath }` where `refAndPath` is everything after `/blob/` — ref and
path still joined. A branch name may contain slashes, so `feat/auth-v2/src/a.ts`
is ambiguous without the repository's branch list, and a browser could only learn
that by calling the forge. The gateway holds the file list and tries the splits.
The client must never attempt that split.

**The probe is the capability gate — there is no version floor.** The panel calls
`GET /v1/items/resolve-file` once per page (`resolve` scope, not `agents` — it
resolves and runs nothing). Its four outcomes must never collapse into fewer:

| Outcome | Panel |
| --- | --- |
| `found` | the three lanes, answered about the file |
| `remote_not_tracked` | one sentence: no local checkout of this repo. No lanes |
| `file_not_indexed` | one sentence: checkout exists, file is not in it. No lanes |
| `unsupported` (404) | recognised, named, **no lanes and no banner** — silently |

A `FILE_ARM_FLOOR` mirroring `ITEM_ARM_FLOOR` would be wrong here. `ITEM_ARM_FLOOR`
exists because `GET /v1/agents` lists agent *names*, not their *arms*. This route
ships strictly after the forge arm it needs, so its **presence** proves that arm
exists — a direct capability probe that cannot drift the way a floor constant
needs raising.

The 404 arm is load-bearing and easy to break. It is what every gateway older
than the route does, and it must stay a silent, correct degradation rather than
an error state. `test/e2e/file-lanes.e2e.ts` pins it.

**Related is still offered on a file.** The Related lane is withheld on `home`
alone; a file takes the same arm as every other recognised surface. Whether a
blob page's title is a good `/v1/clips/related` key is an open product question —
the answer today is "it is offered", and the e2e records that rather than
asserting it away.

**Two lanes are permanently excluded, not deferred.** `ghost` and `conflicts` are
federation-only and the gateway's forge arm refuses namespaces, so both would
answer nothing on every gateway forever.

**The bound worth knowing before filing a bug.** The gateway walks a
`tracks_remote` edge that only `parseRemoteUrl` writes, and that accepts exactly
three hosts — `github.com`, `gitlab.com`, `bitbucket.org` — with an `owner/name`
path of exactly two segments. So a **self-hosted** forge (GitHub Enterprise and
friends) and any **GitLab subgroup** project answer `remote_not_tracked` however
the reader's checkout is configured, because no `repo` entity can exist for them.
The client recognises self-hosted forges and sends `service: "github"` regardless
of host, so it reaches the route and gets that answer. That is upstream's bound,
not a defect here; widening it is a separate feature with its own config surface.

### The connector-health gate

The service lanes above answer about a whole connector — but until this gate, they
answered *unconditionally*: a dashboard rendered its three lanes whether or not the
gateway held a working credential for that connector, so an unconfigured GitHub or
Jira connector produced three real invocations that each came back with nothing,
which reads as "you have no work" rather than "Nimbus isn't connected to this". The
gate makes `handleResolve` (`handlers/resolve.ts`, above) read the connector's own health on a
dashboard and attach it as `connector` on the resolve response, and lets one pure
function — `gatePolicy`, applied by the panel — decide what the panel does with the
answer before it ever offers the service lanes.

**The read.** `readConnectorHealth` (`src/background/connector-health-store.ts`)
wraps `getConnectors` (`gateway-client/pairing.ts`), a call that carries no bearer,
like the health probe (see "The health probe runs before there is a
connection" above), and reads `GET /v1/connectors` and returns a `connectorId → ConnectorHealth` map — or `null`
on anything short of a clean 200: a 404 (a gateway that does not serve the route
yet), an unreachable origin, a timeout, or a body `parseConnectorHealth` cannot
parse. `resolveForAgent` treats `null` and a map with no row for this connector
identically — both fall back to `{state: "unknown"}` (`gatePolicy("unknown")`
renders exactly like `healthy`: lanes on, no note) — so a gateway that predates this
route, one that is briefly unreachable, and a connector the gateway has simply never
heard of are indistinguishable to the panel, and every one of them renders **exactly
the panel that shipped before this gate existed, with nothing said about it.**

**The 60-second dedupe.** `connector-health-store.ts` caches one read per gateway
origin for `CONNECTOR_HEALTH_TTL_MS` (60s) so that one panel sitting costs one
`/v1/connectors` request, not one per lane check. It is a dedupe, not a memory: a
failed read (`null`) is never cached, and the TTL is kept short and is never raised
for efficiency, because the sequence that matters is remedial — a user told a
connector is unconfigured leaves, configures it, and reopens the panel, and that
reopen must see the fix. Full reasoning, including why the in-flight reader is keyed
per origin rather than held as one slot, is in that file's module doc.

**The seven states upstream defines, plus this client's own eighth.**
`CONNECTOR_STATES` (`src/shared/connector-health.ts`) lists upstream's seven —
`healthy`, `not_configured`, `degraded`, `error`, `rate_limited`, `unauthenticated`,
`paused` — and adds `unknown` for a row this client cannot parse, or a ninth state
upstream adds later that this client does not recognise yet: coercing to `unknown`
rather than throwing is what keeps an old panel working against a newer gateway.
`unknown` means **the read itself failed** and nothing else — a 404 from a gateway too
old to serve the route, an unreachable one, a timeout, a body the guard rejects. A
successful read that simply *omits* a connector is `not_configured`, not `unknown`:
`getAllConnectorHealth` selects `FROM sync_state`, whose only production insert lives
inside `transitionHealth`, so a connector the scheduler has never touched has no row to
list — which is exactly the never-configured connector this gate exists for. Upstream's
own single-connector accessor answers `not_configured` for that same missing row.
`connectorStateFor` (`src/background/handlers/resolve.ts`) is where the two are kept apart, and
they must stay apart: `unknown` is the only state that renders the ungated panel, so
collapsing them either makes every older gateway withhold lanes, or sends every
unconfigured connector back to answering three times with nothing.

`gatePolicy` maps each to what the panel renders:

| State | Lanes | What's shown |
| --- | --- | --- |
| `healthy` | on | scope line, no caveat, plus a "Synced n ago" age line when the gateway supplied `lastSuccessfulSync` |
| `unknown` | on | same two lines as `healthy` with no sync time — never an age line, even with a timestamp (see below) |
| `degraded` / `rate_limited` / `paused` | on | scope line, a state-specific caveat, and a "Synced n ago" age line when the gateway supplied `lastSuccessfulSync` |
| `not_configured` | **off** | one line: never synced, not "never configured" (see below) |
| `unauthenticated` | **off** | one line: the credential was rejected |
| `error` | **off** | one line: the last sync failed |

Rendering itself — the exact header lines, and why the note and age line live in
the `service` arm of `renderHeader` rather than at the lane-gating site in
`panel-in-page/shell-painter.ts` — is `appendServiceHeader`'s own doc comment (`panel-view/header-subject.ts`);
this section does not repeat it.

**Four rules the design turns on, each enforced at the point closest to the risk
it guards against:**

- **`lastError` never reaches the page.** Upstream's row can carry a free-form
  string that includes a URL with a credential in it. `parseConnectorHealth` reads
  it off the wire and discards it before it ever becomes part of a
  `ConnectorHealth` — the type has no field for it, so no later caller can forward
  it into the DOM even by accident. Pinned by `connector-health.test.ts`, which
  serialises the whole parsed map and asserts the string is absent from it.
- **No note names a command.** `/v1/connectors` carries no remedy string, and
  `gatePolicy`'s copy does not invent one — the same rule `parseScopeGap` already
  holds to for scope-gap text.
- **`not_configured` does not assert what the user did.** Its copy reads "Nimbus
  has never synced X", not "you haven't set this up" — upstream returns this same
  state for a connector with no credential ever stored *and* for one configured a
  minute ago whose first sync has not landed, and the client has no way to tell
  which. Saying more than that would sometimes be a lie.
- **Every failure degrades silently to `unknown`, never to an error state.** A 404,
  an unreachable gateway, a timeout and a malformed body all become "no data for
  this connector" — rendered identically to `healthy` — rather than something that
  reads as broken. This is also what makes a pre-gate gateway invisible: nothing
  about its panel changes.

### The typed lane answer: projection, guard, renderer (Phase C8)

`GET /v1/agents/runs/{id}` has always sent two forms of an agent's answer on
the same response, and a run's `synthesis` alongside both: `brief`, the
flattened markdown paragraph `panel-view.ts` has rendered since C2, and
`findings`, the typed object that paragraph was flattened from. Both arrive
together regardless of whether this client can do anything with `findings` —
there is no separate opt-in and no version negotiation, so an older build of
this client and a newer one read the identical wire response and simply keep
different amounts of it. C8.1–C8.3 is the client learning to read the second
form, one lane's arm at a time; see the bullet on `brief` above ("The agent
lanes") for how the two forms sit on `LaneState.done`.

Three layers turn that raw `findings: unknown` into a rendered fragment, and
each is deliberately narrower than the one before it:

1. **Projection** (`src/shared/findings.ts`) — one `<Lane>Findings` type per
   arm of the `LaneFindings` union, plus one `<lane>FindingsFrom(raw)` function
   per arm in `src/shared/findings-guards.ts`. A projection is not the wire
   type re-exported: it keeps only what this client persists and renders for
   that lane (dropping a request echo like `query`, which every lane's own
   answer already implies), and it copies a nested wire object through
   **verbatim** rather than rebuilding it field-by-field — see the next
   section for why that second rule exists.
2. **Guard** (`src/shared/findings-guards.ts`) — the SDK ships its own guards
   (`isWhyBrief` and friends), and they are dispatch-level only: `kind`,
   `agentVersion`, that `gaps` is an array, two numbers, and one bare
   `Array.isArray(b.findings)` — no element is ever validated, so `isWhyBrief`
   asserts `WhyBrief` over `{ findings: [42, null] }`. Rendering from that
   would be this codebase's most-repeated bug, "type narrow, runtime wide": a
   guard that licenses the renderer to trust fields nobody checked. So this
   client writes its own guard per lane, at element depth. **The rule a guard
   follows is not "validate what the renderer reads" — it is validate exactly
   what its projection declares**, to the depth the projection carries it, and
   no further: `isImpactFinding` validates `affectedItemId`, `isOwnershipOwner`
   validates `externalId`, and `isOwnershipCoverage` validates all ten of
   `OwnershipCoverage`'s counters, and no renderer touches any of the three —
   they are validated because the projection kept them, and a projection
   asserting a field no guard checked is exactly the bug this layering exists
   to rule out. The other half of that rule is what keeps the first half from
   over-reaching: an over-strict guard rejects briefs this client could have
   rendered, so a projection has no business declaring a field the lane has no
   use for in the first place. The two halves fit together — the guard is only
   ever as strict as the projection makes it, and the projection is kept
   exactly as wide as the lane needs, no wider.
3. **Renderer** (`src/panel/findings/<lane>-view.ts`) — a pure module taking a
   typed `<Lane>Findings`, a `Document` and `nowMs`, returning a fragment.
   `renderFindings` (`panel-view/lane.ts`) is the one place all eleven meet: a
   `switch` on `findings.kind` with a `return` in every arm and **no
   `default`** — exhaustiveness is enforced by the declared return type, so
   adding an arm to `LaneFindings` without a case here is a compile error, not
   a runtime fallthrough. It is deliberately not a `satisfies never` backstop
   either: that pattern adds a line no test can ever execute (the branch is
   unreachable by construction), and this repo's Sonar gate counts permanently
   uncovered lines — see that switch's own comment in `panel-view/lane.ts`.

A payload that fails its guard, or belongs to a lane whose arm does not exist
yet, is indistinguishable to `renderLaneBody`: both render the `brief`
paragraph, silently, exactly as every lane rendered before Phase C8. That
fallback is what let `LaneFindings` ship one arm at a time across C8.1–C8.3
without ever widening what a malformed payload could break.

### The SDK seam is type-only, and it is enforced, not just conventional

`@nimbus-dev/sdk` (bumped to 2.0.0 across C8.1–C8.3, as it started publishing
more of the lanes' own types) is a **type-only devDependency** — unlike
`@mozilla/readability`, which the "bundled, no runtime deps" rule (above)
inlines as real running code into `capture.js`, the SDK contributes no code to
any bundle at all. Every import from it, across `src/`, is `import type`, and
`src/shared/findings.ts` re-exports its vocabulary with `export type … from` —
never a value import or re-export: either would pull SDK code into the shipped
bundle, and this extension ships with no `node_modules` for it to come from at
runtime instead. The SDK exists to give this client (and `nimbus-vscode`, and
eventually every other consumer) one shared, versioned vocabulary for the
shapes the gateway's agents answer with — a set of types to narrow against,
not code to execute.

This is not a convention resting on discipline; `scripts/check-build.mjs`
enforces it as a build gate. It does not grep the built JS for the package
name — `esbuild.mjs` builds with `bundle: true` and `format: "iife"`, which
inlines a dependency's code without necessarily preserving its specifier as a
string anywhere in the minified output, so a text search could miss a value
import once esbuild renamed or minified past it. Instead `check-build.mjs`
reads esbuild's own metafile (`metafile: true` in `esbuild.mjs`, written to
`dist/meta/<target>.json`, outside the folder that is zipped) and asserts none of its `inputs`
resolved to a path under `node_modules/@nimbus-dev` — that inspects what
esbuild actually pulled into the bundle, not the output text. A value import
anywhere in `src/` fails `bun run check-build` for both targets, not just
lints a warning.

### The `sanitiseState` idempotence invariant

`sanitiseState` (`agent-run-store.ts`) is what keeps a corrupted or
older-build `findings` payload in storage from evicting the whole run (see
"Runs outlive the panel" above for why `readGuarded`'s evict-on-guard-failure
rule would otherwise throw away a perfectly good `brief`): it re-parses a
stored run's `gaps`, `synthesis` and `findings` through the same
`<lane>FindingsFrom` guards described above and keeps only what survives.

**The critical fact about `sanitiseState` is *when* it runs: on every read,
not once on write.** `getRun` calls it through `toStoredRun` on every call,
and `getRun` is not only the first-expand path — it is also what
`handleAgentState` reads on the panel's ~1s open-panel repaint poll (see "The
agent lanes" above). So a guard is not run once against the gateway's wire
object and then trusted forever; it is run again, against **its own previous
output**, on every single repaint of an open panel showing a `done` lane.

That makes idempotence a correctness requirement, not a nicety:
`laneFindingsFrom(lane, laneFindingsFrom(lane, wire))` must equal
`laneFindingsFrom(lane, wire)` for every arm. A guard that can parse the wire
shape but not the shape it itself projects will accept the finding on the
first read (when `state.findings` is still the raw wire object, fresh off
`terminalLaneState`) and reject it on the very next read (when
`state.findings` is now the stored projection) — silently falling back to the
`brief` paragraph with nothing logged and nothing failed. **The lane becomes
unreachable in production the moment the panel repaints, while every unit
test that only ever fed the guard wire-shaped input keeps passing.**

This is not hypothetical: C8.2 shipped exactly this bug. `decisions`' wire
object nests its truncated-source count as `stats.truncatedSources`, but the
`DecisionsFindings` projection flattens it onto a sibling field,
`truncatedSources`. The guard was written to read the wire's nested shape —
correct on the first parse — but the projection it returned no longer had
that shape, so parsing its own output back through the same guard failed.
`why` and `glossary` happened to survive C8.2 only because their projections
are already flat; nothing about the layering *guaranteed* that, which is why
C8.3 added an explicit idempotence test per new arm rather than trusting the
pattern to hold by inspection.

The fix, and the rule every arm's guard now follows: **when a projection
renames or nests a wire field differently than the wire sends it, the guard
accepts both the wire shape and the flat projection shape on read.** The more
durable version of the same fix, used by every arm added since — `expert`,
`impact`, `ownership`, `catchup` in C8.3 — is simpler still: copy a nested
wire object through the projection **verbatim**, never rebuilt field-by-field,
so there is no renaming or flattening step left for a guard to disagree with
itself about. `CatchupFindings.involvement` and `OwnershipFindings.target` /
`.parentDirectory` are kept as their SDK-shaped objects unchanged for exactly
this reason.

### What can be linked, and what cannot (§4.6)

Exhaustive inventory of every URL and every id across the eleven lanes'
findings, current as of N8.5:

| carries a URL | carries a resolvable item id, resolved | carries neither |
| --- | --- | --- |
| `why.findings[].url`, `why.changeSubject.url`, `why.itemSubject.url` | `catchup.sections[].items[].itemId` | `impact` |
| `decisions.entries[].evidence[].url` | `expert.ranked[].evidence[].itemId` | `ownership` |
| | | `huddle` (a teammate's federated items: no id, no URL) |
| | | `excellence` (service ids and counts: no id, no URL) |
| | | `janitor` (a recency verdict about a selected resource id) |
| `glossary.entries[].topSources[].url` | | |
| `oncall.deployment.url`, `.change.url`, `.ciRun.url`, `.messages[].url`, `.priorIncidents[].url` | | |

Six lanes now render a clickable link through the shared `findingLink`
builder and `safeHttpUrl`. **Three** (`why`, `decisions`, `glossary`) always
did — they carry a real URL straight off the wire, and `oncall` (C11.2) joined
them, with a nullable `url` on each of its rows. **Two more** (`catchup`,
`expert`) carry an item id rather than a URL, and C8.3 shipped them
link-less because this client had no reverse resolver: `GET /v1/items/resolve`
maps a URL *to* an item, not an item id back to a URL. 2026-09-08's phase
added exactly that missing direction — `GET /v1/items/resolve-ids`, a route
distinct from (and lighter than) `/v1/items/resolve` — and wired it end to
end: `resolveAndPersistItemUrls` (`service-worker/agent-polls.ts`) fires once a
poll lands `done` on either lane, `resolveItemUrls` (`item-urls.ts`) chunks
the ids against both of the route's bounds and tolerates a chunk — or every
chunk — failing, and the resulting `ItemUrlMap` is persisted as `itemUrls`,
a sibling of `findings` on the stored `done` state (same byte budget, see the
"Runs outlive the panel" bullet under "The agent lanes" above).
`renderExpertFindings` and `renderCatchupFindings` take that map as a fourth, optional argument and pass each id's looked-up URL
straight into `findingLink` — a map miss (unresolved id, or no map at all on
an older/un-scoped gateway) needs no branch of its own, because `findingLink`
already renders plain text when its URL argument is absent or unsafe. The
other seven renderers keep their original signatures; only the two lanes that
gained a map take one.

**Resolved once, cached with the run — and no version floor.** Resolution
happens exactly once, in the background worker, the moment a poll lands a
`done` state with `findings`; the panel never triggers it and holds no token
to call `resolve-ids` itself even if it wanted to. The resulting map is
written through `putItemUrls` (`agent-run-store.ts`), which does its own
read-verify-write inside the store's single-writer lock rather than a plain
`getRun` followed by `putRun` — the race that fix closed. A link the reader
follows an hour later is therefore the URL the index held when the agent
answered, not a fresh lookup on every panel open: **it is cached with the run,
never re-fetched on repaint.** Size is bounded the same way `findings` already
is — `findingsAndUrlsBytes` measures `findings` and `itemUrls` TOGETHER against
the same `MAX_FINDINGS_BYTES` (16 KiB) `putRun` enforces, and over budget both
are dropped together, never `itemUrls` alone surviving without the elements it
annotates. And `GATEWAY_PATHS.resolveIds`'s **presence is the capability
signal**, exactly as `resolveFile`'s is: a 404 `resolve_disabled` means a
gateway older than the route (or one whose clips surface is unmounted), and
`resolveItemUrls` treats it as permanent for that token rather than retrying —
the run keeps its brief, the two lanes render exactly as C8.3 shipped them,
plain text, silently. There is no `RESOLVE_IDS_ARM_FLOOR`, by the same
reasoning `resolveFile` needed none: this route ships strictly after the data
it resolves exists to be resolved, so its own presence proves the capability
rather than a version number having to.

The remaining two (`impact`, `ownership`) carry no id or URL that names a
*result* at all; their only URLs are the queries they echo back.

**`impact` is the trap in that table, and it is worth stating plainly: the
field name lies, in a published SDK type.** `ImpactFinding.affectedItemId`
reads like an `item.id` — the kind of id `GET /v1/items/resolve-file` or a
future reverse resolver could turn into a link — but it is not one. It is a
`graph_entity.id`: every one of `impact`'s five sub-lanes selects `e.id FROM
graph_entity` on the gateway side, and `startEntityId` is the same kind of id
(or a synthetic `item:${id}` string on the topic arm). Feeding either into an
item resolver would not error — it would return empty for every row, because
`graph_entity.id` and `item.id` are two different id spaces that happen to
both be strings, and a resolver built for one accepts the other's shape
without complaint. `impact`'s renderer shows `affectedTitle` as plain text for
exactly this reason: not because no id is present, but because the id present
is the wrong kind, and treating it as the right kind would look correct in
review and fail silently in production. `ownership` carries no item id
either, by construction rather than by trap: `OwnershipOwner.externalId` is a
*person* id and `OwnershipTargetView.displayPath` is a path, so there was
never a candidate field to confuse for one.

None of the four lanes C8.3 added ever promised a link it could not deliver:
every title rendered as text at the time, and nothing in their copy implied a
link was one gateway release away. That is exactly what let the eventual
reverse resolver land as a wrap rather than a redesign — C8.3 deliberately
left `expert` and `catchup`'s renderers accepting the shapes they'd need
later. `impact` and `ownership` remain link-less on purpose and permanently:
neither carries an item id a resolver could ever answer for (see
`item-urls.ts`'s own comment on the trap in `ImpactFinding.affectedItemId`).

## Deploy readiness (Phase C10)

`GET /v1/preflight/deploy` returns a deploy verdict over three checks — active
P1 incidents, failing CI runs, open merge conflicts. It is contracted, shipped,
and sits on the gateway's public read-only table (`dispatchReadOnlyDataGet`),
the same table `GET /v1/connectors` already answers from: no bearer, no scope,
no re-pairing. One thing blocked reading it before C10, and it was the whole
of the phase's novelty — the client did not know which Nimbus **service** the
page in front of it belongs to. This section is the durable record of that
gap and how it closed; the design specs that worked it out were pruned
once the phase shipped, and live on in git history.

### `deploy.preflight` is not `agents.preflight`

The names collide and one of them is a trap. `agents.preflight` is a member of
`EXTERNAL_EXCLUDED_AGENT_METHODS` upstream (`packages/gateway/src/ipc/agents-rpc.ts`)
— deliberately absent from every external surface, because a caller that could
invoke it could queue consent prompts on the owner's machine. It will never
appear in the `GET /v1/agents` roster C6's connector-health gate reads.

`GET /v1/preflight/deploy` is a different thing entirely: a side-effect-free
read over the local index. Since C6, the panel offers only the lanes the
roster publishes (`src/background/agents-capability.ts`) — and this section
never asks that gate anything. A lane registered as `preflight` would be
withheld on every gateway forever while looking correct in review, which is
why this was never made a lane at all (see "Deploy readiness is a section, not
a lane" below). Naming rule, enforced by
convention rather than a type: `deploy-preflight` in code (the message `kind`,
`deploy-client.ts`, `deploy-handlers.ts`), "Deploy readiness" in the UI, never
bare `preflight`.

### The service binding, and the map the client keeps despite the gateway holding one too

A Nimbus **service** is a `[metrics.dora.<id>]` block in the gateway's own
config, carrying `repos = [...]` as provider URNs. It is not `PRODUCT_SERVICE_ID`
(`src/shared/recognise/registry.ts`), which maps a product to its *connector*
id (`"github"`, `"jenkins"`) — a different axis, and not what `/v1/preflight/deploy`
or `/v1/metrics/dora` take as `service`.

The gateway holds this reverse map internally
(`buildServiceIdentityResolver`, `packages/gateway/src/metrics/service-identity.ts`).
At the time the binding was designed it exposed no `GET` route over it — only
the I13 write dispatcher could see it — which is why the client keeps its own
copy at all: `src/shared/services.ts` declares
`ServiceBinding { product, origin, scope, serviceId, defaultBranch? }`, keyed by
`` `${origin}:${product}:${scope}` ``, persisted by
`src/background/service-binding-store.ts`. `origin` is the matched
`ConfiguredOrigin.origin` (`Recognition.origin`), and it is part of the key
because `upsertOrigin` (`src/shared/origins.ts`) dedupes configured origins by
origin, not by product — two self-hosted instances of one product (two
Jenkins, two Bitbucket Servers) are a supported configuration. Keying a
binding on `(product, scope)` alone would let a job path shared by both
instances collide onto one binding, so a page on ONE instance could silently
render a deploy verdict computed against the OTHER's service. `origin` is
never sent to the gateway, exactly like `scope` — it exists only to keep two
bindings that would otherwise collide apart.

`GET /v1/services/resolve?repo=<urn>` (Nimbus#1491, gateway v7.19.0) landed a
day after the above was written and answers the reverse-map question directly.
It does **not** retire the binding store, for a reason worth stating plainly
because it is easy to assume the route made the store redundant: the store is
still the only thing that is ever actually sent to the gateway as `service` on
`/v1/preflight/deploy` and `/v1/metrics/dora`, and `resolve`'s own match is an
exact string comparison a live page's coordinate can legitimately fail (see
"The exact-comparison limitation" below). `resolve` makes the binding
**accurate to seed and cheap to check**; it does not make it optional. See the
next two subsections for how it is used and where it stops being trusted.

**What a verdict's branch is based on.** `failing_ci_runs` is the one ref-scoped
check, and the gateway answers `count: 0` for a green branch and for a branch that
does not exist alike. So `handleDeployPreflight` returns `refBasis` beside the
verdict: `page`, `default_branch` or `none`. The third is the literal `HEAD`, which
matches no branch, so the view drops the count, refuses to say "clear" and repaints
an `ok` as `warn`. `default_branch` keeps its count and names the branch it checked.

The page's branch comes from the resolve answer the panel already has: since
gateway v10.13.0 (Nimbus#1836) `GET /v1/items/resolve` returns `item.branch`
under the `resolve` scope, precisely so a client need not hold `data` to learn
one string. `parseItem` (`gateway-client/resolve.ts`) and `isResolvedItem`
(`messages.ts`) keep it only when it is a non-empty string within
`MAX_BRANCH_LEN` — otherwise it is omitted, never a reason to reject the item.
The panel's `DeployCtx` carries it as `targetRef` (part of the section's key, so
a resolve that lands after the first mount re-asks with the page branch), and
`deploy-preflight` sends it; an over-long one falls back to the binding's
default branch rather than reaching `fetchPreflight` as `malformed`. No new
request and no new scope. A gateway older than v10.13.0, or an item the index
holds no branch for, sends no `targetRef`, and the verdict falls back to the
binding's `defaultBranch` (`default_branch`) or `HEAD` (`none`).

Before this, the branch came from a tokenless `GET /v1/items/{id}` that left the
public table in gateway v10.0.0 (Nimbus#1702) for the `data` scope; the client
never sent `data`, so from v10.0.0 on almost every page landed on `none`. That
read and its `GATEWAY_PATHS` entry are gone. Holding `data` was rejected then and
still is: it opens every item's full body, `/v1/people` and `/v1/audit`.

Validation needs no new route either: the client cannot list services, and it
does not have to. Since gateway v11.23.2 an unknown service id is refused with a 400
whose body has a message and no code, so `deploy-client.ts` tells it from any other 400 by
how the message starts (`unknown service "`) and reports `unknown_service`; an older gateway
answers `warn` with `gap: "unknown_service"` on all three checks. So
binding **validates by asking**: `handleServiceBind` (`deploy-handlers.ts`)
fires one preflight call with the typed id and saves nothing when that call fails, when the
gateway refuses the id, or when every
check reports `unknown_service` (`isUnknownService`, `src/shared/deploy.ts`)
— a service that exists with no repos bound is a different, more fixable
problem (upstream separated the two gaps deliberately), and the client saves
that binding and shows the gap rather than refusing it. `resolve` never
shortcuts this: it proposes an id for the bind form to seed, `handleServiceBind`
still decides whether that id — or whatever the user typed over it — is ever
saved. "A binding is never saved unverified" held before `resolve` existed and
still holds with it in the loop.

### `services/resolve` seeds the bind form from the worker, never the panel

Two routes answered `/v1/preflight/deploy` and `/v1/metrics/dora` before this
one, and both sit on the gateway's public read-only table — no bearer, no
scope. `services/resolve` is the deploy family's **first bearer-authed read**,
under the same `resolve` scope `resolveFile` (C7) and `resolveIds` (C9) already
use, and that changes where it can be asked from: the bearer token lives in the
service worker and never enters a page, so a panel-side fetch would need the
token in a content script, which the architecture forbids outright (see "The
bearer token is the only secret" above). The resolution is therefore asked
**inside `handleDeployPreflight`, in its existing `unbound` arm**
(`resolutionFor`, `deploy-handlers.ts`), not as a new panel round trip.

That arm was already the right seam before this route existed:
`DeployPreflightResponse`'s `unbound` case already carried a seed
(`guessServiceId`) and the panel's bind form already took one, so widening what
the seed is backed by needed no new message and no new state on the panel side
— only a richer payload on an arm that was already there. `guessServiceId` is
also **required**, not optional, on that arm: `guessServiceId(scope)` returns
`string`, never `undefined`, so an optional marker only ever forced a `?? ""`
at the one call site that read it.

Reaching the gateway as a bearer read cost `DeployDeps` its `getOrigin` method.
`getOrigin: () => Promise<string | null>` was enough for two public routes that
need only an address; a bearer read needs the token too, and a 403 on it needs
the device **label** as well, because the pasteable
`nimbus clip scopes <label> --set …` command cannot be built without it and the
403 body itself cannot carry client-side state. So `getOrigin` was **replaced**
by `getConnection: () => Promise<Connection | null>` — the same shape
`EgressDeps` already exposes (`egress-handlers.ts`) — rather than adding a
second dependency beside it: `getOrigin`'s own doc comment said the address was
learned from the pairing, so every caller that had an origin already had a
connection to get it from. The 403 path is the egress reads' own, not a copy of
it: `fetchServiceResolution` reads through `http-json.ts`'s `scopedGet` — the
same status ladder, timer and `parseScopeGap` the four egress reads use — and
the handler attaches the label with the same `withLabel` the egress handlers
call, so it builds the same pasteable command the egress surfaces already show.

The outcome the worker hands back, `ServiceResolutionOutcome`
(`messages.ts`), is a five-member discriminated union, never prose — the
worker decides, `deploy-view.ts` owns every English sentence, the layering the
rest of the repo keeps. One member of it is easy to get backwards:
**`ambiguous` still carries a non-null `serviceId`, seeded from the gateway's
own `candidates[0]`, and `serviceId === null` (folded into `unclaimed` here)
happens exactly when `candidates` is empty.** Nothing in an example response
body shows this — `resolveServicesByRepoUrn` upstream returns
`{ serviceId: claimants[0] ?? null, candidateServiceIds: claimants }`, so there
is no gateway answer where several services claim a repo and `service` is
still null. Code that assumed `ambiguous ⇒ serviceId === null` would carry a
dead branch and seed an empty input on the one outcome with the most to offer;
`resolutionFor` seeds from `service`, in both the single and the ambiguous
case, and never indexes into `candidates` itself.

Those properties are asserted at **two** boundaries, not one, and the two must
not drift. `parseServiceResolution` (`shared/deploy.ts`) validates the wire
body: every id bounded by `MAX_SERVICE_ID_LEN` and non-empty, `ambiguous`
exactly when there are two or more candidates, and the nominated `service`
among them. `isServiceResolutionOutcome` (`shared/messages/deploy.ts`) validates the
same data again as it crosses `chrome.runtime`, and for a while it asked only
`typeof === "string"` — so a message the wire parser would have rejected still
reached the panel, which faithfully rendered the impossible thing it described:
an "ambiguous" picker with a single chip, or a seed no chip can re-select after
a refused bind. The message guards now go through the parser's own exported
`sendableId` rather than respelling the bound, and `isBindingCheckStatus` holds
the same line for the Options table — minus membership, since that status
carries no `serviceId` to be a member of.

A refusal is the one case where the gateway's id does **not** win.
`renderBindForm` takes a `seed` beside the resolution and prefers the
resolution's vouched-for id — but only on the FIRST render. Its `noteOverride`
is only ever a bind refusal, and on that repaint `seed` is the id the user
actually submitted; preferring the resolution's would silently swap their
choice, so picking `cart` out of an ambiguous set and having the bind refused
would leave the form reading `checkout` — and the next click binding a service
they never selected, while looking exactly like a retry of the one they did.

404, `unauthorized`, `rate_limited`, `unreachable` and a guard-rejected body all
fold into one `silent` outcome at this boundary, because the bind form renders
all five identically: the same guess it always showed, and no note. The
distinctions are not lost — they live on the client's own result type and the
Options check ("Checking a stored binding for staleness" below) reads them
apart — they are simply not worth carrying into a form that would say nothing
with any of them. Two of those five are worth naming directly because a reader
could otherwise wonder why they are not surfaced:

- **No version floor.** A gateway that predates `services/resolve` 404s, and
  that renders exactly as `silent` — the bind form looks precisely as it did
  before this feature existed, on gateway or client. `GATEWAY_PATHS` records no
  minimum version for this route, deliberately, the same pattern C7's file
  lanes and C9's links both followed: the route's answer, or its absence, is
  the entire capability signal.
- **The 404's cause is deliberately not reported**, even though it is folded
  into the same bucket as every other silent case for a second reason beyond
  "the form says nothing anyway": upstream's `services_disabled` 404 tests that
  the clips surface is *mounted*, not that this particular route exists, so a
  gateway too old to carry `services/resolve` and a paired gateway with no
  matching client surface answer identically. A client cannot tell those two
  apart, and both readings lead to the same fallback, so nothing is lost by not
  trying.

### The exact-comparison limitation: `service: null` does not mean unconfigured

This is the one property of `services/resolve` most likely to come back as a
confused bug report — "the panel says my repo isn't configured, but it is" —
so it is recorded here even though nothing about it is fixed. Upstream's match,
`resolveServicesByRepoUrn`, tests `u.provider === query.provider &&
u.providerId === query.providerId` against the URNs in the owner's
`nimbus.toml`. Nothing is normalised: not case, not coordinate form. Three real
ways a correctly-configured repo still comes back `null`:

- **Case.** GitHub treats `Acme/Web` and `acme/web` as the same repository;
  this comparison does not.
- **Bitbucket Server.** The recogniser's scope is `projectKey/slug`, which is
  not necessarily the coordinate form the owner spelled in `nimbus.toml`.
- **Jenkins.** The scope is a job path, and whether an owner's
  `jenkins:<job path>` URN is spelled the same way is not something this
  client can verify from a page.

So `service: null` proves only that no configured service spells this repo the
way this client just did — never that the repo is unconfigured, that DORA is
not set up, or that the user should go add one. The `unclaimed` note is worded
to say exactly the narrower true thing, and never the broader false one: a
confident wrong sentence here is worse than the guess it replaced, because the
user would go edit a config that was already correct. For the same reason, the
pre-`resolve` guess **survives as the seed** on `unclaimed` (and on `forbidden`
and `silent`) rather than being replaced by an empty input — `null` is not
evidence against the guess, only an absence of confirmation.

### Checking a stored binding for staleness: two messages, not one

A stored binding goes stale silently whenever the owner edits `nimbus.toml`
after the fact — `handleServiceBind`'s own comment already named this failure
("a stored wrong id produces a permanently confusing section") before
`services/resolve` existed to do anything about it. Options can now ask.

`service-bindings-check` is a **second** message beside
`service-bindings-list`, not a parameter on it, because the two answer
different cost questions. `list` is a local storage read: free, offline-capable,
and it is what paints the bindings table every time Options opens for any
reason — pairing, surfaces, shortcuts, the brief log. `check` costs one
`services/resolve` request per stored binding and needs a paired,
`resolve`-scoped gateway; folding that cost into the read that paints the page
would make the table's normal path slower, and failable, for a check the user
did not ask for. So `check` is behind its own button, disabled while unpaired
or in flight, and nothing calls it on page load.

`handleServiceBindingsCheck` resolves every binding through
**`Promise.allSettled`**, never `Promise.all`, so one unreachable or
rate-limited binding never discards every good answer; a rejected promise
becomes its own `unchecked` row instead of failing the whole check. Fan-out is
unbounded on purpose, for now: the destination is loopback, this route carries
no rate limiter of its own today, and bindings are created by hand, one page
at a time, so a handful is the realistic count. The fact that argues the other
way is recorded rather than ignored — upstream reads and re-parses
`nimbus.toml` on every call, deliberately uncached so it can never answer from
a config the owner has since fixed — so N bindings is N concurrent parses, and
a small concurrency pool is the fix if that ever shows up as a slow or failing
check.

Each row lands in one of five states (`agrees`, `disagrees`, `unclaimed`,
`ambiguous`, `unchecked`), and `disagrees` — the staleness case, where the
gateway now names a *different* id — offers a one-click correction that submits
through the ordinary bind path, so `handleServiceBind`'s own preflight probe
still decides whether the gateway's newer answer is actually saved; `resolve`'s
proposal is never trusted blindly even here. `unchecked` deliberately keeps the
finer-grained reason (`CheckUncheckedReason`, `messages/service-bindings.ts`) rather than
collapsing to the bind form's single `silent` bucket: Options is the one
surface where the difference between "your token lacks `resolve`", "this
gateway has no such route" and "the gateway is rate-limiting you" is worth the
words, because the user came here specifically to manage bindings.

The check renders straight from its own response rows rather than re-reading
the list — one round trip answers both "what do I have" and "does the gateway
still agree" — which makes that snapshot **stale the moment anything mutates a
binding**, and only the check button is disabled while it runs. So a
module-level generation counter in `options/options/bindings-section.ts`, bumped by every mutation and
compared before the paint, lets a superseded check discard its render instead
of resurrecting an unbound row complete with a working correction button.
Disabling the per-row Unbind controls for the duration would not do: the
correction path mutates too.

That reason type is also the one place this feature quietly extends a rule
`src/shared/egress.ts` already states: nothing under `src/shared/` may import
from `src/background/`, because that layer is bundled into every page and
content script, so a dependency the other way round would ship background code
into a content script. `ServiceResolveError` — the finer-grained failure the
worker's own client produces — lives in `src/background/deploy-client.ts` for
exactly that reason. `CheckUncheckedReason` in `messages/service-bindings.ts` does not import
it; it is a second, hand-declared runtime list
(`CHECK_UNCHECKED_REASONS`) whose members are kept in step with
`ServiceResolveError`'s by hand and by comment, not by the type system. This is
not an oversight to eventually fix by finding a shared location — the layering
rule is exactly why a shared import is not on offer, and mirroring the
vocabulary by hand at the boundary is the deliberate, if slightly repetitive,
alternative.

### The binding scope is not a forge repo — and `Recognition.ref` could never have been it

A binding is keyed by a **repo-level scope**, and the client had no such
coordinate before C10, nor could one be derived from `Recognition` by
string-splitting an existing field:

- `ref` is documented as *"Human header text"* — on a `pr` it is per-PR
  (`"acme/web #482"`), identifying the wrong thing at the wrong granularity to
  serve as a stable per-repo key.
- `forgeFile` carries `{ repo, refAndPath }` but only on `kind === "file"`.

**It is not always a forge repo, and `Match.scope`'s type does not pretend
otherwise.** GitHub, GitLab and Bitbucket yield `owner/repo`. Jenkins yields a
**job path** — a job hierarchy, not a repository, and one that need not
resemble the `repos = ["github:owner/repo"]` URNs in the gateway's config at
all. That is fine: the scope's only job is to be a stable key the user binds
*once*. It is never sent to the gateway and never parsed by it — only the
`serviceId` crosses the wire. So the registry itself supplies `scope` on
`Match`, carried through to `Recognition`, the same way it already supplies
`forgeFile` — each product spells its own, once, rather than every caller
deriving the same coordinate its own way and drifting.

### The single-writer rule the binding store has and `origin-store.ts` does not need

`origin-store.ts` gets away with a bare read-modify-write because `setOrigins`
has exactly one caller (`options/options/surfaces-section.ts`). The binding store has **two** would-be
writers — the panel's inline bind and the Options management table — and a
bare cycle between them is a lost update.

`createWriteChain()` (`keyed-store.ts`) does **not** fix this on its own: it is
an in-memory lock scoped to one JS context. A chain held in the service worker
would serialise the worker against itself while the Options page, a different
context entirely, overwrote the same key regardless — a race that looks fixed
in the worker's own code and is not. The fix is upstream of the lock: **the
service worker is the only writer.** Options mutates bindings by messaging the
worker (`service-bind` / `service-unbind`, routed in `service-worker/report-routes.ts`)
rather than writing `chrome.storage` directly, and the worker serialises its
own writes with `createWriteChain()` inside `service-binding-store.ts`. Reads
stay direct from either context — `chrome.storage` is shared, and a stale read
costs nothing here. A future edit that "simplifies" Options to write storage
directly, mirroring `origin-store.ts`'s shape, silently reintroduces the lost
update; `service-binding-store.ts`'s own header comment says so at the point
of the temptation.

### Deploy readiness is a section, not a lane

It renders like a lane, through the same lane views' `findingLink` /
`safeHttpUrl` path, and is not one. Two alternatives were rejected:

- **An eighth member of `AGENT_LANES`.** Maximum reuse, but it needs an
  exemption from the C6 roster gate (see above), a fabricated `runId` for a
  store built entirely around poll cycles, and it collides by name with an
  agent upstream refuses to expose. Carving an exception into the invariant C6
  exists to enforce, to admit the one reader that is not an agent, is how that
  invariant stops meaning anything.
- **A new "direct lane" kind in `LaneState`.** Honest, and one interaction
  model. But it perturbs `AGENT_LANES`, `LANE_RULES`, `AGENT_ERRORS`,
  `agent-run-store.ts` and `agents-capability.ts` at once, each carrying its
  own exhaustiveness invariant, to serve a single synchronous non-agent read.

**Chosen:** its own panel section — `src/panel/deploy/deploy-section.ts` (the
in-page controller, mounted from `panel-in-page/page-sections.ts` via one `mountDeploySection`
call per repaint, idempotent for an unchanged `(origin, product, scope, itemId)` so
the ~20 repaints a panel session can go through neither re-ask the gateway nor
wipe a half-typed bind input) and a pure `deploy-view.ts` — rendering through
the lanes' existing views without joining `AGENT_LANES`. Nothing in the agent-lane machinery moves, no
exemption is needed, and the roster gate is never consulted because this was
never an agent. The cost, paid deliberately: expand/collapse and loading
affordances are implemented once more in `deploy-section.ts` rather than
inherited, rather than weakening a live invariant to avoid it. It surfaces on
`pr` and `build` only (`DEPLOY_SURFACES`), because only those carry a
repo-level `scope` a binding can be keyed by — a dashboard's `home` resolves
to `ref: ""` by construction and has nothing to key a binding by, `file` has
the coordinates but a pre-deploy verdict on a single source file is judged
noise rather than a missing feature.

### The gap rule: a zero count with a gap is not "all clear"

`PreflightVerdict` has two values, `"ok" | "warn"` — there is no third. The
gateway counts findings: `warn` means that a check found something, or (since
C11.1) that the deploy risk reached the owner's threshold, covered in the next
section. Whether a check could run at all travels in its `gap` instead, and an
`ok` can sit on top of three of them: a service with only a Jenkins pipeline
and no PagerDuty mapping gets exactly that. So **`count: 0` with any gap on a
check means "could not evaluate" — never "all clear", and never "0 problems
found".** `verdictLine` (`src/panel/deploy/deploy-view.ts`) asks this first,
whatever the verdict: when every check is gapped and none found anything, the
line reads *"Could not evaluate `<service>` — see below,"* never a checkmark. A
gap on some checks leaves the gateway's `ok` standing, with the reason below it.

**A gap beside findings hides nothing.** `unknown_mergeable_state` and
`ci_not_evaluable` say that a check could run only in part: one pull request
conflicts, others have no known state. `renderCheck` then shows the count, the
gap sentence and the findings; only a gap with a zero count replaces the count.

Every `PreflightGap` member renders through `GAP_NOTE`, a `Record` rather than a
switch with a `satisfies never` backstop: a `Record` is provably exhaustive by
deleting an arm and watching the build go red, and it leaves no permanently
unreachable line for the coverage gate to count against the change — a
`switch` with a backstop compiles just as safely but pays that cost.

**A gap this version does not know degrades one check, never the envelope.**
The gap union is open upstream — it has already been split once (F24) — so
`parseGap` maps any *string* outside `PREFLIGHT_GAPS` to `UNRECOGNISED_GAP`
(`src/shared/deploy.ts`), a client-only member that is never on the wire and is
kept distinct from `null`. Rejecting the whole envelope instead, which is what
a strict parse does, would take the entire verdict dark the day the gateway
adds another reason — including the two checks that answered perfectly well.
A gap of the wrong *type* is a different thing: that is a shape violation, not
a newer vocabulary, and still rejects the check. `GAP_NOTE` carries a sentence
for the unrecognised member like any other, because a gapped check that says
nothing renders as a bare label under a zero — the "all clear" this whole rule
exists to prevent.

### The risk block is advisory, and parsed to fail soft (C11.1)

The same `GET /v1/preflight/deploy` answer can carry an optional `risk` block
(upstream `packages/gateway/src/preflight/deploy-risk.ts`): a level, a
one-line `why`, four factors with their evidence, the owner's
`[preflight.risk] fail_at`, and `verdict_escalated`. It rides the response the
worker already fetches and is parsed inside `parseDeployPreflight` — no second
fetch and no new message kind.

**Two shapes, two guards.** The worker hands the panel its *parsed* result
(camelCase, tagged factor ids), not the wire body. `isDeployPreflightResponse`
does re-run `parseDeployPreflight`, but over a parsed `risk` the wire parser
finds no `verdict_escalated`, returns no member, and so would accept *any*
value there. The parsed block therefore has its own guard, `isDeployRisk`
(`src/shared/deploy.ts`), and a message whose `risk` fails it is rejected. The
same re-parse is harmless for the checks, whose parsed and wire shapes
coincide; it is not for any member the parser renames.

**A bad advisory never costs the verdict.** `parseDeployRisk` returning `null`
makes the member *absent*, never the envelope `null`. The split is the gap
rule's: a value of the wrong *type* is a broken shape and rejects (the whole
block, or that one factor, which is counted in `unreadableFactors` so the view
can say "N factors could not be read"); an unfamiliar *string* is a newer
vocabulary and degrades visibly — a level becomes the client-only
`"unrecognised"`, a factor id is kept as `{ known: false, value }` and shown
as "Other factor". A factor whose wire `known` is false is forced to
`"unknown"` whatever level it claims. Text is capped at `RISK_TEXT_MAX` and
only the first `RISK_FACTORS_MAX` raw entries are read.

**`unknown` never reads as clear.** It renders as "not enough data", in the
muted tone; `low` renders in the plain body colour, deliberately not the
verdict's `--ok` accent, so a low risk is never a second green light. The
gateway's `why` and evidence are rendered verbatim through `textContent` —
not rewritten, not parsed, never linked.

**The verdict is the gateway's.** The client never derives a verdict from the
risk. When `verdict_escalated` is true the gateway has already turned a clean
`ok` into `warn`, and `verdictLine` says so. Its arms run in a fixed order —
every-check-gapped, then `ok`, then counted problems, then escalation, then
some-check-gapped ("could not fully evaluate"), then a "sent no reason this
version can read" line — because "no blockers found" is a
claim about checks and is only true when they ran clean. The old fall-through,
"0 things to look at before deploying", can no longer be produced.

The escalation sentence says why in the gateway's own terms: "No blockers found
for `<service>`, but deploy risk is `<level>` right now — your gateway is set to
warn at `<failAt>`." When CI was not checked (`basis: "none"`) it adds "but CI
was not checked," — an answer about `HEAD` is never repeated as clear — and an
escalation with no `fail_at` (a contradictory payload) ends "warn on risk"
rather than on a blank. The risk lives only in the deploy section: it is not on
the DORA page, in the popup or a palette row of its own (the palette's "Deploy
readiness" row opens the section that now contains it).

### The DORA page: a headline from `/dora`, a trend from `/stats`

The page (`src/dora/`) answers *how is this service delivering?* for a service
the user has bound, from two public read-only routes, and it exists to show its
own uncertainty rather than a confident-looking number nobody should trust.

**Two routes, each doing what the other cannot.** `GET /v1/metrics/dora` takes
`since` and no `until`, so one call is one window ending now; its sample is the
whole window, which makes it the robust figure, and it is the **headline**.
`GET /v1/metrics/stats` (Nimbus#1493, gateway v7.19.0) serves one metric per
call as a genuine bucketed series, but each bucket holds only a slice of the
events, so its per-bucket values are thin — the **trend** is direction, never
the figure. Stitching the nested `/dora` windows (7d, 30d, 90d, all ending now)
into a line was ruled out for that reason: it would draw a slope between three
readings of the same metric at different resolutions. `/stats` is what makes a
real series expressible, so the page asks it for the line and asks `/dora` for
the number, and the two never swap roles. The routes name the four DORA
metrics differently (snake_case keys, kebab-case ids, `lead_time_for_changes`
versus `lead-time`); `DELIVERY_ROWS` in `src/shared/dora.ts` is a `Record` over
the envelope's keys that pairs them, so a fifth upstream metric is a type error
rather than a row that silently never renders.

**Ranges are 4, 13 and 26 weeks, and `RANGES` is the one table.** Upstream
buckets walk backward from now and the **oldest bucket absorbs the remainder**:
a window the bucket does not divide ends in a short first point, which on a
count metric reads as a false dip. Every range therefore divides exactly
(28d/2d, 91d/7d, 182d/14d). `RANGES` in `src/shared/dora.ts` is the only place
those numbers live — the page reads its labels from it, the worker its
parameters — and the page sends a range *name*, never milliseconds. The message
guards test `range` and `metric` by membership in the real lists
(`DORA_RANGES`, `STATS_METRIC_IDS`), not `typeof === "string"`.

**Seven independently fallible reads.** A render issues one `dora-metrics` and
six `metrics-stats` messages concurrently. Each read has its own `.then` that
paints its own row the moment it settles, so a slow read holds nothing
hostage. `Promise.allSettled` over the same seven promises is awaited only
afterwards, to decide the two page-level states — every read `not_paired` →
"This browser isn't paired with a Nimbus gateway yet." with an Open Options
button, and every read `unreachable` → "Can't reach your Nimbus gateway.", each
in place of the rows. The two stay apart because their remedies differ: pair
the browser, or check the gateway. A timeout that cuts a body off mid-read is
`unreachable` too, not `malformed` — the gateway stopped answering. A **generation
counter**, captured when the reads are issued and compared in every
continuation, discards a reply belonging to an earlier service or range, so a
slow stale read never overwrites a newer one. With no service selected a range
click only repaints the range buttons and issues no reads.

**Honesty rules.**

- **`null` is a gap, never a zero.** A `null` headline is "—" plus the gap
  sentence; a `null` trend point breaks the line and draws a hollow baseline
  marker whose `<title>` names its period and gap.
- **The y-axis starts at zero and has no floor.** The scale is never
  `value / max` (a flat-zero series would be `NaN`), and it is not clamped to a
  minimum of 1: a `ratio` lives in 0–1, and a floor of 1 would flatten every
  change-failure-rate trend onto the baseline.
- **A gap is listed once per row, with its coverage.** "Too few events to
  report a value — 4 of 13 weeks" is one line, not thirteen; an Activity row's
  total states "N of 13 weeks reported". A series-wide reason is one line too:
  an all-null series puts its top gap's coverage on the "No trend:" line instead
  of listing it again, and a gap that is the headline's own and covers every
  bucket is not repeated under it.
- **The count metrics' zero arrives as `value: null, gap: "low_sample"`.** The
  client never reinterprets it as `0`; the `low_sample` sentence is written to
  cover it ("none, or fewer than three"). The same `Record<NonNullable<StatsGap>,
  string>` rule as `GAP_NOTE` applies: no switch, no unreachable backstop.
- **One gap parser serves both routes**, and an unknown gap *string* degrades
  only that point or headline to `UNRECOGNISED_GAP`; a gap of the wrong *type*
  rejects the envelope. The parsers build new objects field by field, and
  reject a service or metric other than the one requested, more than 400
  points, a non-finite number, or `start_ms >= end_ms`.

**The last-touch footnote.** The four wrapped DORA metrics bucket on the
item's `modified_at` — last touch, not event time — so a PR or incident can
land in a later bucket than it happened, and one exactly on a boundary can be
counted in two. The four Delivery rows' trends carry one footnote saying so.
`pr-merges` and `incidents-opened` bucket on true event time and do not carry
it.

**A 404 on `/v1/metrics/stats` is the capability signal, with no version
floor.** The status ladder maps 404 to `unsupported`, and the page then shows
"Trends need a newer Nimbus gateway." once and hides **every** trend of that
selection — including any that had already loaded — while the headlines stay.
A 400 is `refused` and shows nothing extra (the gateway's 400 text names `nimbus.toml` internals and is
never shown). On the headline route the 400 for an unknown service is `unknown_service`, which
every delivery row says. A thrown fetch, a timeout, another non-2xx or a malformed body
fails only that row.

**`open-dora`, not a link to `dora.html`.** The panel is a content script: it
cannot call `chrome.tabs.create`, and an `<a href="chrome-extension://…">` from
a web page needs `dora.html` declared web-accessible, which would let any site
probe for the extension. So "Delivery metrics for `<id>` →" is a `<button>`
that sends `open-dora`; the worker validates the id with `sendableId` and opens
`dora.html?service=<id>`. It has **no reply**, on the `cue-open` precedent —
the route opens the tab and returns `false`, the panel sends it as
`void sendMessage(…).catch(() => undefined)`, and a reply type would be a
shape no caller reads. The DORA and deploy kinds are entries of the report routes
(`service-worker/report-routes.ts`). A service id in `?service=` is honoured even when no
binding names it: a binding is a convenience for the picker, not a permission,
and the gateway refuses an unknown service (a 400 on every DORA route since
v11.23.2; before that the headline route answered `unknown_service` gaps).

## Pre-review (N8.1)

On a recognised `pr` page the panel shows a **Pre-review** section: files that
usually change together with this PR's files (each with its example PRs linked),
the owner's own past review notes on the repository and the terms those reviews
keep raising, how big this PR is in **lines** against comparable merged PRs, and
the brief's gaps. It reads `POST /v1/prereview { url }` (Nimbus#2260, gateway
v11.25.0), loads on its own when the panel mounts, like deploy readiness, and
renders the **typed** `brief`, never the gateway's `markdown` field — a markdown
→ HTML path in a page DOM is an XSS surface this client has never had, and it
would lose the links. Nothing is posted to the pull request. Where it lives:
`src/background/prereview-client.ts` / `prereview-handlers.ts` /
`prereview-pref.ts`, `src/shared/prereview.ts`, and `src/panel/prereview/`
(controller, pure view, CSS) mounted into the panel's `prereviewHost` (see
"The panel body is five permanent hosts" in [The command palette (3.1)](#the-command-palette-31)).

**A section, not a lane — for the same reasons deploy readiness is one.**
Pre-review is not an `agents.*` method, is not in the `GET /v1/agents` roster,
and answers synchronously with no run id. Making it a lane would need a roster
exemption and a fabricated run, exactly the cost
[Deploy readiness is a section, not a lane](#deploy-readiness-is-a-section-not-a-lane)
already declined.

**Its own scope, not `agents`.** The gateway puts the route under a `prereview`
scope because the brief quotes the owner's own past review text — more personal
than an agent's answer about a page. It is a read over POST like
`/v1/clips/related`, not an I13 write. `prereview` is not in the gateway's
`LEGACY_SCOPES`, so no browser holds it until the owner runs
`nimbus clip scopes <label> --set …,prereview`. The client never asks for it at
pairing time; it only explains the gap: a 403 goes through the shared
`scopeRefusal` + `withLabel` steps, and the section shows one quiet line,
"Pre-review needs a separate grant.", with the pasteable command behind a
disclosure. That hint is rendered by `src/panel/scope-hint.ts`, which the
Incident record section shares with its own lead line and dismiss message.

**A 404 is two different answers, told apart by the body.** A current gateway
answers a miss as JSON `{ error: "unresolved", reason, detail }` — `404
not_indexed`, `409 ambiguous`, `422 not_a_pr`, `400 unresolvable_url` — and the
section turns each into plain words (`not_indexed` names
`nimbus connector sync <service>`). A gateway older than v11.25.0 answers the
route with a plain 404 and no such body: `unsupported`, and the section renders
**nothing** — no heading, no error. There is no version floor; the route's
presence is the capability signal, as for `resolve-file` and `resolve-ids`. An
`unresolved` body whose `reason` is outside the four is `malformed`, never a
widened `string`. The client's route-specific arms (`unresolved`, 429) run before
the shared `scopedRouteFailure`, which is called last, and a body that stalls
past `PREREVIEW_TIMEOUT_MS` (10 s, like deploy readiness) is detected by
`signal.aborted` after `readJson` and reads `timeout`, not `malformed`.

**The worker re-recognises the page.** The panel's `prereview` message carries
only `pageUrl`. `handlePrereview` re-runs `recognise(pageUrl, origins)` and only
a `pr` recognition reaches the gateway — and what it sends is that recognition's
`resolveUrl`, never the content script's raw URL; anything else answers
`not_a_pr_page` with no request, and the section stays silent. This is the same
gate `handleResolve`, `handleFetch` and the agent lanes apply.

**The brief type is mirrored by hand.** `PrereviewBrief` is gateway-local
upstream (`packages/gateway/src/agents/_lib/prreview-types.ts`); the SDK carries
nothing for it. `src/shared/prereview.ts` copies it field for field and
`parsePrereviewBrief` validates every field the view reads, rebuilds the object
instead of passing the input through, and requires `kind: "pr_prereview"` and
`agentVersion: 1` — an unknown version is `malformed`, not best effort. `GapNote`
still comes type-only through `findings.ts`, validated with `gapNotesFrom`, so
the SDK keeps one import site. It is the second hand-mirrored type after
`oncall`'s (N8.2's `IncidentView` is the third). Taking them from the SDK is a
`ROADMAP.md` ecosystem item: the SDK publishes `OncallBrief` already, while this
type and the incident record have to move there first.

**Untrusted text, linked only through the link rule.** Review-note bodies are
set with `textContent`, whitespace-collapsed and capped at `PREREVIEW_NOTE_MAX`
(280 characters, ending in `…`). PR URLs go through `findingLink`
([What can be linked, and what cannot](#what-can-be-linked-and-what-cannot-46)):
`null` or a non-http(s) URL is plain text. A thin answer says it is thin: a PR
whose files are not indexed, or whose file list was truncated, never reads as
"no co-changes".

**Dismissal suppresses the rendering, never the request.** "Don't show this
again" on the scope line sends `prereview-dismiss`; the worker owns the flag
(`prereview-pref.ts`, default and fail-safe *not* dismissed, so an unreadable
value shows the hint) and the `insufficient_scope` reply carries `dismissed`, so
the panel never touches storage. The request is still sent on every mount, so a
scope granted later shows the brief with no extra step. Only the scope refusal
is suppressible — a granted pre-review that then misses, times out or comes back
malformed still says so. Options' trust stage has
`#prereview-hint-toggle` ("Explain when pre-review needs a separate grant") to
bring the hint back.
## Incident records (N8.2, N8.7, N8.8)

On a recognised PagerDuty `incident` page, a Sentry issue page (N8.7) and a
Monte Carlo alert page (N8.8), the panel shows an **Incident record**
section: the gateway's assembled record for that alert — its status, severity
and open time, the service it is bound to (or why it is unbound), the last
deployment before it opened with the PR and CI run behind it, incidents open at
the same time, earlier incidents on the same service, the record's gaps, and any
source too stale to trust. It reads `GET /v1/incidents?url=<resolveUrl>`
(Nimbus#2260, gateway v11.25.0) and loads on its own when the panel mounts, like
pre-review. Where it lives: `src/background/incident-client.ts` /
`incident-handlers.ts` / `incidents-hint-pref.ts`, `src/shared/incident.ts`, and
`src/panel/incident/` (controller, pure view, CSS) mounted into the panel's
`incidentHost`. The gateway assembles records for five trigger types (PagerDuty
incidents, Sentry issues, JSM alerts, Monte Carlo and Bigeye tests); this client
recognises three of them. JSM and Bigeye are `ROADMAP.md` items, and they wait
on the gateway: those connectors store no item URL, because neither vendor
documents a page URL for one, so no page can resolve to one.

**Which pages carry a record is a registry fact.** `ProductRule.incidentRecordKind`
names the one surface kind on which a product's pages are triggers — PagerDuty
declares `incident`, Sentry and Monte Carlo `issue` — and `hasIncidentRecord`
(`src/shared/recognise/index.ts`) is the one gate, read by the worker
(`handleIncident`, before any request) and by the panel (before mounting the
section). A Sentry issue is recognised as an `issue`, not an `incident`: its
header reads "Sentry issue · 4711", and its lanes are an issue's — `why`,
`expert`, `ownership` — never `oncall`, whose HTTP arm needs a PagerDuty
incident id and would refuse on every Sentry page.

**How a Sentry page reaches its record.** The route resolves the page through
the resolver ladder of `/v1/items/resolve` (exact key, query stripped, up to
three trailing segments trimmed), and a Sentry issue's key is its API
`permalink`, which Sentry's own code mints as `https://<org>.sentry.io/issues/<id>/`
on sentry.io (customer domains) and `<url-prefix>/organizations/<org>/issues/<id>/`
on a self-hosted install. The recogniser (`src/shared/recognise/sentry.ts`)
accepts both shapes, needs a numeric id (which is what refuses the issue
stream's named views, saved searches and short ids), and sends the issue root:
its match consumes the sub-path (`events/<eventId>/<tab>/`, legacy drawer paths
up to four segments deep — one past the ladder's bound), so only the query
string is left for the ladder to strip. Both shapes are accepted on either kind
of host, since the matcher sees segments, not the host; on `<org>.sentry.io` the
`/organizations/<org>/…` form is a miss only until Sentry's front end rewrites it
to `/issues/…`. Feedback issues (permalink `/issues/feedback/?feedbackSlug=…`,
not told apart from the feedback list by path) and `/share/issue/…` links are
not recognised: neither is an issue's `/issues/<id>/` permalink, so neither could
resolve. The apex `sentry.io` is not recognised —
it redirects every org-scoped page to the org's subdomain. The `*.sentry.io`
suffix excludes Sentry's `RESERVED_ORGANIZATION_SLUGS` (mirrored from
`src/sentry/constants.py`) plus `status`, admits a one-label tenant only, and
declares no minimum label length, because Sentry documents none. A self-hosted Sentry is added in Options and
granted page access there, like any self-hosted product; no manifest change.

**How a Monte Carlo page reaches its record.** Since gateway v12.9.0
(Nimbus#2436) the Monte Carlo connector stores each alert as
`https://getmontecarlo.com/alerts/<uuid>` — lower-case, no query — the page
Monte Carlo's own webhook payloads link (`?utm_source=webhook`) and its data
exports name `ALERT_URL`. The recogniser (`src/shared/recognise/montecarlo.ts`)
is an exact-origin rule on `https://getmontecarlo.com`, the only UI host Monte
Carlo documents, so every subdomain and lookalike is refused by `matchOrigin`
with no extra guard; it is SaaS only, so not in the self-hosted picker. It needs
the same UUID pattern the gateway's mapper does, lower-cases it (the ladder is
case-sensitive and the gateway stores lower case — Jira's rule in reverse), and
consumes any sub-path, so the gateway is asked about the alert root plus the
original query. The kind is `issue`, for Sentry's reason — the `oncall` lane
needs a PagerDuty incident — but the header reads "Monte Carlo alert · <uuid>",
because that is what Monte Carlo calls it (`labelFor`'s one-product noun
override, as "GitLab MR"). It is not a new `alert` kind: that would add a
`SURFACE_KINDS` member every `Record<SurfaceKind, …>` and lane map must spell,
for a lane set identical to `issue`'s — the kinds name what the client does with
a page, not the vendor's noun. Only `path` and `ref` are lower-cased;
`matchedPath` keeps the address bar's case, or `recognise()`'s prefix test would
fail on every upper-case UUID. On v12.8.0 the route exists but no Monte Carlo item
has a page, so every Monte Carlo page reads `not_indexed` — a sync cannot help
there, and after the upgrade the next sync gives a row stored earlier its key;
the client cannot
tell that gateway from a current one on this route and does not try, so the
floor is stated in the README and the store listing instead. An older gateway
is silent, as on any other incident page.

**A section, not a lane** — for the reasons pre-review is one: not an `agents.*`
method, not in the roster, answered synchronously with no run id. It renders the
**typed** record, never the gateway's `markdown`, and it does not render the
record's on-call lane (the `oncall` lane already serves that page), its chat,
data and history lanes, or the binding's `via`. Read-only: nothing on the page
acknowledges, resolves or remediates.

**Its own `incidents` scope, and why not `data`.** The route shipped under
`data`, which also opens every item's full body, `/v1/people` and `/v1/audit`;
the 2026-11-30 decision to decline `data` stands. The owner chose (2026-12-13) a
narrow `incidents` scope instead, added in Nimbus#2426 (gateway v12.8.0): it adds `incidents` to `API_SCOPES` (not to
`LEGACY_SCOPES`) and moves the route to it. Like `prereview`, no browser holds it
until the owner runs `nimbus clip scopes <label> --set …,incidents`; the client
never asks at pairing time, only explains a gap.

**A 403 that names `data` is not a gap to explain.** A gateway between v11.25.0
and v12.8.0, the release of the `incidents` scope, still guards the route with `data`. The
client reads that 403's gap after its route-specific arms, and when `required` is
`data` the answer is `unsupported` — the section stays silent, exactly as on a
gateway with no route at all — so the browser never prompts anyone to grant
`data`. Any other 403 goes through the shared `scopeRefusal` + `withLabel` steps
and becomes the scope hint.

**The other answers.** 200 → the record; `409 ambiguous` → "matches more than one
item" (no candidate picker); a `404 { error: "not_found", reason }` is a miss
told in words per reason (`not_indexed` names the sync command and, as on
pre-review, re-asks once when a later header names the item; `not_a_trigger`,
`not_assembled` — neutral, records are built only for qualifying severities —
and `unresolvable_url`); a reason outside those four is `malformed`. A 404 that
is `data_disabled` or carries no recognisable body is `unsupported`: silent, no
version floor, presence is the capability signal. 400 / 405 / 500 are
`server_error`, 429 `rate_limited`, and a body that stalls past
`INCIDENT_TIMEOUT_MS` (10 s) reads `timeout`, checked by `signal.aborted` after
every body read.

**The worker re-recognises the page.** The panel's `incident` message carries
only `pageUrl`; `handleIncident` re-runs `recognise` and only a recognition
`hasIncidentRecord` admits (a PagerDuty `incident`, a Sentry or Monte Carlo `issue`) reaches
the gateway, sending its `resolveUrl`. Anything else answers
`not_an_incident_page` with no request. The kinds route through their own
`incidentRoutes` slice, beside `prereviewRoutes`.

**The third hand-mirrored type, behind two parsers.** `IncidentRecordV1` is
gateway-local upstream (`packages/gateway/src/incident/incident-record-types.ts`).
`src/shared/incident.ts` mirrors **only the parts rendered** as `IncidentView`,
under the gateway's own field names; the rest is ignored when present, never
checked. `parseIncidentResponseBody` reads the HTTP envelope and requires
`record.schema === 1` (anything else is "couldn't read this record", never a
half-rendered one); `parseIncidentView` guards the message boundary
(`isIncidentResponse`) just as strictly. Both run the same field validators and
rebuild the view rather than return their input. Closed unions are enforced
only where they change rendered text (trigger status, time basis,
`unboundReason`, each lane's `skipped` reason); `GapNote` still comes type-only
through `findings.ts`. Moving it into the SDK is part of the `ROADMAP.md` ecosystem
item on these hand-mirrored types.

**Honest about what it did not see.** A lane the gateway skipped says why
(`unbound` → needs a bound service; `no_open_time` → the open time is unknown),
never "nothing found". An open time first seen by sync says so, an unknown one
says so, and freshness lists only sources not connected, never synced, or last
synced over 24 hours ago (`INCIDENT_STALE_MS`). Record text is set with
`textContent`; a URL becomes a link only through `findingLink`.

**Dismissal suppresses the rendering, never the request** — pre-review's rule,
with its own flag: "Don't show this again" sends `incidents-hint-dismiss`, the
worker owns `incidents-hint-dismissed` (`incidents-hint-pref.ts`, unreadable →
shown), and the `insufficient_scope` reply carries `dismissed`. Options' trust
stage has `#incidents-hint-toggle` ("Explain when the incident record needs a
separate grant") to bring it back, separate from `#prereview-hint-toggle`.

## Research briefs

One question across several tabs you have open, answered by the gateway reading
them together. It is the first capability here whose input is a *set* of pages
rather than the page you are on, and that shapes almost every decision below.

**Its own page, not a panel lane.** The panel deliberately pins the one page it
was opened on, so its header and its lanes can never describe different items. A
brief spans many tabs, so a lane would fight that invariant rather than extend
it. The popup was ruled out on a harder mechanic: it is destroyed on blur, and a
run outlives it. So `brief.html` is a normal extension page, reached from a popup
button and an Options link — both click-driven, deliberately not a `commands`
entry (see C1.5 on why a hotkey-only capability can vanish silently).

**"Ask about this page" (Phase 1.1) is a third way in, from the palette.** (The
panel answers the same question in place — see "Asking about one page from the
panel (1.1)" below.) The
row sends `AskPageRequest` — no payload; the worker takes the tab from
`sender.tabId` — and the worker opens `brief.html?tab=<id>`. It needs no page
access: the palette opens only from its keyboard command, which grants
`activeTab` for that tab, and `listCandidateTabs` names (and `captureTab` can
read) any tab whose URL the extension can see, so the page is already a
pickable source on the brief page. The grant lasts until the tab navigates or
closes; a discarded background tab and a single-page app that changes its own
URL end it too, and both surface as an ordinary failed capture. `brief.ts`
reads `?tab=` once (`parseAskTab`: a canonical positive integer or nothing),
and inside the first `loadTabs()`, before its paint, selects the **row that
covers** that tab — whole-page, since the user asked about the page — rather
than `tab:<id>`: the composer shows one row per URL and a page with passages
renders as a passages row, so a hard-coded id would be swept by `paint()`. It
opens and focuses the question box, and never re-applies on a later reload. A
tab that can no longer be read gets a status notice, not an error.

**The staged protocol.** Five routes, in order: `POST /v1/briefs` (create) →
`POST /v1/briefs/{id}/sources` once per tab (feed) → `POST /v1/briefs/{id}/run` →
`GET /v1/briefs/{id}` (poll) → `POST /v1/briefs/{id}/save`. `src/background/brief-client.ts`
owns the wire; `src/background/brief-handlers.ts` owns the order.

**Every picked tab is declared at create, even the ones that then fail to
capture.** `BriefRun.declared` is fixed at create and never grows, and the
gateway reports the shortfall in the report's `gaps` ("2 of 3 sources"). Capturing
first and declaring only the survivors would produce a report with no gap entry —
hiding the shortfall by routing around the contract's own honesty mechanism. The
client adds *which* tabs and *why*, which the gateway cannot know.

**The extraction cap is 200 KB, and that number is load-bearing.**
`MAX_RUN_BYTES / MAX_SOURCE_BYTES` is exactly 16, so a client that truncated at
the gateway's 256 KB per-source ceiling would fit only sixteen sources into a run
whose declared limit is twenty — the seventeenth feed refused, every time.
Upstream sized the run budget against a 200 KB client cap and says so. Asserted
by a test against the real constants, not left as a comment.

**Two different `413`s.** `payload_too_large` arrives for both an over-cap source
and a full run, distinguished only by `detail`: `source_too_large` re-cuts and
retries that one source, `run_capacity` stops feeding and runs what was already
accepted. Collapsing them would turn a run that is complete enough to answer into
what looks like a client bug.

**Truncate and declare** — the opposite of the clip path. `POST /v1/clips` has no
way to say a body was cut, so a truncated clip would be a silent lie (the defect
Nimbus#1005 actually was). `BriefSource.truncated` is a contract field, so here
the honest move is to cut and say so, and the page names the shortened sources.

**The worker is the only poller.** Live cadence is a `setTimeout` backoff in the
service worker (to a 5s ceiling, slower than the lanes' 2s because synthesis runs
for tens of seconds); `BRIEF_POLL_ALARM` is the eviction net only, and is
disarmed **only when no run is left running** — two briefs can overlap, since the
gateway allows three concurrent runs, and clearing on the first would orphan the
second. The page never polls and never calls the gateway; it sends a message and
renders what comes back. Polls honour `pairingGeneration` for the same reason
agent polls do: a poll that outlives its pairing must write nothing.

**No text captured FOR a run is ever persisted.** `BriefSource.body` built from
an open tab is ephemeral by contract ("never written to disk"), and this client
must not hold what the gateway refuses to hold. `chrome.storage.local` gets the
run record (id, question, declared url/title, phase) and the disclosure log —
asserted by tests that grep the whole store. For the same reason briefs are
**never queued**: the offline queue persists payloads, and there is nothing
here it may persist. A passage (below) is the one deliberate exception: it is
captured *before* any run exists, by the user's own gesture, and must survive
a closed tab — so it is the one piece of source text this client holds **ahead
of any send**. The queue's own persisted `body` is text the user already
committed to sending; a passage is text held before that moment ever arrives.

### Passages: a source collected ahead of any run

A right-click **Add to brief** on a selection stores the text immediately,
under its own `passages` key in `chrome.storage.local` — separate from the run
record above, because a passage exists before any run and is not cleared with
the run records (unpairing keeps it). A run drops only the passages it actually
sent, and only once `/run` is accepted — the moment the text left — so a run
that fails before then keeps everything (`forgetFed`, `brief-handlers.ts`).
One pure module, [`src/shared/passage.ts`](../src/shared/passage.ts),
owns every rule (grouping by fragment-stripped URL, stitching with
`PASSAGE_SEPARATOR`, every cap); [`passage-store.ts`](../src/background/passage-store.ts)
only persists what that module returns, so it cannot drift from the rules.
It differs from the offline queue's storage in one deliberate place: a failed
write **refuses** rather than evicts — the queue drops its oldest entry under
pressure, but a passage exists in exactly one place and was put there by hand,
so a refusal the user can act on beats a silent loss. The collect gesture
itself reuses `captureTab` — the same call the clip path makes — rather than
the menu click's browser-truncated `selectionText`, so a passage can never be
a silently short excerpt.

### Why there is a local disclosure log

When the log was built, the gateway's egress ledger did **not** cover a brief's
model call. `THIS_BINARY_COVERAGE.model` was `none` (`egress/egress-coverage.ts`)
— the `model` source type was declared but its appender had not landed — and
`agent-brief-egress.ts` covers `agents.*` briefs, which is a different route from
`/v1/briefs`. So `nimbus prove` showed nothing for a brief's synthesis, and
without a local record the only disclosure (`Report.synthesis`) died with the
run's 30-minute TTL.

C4.1's caution — read the gateway's record rather than keep a private one that
could quietly disagree — binds wherever a gateway record exists. For this class
none did, and a local record cannot disagree with one that was never written.

**Upstream has since closed half of that gap.** `THIS_BINARY_COVERAGE.model` is
now `per-call`: a decorator on every provider in the gateway's route table
(`egress/model-egress.ts`) appends one `model` row before each non-local
generate call, and that includes a `/v1/briefs` synthesis — so on a current
gateway `nimbus prove` does show a remote synthesis. That row names the vendor,
the model and the task, and nothing else: no question, no source list, nothing
tying it to this run. A local synthesis appends nothing, correctly, because
nothing left the machine. So the log still earns its place — it is the only
record of which question and how many sources a run sent, and the only record
of any kind against a gateway older than that change.

The log is written when `/run` is **accepted** — the moment of egress — not when
the report arrives, so a run that fails during synthesis still gets an entry: the
source text left either way. Eviction favours keeping **unsaved** runs, which is
the opposite of the intuitive rule: `brief-save.ts` persists `synthesis` as its
own metadata field on the saved item, so dropping a saved run's entry loses a
pointer, while dropping an unsaved one loses the only record anywhere. It renders
in Options stage 4 and is **not** cleared on unpair — a past egress does not
un-happen when the pairing changes.

### Also searching what Nimbus has indexed (C5.4)

`useIndex` is one boolean that travels a short, fully-typed path:
`brief-view/composer.ts`'s checkbox → `index-pref.ts` (`isIndexSearchEnabled` /
`setIndexSearchEnabled`, read on load, written on toggle) → the `useIndex`
field on the `brief-start` message (`messages.ts`) → `buildCreateBody`'s third
parameter (`shared/brief.ts`), which puts it on the `POST /v1/briefs` body. No
step in between reinterprets it; the pref store is the only place it can turn
itself off, and it does that by never turning on in the first place —
`index-pref.ts` defaults **off** and falls back **off** on a read failure,
the opposite direction from `preview-pref.ts`, because the fail-safe direction
for a control that *widens* what a run consults is "don't."

**The disclosure names a bound, not a list.** With the flag on, the gateway
searches the index during the run, over a corpus this client cannot read in
advance — so `buildBriefPreview` cannot name the items the way it names every
tab and passage. Naming a guess the finished report would then contradict
would be worse than the alternative: `INDEX_NOTICE` (`shared/preview.ts`)
states that the gateway will also search what it has indexed, that it may draw on
up to 8 items that cannot be listed before the run, and that the question text
itself is what gets searched — including that the search may send that text
to whichever embedding provider the gateway is configured to use. The report
that comes back is where enumeration belongs: every item actually used is
cited, and an indexed citation is visibly marked as such (`renderCitations`)
rather than reading like a tab the user picked.

**The egress record completes when the report does.** `brief-log.ts`'s entry is
written when `/run` is accepted, before any report exists, so it carries
`usedIndex` and nothing about what came back. When the run settles,
`settleRun` patches it with the synthesis model and `countIndexHits(report)` —
the number of **distinct** indexed items cited, so a clip quoted in three
findings counts once and the recorded number can never exceed the bound the
pre-send notice named. Options renders the count beside the marker, and only
when it was recorded: a run whose report never arrived keeps the marker without
a count rather than implying zero.

**The user-facing noun tracks the shipped gateway, not a branch.** It shipped
narrow — *your saved clips* — while the gateway still scoped the brief search
to `itemType: "web_clip"`, because `publish.yml` uploads to two public store
listings off a `v*` tag with no manual gate, so a claim that is only true of an
unmerged branch would have reached users before the behaviour did. That filter
is gone (Nimbus#1253), so the nouns widened together: the composer checkbox and
its hint, the Options toggle and its hint, `INDEX_NOTICE`, and the egress-log
line. A citation's "from your index" never moved and never needed to — a clip
*is* in your index, so it was true on both sides of the change.

The rule outlives this instance: when a client string describes gateway
behaviour, it states what the shipped gateway does. `test/unit/preview/fetch-and-brief.test.ts`
pins whichever side of that is currently true, so widening early — or failing
to widen after the gateway does — fails loudly rather than drifting.

The index widens what a brief may draw on; it does not replace what the user
chose — `POST /v1/briefs` 400s on an empty `sources` array regardless of
`useIndex`, so a brief cannot be built from the index alone, and the composer
still requires at least one picked tab or passage.

### Asking about one page from the panel (1.1)

The panel's *Ask about this page* section runs the same engine
(`handleBriefStart`) with a one-tab pick, through `brief-panel-start`. The worker
takes the tab from `sender.tabId`, never the payload, and refuses unless that
tab is still on the panel's pinned URL (`url-changed`); the pick carries that URL
too, so `resolvePick` drops the tab if it moves while the run starts.
`brief-panel-latest` reads back the newest running-or-done panel run for the
page, and is bound to the sender tab's current URL the same way — a content
script reads back only its own page's answer. Its capture is **interactive**,
unlike a brief's (the palette's row included, which opens the brief page): the
user asked from the tab they are viewing, so a video's transcript may be opened
for the answer and closed again (see "Video transcripts").

**Panel runs are never broadcast.** `panelBriefDeps` stamps every write
`surface: "panel"`, and its `onState` only starts the poll loop. The tick reads
the stored run first: a panel run is polled under `panelBriefDeps` and its end is
not broadcast; a run that is gone is dropped with no poll and no broadcast; and
an `idle` answer is never broadcast at all. A `brief-state` broadcast lands on an
open brief page and replaces what it shows, so a panel run reaching it would
overwrite the user's brief with an answer about another page. The panel polls
the stored run itself (`brief-state { id }`, once a second, a local read).

**A request is not a broadcast.** A content script's `runtime.sendMessage`
reaches every extension page, not only the worker, so the panel's poll request
`{ kind: "brief-state", id }` arrives at an open brief page too. The page acts
only on a message carrying a `state` object; before 1.1 it acted on the kind
alone, and the panel's request blanked it.

`truncated` is stored with the `running` phase, so a poll the worker resumes
after the starting call has returned still reports "shortened to fit".
`skipped` is not: it is per-attempt and only the start's reply carries it.

The question and the index choice live in the section's closure and change only
on trusted events; index search starts off every time and is never stored. Both
surfaces share `renderBriefReport` (the panel passes `save: false`) and
`briefFailureText`, so failure copy is the same words in both places.

Four decisions are not visible from the code. **The box is about the panel's
page, never context-free** (ROADMAP's non-goal): it leads with two questions that
page's kind earns (`pageQuestions`), and it always sends, and the preview always
names, that one page. It is a collapsed `<details>` shown on every header arm
(pairedness and the `briefs` scope cannot be known before asking) and never
auto-runs; on mount it only asks `brief-panel-latest` once. **Gestures are real
or nothing happens**: the question and the index checkbox live in the section's
closure, not the DOM, and an untrusted `change` is reverted, so a page script
setting `.checked` or calling `.click()` cannot turn index search on and send the
page's text to the index. Index search is off every time and unstored because a
stored egress choice flipped from inside a page's panel is the wrong default (the
panel cannot read extension storage, and it deliberately does not follow the
brief page's stored choice). **A run is reattached only while it is under way or
`done`** (`feeding` shows as running, like `running`): a `failed` one shows the
composer instead, so a stale failure never greets a fresh visit. The section also stops `keydown`/`keyup`/`keypress` at its
shadow root, as the palette does, so typing a question fires none of the host
page's single-key shortcuts.

Rejected: embedding `brief.html` in an iframe (it must be web-accessible, which
lets any site probe for the extension — the reason `open-dora` exists), and a
single-page "ask" route (none exists upstream; `nimbus ask` over HTTP is an
upstream ask, and faking one client-side would redesign the contract). The stated
bound is an ungranted site whose `activeTab` has lapsed (Firefox revokes it on
navigation): it cannot be asked about, and the failure copy says how to fix that.

### What the client cannot promise

It cannot say synthesis stays on your machine. `createBriefLlm` resolves
`[briefs].prefer_local` and falls back to remote when no local provider is
available; `GET /v1/health` reports only liveness; `/v1/admin/status` needs the
admin token this client does not hold. So the pre-run confirmation names every
source and states the uncertainty, the report's `synthesis.remote` is what
actually happened, and the model is named on its own line — because on a remote
run the banner is the gateway's `disclosure` string verbatim, and that string is
not guaranteed to name the model.

A gateway-side proposal to close this was written up **in the Nimbus repo**, not
this one — `2026-08-17-brief-synthesis-destination-design`, on a
`dev/asafgolombek/briefs-prerun-disclosure` branch that no longer exists: a
synthesis policy echoed at create, a request-side `requireLocal` that may only
tighten it, and the `model` egress class raised behind a router chokepoint. Only
the third has landed, and as a decorator on every non-local provider in the
gateway's route table rather than a chokepoint (see "Why there is a local
disclosure log" above). That records a remote synthesis after the fact; nothing
signals the destination before a run, so this section's limit still stands.

## The activity ledger (Phase C4.1)

The trust panel's first half answers "where does my data go?". The Activity page
(`src/ledger/`) answers the second half — "and what did it go and get?" — for a
client that can now cause the gateway to reach out.

Three decisions carry it.

**Nothing is stored.** `EgressDeps` (`src/background/egress-handlers.ts`) has no
writer, and a test pins its key set. Every row rendered comes from the gateway on
that read. A local copy is the one thing the design forbids, because it could
quietly disagree with the gateway's own `nimbus prove`.

**Attribution is exact label match, never inference — and only where `sourceId`
names a caller.** `partitionRows` (`src/shared/egress.ts`) splits a window into
*ours* / *other clients* / *not attributable*. What `sourceId` holds depends on
the row's `sourceType`: a client label (`http`, `sync`, `clip_fetch`), an MCP client id
(`mcp`), a session or an outside agent's `agent:<captureId>` (`task`) — or, for
every other type but `clip_fetch` (a PDF clip's token label, not read here yet), something that
is not a caller at all (a model name, a salted
chat-channel hash, a tool id, a coverage vector, a boundary hash). So: a row whose
type bears no caller is in *others*, even with a null `sourceId` (*not
attributable* presumes someone asked); and **only `http`, `sync` and `clip_fetch`
rows can be ours**, because those are the only transports this browser originates. A session,
MCP client or model that happens to share this browser's label is not this
browser, and a browser labelled `agent:…` keeps its own rows — the `agent:` prefix
is read only on `task` rows, the only ones the gateway writes it on. Timing,
destination and action class are deliberately ignored — any of them would let the
page claim a row the ledger does not attribute. The label comes from the stored `Connection`, never from the
requesting page. A current gateway writes the asking browser's label on a targeted fetch's
`sync` row. A fetch from an older gateway, with `sourceId: null`, is *not
attributable*; `actionClass` reads `method` (`items.fetch` versus `sync.run`),
which is how the page can still say a fetch was asked for by *someone* without
guessing who.

**Verification is claimed, never assumed.** "Chain verified." appears only after
`GET /v1/egress/verify` answers intact. A failed verify *request* stays distinct
from a broken chain — saying "did not verify" on a transport failure would claim
evidence we do not have. A broken chain names the first bad row when the gateway
gave one and omits the clause when it did not.

**An outcome is an annotation, not an action.** The gateway records how a fetch
ended in a SECOND row — a `source_type: "outcome"` marker naming its authorising
row by that row's `rowHash`. `splitOutcomes` takes those out of the displayed
list before `partitionRows` runs, so a marker is never listed as a row of its own
and never asked "who caused this". The marker carries a higher id than the row it
describes and the read is newest-first, so it arrives FIRST and the pair
routinely straddles a page boundary: an orphan marker is simply not rendered, and
an action whose marker is on another page reads as "Outcome not recorded" —
which, from that page's evidence, is the same thing. The page never says
"in flight"; the ledger cannot support that claim.

Counts are of ACTIONS, never rows. The gateway's `rowsTotal` includes markers —
boot markers and outcome markers alike — so the trust-panel summary counts the
partition through `countActions`, which also drops the `boot`, `prune` and
`degraded` markers that reach the partition (the gateway's own
`MARKER_SOURCE_TYPES`), and says "at least N" for both figures whenever the page
is a truncated view of the window.

**Every row is named, by what it is and who it is about.** `actionClass` maps
the gateway's source types it knows to a class (`Map`, not an object
literal, so a gateway string like `constructor` finds nothing); `actionLabel`
names it, and an unknown type is shown as `Other (<type>)`, never a bare "Other".
The CSS modifier class comes only from the closed `ActionClass`, never from
`sourceType`. The attribution cell is chosen by type: another client's label
(`http`/`sync`/`clip_fetch`), `MCP client · id`, `Outside agent · <its own label>` (read from
the payload head, never the capture id), `Model · name`, `Tool · id`, or nothing
— a session id, a chat hash and a marker's id name nobody the reader knows.
`parsePayloadHead` reads the head the gateway writes first on `task` rows —
`incident`, `agent`, `standingFire`, stripped from the action's own payload so
none can be forged — and the page shows "Incident <id>" and "Standing rule ·
<rule>" as text. A summary cut at the gateway's 256-unit cap is invalid JSON and
yields no tag, never a guess.

## The command palette (3.1)

One shortcut opens a small overlay on any injectable page. It lists what this
page can do, you pick a row with the keyboard, and the answer lands where answers
already land: the panel. **The palette is a launcher, not a second panel**: it
renders no agent output of its own, and it lists nothing that is not already a
panel lane, a panel section or a quick-clip verb. A free-text ask box is out
(Phase 5's reframe, and there is no endpoint for one); so is any palette-only
action, which includes a "Fetch this item" row, because targeted fetch is an I13
write behind the C4.2 preview and stays a panel gesture.

```text
 hotkey -> worker: openPalette(tab)
             |- restricted URL -> badge "!" (showFeedback), stop
             |- recognise(tab.url, origins) -> PaletteInit
             '- inject palette.js -> __nimbusPalette(init)
                    |- instant rows (from init): Deploy readiness, Related, Ask about this page, Clip page, Clip selection
                    |- send resolve -> add lane rows (glossary included)
                    '- Enter on a row (restore selection, remove host)
                         |- lane / deploy / related / candidates / define
                         |     -> worker: palette-intent(sender tab) -> deliverIntent
                         '- clip page / selection
                               -> worker: quick-clip(sender tab, mode) -> quickClip()
```

### One lane list, not two

The palette must offer exactly what the panel would, and the way that stays true
is that there is one pipeline, not a copy of it. The panel's "which lanes are
visible, under which titles" is pure code in `src/panel/lane-input.ts`:
`visibleLanes(ctx)` returns the AGENT lanes in `AGENT_LANES` order with their
per-surface titles and `canRun`, and `showsRelated(ctx)` says whether Related
belongs (never on `home`). The resolve response -> header -> `LaneContext` step is
shared too (`header-state.ts`, with `laneContextFrom`), including the status
sentence the header shows. `paint()` and the palette both go response -> header
-> context -> `visibleLanes`, and a parity test runs that one pipeline over every
`SURFACE_KINDS` x resolve outcome x term present/absent x chosen/none fixture
against the panel's rendered lanes.

- `visibleLanes` returns **agent lanes only**. Each caller places Related where
  its own layout wants it: the panel first, the palette after Deploy readiness.
- `LaneContext` carries `connectorHealthy` (from `gatePolicy`) instead of a second
  `gate` argument, so two surface parameters can never disagree. On `home` with an
  unhealthy connector `visibleLanes` returns nothing, glossary included, because
  that is what `paint()` has always done. Letting glossary escape that gate is a
  panel decision, not a palette one.
- A term the panel refuses (`termStateFrom`, run while the palette builds its
  context) comes back as `canRun: false`, so the glossary row renders disabled
  with the panel's own reason and `Enter` cannot send it.

**An agent run on Enter is acceptable; nothing earlier spends one.** It is the
same gesture weight as the click-to-expand that asks today, after an explicit
shortcut. Opening, moving the highlight and filtering send nothing to an agent
(the one `resolve` is a local index read), and only `Enter` or a click on a row
asks.

The palette sends its own `resolve` rather than borrowing the panel's. Opening
the palette and then picking a lane costs two loopback resolves; resolve is a
local index read with no egress, and a worker-side cache to save one would add
state for no user-visible gain.

### What the worker hands over, and the only-grow rule

`recognise()` reads the self-hosted origins from `chrome.storage`, so an injected
script cannot know the surface kind by itself. The worker (`openPalette` in
`src/background/palette-open.ts`) therefore runs `recognise(tab.url, origins)`
inside the command gesture (the activeTab grant outlives the storage await, as
`openPanel`'s lookup does) and passes the result as a `PaletteInit` through the
second `executeScript` call's `args`. That makes the surface-dependent instant
rows exact from the first frame: Related is withheld on `home`, and Deploy
readiness is decided by `deployBelongsOnSurface` plus `scope`/`origin`, exactly as
`syncDeploySection` decides it. Deploy readiness does not wait for resolve and
does not depend on its outcome, because the panel mounts the section from the
recognition alone and `/v1/preflight/deploy` is tokenless.

**Resolve only ever adds rows.** Lane rows, the glossary lane included, wait for
resolve: before it the roster is unknown (`offered` is `null`, which fails open),
so an early glossary row could vanish when a roster without it arrived. Until
then one disabled row reads "Looking up this page...". The active row on open is
the first enabled row, and it moves to the first lane when lanes arrive **unless
the user has already pressed an arrow key or typed**. Rows never jump under a user
mid-choice.

Where the panel's header has no page lanes but shows a status sentence, the
palette adds one disabled row carrying that same sentence from the shared
derivation, never re-worded. Ambiguous-with-candidates is the one case with a
next step (**Pick the item in the panel**, a `candidates` intent); ambiguous
that was truncated has no picker, so it gets the disabled "Too many matches to
choose from..." line; a file miss shows its `banner`; not-indexed shows "Not
indexed."; an unrecognised ordinary article gets no extra row, so Related and Clip
stay clean on normal pages.

### Reading an open panel

`panel.js` and `palette.js` run in the same isolated world, so the palette can ask
an open panel about itself. The panel host carries a second expando beside
`__nimbusClose`: `__nimbusPanelState()` returns `{ pinnedUrl, pinnedRecognition,
chosenId }` (`PanelHostState`, `PANEL_STATE_HOOK` in `src/shared/panel-host.ts`).
`pinnedRecognition` is the recognition the panel's own resolve carried, `null`
until that answer lands.

- **Open on this item with a pick**: `samePage(pinnedUrl, location.href)`, or
  failing that both recognitions known and `sameItem(pinnedRecognition,
  init.recognition)`. The palette feeds that candidate into the header
  derivation, matched by id against its own resolve's candidates and treated as
  no pick if it is no longer among them. Its lanes then match the open panel's,
  and it shows no "Pick the item" row for an item that has already been picked.
- **Pinned to a different item** (an SPA navigation while the panel stayed open):
  the palette lists lanes for the current page, and the panel catches up before it
  runs anything (next section).

The stale-pin rule is **by item, not by URL**, and it is the rule the panel's
own navigation watcher (`checkNavigation`) uses, so the two can never disagree.
`samePage` (also in `panel-host.ts`) is its cheap first step: it ignores the
fragment on both sides, so a `#heading` anchor or a GitHub `#issuecomment-...`
link is the same page with no round trip. A different URL can still be the same
item: GitHub's `/pull/1/files` is the PR at `/pull/1`. Re-reading on such a move
would collapse every lane, drop a candidate pick and reset the term for a move
the watcher says is no move at all. (A first version compared URLs, raw and then
fragment-insensitive; both broke same-item sub-tab navigation on the
context-menu path, which on `main` applied directly.)

### The intent hook

`__nimbusSelection` became `PANEL_INTENT_HOOK` (`__nimbusIntent`), carrying a
`PanelIntent` (`PanelSelection` lives on as the shape of its `selection` arm),
and `deliverSelection` became
`deliverIntent`: call the hook, and on a miss inject `panel.js` and call it again.
That sequence is what keeps the self-toggle from closing a panel the user is
trying to reach. The five arms:

| Intent | Meaning |
|---|---|
| `selection` (`define` / `related` / `still-used`) | the context menu's three entries, the palette's glossary row and its still-used row |
| `lane` | expand a page lane, or summon a summoned one, and ask it; never `glossary` or `janitor` |
| `deploy` | scroll to the deploy-readiness section (it already asks on mount) |
| `related` | bring the panel up with Related focused |
| `candidates` | open at the ambiguous-resolve picker |

**The glossary row sends `{kind:"selection", text, intent:"define"}`** with the
text the palette saved at mount, not a `lane` intent. An already-open panel reads
the selection only in `mount()`, so a lane intent for `glossary` would run with no
term. `applySelection(text, "define")` sets the term, opens the lane and asks, and
behaves the same on an open or a freshly mounted panel.

**Applying one (`applyIntent` in `panel-in-page/intent-router.ts`):**

- **Stale pin first, by item.** `samePage(pinnedUrl, location.href)` applies
  directly. Otherwise the panel sends `recognise` for the current URL through
  `recogniseUrl`, the watcher's own helper, and compares with `sameItem` against
  `pinnedRecognition`: the same item applies directly; a different item, or a
  recognise that reached no conclusion, parks the intent and calls `reread()`
  until the new page's header lands. An intent arriving while that recognise is
  out supersedes it (`intentSeq`). A palette lane never runs against a different
  item than the one the panel is pinned to.
- **`lane`** sets `laneOpen[lane] = true` and calls `sendAgentRun(lane)` (the
  first-expand path), only from `collapsed` or `failed`. On a freshly mounted or
  re-read panel the header has not resolved, so the intent is parked and applied
  once `loadHeader` lands; if the lane is then not visible (the page or roster
  changed between the two resolves) the panel opens normally and runs nothing. It
  never sends a run for a lane it would not show. A lane already running or done
  is expanded and scrolled to, not re-asked: the worker's run cache answers and
  `laneInFlight` guards the double-send.
- **`related`** on `home` (no Related lane) falls back to the header, as does
  `candidates` once a pick has removed the list.

**Parked-intent lifetime.** At most one. A second intent before the header lands
replaces it (the last gesture wins; runs never queue). The stale-pin path parks
the intent **before** calling `reread()`, which leaves it parked, because that
path depends on it surviving a re-read; `loadHeader` releases it on every arm,
its send-failure arm included. `teardown()` drops it.

**Focus targets**, applied when the intent is applied (including when a parked one
is released). Until then the mount-time focus on the close button stands.

| Intent | Receives focus |
|---|---|
| `lane`, `selection` (define, still-used) | that lane's `<summary>` |
| `related` | the Related lane's `<summary>` |
| `candidates` | the first candidate button |
| `deploy` | the deploy heading, `tabIndex = -1`: it has no control while it reads "Checking deploy readiness..." |
| any fallback above | the header (`.nimbus-related__heading`, also `tabIndex = -1`) |

**The panel body is five permanent hosts.** `createPanel` appends `shellHost`
(header and lanes), `deployHost`, `prereviewHost`, `incidentHost` and `askHost` to the body once,
and nothing moves them again. `paint()` rebuilds only `shellHost`; `syncDeploySection` mounts the
deploy section into `deployHost` on a deploy surface and `unmountDeploySection`
empties it anywhere else (deleting the section's idempotency key and mount token, so
a same-ctx return re-asks and a late bind from the old mount renders nothing). The
ask section (Phase 1.1) lives in `askHost`, so a lane poll never disconnects a
half-typed question: its value, focus and IME composition survive every repaint.
`syncPrereviewSection` does the same for the Pre-review section (N8.1) in
`prereviewHost`, on pull-request pages only. Its key is origin/product/ref — not
the page URL, so a PR's `/files` tab does not re-ask — and a silent outcome (an
old gateway, a dismissed scope hint, or `not_a_pr_page` — a page the worker's
own recognition does not call a pull request) empties the host but keeps the key, so the
next repaint does not ask again. It re-asks once, when a `not_indexed` answer to
an ask sent without an item id is followed by a header that now names one.
`syncIncidentSection` is its twin for the Incident record section (N8.2) in
`incidentHost`, on the pages `hasIncidentRecord` admits (a PagerDuty incident,
a Sentry issue, a Monte Carlo alert) only, with the same key, silent-keeps-key
and one-shot re-ask rules — including the re-ask evaluated when a `not_indexed`
answer lands after the header already named an item id. The rules are written
once: `src/panel/scoped-section.ts` is the controller both sections run, and
each section file is a thin wrapper handing it a spec (message kinds, guards,
renderers, its own `isNotIndexed`). The worker side shares the same way —
`src/background/scope-hint-handlers.ts` builds both `insufficient_scope`
refusals (with the hint's dismissal) and both dismiss answers.

**The focus keeper in `paint()`.** `paint()` rebuilds the shell, which drops focus
from whatever held it, and an answer repainting a moment after an intent would
throw focus back to the document. `focusKeeper()` captures the focused element
before the rebuild and `refinder()` finds its equivalent in the new render: a
lane `<summary>` by lane id, a candidate button by position. Focus in the deploy,
pre-review, incident or ask host is left alone — those hosts are not rebuilt. It runs for any focus on those elements, not only
the one an intent placed, so it also holds focus across repaints after an
ordinary user click. It restores with `preventScroll`, so an unrelated answer
landing never yanks a reader back to the lane. Any other focused element is
kept only while it is still connected after the rebuild (`refinder` returns it
as is); one the rebuild removed is not chased.

Two behaviours the intent path fixed that predate it, both recorded under
`CHANGELOG.md`'s Fixed: `relatedSelection` makes the trailing selection-less
`loadRelated()` keep a related selection instead of replacing it (the menu's
mount-on-miss path had the race already), and `expandLane` opens a collapsed
glossary lane when Define arrives on an open panel.

### Three messages, tabs from the sender only

`src/shared/messages/page-actions.ts` gains `PaletteIntentRequest {kind:"palette-intent",
intent}` -> `deliverIntent(sender.tabId, intent)` and `QuickClipRequest
{kind:"quick-clip", mode}` -> `quickClip(deps, mode, sender.tabId)` — and, since
Phase 1.1, `AskPageRequest {kind:"ask-page"}` -> `openExtensionPage("brief.html?tab=" +
sender.tabId)` — routed by the
palette routes (`service-worker/palette-routes.ts`). **All three take the tab from `sender.tabId`, never from the payload**,
the rule `cue-open` set, and all three refuse a sender with no tab: the palette runs in
a page, so a payload tab id would be forgeable by a hostile site, and a palette can
act only on the page it is drawn on.

The guard checks values at runtime, not just in the type: `intent.kind` is one of
the five arms, `lane` is in `AGENT_LANES` and is not the term lane, and
`selection.text` is a non-empty string of at most 8192 characters. That last is a
size bound, not a term rule: the panel stays the one place that normalises a term
and words its refusal, and an over-long selection never gets that far because the
glossary row is already disabled (see above). The handler rebuilds the intent
field by field (`rebuildIntent`) rather than passing the caller's object through.

### The overlay, and why a page cannot drive it

`palette-in-page.ts` -> `palette.js`, pure rows and key reducer in
`palette-view.ts`, inlined CSS in `palette-css.ts`; the cue/toast pattern (the
file sets `__nimbusPalette`, a second `executeScript` func, `showPalette`, calls
it). It keeps **no module-level mutable state**: every press re-evaluates the
bundle, so a top-level `let` would be reset under a palette still open. All state
lives in `mount`'s closure and every listener hangs off one `AbortController`.

- **Open shadow root, so every handler rejects `!event.isTrusted`.** Closed would
  buy nothing against an isolated-world script's real attack, which is synthesised
  input. This applies to every key and pointer handler.
- **Host trust by isolated-world expando.** `__nimbusPalette` treats a host as its
  own only if it carries the `__nimbusClose` expando this module sets. An expando
  set from the extension's isolated world is invisible to page script, so a page
  that plants `<div id="nimbus-palette-host">` cannot forge one. Its own host
  means toggle: close and stop. Anything else under the id is removed
  (`querySelectorAll`, every match, as `cue-in-page.ts` does) and the palette
  mounts fresh, so a decoy cannot swallow the first press. The panel's own
  self-toggle applies the same rule to a planted `#nimbus-related-host`.
- **Escape precedence.** The panel's Escape is a document-level capture listener.
  The palette's is a **window-level capture** listener, so it fires first and calls
  `stopImmediatePropagation()` and `preventDefault()`. One Esc closes the palette
  and leaves the panel open.
- **Pointer and focus.** `pointerdown` on the dialog is `preventDefault`ed so the
  input keeps focus and the row still exists when `click` fires. Close-on-leave is
  `focusout` closing only when `relatedTarget` is outside the shadow root, not a
  bare `blur`. `Tab` is not trapped: it closes.
- **Placement.** Top centre, about 480px wide, 16px from the edge on narrow
  viewports; to the panel's left when the panel is open at mount, unless the
  window is narrower than `BESIDE_PANEL_MIN_VIEWPORT` (572px: margin, the
  palette's 200px minimum, gap, panel), where it centres over both rather than
  run off the left edge. Checking once at
  mount is enough: anything that opens or closes the panel afterwards moves focus
  out of the palette, which closes it.
- **The selection survives the palette.** Focusing the input collapses the page
  selection, and `quick-clip` (`runCapture` reads `window.getSelection()` in the
  page) and a freshly injected panel's mount snapshot both read it afterwards. So
  at mount the palette saves the selection's Ranges and text, and before it sends
  any message it restores the ranges and removes its host. The glossary row does
  not depend on the restore (it carries the saved text). If the restore throws,
  Clip selection fails the way a lost selection already does: the "Select some
  text first." toast.
- **Focus on close** depends on how it closed. Dismissed (Esc, Tab, the toggle,
  focus leaving to nowhere) and Clip page: focus returns to the mount-time page
  element if still connected. Focus left to a page element the user chose: nothing
  else is done, since refocusing would take it back and restoring the selection
  would undo their click. Clip selection: the selection is restored and focus is
  not moved, because focusing a contenteditable can move the selection the capture
  reads. A panel intent: focus is not restored to the page (it would bounce
  page -> panel, and focusing a page input can collapse the selection just
  restored); the panel takes focus per the table above.
- **No persistence**: no recent-actions list, no storage. It also closes on a run
  and on a URL change (the cue's check).

### A restricted page fails closed, visibly

`isRestrictedUrl` is checked before injecting, and `showFeedback` with
`restricted=true` flashes the toolbar badge. The roadmap said "fail closed with a
toast"; a toast cannot be injected on exactly those pages, which is why
`feedback.ts` already falls back to the badge, so the brief was corrected rather
than met as written. When injection is rejected on a page `isRestrictedUrl` did
not catch (the Web Store, Firefox's built-in PDF viewer; Chrome's PDF viewer
accepts injection) the palette shows the same badge. **This
is palette-only**: `openPanel`'s silent `.catch`, shared by the panel's hotkey,
menu and cue, is deliberate and unchanged.

### The four-suggested-keys ceiling

Chrome caps suggested keys at four. `show_related`, `clip-page` and
`clip-selection` took three; `open_palette` (`Alt+Shift+K`, no default binding in
Chrome or Firefox and kin to the `Ctrl/Cmd+K` convention) takes the last. **A
fifth command must ship unbound**, which is why `CommandDef.suggested_key` in
`ManifestCommands` is now optional, and `manifest.test.ts` asserts at most four
commands carry one. `suggested_key` is only a suggestion (the C1.5 lesson): an
unbound palette shortcut shows as **Not set** in Options stage 2 for free, since
`shortcuts-view.ts` is driven from `getAll`. The palette is the keyboard route,
not the only one: the panel keeps its click triggers, so an unbound shortcut loses
no capability. No new permission: the command is a gesture, so activeTab covers
the injection and `store-listing.test.ts` is untouched.

That `Alt+Shift+K` actually binds on a fresh Chrome and Firefox profile, and
reaches the extension on GitHub, Jira and Confluence (which have shortcuts of
their own), is human-only and lives in `development.md`.

### Later, not now

Rows that open extension pages (the DORA page for the bound service, briefs,
activity, Options), a recent-actions memory and a "Rerun <lane>" row are cheap
once the shape exists. They wait until the v1 list has been used.

## Two state machines worth understanding

These are the parts that are easy to get subtly wrong, and where most of the
hard-won behavior lives.

### The offline retry queue

Persisted in `chrome.storage.local` via
[`clip-queue-store.ts`](../src/background/clip-queue-store.ts); drained by
[`queue-flush.ts`](../src/background/queue-flush.ts). Rules:

- **An entry leaves the queue only on success.** A failure *marks* the attempt
  (increments `attempts`, records `lastReason`) and **keeps** the entry.
- **Every mutation is a delta** applied through the serialized `updateQueue`, so a
  concurrent popup "remove" is never clobbered by the flush's own write.
- **The token is never stored in the queue** — it is re-read from the connection
  at flush time. A queued clip carries no secret.
- **Automatic flush skips what can't self-fix.** Entries whose `lastReason` is
  `invalid_request` (400) or `payload_too_large` (413) are terminal; only an
  explicit user **manual** retry attempts them again.
- **A round stops early** on `unreachable`, `unauthorized`, or `rate_limited` —
  the gateway is down, the token is dead, or the window is closed, so continuing
  just burns attempts.

Flush is triggered three ways: the periodic `chrome.alarms` tick, the cold-start
drain, and a popup retry. The two background triggers are coalesced through a
**single-flight** guard so a fresh wake can't POST the same clips twice; the popup
retry stays direct because it is user-initiated and may carry a specific `url` or
the `manual` flag. **The alarm exists only while the queue is non-empty** — there
are no idle wakeups.

### The rate-limit pause

When the gateway answers `POST /v1/clips` with `429` + `Retry-After`, we stop
flushing until that window elapses. Managed by
[`rate-limit-pause.ts`](../src/background/rate-limit-pause.ts):

- **The deadline is persisted, not held in memory.** An MV3 service worker is
  evicted after ~30s idle and every wake runs the startup drain — an in-memory
  pause would evaporate exactly when it matters.
- **It is clamped** to the gateway's own maximum `Retry-After` (120s), so a
  backwards system-clock correction can't strand a deadline far in the future and
  stall the drain forever.
- **A successful clip clears it early** — a 2xx proves a slot is free, so there's
  no reason to wait out the remainder.
- **The pause gate in `flushQueue` is the authority; the alarm is only a hint.**
  While paused, the flush alarm is re-armed to fire near the gateway's reset time
  instead of at an arbitrary point in the fixed one-minute cadence. Because that
  re-armed delay only ever *shrinks*, concurrent callers racing on stale state can
  at worst fire the alarm early — and the gate simply no-ops it.

```
        429 + Retry-After                 Retry-After elapses (alarm fires)
 RUNNING ─────────────────►  PAUSED  ──────────────────────────────►  RUNNING
   ▲                          │  (flushQueue gate returns early;         ▲
   │                          │   alarm re-armed to reset time)          │
   └──────────────────────────┘                                         │
        successful clip clears the pause early ──────────────────────────┘
```

## Why the pure core is testable

The handlers, the gateway client's status mapping, the queue-flush logic, and the
capture fallback are all **pure functions with their dependencies injected** —
`getConnection`, `postClip`, `updateQueue`, `nowMs`, and so on are passed in, not
imported. `service-worker.ts` and the modules under `service-worker/` are the *one* place that wires the real
`chrome.*`-backed implementations together; it is deliberately thin glue. That
split is why `test/unit/` (Vitest, node env; DOM tests opt into jsdom via a
docblock) can exercise the real decision logic without a browser — the seam is the
test seam.

The injected capture/panel/toast/cue scripts, the popup/options DOM and the
service-worker glue are unit-tested too — the DOM surfaces under jsdom, and
whatever registers listeners against the full `chrome.*` mock in
`test/unit/helpers/chrome-mock.ts`. What no unit test can reach — the
built extension in a real Chromium against a mock gateway — is the Playwright
suite in `test/e2e/`, and what only a human in a real browser against a real
gateway can prove is the checklist in [`development.md`](./development.md),
whose steps say which of the three covers them.

## An MV3 subtlety: synchronous listener registration

A service worker must register its event listeners **synchronously during module
evaluation** — that is what MV3 actually requires. But the startup *work* (badge
paint, context-menu registration, and a queue drain that ends in a network round
trip) must not gate worker startup, or a hung gateway would stall event dispatch.
So `service-worker.ts` registers every listener synchronously and then detaches
the startup sequence as a deliberate fire-and-forget (`void runStartupSequence()`,
marked `// NOSONAR` on that exact line). This is intentional, not a forgotten
`await`.

## The SDK seam: where this goes next

The gateway client, pairing orchestration, token store, and 429/413/offline
handling in `src/background/` are hand-rolled here — and duplicated in
`nimbus-vscode`. A proposed **Nimbus SDK** client spine would extract that into
one spec-driven package that every surface consumes via small per-runtime
adapters. It is still only a proposal: `@nimbus-dev/sdk` ships today as the
connector/extension authoring contract — this repo takes the agents' answer
types from it, type-only (see "The SDK seam is type-only, and it is enforced,
not just conventional" above) — and the SDK repo's own roadmap carries no
gateway client yet.

This repo would be that client's **first consumer and proof surface**. The
architecture above is already shaped for that migration: `gateway-client.ts`,
`handlers.ts`, and `connection-store.ts` are exactly the units such a client
would generalize, and the dependency-injection seam means they can be swapped
for SDK calls **without touching** the message routing, the capture pipeline,
or the state machines. Until one lands, this local implementation is the
reference it would generalize from — so changes here are potential upstream
contributions.

## Invariants, in one place

| # | Invariant | Enforced by |
| --- | --- | --- |
| **I6** | Loopback only — one destination, no `<all_urls>`, no remote host | Client-side, mirrors gateway I6: `src/shared/gateway.ts` origin validation + restricted `host_permissions` |
| — | Page access is opt-in (configured per origin, granted per host) and never widens the network destination | `optional_host_permissions` (inert at install) + `src/browser/permissions.ts`; `shared/origins.ts` is deliberately a separate validator from `shared/gateway.ts` |
| **I30** | Pairing is fail-closed — token minted only in an owner-opened window | Gateway; extension redeems, never assumes |
| **I13** | A targeted fetch is a WRITE (outbound provider request), gated by an explicit click and its own `fetch` scope — never fired on panel open | `src/panel/panel-in-page/fetch-flow.ts`'s `sendFetch` (button click only) + the gateway's `fetch` token scope; see [the targeted-fetch path](#the-targeted-fetch-path) |
| — | The bearer token / pairing code is never logged, never in a page DOM, never serialized into the offline queue, and absent from every response type the panel or popup can see | `noConsole` in `src/` (Biome); token held only in the SW + storage; `ConnectionResponse` has no `token` field and `flushQueue` reads it at send time |
| — | **No declared `content_scripts`.** Every in-page surface — capture, panel, toast, cue, palette — is injected on demand via `chrome.scripting`, so the extension runs on no page until something asks it to | `src/manifest/manifest.ts` declares none; `src/browser/scripting.ts` is the only injection path |
| — | **Gateway- and page-supplied strings are rendered with `textContent`, never `innerHTML`, and never through a markdown-to-HTML pass.** Every mention of `innerHTML` in `src/` is a comment saying why it is not used; there is not one assignment | `src/shared/dom.ts` is the shared builder every view goes through |
| — | An outbound link carries `rel="noopener noreferrer"`, and a URL becomes a link at all only after it parses | `src/panel/panel-view/`, `src/shared/dom.ts` |
| — | Resolution is **at-most-one**. A non-exact match is labelled a closest match, never presented as the page you are on | `resolveItemByUrl` upstream returns one item or none; the panel prints "Closest match — this page's exact URL isn't indexed" rather than silently substituting it |
| — | No `console.*` in `src/`; strict TypeScript, no `any` | `biome.json` (`noConsole`, `noExplicitAny`) + `tsc --noEmit` |
| — | The wire contract is not redesigned here | Owned by the Nimbus gateway repo; this repo builds against it |
