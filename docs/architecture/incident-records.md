# Incident records (N8.2, N8.7, N8.8)

Part of [Architecture](../architecture.md).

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
