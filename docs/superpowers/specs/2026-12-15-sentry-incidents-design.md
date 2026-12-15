# Incident records on Sentry issue pages (N8.7) — design

Status: draft, 2026-12-15, revised after review. Client only: no gateway change. ROADMAP § Phase N8, N8.7.
Builds on N8.2 (the incident record on PagerDuty incident pages).

## Intent

The gateway assembles an incident record for five trigger types; one of them is a Sentry
`error_issue` (`packages/gateway/src/incident/trigger-sources.ts`). N8.2 shows that record on a
PagerDuty incident page. After this change the panel recognises a Sentry issue page — on
`sentry.io` and on a self-hosted Sentry — names the indexed issue in its header, and shows the
same **Incident record** section, read from the same route (`GET /v1/incidents?url=`) under the
same `incidents` scope (gateway v12.8.0+). Nothing new is asked of the gateway or of the owner.

## How the gateway matches a page to the issue

`/v1/incidents?url=` resolves through the resolver ladder of `/v1/items/resolve`
(Nimbus `packages/gateway/src/index/resolve-by-url.ts`): rung 1 the exact key, rung 2 the key
with every query parameter dropped, rung 3 up to three trailing path segments trimmed (a trimmed
match must be unique). Every key is `canonicalizeUrl` output (`util/url-canonical.ts`): fragment
dropped, `utm_*`/click ids dropped, a trailing slash dropped on a non-root path; host and path
case are left as the URL parser leaves them.

Each Sentry issue's key is the canonicalised `canonical_url ?? url`, and the Sentry connector
stores the API's issue `permalink` in both (`connectors/sentry-issue-mapping.ts`). Sentry
projects are also indexed (`type: "project"`) but with `url: null`, so no project row can
collide with an issue's key. So the question is exactly: **what does `permalink` look like, and
which address-bar URLs ladder onto it?**

## Sentry's URL shapes, from first-party sources

Sentry is open source, so its own server and router code is the first-party reference; the API
reference's example payload is older than customer domains and is cited only for the field.

