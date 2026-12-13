# N8.2 — Incident records on alert pages · design

**Date:** 2026-12-13 · **Roadmap item:** N8.2 · **Gateway:** `GET /v1/incidents?url=`
(Nimbus#2260, gateway v11.25.0, today under `data`) moving to a new narrow
**`incidents`** scope in a companion Nimbus PR; `GET /v1/items/resolve`'s
`item.branch` (Nimbus#1836, gateway v10.13.0, under `resolve`).

**Stacked on** `feat/n8-1-prereview` (PR #160): it reuses N8.1's scope-hint
pattern. Rebase onto the latest #160 head now (it carries two review fixes this
design relies on), and `--onto main` once #160 squash-merges.

## Intent

On an incident page the first question is "what changed right before this, and has
it happened before?". The gateway already answers it: it assembles an **incident
record** per trigger — the last deployment before the incident opened, the PR and
CI run behind it, incidents open at the same time, earlier incidents on the same
service, and what it could not see. Today that record is reachable only at the
terminal. Show it on the incident page.

## The scope decision (owner, 2026-12-13)

The record's route shipped under `data`, which reaches every item body,
`/v1/people` and `/v1/audit`. Three options were weighed: accept `data`, ask the
gateway for a narrow `incidents` scope, or skip. `data` was chosen first, on the
premise that it would also repair the deploy verdict's branch read. That premise
was wrong — the gateway has returned `item.branch` from `GET /v1/items/resolve`
under `resolve` since v10.13.0, precisely so a client need not hold `data` — and
the owner switched to the **narrow `incidents` scope**. The 2026-11-30 non-goal
"No `data` scope" stands unchanged.

So this is cross-repo:

- **Nimbus** (companion PR, separate worktree): add `incidents` to `API_SCOPES`
  (not to `LEGACY_SCOPES`), move `GET /v1/incidents` from `data` to `incidents` in
  `HTTP_ROUTE_AUTH`, update the scoped-read gate fixture and the docs that list
  scopes. The design and plan for that side live in the Nimbus worktree's
  git-ignored `.superpowers/`.
- **This repo**: the incident section, plus the branch-read fix, which needs no
  gateway change at all.

## Goals

1. On a recognised **PagerDuty incident** page, the panel shows an **Incident
   record** section that loads on its own and renders the parts of the record worth
   a glance (Approach B).
2. Without the `incidents` scope, the section shows one quiet line, the pasteable
   `nimbus clip scopes <label> --set …,incidents` command, and **"Don't show this
   again"** — its own dismissal, separate from N8.1's.
3. **Deploy branch fix.** The deploy verdict's `target_ref` comes from the page's
   own branch again, read from `item.branch` on the resolve answer the panel
   already has — no new request, no new scope, no hint.
4. ROADMAP.md, architecture.md, CLAUDE.md, CHANGELOG, README and the store listing
   are current; the upstream ask for a narrow incident read becomes "proposed in
   Nimbus#<n>" and the branch-field ask is removed as already granted.

## Non-goals

- Using `data` for anything.
- Recognising JSM alerts, Sentry issues, Monte Carlo or Bigeye pages (the gateway
  assembles records for all five trigger types; this client recognises PagerDuty
  incidents only). Each becomes its own roadmap item.
- Rendering the record's on-call lane (the existing on-call lane serves that page),
  chat, data and history lanes, or binding `via` details.
- Picking among candidates on a `409 ambiguous`.
- Any action: no acknowledge, resolve, remediate.
- Rendering the gateway's `markdown`.

## Anti-goals

- A half-rendered record: a record whose `schema` is not `1`, or whose kept parts
  fail the parser, shows one "couldn't read this record" line.
- A skipped lane shown as "nothing found": every lane with a `skipped` reason says
  why it did not run.
- Prompting a user to grant `data`. A gateway that still guards the route with
  `data` (v11.25.0 up to the companion release) is treated as not supporting the
  section — silent — never as a reason to ask for `data`.
- Any record text reaching `innerHTML`, or a URL becoming a link without
  `findingLink`.

## Constraints

- **Contract** (source: `Nimbus/packages/gateway/src/ipc/http-server/incident-read.ts`):
  `GET /v1/incidents?url=<resolveUrl>`, bearer, scope `incidents` (after the
  companion PR; `data` before it).
  - 200 → `{ id, version, status, assembledAtMs, record, markdown }`; `record` is
    `IncidentRecordV1` (`packages/gateway/src/incident/incident-record-types.ts`).
  - `409 { error: "ambiguous", candidates, truncated }`.
  - `404 { error: "not_found", reason }`, reason ∈ `not_indexed`,
    `unresolvable_url`, `not_a_trigger`, `not_assembled`.
  - `404 { error: "data_disabled" }` — no clip surface on the gateway.
  - `500 { error: "record_unreadable" }`; `400 invalid_request`; `405`.
  - 403 → the shared scope-gap body `{ required, granted }`.
  - A plain 404 with none of those bodies → older gateway → silent. No version
    floor: presence is the capability signal.
  - **A 403 whose gap says `required: "data"`** → a gateway between v11.25.0 and the
    companion release → silent (`unsupported`), never a `data` prompt.
- `item.branch` on the resolve answer: optional string; absent when the indexed row
  has none.
- `IncidentRecordV1` is gateway-local. Mirror **only the parts rendered**, with a
  runtime parser that builds fresh objects — the third hand-mirrored type (after
  `oncall` and `PrereviewBrief`); the roadmap's SDK item names it.
- The worker re-recognises the page URL (as N8.1 does) and asks only for a
  recognised `incident` page's `resolveUrl`.
- Loopback only; no new permission or manifest key; no `any`, no `console`, token
  never logged.

## Approaches

| | Approach | Trade-off |
| --- | --- | --- |
| A | Mirror the whole `IncidentRecordV1`, render every lane. | ~320 lines of mirrored type; its on-call lane repeats the on-call lane already on the page. |
| **B (picked)** | Mirror and render the parts worth a glance: trigger header + binding, change lane, concurrent and prior incidents, gaps, freshness. The parser ignores everything else. | Reviewable size; N8.1's pattern. The terminal stays the place for the full record. |
| C | Render the gateway's `markdown`. | Markdown → HTML in a page DOM, no links. Rejected, as for N8.1. |

The owner picked **B**, PagerDuty-only recognition, and the narrow `incidents`
scope.

## Design

### Worker

- `GATEWAY_PATHS.incidents = "/v1/incidents"` (doc comment: `incidents` scope, the
  `data`-gap rule, presence is the capability signal).
- `src/background/incident-client.ts` — `getIncidentRecord(origin, token, url,
  doFetch)`, built from `withTimeout` + `readJson` + `scopedRouteFailure` like
  N8.1's client, with an explicit `signal.aborted` → `timeout` check after every
  body read (409 and 403 included). Ladder:
  - 200 → `parseIncidentResponseBody(body)` → `ok` with an `IncidentView`, or
    `malformed`.
  - 409 → body `error === "ambiguous"` → `ambiguous`; else `server_error`.
  - 404 → `not_found` with a reason in the union → `miss`; reason outside it →
    `malformed`; `data_disabled` or no recognisable body → `unsupported`.
  - 400 / 405 / 500 → `server_error`.
  - 429 → `rate_limited`.
  - Last, `scopedRouteFailure`: 401 → `unauthorized`; 403 → if the parsed gap's
    `required === "data"` → `unsupported`, else `insufficient_scope` (+ raw gap).
  - Fetch rejection → `unreachable` (or `timeout` if aborted). Timeout 10 s.
- `src/background/incident-handlers.ts` — re-recognise; require `ok && kind ===
  "incident"` (else `not_an_incident_page`); then connection (else `unpaired`);
  then ask. The scope arm carries `dismissed: await
  deps.isHintDismissed().catch(() => false)` and the labelled gap. Routed by its
  own `routeIncident` in `service-worker.ts` (not inside `routeDeploy`, which is at
  Sonar's S3776 ceiling).
- `src/background/incidents-hint-pref.ts` — key `incidents-hint-dismissed`;
  unreadable → shown. An `incidents-hint-dismiss` message sets it; reply
  `{ ok: true } | { ok: false }`.

### The type mirror and the two parsers

`src/shared/incident.ts`:

- `IncidentView` = `{ status, version, assembledAtMs, trigger, binding, change,
  concurrent, prior, gaps, freshness }`, using the gateway's own field names and
  types:
  - `trigger`: `TriggerBlock` minus `providerId`, `statusRaw`, `severityRaw`,
    `firstObservedMs`, `assigneeCount`, `slaStatus`.
  - `binding`: `{ bound, service, unboundReason }` — `unboundReason` ∈
    `"excluded" | "unknown" | "metadata_unreadable" | null` (all three, checked at
    runtime); `via` dropped.
  - `change`: `ChangeLane` with `DeploymentView`, `PrView`, `CiView`.
  - `concurrent`: `ConcurrentLane`; `prior`: `PriorLane` incl. `skipped`,
    `PriorView`'s nullable `openedAtMs` / `closedAtMs` and `closedBasis`.
  - `freshness`: `Freshness` minus `onCallStale`.
  - `gaps` via `src/shared/findings.ts` + `gapNotesFrom`.
  - `TriggerStatus` and `TimeBasis` are closed unions checked at runtime.
- `parseIncidentResponseBody(body: unknown): IncidentView | null` — the HTTP
  envelope (`record.schema === 1`) → view.
- `parseIncidentView(v: unknown): IncidentView | null` — the message-boundary guard
  used by `isIncidentResponse` in `messages.ts`, as strict as the HTTP one. The two
  share field validators; neither returns its input.

### Panel

- `src/panel/incident/` — `incident-view.ts`, `incident-css.ts`,
  `incident-section.ts`, mounted into a fifth permanent host on `incident`
  surfaces, keyed `origin:product:ref`. N8.1's `not_indexed` → sync → one re-ask
  rule applies, **including PR #160's fix** (the host keeps the latest ctx and
  re-evaluates the rule when a `not_indexed` answer lands). Silent outcomes keep
  the key.
- The scope hint is rendered by a **shared** helper extracted from N8.1's view
  (`src/panel/scope-hint.ts`: scope name, labelled gap, dismiss callback), used by
  the pre-review and incident sections, each with its own scope name and dismiss
  message. N8.1's behaviour and tests stay unchanged.
- Render order:
  1. **Header** — trigger status (open / closed / unknown), severity when known,
     opened time ("as first seen by sync" when `opened.basis === "observed"`,
     "open time unknown" when `none`), the bound service or, when unbound, why
     (`excluded` → excluded from incident binding; `unknown` → no service matched;
     `metadata_unreadable` → the item's metadata couldn't be read), and "record
     v{version}, assembled {relative time}".
  2. **What changed before it** — `skipped` → its reason in words (`unbound` →
     needs a bound service; `no_open_time` → the open time is unknown). Else the
     deployment (linked title, environment, conclusion, "N min before it opened"),
     its PR (linked title, merged time, +a/−d, files) and CI run (linked title,
     conclusion), each only when present; "corroborated by the change graph" when
     `graphCorrelated === true`; no deployment → "No deployment found before it
     opened."
  3. **Open at the same time** — `skipped` → reason; `total > 0` → each record's
     source, severity, service, opened time (plain text; the view carries no URL);
     `total === 0` → omitted.
  4. **Before on this service** — `skipped` → reason; `total === 0` → "No earlier
     incidents on this service."; else each prior incident (linked title, opened
     or "open time unknown", status, closed time marked "as seen by sync" when
     `closedBasis === "observed"`, "N actions taken" when `actions > 0`) and
     "N more" when `total` exceeds the list.
  5. **Gaps** — shared `renderGaps`.
  6. **Freshness** — one line per row with `connected === false` ("{service} not
     connected"), `connected && lastSyncMs === null` ("{service} never synced"), or
     `lastSyncMs` older than 24 h ("{service} last synced {relative}").
- Miss copy: `not_indexed` → not in your index yet (sync hint, as N8.1);
  `not_a_trigger` → Nimbus doesn't build incident records for this page's item;
  `not_assembled` → "No incident record is assembled for this alert." (neutral —
  records are built only for qualifying severities, P1 by default);
  `ambiguous` → the page matches more than one item; `unresolvable_url` →
  couldn't ask about this page.

### Deploy branch fix

- The resolve parse (`parseItem` in `gateway-client.ts`) gains `item.branch?:
  string`: **omitted** — never a reason to reject the item — when absent, empty or
  longer than `MAX_BRANCH_LEN`. `isResolvedItem` in `messages.ts` guards the same
  optional field with the same rule.
- `DeployCtx` replaces `itemId?` with `targetRef?: string`; `ctxKey` includes
  `ctx.targetRef ?? ""` so a resolve that lands after the first mount re-asks with
  the page branch; `ask()` sends `targetRef` on `deploy-preflight`.
  `syncDeploySection` reads it as `shown.kind === "resolved" ? shown.item.branch :
  undefined` (spread-omit).
- `DeployPreflightRequest.itemId` and `targetRefFor`'s `req.itemId` rung are
  removed; `isDeployPreflightRequest` checks only that `targetRef` is a string, and an
  over-long one reaches the handler, which falls back to the binding's default branch rather than reaching
  `fetchPreflight` as `malformed`.
- `fetchItemBranch` and its `GET /v1/items/{id}` call are **removed**, with
  `GATEWAY_PATHS.items`, the mock's `GET /v1/items/{id}` route, `ITEM_WITH_BRANCH`,
  `Scenario.item` and their `mock-gateway.test.ts` assertion: tokenless, the call only
  ever answered pre-v10 gateways, and resolve carries the branch on every gateway
  from v10.13.0. Pre-v10.13 gateways fall back to the binding's default branch, as
  they do today on v10+.
- Docs: rewrite architecture.md § "What a verdict's branch is based on", and every
  other `GET /v1/items/{id}` citation there (the layer diagram, the tokenless-routes
  prose — add `GET /v1/incidents` to the diagram); CLAUDE.md's `GET /v1/items/{id}`
  sentence goes.

### Options

`#incidents-hint-toggle`, "Explain when the incident record needs a separate
grant", modelled on `#prereview-hint-toggle` including PR #160's failed-save
refresh.

### Docs and gates

- ROADMAP.md: re-check against the gateway; remove N8.2 (or mark it waiting on the
  companion release if that PR has not merged when this ships); coverage map rows
  for the incident record (✅ panel section, PagerDuty) and read-one-item (the
  branch now comes from resolve); upstream-asks: the narrow incident read →
  "proposed in Nimbus#<n>", the branch-field ask removed as granted in v10.13.0;
  add recogniser items for JSM alerts, Sentry, Monte Carlo, Bigeye; fix N12.3's
  "later the incident record (N8.2)" sentence; keep "needs a scope" accurate.
- architecture.md: "Incident records (N8.2)" section (section not lane, the
  `incidents` scope and why not `data`, the `data`-gap rule, two parsers, shared
  hint); the branch section rewrite; the third mirrored type.
- CLAUDE.md: contract paragraph (`/v1/incidents` under `incidents`; the
  `GET /v1/items/{id}` sentence removed; `item.branch` on resolve), layout,
  `*-pref` count, mirrored types.
- CHANGELOG `[Unreleased]`: Added (incident record) and Fixed (deploy verdict reads
  the page's branch again).
- store/listing.md: feature bullet; no permission change. The version floor names
  the companion gateway release **if it is tagged** when the docs task runs;
  otherwise the floor is left as is, the bullet says the record needs a gateway
  that offers the `incidents` scope, and bumping the floor becomes a line in the PR
  body's release checklist.
- docs/development.md: manual checklist with e2e markers kept 1:1 with `COVERS`;
  `mock-gateway.ts` `Scenario.incident?: { status; body }` matched as
  `GET /v1/incidents` **before** the mock's non-POST 405 gate, answering a plain 404
  when unset (so the existing PagerDuty suites, e.g. `oncall-lane.e2e.ts`, see an
  old gateway, not a 405); `item.branch` in a resolve fixture.

### Tests

Unit: client ladder (every arm, both 404 kinds, `data_disabled`, the `data`-gap
403 → `unsupported`, stalled bodies → `timeout`); both parsers (schema ≠ 1, each
kept field, all three `unboundReason`s, extra fields dropped, fresh objects);
handler (re-recognition gate, unpaired, dismissed flag, pref read failure); views
(each block, every `skipped`, observed/none bases, prior `total === 0`, link rule,
freshness threshold); section (key, re-ask incl. the #160 race, silent outcomes
keep the key); shared hint (N8.1 tests unchanged); Options toggle incl. failed
save; deploy (`item.branch` → `targetRef`, `refBasis: "page"`; absent → fallback
unchanged). E2E: record renders on a PagerDuty incident page; scope hint + dismiss;
old gateway silent; a `data`-gap 403 silent; deploy verdict uses the page branch.

## Left to the builder

- Exact copy within the meanings above; relative-time formatting (reuse a panel
  helper if one exists).
- Whether the shared hint extraction lands as its own commit first.
- Item caps for concurrent/prior lists (the gateway already caps).

## Review dispositions

Antigravity (2026-12-13), each verified against source:

| # | Finding | Disposition |
| --- | --- | --- |
| 1 | Branch is on `/v1/items/resolve` under `resolve` | **Fixed — and it changed the scope decision**: verified Nimbus#1836 (v10.13.0); owner switched to the narrow `incidents` scope |
| 2 | `data` consent disclosure | **Moot** — the browser no longer uses `data` |
| 3 | `binding` missing from the view | **Fixed** |
| 4 | #160 review fixes absent from the base | **Fixed** — rebase onto #160's head before building; both fixes named |
| 5 | Prior lane `skipped` / `total === 0` / nullable times | **Fixed** |
| 6 | 401 stale-marking and hint dismissal in the deploy section | **Moot** — the deploy section gets no hint and no `data` call |
| 7 | HTTP vs message-boundary parser | **Fixed** — two parsers |
| 8 | Roadmap stale lines; `routeDeploy` S3776 | **Fixed** — named lines; own `routeIncident` |
| 9 | 409 body check; `not_assembled` copy | **Fixed** |

Antigravity round 2 (2026-12-13, both specs): deploy ctx/key/guard wiring and
over-long branch handling (**fixed**); mock `GET /v1/items/{id}` removal and the GET
incidents route ahead of the 405 gate (**fixed**); never-synced freshness row
(**fixed**); missed architecture.md citations (**fixed**); listing version floor
before the gateway tag exists (**fixed**, conditional rule). Gateway-side findings
are dispositioned in the companion design.
