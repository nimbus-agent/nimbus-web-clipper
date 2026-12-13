# N8.2 — Incident records on alert pages, and the `data` scope · design

**Date:** 2026-12-13 · **Roadmap item:** N8.2 (flips from `needs a scope` to shipped
with this work) · **Gateway:** `GET /v1/incidents?url=` (Nimbus#2260, gateway
**v11.25.0**) and `GET /v1/items/{id}`, both under the `data` scope.

**Stacked on** `feat/n8-1-prereview` (PR #160): it reuses N8.1's scope-hint
pattern. Rebase with `--onto main` once #160 squash-merges.

## Intent

On an incident page the first question is "what changed right before this, and
has it happened before?". The gateway already answers it: it assembles an
**incident record** per trigger — the last deployment before the incident opened,
the PR and CI run behind it, incidents open at the same time, earlier incidents on
the same service, and what it could not see. Today that record is reachable only at
the terminal. Show it on the incident page.

The record's route sits under the `data` scope. **Owner decision, 2026-12-13:** the
browser now uses `data` — chosen over asking the gateway for a narrower `incidents`
scope and over skipping N8.2. That reverses the 2026-11-30 non-goal "No `data`
scope". The same decision lets the deploy verdict's **branch read**
(`GET /v1/items/{id}`, broken since gateway v10.0.0 because it is sent tokenless)
work again, so both ship here.

## Goals

1. On a recognised **PagerDuty incident** page, the panel shows an **Incident
   record** section that loads on its own, rendering the parts of the record worth
   a glance (Approach B below).
2. `fetchItemBranch` sends the bearer token. With `data` granted, the deploy
   verdict's `target_ref` comes from the PR/build page's own branch again
   (`refBasis: "page"`).
3. Without `data`, both surfaces explain the grant with one quiet line, the
   pasteable `nimbus clip scopes <label> --set …,data` command, and **"Don't show
   this again"** — one dismissal for the `data` hint, separate from N8.1's
   pre-review dismissal.
4. ROADMAP.md, architecture.md, CLAUDE.md, CHANGELOG, README and the store listing
   say the browser uses `data` and why, with the 2026-11-30 non-goal rewritten, not
   silently deleted.

## Non-goals

- Recognising JSM alerts, Sentry issues, Monte Carlo or Bigeye pages. The gateway
  assembles records for all five trigger types; this client recognises PagerDuty
  incidents only (Jira's recogniser is `/browse/KEY` issues). Each other source is
  its own roadmap item — a new product in the recognition registry.
- Rendering the record's on-call lane (the existing on-call lane already serves
  that page), chat lane, data lane, history lane, or binding `via` details.
- Picking among candidates on a `409 ambiguous`.
- People, browse and audit views over `data` — now possible, listed on the roadmap,
  not built here.
- Any action: no acknowledge, resolve, remediate.
- Rendering the gateway's `markdown`.

## Anti-goals

- A half-rendered record. A record whose `schema` is not `1`, or whose rendered
  parts fail the guard, shows one "couldn't read this record" line — never some
  lanes and not others.
- A skipped lane shown as "nothing found". `skipped: "unbound"` /
  `"no_open_time"` says why the lane did not run.
- Calling the deploy fallback a page branch. When the branch read is refused,
  `refBasis` stays `default_branch`/`none` exactly as today.
- Any text from the record reaching `innerHTML`, or a URL becoming a link without
  `findingLink`.

## Constraints

- **Contract** (source: `Nimbus/packages/gateway/src/ipc/http-server/incident-read.ts`):
  `GET /v1/incidents?url=<page URL>`, bearer, scope `data`.
  - 200 → `{ id, version, status, assembledAtMs, record, markdown }`, where
    `record` is `IncidentRecordV1`
    (`packages/gateway/src/incident/incident-record-types.ts`).
  - `409 { error: "ambiguous", candidates, truncated }`.
  - `404 { error: "not_found", reason }`, reason ∈ `not_indexed`,
    `unresolvable_url`, `not_a_trigger`, `not_assembled`.
  - `404 { error: "data_disabled" }` — the gateway has no clip surface at all.
  - `500 { error: "record_unreadable" }`; `400 invalid_request`; `405`.
  - 403 → the shared scope-gap body.
  - A plain 404 with none of those bodies → older gateway → silent. No version
    floor: presence is the capability signal.
- `GET /v1/items/{id}` (the branch read): bearer, scope `data`; 403 on a missing
  scope; older gateways (pre-v10.0.0) answered it tokenless and ignore the header.
- `IncidentRecordV1` is gateway-local, not in `@nimbus-dev/sdk`. Mirror **only the
  parts rendered**, with a runtime parser that builds a fresh object — the third
  hand-mirrored type (after `oncall`, `PrereviewBrief`); the roadmap's SDK item
  names it.
- The worker re-recognises the page URL (as N8.1 does) and asks only for a
  recognised `incident` page's `resolveUrl`.
- Loopback only; no new permission or manifest key; no `any`, no `console`, token
  never logged.

## Approaches

| | Approach | Trade-off |
| --- | --- | --- |
| A | Mirror the whole `IncidentRecordV1`, render every lane. | Most faithful, but ~320 lines of mirrored type, and its on-call lane repeats the on-call lane already on the page. |
| **B (picked)** | Mirror and render the parts worth a glance on an alert page: trigger header, change lane, concurrent and prior incidents, gaps, freshness. Everything else is ignored by the parser. | Reviewable size; same pattern as N8.1. The terminal stays the place for the full record. |
| C | Render the gateway's `markdown`. | Markdown → HTML in a page DOM and no links. Rejected, as for N8.1. |

The owner picked **B**, and PagerDuty-only recognition for now.

Scope decision (owner, 2026-12-13): **use `data`** (picked) / ask upstream for an
`incidents` scope / skip N8.2.

## Design

### Worker

- `GATEWAY_PATHS.incidents = "/v1/incidents"` (doc comment: `data` scope, why the
  browser accepts it, presence is the capability signal).
- `src/background/incident-client.ts` — `getIncidentRecord(origin, token, url,
  doFetch)`, built from `withTimeout` + `readJson` + `scopedRouteFailure` like
  N8.1's client, with an explicit `signal.aborted` check after every body read.
  Outcomes: `ok` (parsed record + `status`, `version`, `assembledAtMs`),
  `ambiguous`, `miss` (one of the four reasons, narrowed at runtime; anything else →
  `malformed`), `unsupported` (plain 404 or `data_disabled`), `insufficient_scope`
  (+ raw gap), `unauthorized`, `rate_limited`, `unreachable`, `timeout`,
  `server_error` (incl. `record_unreadable`), `malformed`. Timeout 10 s.
- `src/background/incident-handlers.ts` — re-recognise; require `ok && kind ===
  "incident"`; then connection; then ask. The scope arm carries
  `dismissed: await isDataHintDismissed().catch(() => false)` and the labelled gap.
- `src/background/data-hint-pref.ts` — key `data-hint-dismissed`; unreadable →
  shown. A `data-hint-dismiss` message sets it (reply `ok: true | false`).
- **Branch read.** `fetchItemBranch` gains the token and maps 403 to
  `insufficient_scope` with the raw gap. `targetRefFor` keeps its fallback ladder
  unchanged, and `handleDeployPreflight`'s `ok: true` reply gains an optional
  `dataHint: { dismissed: boolean; scopeGap?: ScopeGap }`, present only when the
  branch read was refused for scope.

### The type mirror

`src/shared/incident.ts`: `IncidentView` = `{ status, version, assembledAtMs,
trigger, change, concurrent, prior, gaps, freshness }` with the gateway's own
field names and types for `TriggerBlock` (minus `assigneeCount`, `slaStatus`,
`statusRaw`, `severityRaw`, `providerId`, `firstObservedMs`), `ChangeLane`
(`DeploymentView`, `PrView`, `CiView`), `ConcurrentLane`, `PriorLane`,
`Freshness`, and `GapNote` via `src/shared/findings.ts` + `gapNotesFrom`.
`parseIncidentRecord(body: unknown): IncidentView | null` requires
`record.schema === 1`, validates every field it keeps, drops the rest, and builds
fresh objects. `TriggerStatus` and `TimeBasis` are closed unions checked at runtime.

### Panel

- `src/panel/incident/` — `incident-view.ts`, `incident-css.ts`,
  `incident-section.ts`, mounted into a fifth permanent host on `incident`
  surfaces, keyed `origin:product:ref`. The `not_indexed` → sync → one re-ask rule
  (including N8.1's re-check-on-answer fix) applies unchanged.
- The `data` scope hint is rendered by a **shared** helper extracted from N8.1's
  view (`src/panel/scope-hint.ts`: scope name, gap, dismiss callback), used by the
  pre-review section, the incident section and the deploy section — each with its
  own scope name and dismiss message. N8.1's behaviour and tests stay unchanged.
- Render order:
  1. **Header** — trigger status (open/closed/unknown), severity when known, when
     it opened (marked "as first seen by sync" when `opened.basis === "observed"`;
     "open time unknown" when `none`), the bound service or why it is unbound, and
     "record v{version}, assembled {relative time}".
  2. **What changed before it** — `skipped` → its reason in words. Else the
     deployment (linked title, environment, conclusion, "N min before it opened"),
     then its PR (linked title, merged time, +a/−d, files) and CI run (linked
     title, conclusion), each only when present; "corroborated by the change
     graph" when `graphCorrelated === true`. No deployment found → say so.
  3. **Open at the same time** — `total` and each record's source, severity,
     service, opened time (no URL in the view: plain text). Shown only when
     `total > 0` or the lane was skipped.
  4. **Before on this service** — `total` and each prior incident (linked title,
     opened, status, closed, "N actions taken" when `actions > 0`). "N more" when
     `total` exceeds the list.
  5. **Gaps** — shared `renderGaps`.
  6. **Freshness** — one line per source with `connected === false` or a
     `lastSyncMs` older than 24 h: "{service} last synced {relative}" / "not
     connected". `onCallStale` is ignored (on-call is not rendered).
- Miss copy: `not_indexed` → not in your index yet (sync hint, as N8.1);
  `not_a_trigger` → Nimbus doesn't build incident records for this page's item;
  `not_assembled` → no record assembled yet for this incident; `ambiguous` → the
  page matches more than one item; `unresolvable_url` → couldn't ask about this
  page.
- Deploy section: when the reply carries `dataHint` and it is not dismissed, the
  shared hint renders under the verdict, saying the branch could be read from the
  page with the `data` grant.

### Options

A second toggle in the trust stage, `#data-hint-toggle`, "Explain when a feature
needs the data grant", modelled on `#prereview-hint-toggle` (including the
failed-save refresh from PR #160's review fix).

### Docs and gates

- ROADMAP.md: rewrite the Non-goal "No `data` scope" → a short statement that the
  browser uses `data` since 2026-12-13, why, and what it is used for; drop the
  `needs a scope` tag's "today that is only `data`" sentence or retag; remove N8.2;
  coverage map rows for incident record (✅ panel section, PagerDuty), read one item
  (✅ branch read), browse/people/audit (`reachable` now, not built); upstream-asks:
  drop the incident-read and branch-field asks; add recogniser items for JSM alerts,
  Sentry, Monte Carlo, Bigeye.
- architecture.md: "Incident records (N8.2)" section; rewrite "What a verdict's
  branch is based on"; the shared scope hint; the third mirrored type.
- CLAUDE.md: contract paragraph (`/v1/incidents`, `GET /v1/items/{id}` now bearer
  under `data`), layout, `*-pref` count, mirrored types.
- CHANGELOG `[Unreleased]`: Added (incident record) and Fixed (deploy branch read).
- store/listing.md: a feature bullet; check the privacy/permission prose still holds
  (no permission change).
- docs/development.md: manual checklist with e2e markers; `mock-gateway.ts`
  `Scenario.incident?: { status; body }` (unset → plain 404) and an items-route
  scope-gap mode.

### Tests

Unit: client ladder (every arm, both kinds of 404, `data_disabled`, stalled bodies →
`timeout`), parser (schema ≠ 1, each kept field, extra fields dropped, fresh
object), handler (re-recognition gate, unpaired, dismissed flag, pref read failure),
branch read (token sent; 403 → hint on the deploy reply; fallback ladder unchanged),
views (each block, skipped lanes, observed/none time basis, link rule, freshness
threshold), section (key, re-ask, silent outcomes keep the key), shared hint (N8.1
tests unchanged), Options toggle. E2E: record renders on a PagerDuty incident page;
scope hint + dismiss; old gateway silent; deploy verdict uses the page branch when
the mock grants `data`.

## Left to the builder

- Exact copy within the meanings above; relative-time formatting (reuse an existing
  helper if the panel has one).
- Whether the shared hint extraction lands as its own commit first.
- Item caps for concurrent/prior lists (the gateway already caps; render what
  arrives).
