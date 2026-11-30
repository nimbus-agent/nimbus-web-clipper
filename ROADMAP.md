# Nimbus Companion — Roadmap

> **Status:** a direction, not a commitment. This file holds only what is **not
> built yet**. What shipped is in the [changelog](./CHANGELOG.md); how it is built
> is in [`docs/architecture.md`](./docs/architecture.md); why the extension exists
> is in the [README](./README.md#vision).
>
> **Checked against** the Nimbus gateway's `main` at commit `b8933dfbc`
> (2026-11-30): its HTTP routes (`packages/gateway/src/ipc/http-route-auth.ts`),
> the agents it serves over HTTP (`EXTERNAL_EXCLUDED_AGENT_METHODS` in
> `ipc/agents-rpc.ts`) and its phase order (`docs/roadmap.md` § Build order).
> Re-check those three before trusting a cell below.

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
   gateway already serves over HTTP.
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
| A question about **this** page, in one click | — | `/v1/briefs*` (`briefs`) | [Phase 1](#11-ask-about-this-page) |
| Related items for a page | — | `POST /v1/clips/related` (`clip`) | ✅ panel |
| A free-form, conversational question | `nimbus ask` | none | [needs a route](#upstream-asks) |
| Search the index | `nimbus search` | none (`GET /v1/items` is browse-only and `data`-scoped) | [needs a route](#upstream-asks) |
| What teammates have been doing | `nimbus huddle` | `POST /v1/agents/huddle` (`agents`) | [Phase 1](#13-team-catch-up-in-the-palette) |
| Who else is touching this file; who might conflict | `nimbus ghost` / `conflicts` | `POST /v1/agents/{ghost,conflicts}` (`agents`) | not offered: over HTTP the forge-file shape refuses federation fan-out, so both answer empty, always — a gateway bound, see [Upstream asks](#upstream-asks) |
| Pre-review brief on a pull request | `nimbus pre-review` | none | [N8](#phase-n8--engineering-excellence) |
| Incident record on an alert page | `nimbus incident …` | none | [N8](#phase-n8--engineering-excellence) |

### Save

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| Save a page or a selection | `nimbus clip` | `POST /v1/clips` (`clip`) | ✅ popup, menus, hotkeys, palette |
| Know you already saved it | — | `GET /v1/items/resolve` (`resolve`) | ✅ popup |
| Sync the one item this page is, on a miss | — | `POST /v1/items/fetch` (`fetch`) | ✅ panel |
| Collect a passage for a brief | — | `POST /v1/briefs/{id}/sources` (`briefs`) | ✅ context menu |
| Save a brief's answer into the index | — | `POST /v1/briefs/{id}/save` (`briefs`) | ✅ brief page |
| Undo a clip just made | — | none (no delete route) | [needs a route](#upstream-asks) |

### Suggestions

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| What an agent recommends, inside its answer | (each agent) | `GET /v1/agents/runs/{id}` (`agents`) | ✅ typed lane findings |
| Is a resource idle enough to clean up | `nimbus janitor` | `POST /v1/agents/janitor` (`agents`) | [Phase 1](#14-is-this-resource-still-used) |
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
| Every kind of ledger row, named truthfully | — | same | [Phase 1](#12-the-activity-page-reads-every-ledger-row) |
| The audit trail | `nimbus audit` | `GET /v1/audit` (`data`) | needs a scope → [Upstream asks](#upstream-asks) |

### Your index and your people

| Capability | CLI | HTTP route | Browser |
| --- | --- | --- | --- |
| Map a page, file or id to the indexed item | — | `GET /v1/items/resolve`, `/resolve-file`, `/resolve-ids` (`resolve`) | ✅ |
| Read one item in full (a verdict's branch) | — | `GET /v1/items/{id}` (`data`) | needs a scope → [Upstream asks](#upstream-asks) |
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

### 1.1 Ask about this page
> **What** A one-click "Ask about this page" in the panel and the palette: a
> question box whose sources are already the current page (and, by default, the
> index), answered as a research brief.
> **Why** Asking a question today means opening the brief page and picking tabs.
> For the most common case — *this* page — that is three steps too many, and it is
> what sends people back to `nimbus ask`.
> **Touches** `src/palette/` (a new row), `src/panel/` (an entry point),
> `src/brief/` (open pre-filled), `src/shared/panel-host.ts`.
> **Approach** Reuse the shipped brief path end to end (`/v1/briefs`, `useIndex`);
> only the entry point is new. The question is still about the page the user is
> on — not a context-free box, which stays a [non-goal](#non-goals).
> **Done when** From any recognised or unrecognised page, palette → "Ask about this
> page" → type → an answer with this page and the index as named sources.
> **Depends** Nothing upstream.

### 1.2 The Activity page reads every ledger row
> **What** `/v1/egress` now carries rows for outside agents and the incident
> engine: source ids `agent:<captureId>`, the `chatops`, `model`, `task`,
> `browser`, `tool`, `registry`, `mcp`, `peer` and `session` source types, and
> actions linked to an incident. Read each one honestly.
> **Why** A ledger that files half its rows under "Other" is a trust page that
> stops explaining.
> **Touches** `src/shared/egress.ts` (`partitionRows`, `actionClass`),
> `src/ledger/ledger-view.ts`.
> **Approach** Classify an `agent:<captureId>` row by its prefix as an outside
> agent's **before** the device-label match, so it is never "ours" even if a
> device label happens to have that form (the gateway does not forbid it). Name
> each source type instead of a bare "Other", and fall back to the raw type for
> one the client does not know. The gateway writes `{"incident":{"id","version"}}`
> first in an incident-linked row's payload summary: show it as text, never build
> a link from it; a truncated or unparseable summary shows nothing rather than a
> guess. `standing_approved` rows already parse (#144).
> **Done when** Each new source type renders with a truthful class; a ledger with
> none of them partitions and renders exactly as today; a fixture of each new
> shape is in the tests.
> **Depends** Nothing upstream. The wire shapes are read from the gateway source
> (`egress/egress-record.ts`, `egress/egress-source-type.ts`), not captured live.

### 1.3 Team catch-up in the palette
> **What** "What has my team been doing?" — `huddle` as a palette entry, rendering
> each paired teammate's recent pull requests, tickets and incidents.
> **Why** The morning question a manager or an on-call engineer asks before
> opening anything; today it needs the terminal.
> **Touches** `src/shared/types.ts` (`AGENT_LANES`, `LANE_RULES`), `src/palette/`,
> a renderer under `src/panel/findings/`.
> **Approach** `huddle` has no page subject (`since` and namespaces only), so it
> is a palette row, not a lane on a surface. It fans out to federation peers: it
> is only useful to someone who has run `nimbus team pair`, and with no peers it
> must say so in words, not render an empty list. Confirm with the gateway owner
> that fan-out from an `agents`-scoped HTTP caller is intended for this agent
> (the forge-file shape refuses it for `ghost`/`conflicts`) before shipping.
> **Done when** With peers, the palette entry renders each contribution with its
> links; without, it says "no paired teammates" and how to pair.
> **Depends** Nothing to build upstream; the fan-out question above.

### 1.4 Is this resource still used?
> **What** Select a cloud resource id or ARN on any page — a console, a ticket, a
> cost report — and ask `janitor` whether it looks idle enough to clean up.
> **Why** "Is anyone still using this?" is asked in a cloud console and answered
> today by a terminal command or a chat thread.
> **Touches** `src/shared/types.ts` (a lane with an input, like `glossary`),
> `src/shared/term.ts`-style normaliser, a renderer under `src/panel/findings/`.
> **Approach** Selection-driven, like `glossary`: no recogniser needed for a first
> version. The gateway accepts a `resourceRef` of at least the minimum length,
> letters, digits and `_ : . - /` only — validate the same rule client-side and
> refuse rather than truncate. The answer is a suggestion; the cleanup itself
> stays at the terminal. Same federation caveat as 1.3. A recogniser for console
> resource pages is a later, optional step.
> **Done when** A selected id gets an idle / in-use / not-enough-data answer with
> the gateway's evidence, and never a cleanup button.
> **Depends** Nothing upstream.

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
| 9 · Desktop Distribution | Signed installers; no new gateway capability. |
| 11 · Compliance Receipts | `nimbus compliance bundle` and `nimbus dsr` produce terminal-side artefacts. |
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

*Nimbus Phase 8 is the one gateway phase with rows written for this extension:
Wave 7, "Contextual Surfaces (HTTP reads for the browser extension)".*

### N8.1 Pre-review brief on pull-request pages · needs a route
> **What** On a pull request, a pre-review brief: files that usually change
> together with this one, and the owner's own past review notes on this
> repository.
> **Why** The review starts on the PR page; today the brief lives only in
> `nimbus pre-review`.
> **Approach** Once the route exists it is an agent lane like `oncall`. Nothing
> is posted to the pull request.
> **Depends** Nimbus Phase 8 Wave 7, *Pre-review over HTTP*:
> `POST /v1/agents/prereview` under the `agents` scope. The brief exists upstream
> as the local-socket `prreview.*` calls, not yet as an `agents.*` method.

### N8.2 Incident records on alert pages · needs a route
> **What** On an alert or incident page, the gateway's assembled incident record:
> the timeline, the change and chat lanes, and the ranked cascade.
> **Approach** Read-only: viewing a record is the most this client does with
> one. Remediation stays at the terminal.
> **Depends** Nimbus Phase 8 Wave 7, *Incident records over HTTP* — design-first,
> scope to be decided. Do not build against a guessed route.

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

### N8.5 `excellence` as a service lane · needs a route (maybe)
> **What** On a service page, `nimbus excellence`'s brief: the catalog entry, DORA,
> flags and recent deploy and incident activity, in one answer.
> **Depends** Nimbus Phase 8's *`nimbus excellence` built-in agent*. If it ships as
> an `agents.*` method that the gateway does not exclude from HTTP, it is
> `reachable` through `POST /v1/agents/{agent}` the day it lands — check
> `GET /v1/agents`.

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
> **What** The on-call lane, and later the incident record (N8.2), on FireHydrant
> and Rootly incident pages as well as PagerDuty.
> **Depends** Nimbus Phase 12's FireHydrant and Rootly connectors; the lane itself
> is already served.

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
| `POST /v1/agents/prereview` | N8.1 | 8, Wave 7 | yes |
| An incident-record read | N8.2 | 8, Wave 7 | yes (design-first) |
| `nimbus ask` over HTTP | A free-form question, scoped to the page by default | 8, Wave 7 (proposed) | **no** |
| A text search over the index | Search from the toolbar; "continue reading" resurfacing | 8, Wave 7 (proposed) | **no** |
| A read of pending suggestions and approvals | Show what is waiting, approved at the terminal | 8, Wave 7 (proposed) | **no** |
| Narrower reads instead of the `data` scope: people, the audit trail, a branch field on `resolve`, a browse filter | The person behind a finding; the audit trail beside the ledger; restore the deploy verdict's branch read lost in gateway v10.0.0 | 8, Wave 7 (proposed) | **no** |
| An `itemId` arm on the item agents (`why`, `impact`, `expert`, `ownership`) | Lanes that answer about the candidate picked on an ambiguous page, not the page URL again (see architecture.md, "Lanes that take an input") | 8, Wave 7 (proposed) | **no** |
| Cancelling an agent run | A real Stop control on a running lane; a UI-only stop would lie | 8, Wave 7 (proposed) | **no** |
| Deleting a just-made clip | One-press undo from the clip toast | 8, Wave 7 (proposed) | **no** |
| A local-index mode for `ghost` and `conflicts` on a forge file | Who else is touching this file, without federation fan-out | 8, Wave 7 (proposed) | **no** |
| Suggested tags and a summary in the ingest response | A clip arrives already filed | 8, Wave 7 (proposed) | **no** |
| A topic-level relevance signal | "You've read N things about this" | 8, Wave 7 (proposed) | **no** |
| A deep link into the desktop app for an item | "Open in Nimbus" from a lane | 9 · Desktop Distribution (proposed) | **no** |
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

- **PDF capture** — clip a PDF open in the browser as readable text, with a
  graceful fallback for scanned PDFs (bundle a small extractor; no runtime deps).
- **Video transcripts** — clip a video's transcript track when the page has one;
  no transcript degrades to the bookmark fallback.
- **Full-page vs. readable toggle** — choose the capture shape per clip, remembered
  as a default. A good first contribution.
- **Hard pages** — wait-for-content heuristics and a smarter fallback chain for
  the unconnectored internal tools capture exists for. A connectored page is
  synced, never scraped harder.
- **Inline figures** — deferred when source metadata shipped: `body` is plain
  `textContent` by contract, so keeping figures means redesigning extraction, with
  its own body-cap and embedding consequences.
- **Tag memory** — suggest recently used tags and tags from related items as you
  clip. Upgrades to the gateway's suggestions when the ingest ask above lands.

### Ecosystem
- **Move the on-call answer type into the SDK** — `@nimbus-dev/sdk` has no
  `OncallBrief`, so `findings-guards.ts` mirrors the gateway's type by hand. Move
  it upstream, then replace the local projection with the SDK type.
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
  against a fixed local corpus of hard pages (never as telemetry).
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