1. **`permalink` is `Group.get_absolute_url()`.** The issue serializer's `permalink` field
   ("URL of the issue in Sentry") is built by `_get_permalink`, which returns
   `obj.get_absolute_url()` — `src/sentry/api/serializers/models/group.py`
   (<https://github.com/getsentry/sentry/blob/master/src/sentry/api/serializers/models/group.py>).
   The API reference documents the field on the issue list endpoints
   (<https://docs.sentry.io/api/events/list-a-projects-issues/>).
2. **`get_absolute_url` builds `/organizations/<org>/issues/<id>/`** and hands it to
   `organization.absolute_url` — `src/sentry/models/group.py`
   (<https://github.com/getsentry/sentry/blob/master/src/sentry/models/group.py>). `<id>` is
   the group's integer primary key. A feedback issue is the exception: its permalink is
   `/issues/feedback/?feedbackSlug=…&project=…`, not `/issues/<id>/`. The gateway does sync it
   (as `error_issue`, like every Sentry issue), but its page cannot be told apart from the
   feedback list by path, so it is out of scope.
3. **`absolute_url` rewrites the path when customer domains are on.**
   `organization_absolute_url` in `src/sentry/organizations/absolute_url.py`
   (<https://github.com/getsentry/sentry/blob/master/src/sentry/organizations/absolute_url.py>):
   with `has_customer_domain`, `/organizations/<slug>/<rest>` becomes `/<rest>` and the base
   becomes the org's own URL (`SENTRY_ORGANIZATION_URL_TEMPLATE`, i.e. `https://<org>.sentry.io`).
   `has_customer_domain()` is true whenever the `system:multi-region` feature is on — which is
   sentry.io. Without it the base is `system.url-prefix` and the path is unchanged.

   So the stored permalink is:
   - **sentry.io (SaaS):** `https://<org>.sentry.io/issues/<id>/` — key
     `https://<org>.sentry.io/issues/<id>`. The gateway's own test fixture has this shape
     (`sentry-issue-mapping.test.ts`: `https://acme.sentry.io/issues/4711/`).
   - **self-hosted:** `<url-prefix>/organizations/<org>/issues/<id>/` — key without the slash.
4. **The legacy SaaS path redirects.** On `sentry.io` itself (no subdomain), a request whose
   route carries an organization slug is answered with a redirect to that organization's domain
   (`resolve_redirect_url`, "react_page.redirect.orgdomain", in
   `src/sentry/web/frontend/react_page.py`
   — <https://github.com/getsentry/sentry/blob/master/src/sentry/web/frontend/react_page.py>),
   and on a customer domain the front end rewrites `/organizations/:orgId/issues/…` to
   `/issues/…` (`static/app/utils/withDomainRedirect.tsx`
   — <https://github.com/getsentry/sentry/blob/master/static/app/utils/withDomainRedirect.tsx>).
   So `https://sentry.io/organizations/<org>/issues/<id>/` is never where the tab settles.
5. **The issue page's sub-paths** (`static/app/router/routes.tsx`
   — <https://github.com/getsentry/sentry/blob/master/static/app/router/routes.tsx>, and the tab
   table `TabPaths` in `static/app/views/issueDetails/types.tsx`
   — <https://github.com/getsentry/sentry/blob/master/static/app/views/issueDetails/types.tsx>):
   under `issues/`, the child `:groupId/` carries the tabs `''`, `events/`, `replays/`,
   `open-periods/`, `uptime-checks/`, `check-ins/`, `autofix/`, `feedback/`, `attachments/`, and
   `events/:eventId/` carries the same tabs again; legacy drawer paths (`activity/`, `merged/`,
   `similar/`, `tags/`, `tags/:tagKey/`, …) redirect into a query-param drawer. Drawers and
   filters live in the query string (`?project=…&query=…&drawer=…&referrer=…`).
6. **Non-issue children of `issues/` are not numeric:** `errors-outages/`, `breached-metrics/`,
   `warnings/`, `sentry-configuration/`, `inbox/`, `views/`, `views/:viewId/`,
   `searches/:searchId/`, `autofix/…`, `feedback/`, `alerts/` and the trace view (same
   `routes.tsx`). Discover, performance, alerts, projects and settings live outside `issues/`.
7. **Reserved organization slugs.** `RESERVED_ORGANIZATION_SLUGS` in `src/sentry/constants.py`
   (<https://github.com/getsentry/sentry/blob/master/src/sentry/constants.py>, read at commit
   `67f8b59`, 2026-12-15) lists the names no organization may take (`www`, `docs`, `blog`, `us`,
   `de`, `api`, `app`, `ingest`, `forum`, …). A `*.sentry.io` host whose leftmost label is one of
   them is Sentry's own, never a tenant.

An HTTP 200 from any of these hosts proves nothing (the app is an SPA that answers everything);
every shape above comes from the code that mints or routes it.

## The recogniser rule

A new product `sentry` in `PRODUCT_IDS` and a `sentryRule` in `src/shared/recognise/sentry.ts`,
registered in `RULE_BY_PRODUCT` (alphabetical: after `pagerduty`).

- `serviceId: "sentry"` — upstream's `SERVICE_ID` (`connectors/sentry-sync.ts`).
- `name: "Sentry"`, `corpus: "Sentry issues"`, `selfHostable: true` (Sentry ships a self-hosted
  edition and the connector takes a `url` secret for it).
- **Hosts:** one suffix rule, `suffix: ".sentry.io"`, `pattern: "https://*.sentry.io/*"`,
  `singleLabelTenant: true` (new optional `HostRule` field, checked in `suffixEntry` before any
  matcher: a host with more than one label before the suffix is refused). Sentry's org host is
  `SENTRY_ORGANIZATION_BASE_HOSTNAME` with its single `{slug}` placeholder filled
  (`_generate_organization_hostname`, `absolute_url.py`) — exactly one label, with no region
  label — while its relay hosts are deeper (`o<n>.ingest.us.sentry.io`). Without it,
  `excludedLabels`, which reads only the leftmost label, would admit `o1.ingest.us.sentry.io` or
  `foo.docs.sentry.io`. PagerDuty must not declare it (EU tenants are `acme.eu.pagerduty.com`).
  `excludedLabels` = `RESERVED_ORGANIZATION_SLUGS` (mirrored, alphabetical, with the commit it was
  read at) plus `status` (Sentry's status page, `status.sentry.io`, not a reserved slug). No
  `minTenantLabelLength`: Sentry documents none, and the reserved list includes one-letter `a`, so
  short slugs are not structurally impossible. The apex `sentry.io` is NOT a built-in origin:
  every org-scoped page there redirects to the org's subdomain (§4), so recognising it could only
  ever produce a miss.
- **Self-hosted:** the user adds the instance on the Options page (product picker, offered because
  `selfHostable`), and grants page access there through the existing `optional_host_permissions`
  broad patterns — exactly as a self-hosted Jira or Jenkins. No manifest change.
- **Matcher** (`match(segments)`, path relative to the origin's prefix). Two shapes, accepted on
  either kind of host:
  - `issues/<id>[/…]` — the customer-domain shape;
  - `organizations/<org>/issues/<id>[/…]` — the self-hosted shape.

  `<id>` must be `^\d+$` (a group's integer id, §2), which is what refuses every non-issue child
  of `issues/` (§6) and a short id like `WEB-1A`. `<org>` must be non-empty (it is a segment).
  Anything else — `/issues/`, `/discover/…`, `/performance/…`, `/alerts/…`, `/projects/…`,
  `/settings/…`, `/organizations/<org>/issues/` — returns `null`.
- **Kind: `issue`**, not `incident`. Sentry calls it an issue, and the header reads
  "Sentry issue · 4711". It also keeps the lane set right: `issue` carries the item lanes
  (`expert`, `why`, `ownership`) and NOT `oncall`, whose HTTP arm needs a PagerDuty incident id
  (`selectIncidentById` upstream) and would refuse on every Sentry page. `ref` is the numeric id.
- **resolveUrl:** `path` = `/issues/<id>` or `/organizations/<org>/issues/<id>`, and
  `matchedPath` = the whole matched path, sub-tab segments included — so `recognise()` swaps the
  sub-path away and keeps only the query string after it. This departs from GitHub/PagerDuty,
  which keep sub-tabs and let rung 3 trim them, for two reasons: Sentry's deepest live sub-path
  (`events/<eventId>/<tab>/`) is three segments and a legacy drawer path is four, one past the
  ladder's bound; and the event id is page state the gateway has no use for, so it stays in the
  browser. The query string is left for rung 2 to drop, as for every other product
  (canonicalisation is the gateway's job — `recognise()`'s comment). Examples:
  - `https://acme.sentry.io/issues/4711/events/abc123/?project=1` →
    `https://acme.sentry.io/issues/4711/?project=1` → rung 2 → `https://acme.sentry.io/issues/4711` ✓
  - `https://sentry.corp.example/organizations/acme/issues/4711/` → unchanged → rung 1 ✓

  Two bounds, both accepted. (a) `recognise()` swaps the prefix only when the raw URL starts with
  the parser-normalised `base + prefix + matchedPath`, and otherwise sends the URL unchanged. A
  URL with an upper-case host, an explicit default port or a doubled slash therefore keeps its
  sub-path. The URLs the panel recognises come from the browser's tab, which is already
  normalised (lower-case host, no default port), so only a doubled slash reaches that fallback;
  changing the shared rule for every product is out of scope here. (b) The self-hosted shape is
  accepted on `*.sentry.io` too, because the matcher sees segments, not the host. Sentry's front
  end rewrites `/organizations/<org>/issues/…` to `/issues/…` on a customer domain as soon as the
  app mounts (`withDomainRedirect.tsx`), and the panel re-recognises on navigation, so a page
  caught in that moment shows a miss only until the rewrite lands.

## Which pages get the incident record

Today the gate is "`recognition.kind === "incident"`", written twice: in `handleIncident`
(`background/incident-handlers.ts`, the worker re-recognises and refuses with
`not_an_incident_page` before any request) and in the panel's `syncIncidentSection`
(`panel/panel-in-page.ts`). With Sentry recognised as `issue`, kind alone no longer says it.

The registry gains the fact: `ProductRule.incidentRecordKind?: SurfaceKind` — the one surface kind
on which this product's pages are incident-record triggers. PagerDuty declares `"incident"`,
Sentry `"issue"`; every other product declares nothing (a Jira issue is not a trigger). One
predicate, `hasIncidentRecord(r: Recognition): boolean` in `src/shared/recognise/index.ts`,
replaces both checks, so the worker and the panel cannot disagree. The worker still sends only the
recogniser's `resolveUrl`, never the raw page URL. The `not_an_incident_page` wire reason keeps
its name (it is an internal message, and "not a page with an incident record" is what it means).

## Panel behaviour

Unchanged. The section renders the typed record, which is the same `IncidentRecordV1` whatever the
trigger: the guard (`src/shared/incident.ts`) already reads `trigger.service` as a widened string,
and nothing in `src/panel/incident/` names PagerDuty. Every non-record answer — scope hint,
`data`-gated older gateway, plain 404, miss reasons (`not_indexed`, `not_a_trigger`,
`not_assembled`, `unresolvable_url`), ambiguous, malformed — behaves exactly as on PagerDuty. A
Sentry issue below the gateway's qualifying severity is `not_assembled`, already worded neutrally.

The header, Related, and the item lanes work as on any recognised `issue` page.

## Non-goals

- A Sentry dashboard (`home`) surface (`/issues/` list) and its service lanes: not N8.7.
- Recognising the legacy apex `sentry.io/organizations/…` shape (it redirects; §4).
- Short-id URLs (`/issues/WEB-1A/`), feedback issues, Sentry's `/share/issue/…` public share
  links: none is the permalink, so none can resolve.
- The `oncall` lane on a Sentry page; rendering the record's on-call lane (N8.2 does not either).
- Any gateway change, any new scope, any manifest permission.

## Other touch points

`PRODUCT_IDS` gains `sentry`, so every `Record<Product, …>` must spell it — `URN_PROVIDER` in
`src/shared/services.ts` (`sentry: null`: a Sentry page carries no repo scope). Two hand-written
lists of built-in products name it too: `src/options/options.html`'s "Your sites" sentence and
`surfaces-view.ts`'s empty state.

## Test plan

Unit (Vitest), test-first:

- `recognise.test.ts` (Sentry block): `https://acme.sentry.io/issues/4711/` → `sentry`/`issue`,
  ref `4711`, label "Sentry issue", resolveUrl unchanged; sub-paths (`events/`,
  `events/<eventId>/`, `events/<eventId>/replays/`, the four-segment legacy drawer path
  `events/<eventId>/tags/<key>/`) → resolveUrl is the issue root plus the original query;
  trailing-slashless `…/issues/4711` and `…/issues/4711/events/abc?project=1` keep the query
  cleanly; a self-hosted configured origin with
  `/organizations/acme/issues/4711/` (and with a path prefix) → recognised, resolveUrl kept.
  Must NOT match: `/issues/`, `/issues/WEB-1A/`, `/issues/errors-outages/`, `/issues/views/5/`,
  `/issues/searches/3/`, `/discover/homepage/`, `/performance/`, `/alerts/rules/`,
  `/projects/web/`, `/settings/projects/`, `/organizations/acme/issues/`; hosts `sentry.io`
  (apex), `www.sentry.io`, `docs.sentry.io`, `us.sentry.io`, `status.sentry.io`, multi-label
  `o12345.ingest.us.sentry.io`, `foo.docs.sentry.io`, `acme.de.sentry.io`,
  `sentry.io.evil.com`, `evilsentry.io`, `acme.sentry.io.evil.com`.
- `recognise-registry.test.ts`: the literal tables (`BUILT_IN_SURFACES`, nine rows;
  `PRODUCT_SERVICE_ID`; `SELF_HOSTABLE_PRODUCTS`, and the Options picker test) gain Sentry;
  PagerDuty never declares `singleLabelTenant`; the registry stays alphabetical; Sentry is self-hostable; its
  built-in surface row is `*.sentry.io` with pattern `https://*.sentry.io/*`; `hasIncidentRecord`
  is true exactly for PagerDuty `incident` and Sentry `issue`, false for a Jira issue.
- `incident-handlers.test.ts`: a Sentry issue page sends its normalised `resolveUrl`; a
  configured self-hosted Sentry issue is asked about; a Jira issue page and the Sentry issue list
  are `not_an_incident_page` with no request.
- `services.test.ts`: `repoUrn("sentry", …)` is null (a Sentry page carries no repo scope).
- `panel-in-page.test.ts` (the jsdom panel harness): the incident host mounts on a Sentry issue
  and stays empty on a GitHub issue — both `issue` recognitions, so only the registry fact tells
  them apart.
- `lane-input` / existing tests: a Sentry issue offers `why`/`expert`/`ownership`, never `oncall`.

E2E (`test/e2e/incident-record.e2e.ts`, new test, new COVERS id `incident-sentry`): a configured
`sentry` origin on the mock's loopback host; an issue sub-path page renders the record, the mock
sees `url=` equal to the issue root, and no `oncall` lane is offered. `docs/development.md` gains
the matching `<!-- e2e:incident-sentry -->` step plus a human step on a real Sentry issue.
