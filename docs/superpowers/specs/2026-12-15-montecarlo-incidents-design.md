# Incident records on Monte Carlo alert pages (N8.8) — design

Status: draft, 2026-12-15. Client only: no gateway change in this PR. ROADMAP § Phase N8, N8.8.
Builds on N8.2 (PagerDuty incident pages) and N8.7 (Sentry issue pages, #170), and mirrors N8.7.

## Intent

The gateway assembles an incident record for five trigger types; one is a Monte Carlo
`data_quality_test` (`packages/gateway/src/incident/trigger-sources.ts`, `TRIGGER_SOURCES`). After
this change the panel recognises a Monte Carlo alert page, names the indexed alert in its header,
and shows the same **Incident record** section, read from the same route (`GET /v1/incidents?url=`)
under the same `incidents` scope. Nothing new is asked of the owner.

## What changed upstream, and the version floor

Until gateway **v12.9.0** the Monte Carlo mapper wrote `url: null, canonicalUrl: null`, so a Monte
Carlo item had no resolve key and every page answered `404 { error: "not_found", reason:
"not_indexed" }`. Nimbus#2436 (merged 2026-12-15, released in 12.9.0 with `@nimbus-dev/connectors`
0.25.1, which carries nimbus-mcp-servers#152 — the connector now lists Monte Carlo's documented
`getAlerts`) makes the mapper store the page:

- `monteCarloIncidentPageUrl(id)` (`connectors/monte-carlo-dq-mapping.ts`) builds
  `https://getmontecarlo.com/alerts/<uuid>` from the incident id when it is a UUID, **lower-cased**
  ("Monte Carlo renders lower-case ids and the resolve key does not fold path case").
- `checkedMonteCarloAlertUrl(url, id)` accepts the connector's `Alert.url` only when it is exactly
  `https:` + host `getmontecarlo.com` (no subdomain, port or credentials) + path `/alerts/<uuid>`
  with an optional trailing slash, and the UUID equals the id case-insensitively; query and fragment
  are dropped and the result is the same string the id would build.
- The upstream test `ipc/http-server/incident-read-montecarlo.test.ts` resolves the page itself,
  `?utm_source=webhook`, `?event=<uuid>` (rung 2) and a trailing `/details` (rung 3) to the
  record, and shows a row stored before the change answering `not_indexed` until its next sync.

**Floor:** Monte Carlo incident records need gateway **12.9.0** or later. On an older gateway the
route still exists (it shipped in v11.25.0; the `incidents` scope in v12.8.0) and answers
`404 not_indexed` for every Monte Carlo page. That is already handled: the section's `not_indexed`
arm shows its sync line (`incident-view.ts`), the same answer a not-yet-synced PagerDuty incident
gets, and after upgrading, the next sync gives the stored row its key (the upstream test above), so
the line's advice is right once the gateway is current. No new client arm, no version probe — the
client never floors on version; the floor is stated in the docs and listing.

## Monte Carlo's page shape, from first-party sources

