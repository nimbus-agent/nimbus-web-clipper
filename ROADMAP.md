# Nimbus Companion — Roadmap

> **Status:** a direction, not a commitment. This file holds only what is **not
> built yet**. What shipped is in the [changelog](./CHANGELOG.md); how it is built
> is in [`docs/architecture.md`](./docs/architecture.md); why the extension exists
> is in the [README](./README.md#vision). One exception: an item built here
> that waits on an upstream gateway release stays listed, tagged **waiting on a
> release**, until that release ships; then it moves to the changelog.
>
> **Checked against** the Nimbus gateway's `main` at commit `34e802369`
> (2026-12-13): its HTTP routes (`packages/gateway/src/ipc/http-route-auth.ts`),
> the agents it serves over HTTP (`EXTERNAL_EXCLUDED_AGENT_METHODS` in
> `ipc/agents-rpc.ts`) and its phase order (`docs/roadmap.md` § Build order).
> Re-check those three before trusting a cell below. Two changes are ahead of that
> commit, both released in gateway v12.8.0 (2026-12-15): the narrow `incidents`
> scope N8.2 reads under (Nimbus#2426), and the `pdf` scope and
> `POST /v1/clips/pdf` route PDF capture reads under (Nimbus#2432).

## Vision

**The browser is a front door to your Nimbus gateway.** When you are in the
browser and want Nimbus to do something — ask about what you are looking at,
save it, run an agent on it, see what Nimbus suggests — one click on the page
should do it, with no trip to the terminal. So this roadmap does not set its own
agenda: it follows the gateway. Every capability the gateway has that a person
would reach for while looking at a page should be reachable from the browser, and
the roadmap is the list of the ones that are not yet.

**The browser shows, asks and saves. It does not act.** It shows what Nimbus
suggests doing — an agent's finding, a deploy risk, the last change before an
alert — but approving or carrying it out stays at the terminal or the desktop app.
That is the gateway's own line: an HTTP caller cannot claim the `cli` or `ui`
connection kinds that approvals and consent prompts need, and the HTTP write
surface is a fixed allowlist (invariant I13, `WRITE_ROUTE_ALLOWLIST`:
deployments, SCIM, admin policy, Teams events, clips, pairing, briefs — create,
sources, run, save — agent invoke and the targeted item fetch). Acting from
the browser may come later; it would be a gateway decision first, then a roadmap
item here.

## How this roadmap is built

1. **[The coverage map](#the-coverage-map)** lists the gateway's capabilities,
   grouped by what a person is trying to do, and whether the browser reaches each.
2. **[Phase 1](#phase-1--todays-gateway-fully-reachable)** closes every gap the
   gateway already serves over HTTP. It has no open item today: every route
   the gateway serves under a scope the client holds is reached.
3. **Phases N7, N8, …** follow the open phases of the Nimbus roadmap, in its
   build order, and carry **its** phase numbers (`N8` is the browser side of Nimbus
   Phase 8). When Nimbus renumbers, these follow.
4. **[Upstream asks](#upstream-asks)** lists every route this roadmap needs that
   the gateway does not serve, with the Nimbus phase it belongs in.
5. **[Not tied to a gateway phase](#not-tied-to-a-gateway-phase)** holds capture
   quality and ecosystem work: real, but not a gateway gap.

Every item carries one tag:

| Tag | Meaning |
| --- | --- |
| **reachable** | The route exists and a token scope this client already requests covers it. Client work only. |
| **needs a scope** | The route exists, but behind a scope this client does not request. Today that is only `data`, and the decision (2026-11-30) is to keep declining it: these become asks for narrower routes. |
| **needs a route** | The gateway does not serve it over HTTP. Names the Nimbus phase or row it waits on. |
| **needs a gateway change** | The route exists under a scope this client holds, but the gateway cannot answer it for these pages until a change other than a new route lands upstream. **Depends** names it. |
| **waiting on a release** | Built here, but the gateway change it needs is proposed upstream and in no gateway release yet. It stays listed until that release ships, then moves to the changelog. |
| **client only** | No gateway involvement. |

Each brief has the same shape:

> **What** · one line. **Why** · what it saves the user. **Touches** · where to
> start in the tree. **Approach** · a sketch, not a mandate. **Done when** · the
> acceptance bar. **Depends** · anything it waits on.

Contributing? Start from [CONTRIBUTING.md](./CONTRIBUTING.md#good-first-contributions),
and read its [guardrails](./CONTRIBUTING.md#contributor-guardrails) and
[how to propose a gateway-dependent feature](./CONTRIBUTING.md#proposing-a-gateway-dependent-feature).

## The coverage map

✅ = the browser reaches it today. The CLI column names the terminal command a
browser user would otherwise switch to, where one exists.

### Ask

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| An agent's answer about the page you are on | `nimbus why` / `impact` / `expert` / `owners` / `catchup` / `decisions` | `POST /v1/agents/{agent}` (`agents`) | ✅ panel lanes |
| Who is on call and what changed, on an incident | `nimbus oncall` | `POST /v1/agents/oncall` (`agents`) | ✅ incident lane |
| What a selected term means | `nimbus glossary` | `POST /v1/agents/glossary` (`agents`) | ✅ selection lane |
| A question across tabs, passages and the index | — | `/v1/briefs*` (`briefs`) | ✅ brief page |
| A question about **this** page, in one click | — | `/v1/briefs*` (`briefs`) | ✅ palette · panel |
| Related items for a page | — | `POST /v1/clips/related` (`clip`) | ✅ panel |
| A free-form, conversational question | `nimbus ask` | none | [needs a route](#upstream-asks) |
| Search the index | `nimbus search` | none (`GET /v1/items` is browse-only and `data`-scoped) | [needs a route](#upstream-asks) |
| What teammates have been doing | `nimbus huddle` | `POST /v1/agents/huddle` (`agents`) | ✅ palette |
| Who else is touching this file; who might conflict | `nimbus ghost` / `conflicts` | `POST /v1/agents/{ghost,conflicts}` (`agents`) | not offered: over HTTP the forge-file shape refuses federation fan-out, so both answer empty, always — a gateway bound, see [Upstream asks](#upstream-asks) |
| Pre-review brief on a pull request | `nimbus pre-review` | `POST /v1/prereview` (`prereview`) | ✅ panel section |
| How your services are doing, in one brief | `nimbus excellence` | `POST /v1/agents/excellence` (`agents`) | ✅ palette |
| Incident record on an alert page | `nimbus incident …` | `GET /v1/incidents?url=` (`incidents`) | ✅ panel section, on PagerDuty incidents and Sentry issues; other alert pages → [N8.6, N8.8, N8.9](#n86-incident-records-on-jira-service-management-alert-pages--needs-a-gateway-change) |

### Save

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| Save a page or a selection | `nimbus clip` | `POST /v1/clips` (`clip`) | ✅ popup, menus, hotkeys, palette |
| Save a web PDF's text | — | `POST /v1/clips/pdf` (`pdf`) | ✅ popup, menus, hotkeys |
| Know you already saved it | — | `GET /v1/items/resolve` (`resolve`) | ✅ popup |
| Sync the one item this page is, on a miss | — | `POST /v1/items/fetch` (`fetch`) | ✅ panel |
| Collect a passage for a brief | — | `POST /v1/briefs/{id}/sources` (`briefs`) | ✅ context menu |
| Save a brief's answer into the index | — | `POST /v1/briefs/{id}/save` (`briefs`) | ✅ brief page |
| Undo a clip just made | — | none (no delete route) | [needs a route](#upstream-asks) |

### Suggestions

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| What an agent recommends, inside its answer | (each agent) | `GET /v1/agents/runs/{id}` (`agents`) | ✅ typed lane findings |
| Is a resource idle enough to clean up | `nimbus janitor` | `POST /v1/agents/janitor` (`agents`) | ✅ selection lane (a hint, never a cleanup) |
| What is waiting for your approval | `nimbus approvals` | none | [needs a route](#upstream-asks) — shown read-only, approved at the terminal |

### Deploy & metrics

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| Is it safe to deploy, and how risky is the moment | `nimbus deploy preflight` | `GET /v1/preflight/deploy` (public) | ✅ panel section |
| DORA headline and trends | `nimbus metrics dora` / `nimbus stats` | `GET /v1/metrics/dora`, `/v1/metrics/stats` (public) | ✅ DORA page |
| Which service owns this repo | — | `GET /v1/services/resolve` (`resolve`) | ✅ bind form |

### Trust & activity

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| What the gateway did on your behalf | `nimbus prove` | `GET /v1/egress`, `/head`, `/verify`, `/prove` (`egress`) | ✅ Activity page |
| Every kind of ledger row, named truthfully | — | same | ✅ Activity page |
| The audit trail | `nimbus audit` | `GET /v1/audit` (`data`) | needs a scope → [Upstream asks](#upstream-asks) |

### Your index and your people

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| Map a page, file or id to the indexed item | — | `GET /v1/items/resolve`, `/resolve-file`, `/resolve-ids` (`resolve`) | ✅ |
| A page's branch (the deploy verdict's target) | — | `item.branch` on `GET /v1/items/resolve` (`resolve`, v10.13.0+) | ✅ deploy section |
| Read one item in full | — | `GET /v1/items/{id}` (`data`) | needs a scope; nothing in the browser needs the full row today |
| Browse items by service, type or date | — | `GET /v1/items` (`data`) | needs a scope → [Upstream asks](#upstream-asks) |
| People and a person's profile | `nimbus people` | `GET /v1/people`, `/v1/people/{id}` (`data`) | needs a scope → [Upstream asks](#upstream-asks) |

### Connection

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| Pair this browser | `nimbus clip pair` | `POST /v1/clips/pair/confirm` | ✅ Options |
| Is the gateway up; which connectors are healthy | `nimbus status` | `GET /v1/health`, `/v1/connectors` (public) | ✅ popup, Options, lane gate |
| Which agents this gateway serves | — | `GET /v1/agents` (`agents`) | ✅ lane gate |
| The HTTP schema | — | `GET /v1/openapi.json` (public) | not a user capability |
| Gateway admin status | `nimbus status` | `GET /v1/admin/status` (`admin` token) | not for the browser |

**Not served over HTTP by the gateway's own decision:** `preflight`, `premortem`,
`whyPeek`, `negotiate`, `changelog` and `standup` (side effects, sequencing, or
owner-scoped by construction). They are not gaps this roadmap can close.

## Phase 1 — Today's gateway, fully reachable

*Every item here is `reachable`: the route is served today under a scope the
client already holds.*

No item is open: every capability the gateway serves today under a scope the
client holds is reached from the browser (the coverage map above).

The recogniser items [N8.6, N8.8 and N8.9](#n86-incident-records-on-jira-service-management-alert-pages--needs-a-gateway-change),
filed under N8, are not: the route and the `incidents` scope are served today,
but the gateway stores no page URL for those items, so no page can resolve to
one until it does.

## Phases that follow the gateway

Each section below is the browser side of one open Nimbus phase, in the
gateway's build order and under its number. What a phase brings the browser is
usually a new **page to recognise** (a vendor console the gateway starts to
index), a new **agent or brief** worth one click from that page, or a new
**read** to show. Almost all of it is `needs a route` until the gateway phase
lands: an item flips to `reachable` the day its route ships, and moves up into
the build queue then.

Nimbus phases with nothing for the browser, and why:

| Nimbus phase | Why nothing here |
| --- | --- |
| 9 · Desktop Distribution | Installers (closed upstream 2026-12-13, unsigned); no new gateway capability. |
| 11 · Compliance Receipts | `nimbus compliance bundle` and `nimbus dsr` produce terminal-side artefacts. Deferred upstream (2026-12-13) until users ask for it. |
| 14 · Agent Evolution / AI v2 | Multimodal, sandbox, computer use and fine-tuning run locally. |
| 16 · Sovereign Mesh | Device sync, hardware keys and identity. |
| 18 · Mobile Companion | Its own apps and pairing; unrelated to the extension. |
| 20 · Enterprise | Deployment, SSO and policy. (GRC consoles — Drata, Vanta, Secureframe — are a marginal recognition candidate; revisit if a read route appears.) |
| 21 · Cross-Organizational Federation | The lease protocol is terminal-side. |
| 22 · Ambient Surfaces | Voice, XR, home and wearables. |
| 23 · Personal & Household Federation | Personal data sources. |
| 24–27, 29–31 · the research horizon | Gateway-internal: trust substrate, proofs, taint, replay, mesh compute, governance. |

## Phase N7 — The Cost Pack

### N7.1 Cost beside the change · needs a route
> **What** On a service's DORA page, a deploy-readiness section, or a cost
> console page, show the gateway's cost series for that service next to its
> deploys and pull requests — "this spike started with that deploy".
> **Why** Cost questions start in a billing console and end in a terminal today.
> **Depends** Nimbus Phase 7's *Cost-to-change join* row, plus a read route for
> it (the row names none). Read-only: no cost action is ever offered here.

## Phase N8 — Engineering Excellence

*Nimbus Phase 8 (complete upstream 2026-12-02) is the one gateway phase with rows
written for this extension: Wave 7, "Contextual Surfaces (HTTP reads for the
browser extension)". Its pre-review read shipped here as N8.1 (see the
changelog), and so did its incident-record read, as N8.2 on PagerDuty pages,
once gateway v12.8.0 released the `incidents` scope it reads under, and then
as N8.7 on Sentry issue pages.*

### N8.3 Feature-flag pages · needs a route
> **What** Recognise a flag page in LaunchDarkly, Split.io, Unleash, Statsig or
> Flagsmith, and show its rollout state, its age, whether the gateway thinks it is
> stale, and the service it belongs to.
> **Why** "Can I delete this flag?" is asked on the flag page.
> **Depends** Nimbus Phase 8's flag connectors, *Stale flag watcher* and
> `nimbus flags list / show`, plus a read route (none named). Toggling a flag is
> an action: never offered here.

### N8.4 Service-catalog pages · needs a route
> **What** Recognise a Backstage entity page (Component, API, System) and show the
> service's owner, on-call, repository and dashboards, with the service lanes
> (`catchup`, `decisions`, deploy readiness) one click away.
> **Depends** Nimbus Phase 8's *Backstage* row and a read route. The repo-to-service
> half already exists (`GET /v1/services/resolve`).

The gateway assembles incident records for five trigger types; the browser
shows them on two (PagerDuty incidents, N8.2, and Sentry issues). The other
three are a recogniser each, plus the incident-record section on one more
surface, over the route and the `incidents` scope the browser already reads —
but each first needs a gateway change. `GET /v1/incidents?url=` finds the
record by resolving the page URL to an indexed item, and the JSM, Monte Carlo
and Bigeye connectors store no item URL (`url` and `canonical_url` are `null`
in their mappings), so no page can resolve to one. Nimbus#2436 (open) stores
Monte Carlo's; JSM and Bigeye document no page URL for an alert or issue, so
it stores none for them. And the bundled Monte Carlo and Bigeye connectors
(in `nimbus-mcp-servers`) index nothing against a real account today: their
queries do not match the vendors' published APIs.

### N8.6 Incident records on Jira Service Management alert pages · needs a gateway change
> **What** Recognise a JSM alert page and show its incident record, as the browser
> does on PagerDuty and Sentry.
> **Depends** The JSM connector storing each alert's page URL
> (`packages/gateway/src/connectors/jsm-alert-mapping.ts` writes `null`), which
> first needs a first-party-documented URL shape — JSM documents none, so
> Nimbus#2436 leaves it out. The route, the `incidents` scope and the `jira`
> alert trigger already exist.

### N8.8 Incident records on Monte Carlo incident pages · needs a gateway change
> **What** Recognise a Monte Carlo incident page and show its incident record.
> **Depends** The Monte Carlo connector storing each incident's page URL
> (`monte-carlo-dq-mapping.ts` writes `null`) — Nimbus#2436 (open) — and the
> bundled Monte Carlo connector in `nimbus-mcp-servers` indexing real incidents,
> which it does not yet: its queries do not match Monte Carlo's published API.
> The route, the scope and the `montecarlo` `data_quality_test` trigger already
> exist.

### N8.9 Incident records on Bigeye issue pages · needs a gateway change
> **What** Recognise a Bigeye issue page and show its incident record.
> **Depends** The Bigeye connector storing each issue's page URL
> (`bigeye-dq-mapping.ts` writes `null`), which first needs a first-party-documented
> URL shape — Bigeye documents none, so Nimbus#2436 leaves it out — and the bundled
> Bigeye connector in `nimbus-mcp-servers` indexing real issues, which it does not
> yet: its queries do not match Bigeye's published API. The route, the scope and
> the `bigeye` `data_quality_test` trigger already exist.

## Phase N12 — Security Engineering

### N12.1 Dependency-update risk on Dependabot and Renovate PRs · needs a route
> **What** On a Dependabot or Renovate pull request, `nimbus deps update`'s risk
> brief for that bump.
> **Why** The bump is reviewed on its PR page; the strongest browser fit in this
> phase.
> **Depends** Nimbus Phase 12's `nimbus deps update`; `reachable` if it ships as a
> served `agents.*` method.

### N12.2 Security findings on scanner and repo pages · needs a route
> **What** Recognise a finding page in Semgrep, SonarQube, GitGuardian, Wiz or
> Prisma Cloud, and show the owner and related items; on a repository page, the
> ranked findings of `nimbus security`.
> **Depends** Nimbus Phase 12's scanner connectors and `nimbus security`, plus
> read routes.

### N12.3 FireHydrant and Rootly incident pages · needs a route
> **What** The on-call lane, and the incident record N8.2 shows on PagerDuty, on
> FireHydrant and Rootly incident pages as well.
> **Depends** Nimbus Phase 12's FireHydrant and Rootly connectors, and for the
> record their incidents becoming trigger types the gateway assembles; the lane
> itself is already served.

## Phase N13 — AI Engineering Loop

### N13.1 Model and RAG health on trace pages · needs a route
> **What** Recognise a Langfuse, LangSmith, Helicone or Braintrust trace or eval
> page, and show the gateway's `model-health` / `rag-health` brief for that model
> or app.
> **Depends** Nimbus Phase 13's connectors and its two briefs, plus a route (or
> serving them as `agents.*` methods).

## Phase N15 — Vertical Personas

### N15.1 Maintainer brief on a repository page · needs a route
> **What** On a GitHub repository page, `nimbus maintainer`'s brief over new issues
> and pull requests.
> **Depends** Nimbus Phase 15's `nimbus maintainer`. The other personas
> (founder, creator, academic, taxes, health) have no page to recognise.

## Phase N19 — The Platform Layer

### N19.1 Team engineering metrics on the DORA page · needs a route
> **What** When LinearB, Jellyfish, Swarmia or Sleuth feed the gateway's metrics,
> the DORA page shows their numbers beside the gateway's own.
> **Depends** Nimbus Phase 19's *Team Engineering Metrics* rows and whatever they
> add to `/v1/metrics/*`.

### N19.2 Onboarding brief on a service or repository page · needs a route
> **What** `nimbus onboard <service|team>` as a lane on a service or repository
> page — "where do I start here?".
> **Depends** Nimbus Phase 19's *New-hire onboarding agent*.

## Upstream asks

Routes and changes this roadmap needs that the gateway does not serve. Each
names the Nimbus phase it belongs in and whether Nimbus already has a row for it.
Propose through [CONTRIBUTING.md](./CONTRIBUTING.md#proposing-a-gateway-dependent-feature).

| Ask | What the browser would do | Nimbus phase | Nimbus row? |
| --- | --- | --- | --- |
| An async shape for `POST /v1/clips/pdf` (202 plus a poll, as `/v1/briefs` does) | A slow PDF reports its real outcome; today the client gives up at 25 s (Chrome stops a service worker whose `fetch()` takes over 30 s) and can only say the PDF "may still be saved" | 8, Wave 7 (proposed) | **no** |
| `nimbus ask` over HTTP | A free-form question, scoped to the page by default | 8, Wave 7 (proposed) | **no** |
| A text search over the index | Search from the toolbar; "continue reading" resurfacing | 8, Wave 7 (proposed) | **no** |
| A read of pending suggestions and approvals | Show what is waiting, approved at the terminal | 8, Wave 7 (proposed) | **no** |
| Narrower reads instead of the `data` scope: people, the audit trail, a browse filter | The person behind a finding; the audit trail beside the ledger | 8, Wave 7 (proposed) | **no** |
| An `itemId` arm on the item agents (`why`, `impact`, `expert`, `ownership`) | Lanes that answer about the candidate picked on an ambiguous page, not the page URL again (see architecture.md, "Lanes that take an input") | 8, Wave 7 (proposed) | **no** |
| Cancelling an agent run | A real Stop control on a running lane; a UI-only stop would lie | 8, Wave 7 (proposed) | **no** |
| Deleting a just-made clip | One-press undo from the clip toast | 8, Wave 7 (proposed) | **no** |
| A larger body cap for a clipped video transcript | A whole talk or meeting searchable, not only its first 16,384 characters (`BODY_MAX_PROSE`, about 20 minutes of speech); the client already sends up to 200,000 | 8, Wave 7 (proposed) | **no** |
| `huddle` over HTTP discovers its namespaces from grants, and its gaps name no peer id or raw error | Team catch-up answers for a freshly paired owner, and an offline teammate is named, not identified (see architecture.md, "Summoned lanes") | 8, Wave 7 (proposed) | **no** |
| `janitor` checks the owner's own index too, and counts a peer that answered with an error as not clear | "Is this resource still used?" no longer misses the asker's own mentions, or calls a failed peer clear (see architecture.md, "Resource lanes") | 8, Wave 7 (proposed) | **no** — the failed-peer half is Nimbus#2278 (open) |
| A local-index mode for `ghost` and `conflicts` on a forge file | Who else is touching this file, without federation fan-out | 8, Wave 7 (proposed) | **no** |
| Suggested tags and a summary in the ingest response | A clip arrives already filed | 8, Wave 7 (proposed) | **no** |
| A topic-level relevance signal | "You've read N things about this" | 8, Wave 7 (proposed) | **no** |
| A deep link into the desktop app for an item | "Open in Nimbus" from a lane | 9 · Desktop Distribution (proposed) | **no** |
| JSM, Monte Carlo and Bigeye items stored with their page URL | N8.6, N8.8, N8.9 — an incident record on those alert pages | 8 | **no** — Nimbus#2436 (open) covers Monte Carlo only; JSM and Bigeye document no page URL; the bundled Monte Carlo and Bigeye connectors (`nimbus-mcp-servers`) index nothing against a real account yet |
| A cost-series read for a service | N7.1 | 7 | the *Cost-to-change join* row exists; it names no route |
| Feature-flag reads (state, age, staleness, owning service) | N8.3 | 8 | the flag rows exist; they name no route |
| A service-catalog entity read (owner, on-call, repo, dashboards) | N8.4 | 8 | the *Backstage* row exists; it names no route |
| Security-finding reads (scanner findings, `nimbus security`) | N12.2 | 12 | the scanner rows exist; they name no route |
| Model- and RAG-health reads, or serving those briefs as `agents.*` | N13.1 | 13 | the rows exist; they name no route |
| `deps update`, `maintainer` and `onboard` briefs served as `agents.*` | N12.1, N15.1, N19.2 | 12, 15, 19 | the rows exist; whether they will be HTTP-served is open |

"Proposed" means this roadmap's suggestion of where the row fits; Nimbus decides.

## Not tied to a gateway phase

Real work that closes no gateway gap. Capture improves what **Save** already
does; ecosystem items change how the client is built or where it runs.

### Capture · client only
*Highlight-stitching is not here because it shipped re-aimed: several passages
collected across pages become **brief sources** ("Add to brief"), not one
stitched clip. A single stitched clip was deliberately not built.*

- **PDF capture, the rest** — the popup, hotkeys and clip menu clip a web PDF
  through the gateway (shipped; see `CHANGELOG.md`). Still missing: the panel's
  Save and the palette's clip on a PDF tab (they bookmark; the palette's message
  must stay off the PDF path), and anything but the toolbar badge as feedback in
  Firefox's viewer, which cannot host an injected script.
- **Video transcripts, the rest** — a page clip already saves a desktop YouTube
  watch page's transcript and a page `<video>`'s caption track (see
  architecture.md, "Video transcripts"). Still to do: players inside another
  site's iframe (Vimeo, Loom, Wistia, a YouTube embed), whose DOM needs host
  access to that origin; mobile YouTube (`m.youtube.com`, different markup); and
  choosing the transcript's language instead of the page's default. A long
  transcript is cut by the gateway's web-clip cap — see the upstream ask.
- **Hard pages, the rest** — a page clip already waits for a still-rendering
  page and falls back to the main section, then the visible page text, before a
  bookmark (see architecture.md, "Hard pages"). Still to do: content that loads
  on scroll or behind a "load more" click, text inside shadow DOM, and text
  inside iframes. A connectored page is synced, never scraped harder.
- **Inline figures** — deferred when source metadata shipped: `body` is plain
  `textContent` by contract, so keeping figures means redesigning extraction, with
  its own body-cap and embedding consequences.
- **Tags from related items** — suggest the tags the items related to this page
  already carry. The popup already offers your own recently used tags; this half
  needs the gateway's related-items response to carry tags, which it does not.
  Upgrades to the gateway's suggestions when the ingest ask above lands.

### Ecosystem
- **Move the on-call, pre-review, incident-record and excellence answer types into the SDK** —
  `@nimbus-dev/sdk` has no `OncallBrief`, no `PrereviewBrief`, no incident
  record and no `ExcellenceBrief`, so `findings-guards.ts`, `src/shared/prereview.ts`,
  `src/shared/incident.ts` (`IncidentView`, the rendered parts of
  `IncidentRecordV1`) and `src/shared/excellence.ts` copy the gateway's types by hand. Move
  them upstream, then replace the local copies with the SDK types.
- **Adopt an SDK gateway client** — replace `gateway-client.ts`, `handlers.ts` and
  `connection-store.ts` with SDK calls, identical behaviour. Waits on a
  browser-capable HTTP client in the Nimbus SDK, which its roadmap does not carry
  yet (`@nimbus-dev/client` is a local-socket wrapper).
- **Register as a surface** — a client the gateway can address and notify, with
  capture one thing it offers. Unspecified on either side: a bet, not a plan.
- **More browsers** — further Chromium browsers sharing the same pure core; each
  new target builds, passes `check-build` and ships through the tag release.

## Measures of success

- **Coverage** — the share of the coverage map's rows marked ✅. This roadmap
  exists to move that number.
- **Time-to-answer** — from landing on a page to a lane's first useful line,
  with the sync path measured separately and honestly.
- **Resolve rate** — recognised work pages that resolve to an indexed item
  without a targeted sync: whether the client knows where you are.
- **Capture success** — clip attempts that produce a faithful, non-empty clip,
  against a fixed local corpus of hard pages (never as telemetry). The corpus is
  `test/e2e/fixtures/hard-pages/`; the `hard-pages` e2e suite runs it in CI and
  prints `capture success N/M`.
- **Earned place** — a lane or palette entry nobody uses is removed, not tuned
  forever.
- **Zero leak** — provably one destination, no telemetry. Not a metric to trade.

## Non-goals

- **No acting from the browser, for now.** No approve, remediate, toggle or
  connector-write control. See [Vision](#vision).
- **No `data` scope.** Decided 2026-11-30: too broad for what the browser needs;
  ask for narrower reads instead ([Upstream asks](#upstream-asks)).
- **No cloud, no telemetry, no remote host.** If a feature needs a server we
  don't own, it is not this product.
- **No redesigning the gateway contract here.** New routes are proposed upstream
  and consumed here — never forked or faked client-side.
- **No context-free ask box.** Asking is about what you are looking at: the page,
  your tabs, your selection. If a feature only works by making the user type what
  they are looking at, it is the wrong feature for this client.
- **No scraping what a connector already models.** On a resolve miss the client
  asks the gateway to sync that item.
- **Not another read-it-later silo.** No cloud library, no social layer.
