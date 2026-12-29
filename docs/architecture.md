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
documented on the pages below: page recognition, the agent lanes, targeted fetch, research
briefs, the activity page over the gateway's egress ledger, the item and file
lanes, typed lane answers with links, and deploy readiness.

It is a **thin client** over a locked HTTP contract. It talks to exactly one
place — a Nimbus gateway on `127.0.0.1` — and holds exactly one secret, the
bearer token minted at pairing. There are no cloud calls and no telemetry.

## The pages

This page has what every surface shares. The rest has pages of its own:

| Page | What it explains |
| --- | --- |
| [Discovery, connection health, and the trust panel](./architecture/discovery.md) | Finding the gateway, the health probe, a stale pairing, the stages of Options |
| [The clip pipeline](./architecture/clip-pipeline.md) | From the click to a saved clip: the two page shapes, tag memory, the preview |
| [Video transcripts](./architecture/video-transcripts.md) | YouTube's transcript panel and `<track>` captions |
| [Hard pages](./architecture/hard-pages.md) | App shells, shadow DOM, frames, and pages that are still rendering |
| [PDF capture](./architecture/pdf-capture.md) | Asking the gateway to download a PDF, and what bounds that |
| [The recognition pipeline](./architecture/recognition.md) | What this page is, whether it is in the index, and page access |
| [The targeted-fetch path](./architecture/targeted-fetch.md) | "Fetch this from GitHub", the one button that writes |
| [The ambient path](./architecture/ambient.md) | The cue on a site with "Surface automatically" on |
| [A second way into the panel](./architecture/panel-entry-points.md) | The shortcut, the context menu and the shortcut readout |
| [The agent lanes](./architecture/agent-lanes.md) | How a run is started, polled and kept; which lane appears where; the connector-health gate |
| [Lanes that take an input](./architecture/lanes-with-input.md) | The picked candidate, the glossary term, resource lanes and summoned lanes |
| [Lanes on an issue, an incident and a file](./architecture/lanes-by-page.md) | The version floor, the on-call lane, the file surface |
| [How a lane's answer is checked and shown](./architecture/lane-answers.md) | The typed answer, the SDK's types, what can be linked |
| [Deploy readiness](./architecture/deploy-readiness.md) | The verdict, the service binding, the gap rule, the risk block |
| [The DORA page](./architecture/delivery-metrics.md) | The delivery metrics of one service |
| [Pre-review](./architecture/pre-review.md) | What the panel says about a pull request before a review |
| [Incident records](./architecture/incident-records.md) | The gateway's record of an incident, a Sentry issue or a Monte Carlo alert |
| [Research briefs](./architecture/research-briefs.md) | One question across several tabs, passages, and asking about one page |
| [The activity ledger](./architecture/activity-ledger.md) | What the gateway reached out for |
| [The command palette](./architecture/command-palette.md) | The overlay, and how it opens the panel |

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
                    │  POST /v1/items/fetch  ← WRITE (targeted fetch)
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
  and path matcher, behind the one registry table; see
  [the recognition pipeline](./architecture/recognition.md)), and one module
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

## Two state machines worth understanding

These are the parts that are easy to get subtly wrong, and where most of the
hard-won behavior lives.

### The offline retry queue

Persisted in `chrome.storage.local` via
[`clip-queue-store.ts`](../src/background/clip-queue-store.ts); drained by
[`queue-flush.ts`](../src/background/queue-flush.ts). Rules:

- **A flush removes only successful entries.** A failure *marks* the attempt
  (increments `attempts`, records `lastReason`) and **keeps** the entry.
- **Saving a 51st distinct URL removes the oldest clip.** The save reports how
  many clips it displaced, including any removed to fit the storage quota.
  Only the extension popup names the oldest one, so the current page cannot
  read another page's title from the panel or toast.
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
gateway can prove is in the checklists that [`development.md`](./development.md) indexes,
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
types from it, type-only (see [The SDK seam is type-only](./architecture/lane-answers.md#the-sdk-seam-is-type-only-and-it-is-enforced-not-just-conventional))
— and the SDK repo's own roadmap carries no gateway client yet.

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
| **I13** | A targeted fetch is a WRITE (outbound provider request), gated by an explicit click and its own `fetch` scope — never fired on panel open | `src/panel/panel-in-page/fetch-flow.ts`'s `sendFetch` (button click only) + the gateway's `fetch` token scope; see [the targeted-fetch path](./architecture/targeted-fetch.md) |
| — | The bearer token / pairing code is never logged, never in a page DOM, never serialized into the offline queue, and absent from every response type the panel or popup can see | `noConsole` in `src/` (Biome); token held only in the SW + storage; `ConnectionResponse` has no `token` field and `flushQueue` reads it at send time |
| — | **No declared `content_scripts`.** Every in-page surface — capture, panel, toast, cue, palette — is injected on demand via `chrome.scripting`, so the extension runs on no page until something asks it to | `src/manifest/manifest.ts` declares none; `src/browser/scripting.ts` is the only injection path |
| — | **Gateway- and page-supplied strings are rendered with `textContent`, never `innerHTML`, and never through a markdown-to-HTML pass.** Every mention of `innerHTML` in `src/` is a comment saying why it is not used; there is not one assignment | `src/shared/dom.ts` is the shared builder every view goes through |
| — | An outbound link carries `rel="noopener noreferrer"`, and a URL becomes a link at all only after it parses | `src/panel/panel-view/`, `src/shared/dom.ts` |
| — | Resolution is **at-most-one**. A non-exact match is labelled a closest match, never presented as the page you are on | `resolveItemByUrl` upstream returns one item or none; the panel prints "Closest match — this page's exact URL isn't indexed" rather than silently substituting it |
| — | No `console.*` in `src/`; strict TypeScript, no `any` | `biome.json` (`noConsole`, `noExplicitAny`) + `tsc --noEmit` |
| — | The wire contract is not redesigned here | Owned by the Nimbus gateway repo; this repo builds against it |