1. **Webhooks** (<https://docs.getmontecarlo.com/docs/webhooks>): both example payloads carry
   `"url": "https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c-08518f63384c?utm_source=webhook"`.
   No other UI host (`app.`, `eu.`, regional) appears; prose links are also on the apex
   (`https://getmontecarlo.com/settings/notifications`).
2. **Data exports** (<https://docs.getmontecarlo.com/docs/data-exports>): `ALERT_URL`, "Link to
   alert in UI", `https://getmontecarlo.com/alerts/...`; `EVENT_URL` is the same page with
   `?event=...` (as cited in Nimbus#2436 and the mapper's header comment).
3. **The id:** a UUID — the webhook's `alert_id` / `incident_id`, and the write tools' `UUID!`
   (mapper comment). Monte Carlo renders it lower-case.

Monte Carlo is SaaS only here: there is no self-hosted edition a user could point Nimbus at, and
no other UI host is documented, so none is invented.

## The recogniser rule

A new product `montecarlo` in `PRODUCT_IDS` and a `montecarloRule` in
`src/shared/recognise/montecarlo.ts`, registered in `RULE_BY_PRODUCT` alphabetically (after
`linear`, before `pagerduty`).

- `serviceId: "montecarlo"` — upstream's `item.service` for these rows (`MonteCarloMappedRow`).
- `name: "Monte Carlo"`, `corpus: "Monte Carlo alerts"`, `selfHostable: false`.
- **Host:** one `origin` rule, `https://getmontecarlo.com` — not a suffix rule. Monte Carlo has no
  per-tenant subdomain; every documented UI link is on the apex. An origin rule is matched by
  `matchOrigin`'s exact `url.origin` comparison, so `http://getmontecarlo.com`,
  `www.getmontecarlo.com`, `app.getmontecarlo.com`, `getmontecarlo.com.evil.com`,
  `evilgetmontecarlo.com` and a non-default port are all `unknown-host` with no extra code. It also
  derives the Options row `getmontecarlo.com` with pattern `https://getmontecarlo.com/*`, covered by
  the manifest's existing broad `optional_host_permissions` — no manifest change, no listing
  permission change.
- **Matcher:** `alerts/<id>[/…]`, where `<id>` matches
  `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$` case-insensitively — the same
  pattern the mapper's `INCIDENT_UUID` uses, so the client admits exactly the ids the gateway can
  have stored a page for. Anything else — `/`, `/alerts`, `/alerts/<not-a-uuid>`, a UUID missing a
  group, `/settings/…`, `/monitors/…`, `/incidents/<uuid>` — returns `null`
  (`unrecognised-path`).
- **Identity normalisation:** `ref` and `path` carry the **lower-cased** UUID. The ladder is
  case-sensitive and the gateway stores lower case; an upper-case address-bar UUID would miss rungs
  1–2 and rung 3 would trim the id away. This is Jira's rule in reverse (Jira upper-cases its key).
  It also makes two spellings of one alert `sameItem`.
- **Sub-path consumed** (as Sentry): `matchedPath` is the whole matched path, `path` is
  `/alerts/<uuid>`, so `recognise()` sends the alert root plus the original query string. Monte
  Carlo documents no sub-path, but nothing under the alert identifies anything the gateway stores,
  and consuming it keeps a deep path from exceeding the ladder's three-segment trim. The query
  (`?utm_source=webhook`, `?event=…`) stays for the gateway's canonicaliser and rung 2, as on every
  product.
  - `https://getmontecarlo.com/alerts/F83867B6-8F25-428B-807C-08518F63384C?utm_source=webhook` →
    `https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c-08518f63384c?utm_source=webhook` →
    canonicalised to the stored key → rung 1.
  - `…/alerts/<uuid>/` → `…/alerts/<uuid>/` (trailing slash is the canonicaliser's) → rung 1.
  - `…/alerts/<uuid>/x/y?event=e` → `…/alerts/<uuid>/?event=e` → rung 2.
  - Accepted bound, the one N8.7 accepted: `recognise()` swaps the prefix only when the raw URL
    starts with the parser-normalised matched prefix; a doubled slash (`/alerts//<UUID>`) with no
    sub-path falls back to the raw URL, upper case and all. Tab URLs are browser-normalised, the
    gateway only ever links single-slash pages, and changing the shared fallback for every product
    is out of scope.

### Kind: `issue`, header "Monte Carlo alert"

The existing kinds are `pr`, `build`, `issue`, `home`, `doc`, `incident`, `file`. The kind decides
two things: the lanes (`LANE_RULES`) and the header noun.

- **Not `incident`.** `incident` carries the `oncall` lane, whose HTTP arm needs a PagerDuty
  incident (`selectIncidentById` requires `type = 'incident'`, `agents/_lib/oncall-queries.ts`), so
  it would be offered and refuse on every Monte Carlo page — the reason N8.7 rejected it for Sentry.
- **Not a new `alert` kind.** It would add a member to `SURFACE_KINDS` that every
  `Record<SurfaceKind, …>` and lane-surface map must then spell, for a lane set identical to
  `issue`'s. The kinds name what the client does with a page, not the vendor's noun.
- **`issue`** carries exactly the item lanes that fit a trigger item with a graph entity
  (`data_quality_test` is a graph node type, `graph/relationship-graph.ts`): `why`, `expert`,
  `ownership` — never `oncall`. It is what N8.7 chose for Sentry's `error_issue`, the other
  non-PagerDuty trigger.
- **The header says what Monte Carlo says.** Monte Carlo's UI and URLs call it an alert, so the
  label is "Monte Carlo alert" rather than "Monte Carlo issue" — the same one-product noun override
  `labelFor` already makes for "GitLab MR". The header reads
  "Monte Carlo alert · f83867b6-8f25-428b-807c-08518f63384c".
- `incidentRecordKind: "issue"` — so `hasIncidentRecord` admits it, and the worker
  (`handleIncident`) and the panel (`syncIncidentSection`) need no change: N8.7 made the gate a
  registry fact for exactly this.

## Panel behaviour

Unchanged. The record guard (`src/shared/incident.ts`) reads `trigger.service` as a widened string
and nothing in `src/panel/incident/` names a vendor. Every non-record answer behaves as on PagerDuty
and Sentry. `not_assembled` is worded neutrally ("No incident record is assembled for this alert").

## Other touch points

`PRODUCT_IDS` gains `montecarlo`, so `URN_PROVIDER` (`src/shared/services.ts`) spells
`montecarlo: null` (no repo scope). The hand-written built-in lists name it: `options.html`'s
"Your sites" sentence and `surfaces-view.ts`'s empty state. Docs: `architecture.md`,
`development.md` (a step marked `e2e:incident-montecarlo` plus a human step), `ROADMAP.md`
(remove N8.8; N8.6 and N8.9 still wait on a documented page URL; the upstream-asks row narrows to
JSM and Bigeye), `CHANGELOG`, `README`, `store/listing.md` (floor wording), `CLAUDE.md`.

## Non-goals

- A Monte Carlo dashboard (`home`) surface and its service lanes.
- Any undocumented host (regional, `app.`, `www.`), the monitors or tables pages.
- The `oncall` lane on a Monte Carlo page.
- Any gateway change, new scope or manifest permission.

## Test plan

Unit (Vitest), test-first:

- `recognise.test.ts` (Monte Carlo block): the bare page → `montecarlo`/`issue`, ref the UUID,
  label "Monte Carlo alert", resolveUrl unchanged; upper-case UUID → lower-cased ref and resolveUrl;
  `?utm_source=webhook` and `?event=` kept; trailing slash kept; sub-paths → alert root plus query;
  `sameItem` across case and sub-path. Not an alert page: `/`, `/alerts`, `/alerts/`,
  `/alerts/new`, `/alerts/1234`, a UUID short one group, a UUID with a non-hex char,
  `/incidents/<uuid>`, `/monitors/<uuid>`, `/settings/notifications`. Not Monte Carlo:
  `http://getmontecarlo.com/…`, `www.`, `app.`, `eu.`, `getmontecarlo.com.evil.com`,
  `evilgetmontecarlo.com`, `getmontecarlo.co`, port 8443. `hasIncidentRecord` true on an alert.
- `recognise-registry.test.ts`: `BUILT_IN_SURFACES` (ten rows, `getmontecarlo.com` /
  `https://getmontecarlo.com/*`), `PRODUCT_SERVICE_ID`, `productName`, alphabetical keys; not
  self-hostable.
- `incident-handlers.test.ts`: an upper-case alert sub-page sends the lower-cased root plus query.
- `services.test.ts`: `repoUrn("montecarlo", …)` is null. `surfaces-view.test.ts`: ten names.
- `panel-in-page.test.ts`: the incident host mounts on a Monte Carlo alert.

E2E (`test/e2e/incident-record.e2e.ts`, new COVERS id `incident-montecarlo`): a `montecarlo`
origin seeded on the mock's loopback host under a prefix (as the PagerDuty and Sentry tests seed
theirs); an alert sub-page with an upper-case UUID and a query renders the record, the mock sees
`url=` equal to the lower-cased alert root plus the query, the header reads "Monte Carlo alert · …",
and no `oncall` lane is offered.
