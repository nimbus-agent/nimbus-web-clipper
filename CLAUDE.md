# Nimbus Companion — Claude Code Context

## What this is

**Nimbus Companion** is the published name (it was "Nimbus Web Clipper" until a
store-search collision with Nimbus Web Inc's "Web Clipper (Nimbus)" forced a
rename — see `README.md` § The name). The repo slug, package name, Sonar key,
zip names and the Firefox gecko id keep the old `nimbus-web-clipper` /
`web-clipper@…` spelling **on purpose**: they are identifiers, not branding.

`nimbus-web-clipper` is a Chrome + Firefox **MV3 browser extension** that clips
web pages (readable article — else its main section or visible text — full page,
selection, or a video's transcript) into
the user's local-first [Nimbus](https://github.com/nimbus-agent/Nimbus) index,
and surfaces related indexed items in an on-demand panel. Phases C1–C10 grew it
past clipping: it recognises the page you are on (PR / build / issue / incident
/ source file / Confluence page / product dashboard), runs the gateway's agents
against it as panel lanes — offering only the lanes the paired gateway
publishes, whenever it can say what those are, and rendering each answer's typed
findings, with links where they carry one — asks research briefs across your
open tabs, reads the gateway's egress ledger back as an activity page, and on a
PR or build page asks the gateway whether the change is safe to deploy, and
shows that service's DORA metrics with their trends; on a PR page it also shows
the gateway's pre-review brief (N8.1), and on a PagerDuty incident page the
gateway's incident record (N8.2), which it also shows on a Sentry issue page
(N8.7) and a Monte Carlo alert page (N8.8); from the command palette it also asks how your
services are doing (`excellence`, N8.5). From the popup, the hotkeys and the
clip menu — and, in Chrome, the in-page panel's Save and the command palette's
clip — a tab showing a web PDF is clipped as the PDF's text, the gateway
downloading it (`docs/architecture/pdf-capture.md`). It is a **thin client**: it
talks only to a Nimbus gateway on `127.0.0.1` over a locked HTTP contract. No
cloud calls, no telemetry.

It mirrors the `nimbus-vscode` satellite-repo template (own CI, Biome, esbuild,
Sonar, MIT) and is the browser-side **Plan B** of the web clipper; the gateway
side (**Plan A**) shipped in the Nimbus monorepo (PR #718).

## The locked HTTP contract (do NOT redesign)

The gateway surface is shipped and versioned. Build against it; don't change its
shape here.

- `POST /v1/clips` — ingest a clip. `Authorization: Bearer <paired token>`.
  Body: `{ url, canonicalUrl?, title, mode: "article"|"selection", body, tags?,
  capturedAt, source? }` — `source` is
  `{ author?, publishedAt?, siteName?, lang?, leadImage? }` and needs the
  **gateway release that added it, 2.12.0**, or later; an older gateway accepts
  the clip and drops it silently. That release is old news by now — the
  gateway's own version has since passed **7.5.0** — 2.12.0 is a floor from the
  past, not a claim about the gateway's current line.
  Returns `{ id, status: "created"|"updated" }`.
- `POST /v1/clips/pair/confirm` — redeem a 6-digit pairing code. Body `{ code }`.
  Returns `{ token, label }` (or 403 fail-closed when no pairing window is open).
- `POST /v1/clips/related` — bearer-authed read; related indexed items for the
  current page. Body `{ title?, canonicalUrl?, selection?, limit? }`.

Those three are the original surface. Phases C1–C10 added more. Most sit behind
their own token scope: `GET /v1/items/resolve` (`resolve`; its `item.branch`,
gateway v10.13.0+, is the page branch the deploy verdict checks — absent on an
older gateway, which falls back to the binding's default branch),
`GET /v1/items/resolve-file` (`resolve` too — it maps a forge file coordinate
`{service, repo, refAndPath}` to a path in the reader's own checkout. Landed
upstream in Nimbus#1447, ships after gateway 7.9.0, and its **presence is the
capability signal** — do NOT add a version floor for it),
`GET /v1/items/resolve-ids` (`resolve`, C9 — item ids back to the URLs the index
holds; its presence is the capability signal too), `GET /v1/services/resolve`
(`resolve`, C10.3 — which Nimbus service claims a repo), `POST /v1/items/fetch`
(`fetch` — an I13 **write**, it causes an outbound provider request),
`POST /v1/agents/{agent}` + `GET /v1/agents/runs/{id}` + the `GET /v1/agents`
roster C6 reads to decide which lanes to offer (`agents`), the five
`/v1/briefs` routes (`briefs`), the four `/v1/egress` reads (`egress`), and
N8.1's `POST /v1/prereview` (`prereview` — its own scope, **not** `agents`,
because the brief quotes the owner's own past review text; a read over POST like
`/v1/clips/related`, not an I13 write; released in gateway v11.25.0, and its
**presence is the capability signal** — a plain 404 without the `unresolved`
body means an older gateway, never a version floor), and N8.2's
`GET /v1/incidents?url=` (`incidents` — a narrow scope of its own, **not**
`data`: the route shipped under `data` in v11.25.0 and moved to `incidents` in
Nimbus#2426, released in gateway v12.8.0; a 403 whose gap names
`data` is a gateway in between and reads as unsupported, never a `data` prompt,
and a plain 404 means an older gateway — presence is the capability signal), and
`POST /v1/clips/pdf` (`pdf` — its own scope; the gateway, not the browser,
downloads the PDF at the URL the worker reads from the tab, Nimbus#2432, invariant
I65, released in gateway v12.8.0; a plain 404 means an older gateway — **presence
is the capability signal**, never a version floor).
Tokenless, on the gateway's public read-only table: `GET /v1/health`,
`GET /v1/connectors` (per-connector health), and C10's `GET /v1/preflight/deploy`.
`GET /v1/metrics/dora` and `GET /v1/metrics/stats` (C10.2's DORA page — the
headline and the trend) sit on that table too. This client asks for no `data`
scope and calls no `data`-scoped route.
**`src/shared/gateway.ts`'s `GATEWAY_PATHS` is the
single list — read it rather than an enumeration in a doc.** Upstream,
`clips/api-scopes.ts` sets `LEGACY_SCOPES = ["clip", "briefs"]`, so a browser
paired before scopes existed lacks `resolve` / `fetch` / `agents` / `egress` and
gets a 403 the owner clears with `nimbus clip scopes`, without re-pairing.
`prereview`, `incidents` and `pdf` are not in `LEGACY_SCOPES` either, so every
browser lacks them until the owner adds them.

Pairing: the owner runs `nimbus clip pair` on the gateway to open a short
in-memory window (TTL ~120s, attempt-capped, single-use); the extension POSTs the
printed code to `/pair/confirm` to mint a long-lived token. The gateway binds
`127.0.0.1` only (invariant **I6**); minting is fail-closed (invariant **I30**).

Reference (in the Nimbus monorepo): the gateway surface itself lives in
`packages/gateway/src/clips/` (shipped in PR #718), and the fail-closed minting
rule is the **I30** row in `docs/SECURITY-INVARIANTS.md`. (The original design
spec and gateway plan were pruned once the feature shipped — they live on in the
monorepo's git history.)

## Architecture (load-bearing)

- **Loopback-only.** The only network destination is the gateway on
  `127.0.0.1` / `localhost`. `host_permissions` is restricted to those origins —
  never `<all_urls>`, never a remote host. **Page access is a different axis:**
  `optional_host_permissions` does carry broad patterns (`http://*/*`,
  `https://*/*`), inert at install and granted per host from Options, because
  self-hosted Jira/Jenkins/Bitbucket hostnames cannot be enumerated in advance.
  A grant lets recognition read a tab's URL without a gesture; it never changes
  where the extension *sends* anything. See
  [Page access is a different axis from network access](./docs/architecture/recognition.md#page-access-is-a-different-axis-from-network-access).
- **The bearer token is the only secret.** It lives in extension storage
  (`chrome.storage`), is held by the background service worker, and is **never
  logged** and never put in the page DOM. The pairing code is likewise never
  logged.
- **Bundled, no runtime deps.** `esbuild.mjs` bundles each entry
  (`background`, `popup`, `options`, `capture`, `panel`, `toast`, `cue`,
  `brief`, `ledger`, `dora`, `palette` — `ENTRIES` there is the list) into `dist/<target>/` as
  fully-inlined IIFE. `@mozilla/readability` is a devDependency inlined into
  `capture.js`. The shipped extension has no `node_modules`. A new entry must
  also be added to `REQUIRED_FILES` in `scripts/check-build.mjs` — and a new
  page's HTML/CSS to both `HTML_CSS` in `esbuild.mjs` and `REQUIRED_FILES`
  (`build-artifacts.test.ts` compares the lists).
- **One manifest, two targets.** `src/manifest/manifest.ts` composes the MV3
  manifest per browser. Chrome → `background.service_worker`; Firefox →
  `background.scripts` + `browser_specific_settings.gecko.id`. Everything else is
  shared; a drift between targets is a type error.

## Layout

A large module is a file plus a folder of the same name: `x.ts` stays the path
everything imports, and the parts live in `x/`, private to it.

- `src/manifest/` — typed manifest compose (`composeManifest(target, version)`)
- `src/background/` — MV3 service worker: `connection-store.ts` (token store over
  `chrome.storage.local`), `gateway-client.ts` (`confirmPair`/`postClip`/
  `postRelated` fetch + timeout + status mapping), `handlers.ts` (pure
  `handlePair`/`handleClip` with injected deps), `service-worker.ts` (the
  composition root: listener registration and startup; `service-worker/` holds the
  typed route table, one route module per message family, the run polling and the
  browser-event handlers), plus the offline + quick-clip machinery: `clip-queue-store.ts`,
  `queue-flush.ts`, `rate-limit-pause.ts`, `single-flight.ts`, `quick-clip.ts`,
  `feedback.ts`; and the later surfaces — `brief-client.ts`/`brief-handlers.ts`,
  `passage-collect.ts` (the "Add to brief" gesture),
  `egress-client.ts`/`egress-handlers.ts`, `deploy-client.ts`/`deploy-handlers.ts`/`dora-handlers.ts`
  (C10), `prereview-client.ts`/`prereview-handlers.ts` (N8.1 — the handler
  re-recognises the page and sends only a `pr` page's `resolveUrl`),
  `incident-client.ts`/`incident-handlers.ts` (N8.2/N8.7/N8.8 — the same gate,
  for a page `hasIncidentRecord` admits: a PagerDuty `incident`, or a Sentry or
  Monte Carlo `issue`),
  `pdf-client.ts`/`pdf-clip.ts` (PDF capture — `postClipPdf`'s single-read reply
  ladder; `clipPdf`'s post-then-bookmark fallback and `detectPdf`),
  `agents-capability.ts` (the C6 roster gate), `item-urls.ts` (C9's item
  id → URL resolution), the `*-store.ts` persistence set (`agent-run`,
  `brief-run`, `brief-log`, `passage`, `origin`, `connector-health`,
  `service-binding`, `tag-history` — the popup's remembered tags, written only by
  the worker; `keyed-store.ts` holds the shared read guard and write chain
  — the two run stores use both, `service-binding-store.ts` and
  `tag-history-store.ts` only the chain, and
  that file's header says why the array-backed stores keep their own), the six
  `*-pref(s).ts` toggles (`preview-pref.ts`, `index-pref.ts`, `ambient-prefs.ts`,
  N8.1's `prereview-pref.ts` — the pre-review scope hint's dismissal — N8.2's
  `incidents-hint-pref.ts`, the incident record's, and `capture-shape-pref.ts` —
  the remembered "readable" / "full page" default for a page clip),
  `http-json.ts` (what the gateway clients share: the request timeout, the body
  read, the scope-gap parse and the scoped-route status ladder, plus the
  `withLabel` step the handlers apply to that gap),
  `ambient.ts`, `capture-tab.ts`, `menus.ts`, `palette-open.ts` (the palette hotkey:
  restricted-page badge, then `recognise` → `PaletteInit`)
- `src/browser/` — the thin typed seam over `chrome.*` (`storage`, `tabs`,
  `scripting`, `runtime`, `action`, `alarms`, `context-menus`, `commands`,
  `permissions`); the only place WebExtension APIs are touched directly
- `src/capture/` — page capture: `capture-in-page.ts` (injected `capture.js`,
  a video transcript / Mozilla Readability / main section / page text /
  full-page text / selection → `CaptureResult`, async) + pure `fallback.ts` (the
  bookmark, only for a page with no text), `full-page.ts` (visible text, the
  thin measure, the full-page normaliser and 200,000-character cap),
  `main-section.ts` (the page's marked main section, inside open shadow roots
  too), `composed-text.ts` (visible text read through open shadow roots in
  rendered order, `innerText` when the page has none), `dom-read.ts` (the
  prototype-safe DOM reads a hostile page cannot clobber), `settle.ts` (the wait
  for a still-rendering page, only when the first read finds nothing or a page that
  is not an article still has a thin `<main>`) and `page-meta.ts`
  (the page's own author/date/site metadata), the video transcript readers —
  `youtube-transcript.ts` (YouTube's own transcript panel, its selectors in one
  dated table in `youtube-transcript/panel.ts`), `youtube-language.ts` (YouTube transcript-menu label matching), `html5-track.ts` (a page-declared `<track>`, switched to
  `hidden` and back) and `transcript-text.ts` (cue cleaning and paragraphs); the
  page loads its own captions, the extension fetches nothing — plus the injected
  result toast (`toast-in-page.ts` → `toast.js`, pure `toast-view.ts`)
- `src/panel/` — the injected related-items + agent-lane panel (`panel-in-page.ts`
  → `panel.js`, its parts in `panel-in-page/`; pure `panel-view.ts`, its
  builders in `panel-view/`), the pure `header-state.ts` (resolve response →
  header) and `lane-input.ts` (`visibleLanes` — the one lane list the panel and the
  palette share), its per-lane typed-answer renderers in `findings/` (C8) and the
  deploy-readiness section in `deploy/` (C10), the Pre-review section in
  `prereview/` (N8.1), the Incident record section in `incident/` (N8.2, N8.7, N8.8), the
  scope hint both of those share in `scope-hint.ts`, and the "Ask about this
  page" section in `ask/` (1.1), the `excellence` answer's renderer in
  `findings/excellence-view.ts` (N8.5), plus the ambient cue
  (`cue-in-page.ts` → `cue.js`, pure `cue-view.ts`) and `related-groups.ts`
- `src/palette/` — the command palette (3.1): `palette-in-page.ts` → `palette.js`,
  pure `palette-view.ts` (rows + key reducer), `palette-css.ts`
- `src/brief/` — the research-briefs page (`brief.ts` → `brief.js` +
  `brief.html`/`brief.css`, pure `brief-view.ts`)
- `src/ledger/` — the activity page over the gateway's egress ledger (`ledger.ts`
  → `ledger.js` + `ledger.html`/`ledger.css`, pure `ledger-view.ts`)
- `src/dora/` — the DORA metrics page (C10.2): `dora.ts` → `dora.js` +
  `dora.html`/`dora.css`, pure `dora-view.ts`, `dora-format.ts`, `sparkline.ts`
- `src/popup/` — toolbar popup (clip page / clip selection + tags + status) plus the
  pure `queue-view.ts` (offline-queue manager rendering), `lookup-view.ts`
  (the never-clip-twice line) and `tag-suggestions.ts` (the recent-tag chips), and `pdf-view.ts` (the PDF
  scope guidance; the confirm lives in `src/shared/pdf-view.ts`)
- `src/options/` — options page (gateway URL + 6-digit code → pairing form) plus the
  pure views it composes: `connection-view.ts` (pairing status + unpair),
  `setup-view.ts`, `surfaces-view.ts`, `shortcuts-view.ts`,
  `brief-log-view.ts`, `ledger-summary-view.ts`, `bindings-view.ts` (the C10
  service-bindings table), `transcript-lang-view.ts` (the Transcript language
  choices)
- `src/shared/` — pure modules shared across entries (`types.ts` cross-module
  types, `clip.ts` tag parsing + payload builder, `gateway.ts` endpoints +
  loopback origin validation, `messages.ts` typed message envelope + guards,
  `queue.ts`, `pdf-view.ts` (the PDF confirm the popup and panel share), `pdf.ts` (PDF detection table, the closed `PdfClipError` →
  `{ bookmark, text }` record and the line composer), `clip-messages.ts` (the
  clip outcome wording the popup, toast and PDF lines share), `related.ts`, `incident.ts`, `excellence.ts` (the `excellence` answer's guard), `origins.ts` + `recognise/` (page recognition —
  one module per product behind a registry table), `tag-history.ts` (the one tag predicate + merge/parse of the remembered tags),
  `transcript-lang.ts` (the transcript language setting), `transcript-wording.ts` / `fallback-wording.ts` (what a transcript or a
  no-article clip is called, on every surface), `canonical.ts`,
  `preview.ts`, `brief.ts`, `passage.ts`, `egress.ts`, `panel-host.ts` (the panel/palette
  hand-off: `PanelIntent`, `PaletteInit`, `samePage`), …) —
  `ls src/shared` is the current list, not this parenthesis
- `test/unit/` — Vitest unit tests (node env; DOM tests opt into jsdom via a docblock)
- `test/e2e/` — Playwright suites (`bun run test:e2e`), run by the `e2e` job in
  `ci.yml`; `test/unit/e2e-coverage.test.ts` keeps their `COVERS` ids and
  the checklists' `<!-- e2e:<id> -->` markers (`docs/manual-verification/`) in step
- `esbuild.mjs` — build (run via `bun`, imports the TS manifest module)
- `scripts/` — `clean.mjs`, `check-build.mjs` (guards per-target completeness,
  and that no bundle pulls `@nimbus-dev/sdk` in at runtime),
  `package.mjs` (zips each target), `gen-icons.py` (reproducible extension icons),
  `gen-promo.ts` (store promo tiles), `verify-setup.ts` (drives steps 1–6 of
  `docs/manual-verification/options.md`'s "Setup that works"), `e2e/launch.ts` (the Playwright
  extension launcher), `screenshots/` (store screenshots driven against
  `mock-gateway.ts`, its routes under `mock-gateway/`, its canned replies under
  `gateway-fixtures/`)
- `docs/` — `architecture.md` is the how-it's-built reference (load-bearing
  decisions, layer map, the offline-queue + rate-limit-pause state machines, and
  an index of the one-subject pages in `docs/architecture/`) and is where a
  durable decision LIVES; `docs/superpowers/` is a workspace for work in
  flight — specs, plans and review notes are all **pruned once the feature
  ships** and live on in git history, so anything still true
  after delivery must be written into `architecture.md` or its page (or this file) BEFORE
  its spec is deleted, never left only in the spec (between features the
  directory is empty);
  `development.md` is the dev-load guide and the index of the
  manual-verification checklists (`docs/manual-verification/`), whose steps are
  labelled — as each is triaged — covered by an e2e suite, human-only, or not
  yet automated;
  `store/` holds the store listing + publishing docs
- `ROADMAP.md` (repo root) — only what is not built yet: a coverage map of the
  gateway's capabilities and whether the browser reaches each, Phase 1 (gaps the
  gateway already serves over HTTP), N-phases that follow the open Nimbus phases
  under Nimbus's own numbers, and the upstream asks. Shipped work is not listed
  there — `CHANGELOG.md` and `docs/architecture.md` hold it — and
  `doc-references.test.ts` fails on any anchor link into the roadmap that names
  no heading

## Direction

The gateway client, pairing orchestration, token store, and 429/413/offline
handling in `src/background/` are currently hand-rolled here — and duplicated in
`nimbus-vscode`. A proposed **Nimbus SDK** client spine would extract that into
one spec-driven, multi-language package that every surface consumes via small
per-runtime adapters. It is still only a proposal: `@nimbus-dev/sdk` itself
ships today — it is the connector/extension authoring contract, and this repo
takes the agents' answer types from it, type-only. Four local exceptions mirror
a gateway type by hand: `oncall`'s
`OncallBrief` (in `findings-guards/oncall.ts`), N8.1's `PrereviewBrief` (in
`src/shared/prereview.ts`) and N8.2's `IncidentView` (in
`src/shared/incident.ts` — only the parts of the gateway's `IncidentRecordV1`
the panel renders) and N8.5's `ExcellenceBrief` (in
`src/shared/excellence.ts`). The SDK publishes `OncallBrief` and `ExcellenceBrief`, not the
other two, and its repo's roadmap carries no gateway client yet. This repo would be its first consumer
and proof surface:
once such a client lands, `gateway-client.ts` / `handlers.ts` / `connection-store.ts`
get replaced by SDK calls, keeping identical behavior and invariants. Until then,
this repo's local implementation is the reference such a client would
generalize from — so treat changes to it as potential contributions upstream.

## Commands

```bash
bun install
bun run typecheck     # tsc --noEmit (strict)
bun run lint          # biome check . (src + test + scripts, per biome.json overrides)
bun run format        # biome check --write . (apply fixes)
bun run test          # vitest run
bun run test:coverage # vitest run --coverage → coverage/lcov.info (SonarCloud gate)
bun run build         # esbuild → dist/chrome + dist/firefox
bun run watch         # rebuild on save
bun run check-build   # assert each target is a complete MV3 extension (run after build)
bun run package       # zip dist/<target> → dist-zip/ for sideload/store
bun run clean         # remove dist/ + dist-zip/
bun run test:e2e      # playwright test (needs `bun run build` + browsers first)
```

CI runs `typecheck` / `lint` / `test` / `build` / `check-build` and
`web-ext lint` on the Firefox build in the `build-test` job **and** `test:e2e` in a second `e2e` job — see `ci.yml`.

Dependencies have no update bot: a maintainer bumps them in periodic bulk PRs.
`CONTRIBUTING.md` § Updating dependencies has the procedure, the versions that
must move together, why `bun audit` — not the Security tab — is the
vulnerability check, and the advisories it still reports that are held open,
each with the date it is due a re-check.

Store-asset tooling (regenerates `store/screenshots/` and `store/promo/`; not part
of the extension build): `bun run mock-gateway`, `bun run screenshots:setup`,
`bun run screenshots`, `bun run promo`.

Manual-pass automation (not in CI): `bun run verify:setup` drives steps 1–6 of
`docs/manual-verification/options.md`'s "Setup that works" against the mock gateway; steps 7–8 stay
manual and it says so on screen.

## Conventions / non-negotiables

- TypeScript **strict**; **no `any`** — use `unknown` for external/cross-boundary
  data and narrow with a type guard. Biome enforces this (`noExplicitAny`,
  `noConsole` in `src/`, `noNonNullAssertion`, …) — see `biome.json`.
- **No `console.*` in `src/`** — the extension ships to users. (Tests and
  `scripts/` may log.)
- **Never log the bearer token or the pairing code.**
- **Loopback only** — do not add a fetch destination beyond `127.0.0.1` /
  `localhost`, and do not widen `host_permissions`. The broad patterns in
  `optional_host_permissions` are page access, not a network destination: they
  are inert at install, granted per host from Options, and adding *or* removing
  any permission key fails `bun run test` until `store/listing.md`'s
  "Permission justifications" is updated to match (`store-listing.test.ts`).
- Local-first: the engine never pulls; the browser pushes. Clip ingest is
  inbound and not egress/HITL-gated (the consent moment is `nimbus clip pair`).
- WebExtension APIs (`chrome.*`) are used directly; both Chrome and Firefox
  expose the `chrome.*` namespace for MV3. Keep pure logic out of the API surface
  so it stays unit-testable.
- **Several unit tests read config and prose, not code** — so editing a workflow,
  a doc or a store file can turn `bun run test` red without a line of `src/`
  changing: `workflow-hygiene.test.ts` (every `.github/workflows/*.yml`),
  `publish-workflow.test.ts`, `build-artifacts.test.ts` (esbuild `ENTRIES` ↔
  check-build `REQUIRED_FILES`), `store-listing.test.ts`,
  `store-publishing-doc.test.ts`, `store-tooling.test.ts` (the store CLIs must
  stay devDependencies in `package.json`), `doc-references.test.ts` and
  `e2e-coverage.test.ts`. Run the suite after a docs-only change too.
- **When you change a shape, grep the sentence that described the old one.**
  Nothing gates prose. A complexity refactor once left three comments in two
  files calling a router "a fourteen-branch function", one of them directly above
  the code saying it is now four.

## Releasing

Record user-facing changes in `CHANGELOG.md` under `## [Unreleased]` as you go;
on release that heading becomes the version.

Tag-driven (`vX.Y.Z`): `publish.yml` builds, packages a zip per target, and
attaches them to a GitHub Release. The tag version is stamped into the manifest at
build time; the `version` in `package.json` is only a baseline. After the Release
is cut, the workflow's `store-chrome` / `store-firefox` jobs upload the same build
to the Chrome Web Store and Firefox AMO and submit each for review — gated on the
store credentials being configured, so a tag still cuts a Release when they are
absent. The one-time store bootstrap (accounts, first manual submission, and the
seven secrets of the `release` environment — environment-scoped, not
repository-wide) is documented in `store/publishing.md` — and is done, so the
next tag uploads to both stores.
