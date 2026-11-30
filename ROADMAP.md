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
surface is a fixed allowlist (invariant I13: deployments, SCIM, admin policy,
Teams events, clips, pairing, agent invoke, briefs and brief sources). Acting from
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
| An agent's answer about the page you are on | `nimbus why` / `impact` / `expert` / `catchup` / `decisions` | `POST /v1/agents/{agent}` (`agents`) | ✅ panel lanes |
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

"Proposed" means this roadmap's suggestion of where the row fits; Nimbus decides.

## Not tied to a gateway phase

Real work that closes no gateway gap. Capture improves what **Save** already
does; ecosystem items change how the client is built or where it runs.

### Capture · client only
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

<!-- OLD ROADMAP BELOW — deleted in a later commit of this PR -->

## Old roadmap (being removed)

### Nimbus Companion — Roadmap

> **Status:** a direction, not a commitment. This roadmap is vision-first: it
> states the end-state we're building toward, then breaks it into phases detailed
> enough to *pick up and build*. The [changelog](./CHANGELOG.md) is the record of
> what has actually shipped; [`docs/architecture.md`](./docs/architecture.md) is
> how today's code is built.
>
> **Contributor? Jump to [Good first clips](#good-first-clips) and the
> [contributor guardrails](#contributor-guardrails).** Every feature below is a
> self-contained brief — what it is, why it wows, the files it touches, a sketch
> of the approach, and how you know it's done.
>
> **Numbering:** this roadmap's phase numbers (C1–C11, 1–10) are its own and
> are unrelated to the phase numbers of the main Nimbus repository's roadmap.

### North star

**One gateway, N contextual surfaces — your agents where the work already is.**

Nimbus is one local gateway with N contextual surfaces. **The agents are the
product; a surface is only how you reach them without leaving where you already
are.** Every surface talks to the same gateway over the same contract and runs
the same agents — no surface owns an agent, and no agent is reimplemented per
surface; what differs is *context*. Today the terminal is the one first-class
surface, and the editor and the browser are treated as accessories — a
historical accident of build order, not a design decision. That is what this
roadmap changes.

This extension stops being a web clipper and becomes the **browser-side client
for the Nimbus gateway**. On a Bitbucket pull request or a Jenkins build, an
ambient panel recognises the page, resolves it to an item already in your index,
and runs the agents that already exist against it — *why does this change
exist*, *what breaks if it lands*, *who should review it* — with no context
switch to a terminal. The VS Code extension gets the same treatment from the
editor side, in its own repo.

Capture does not go away; it stops being the product. It becomes **one
capability of the client**: the fallback for surfaces the gateway has no
connector for, and for the pages a targeted sync can't fetch.

#### The original north star still holds

The reframe widens the promise below; it does not retire it.

**Everything you read, made findable, connected, and private — on your own
machine, forever.**

Most clippers are filing cabinets. You clip a page, it drops into a folder or a
tag you never open again, and the value of the capture decays to zero the moment
the tab closes. The clipper becomes a place things go to be forgotten.

Nimbus Companion is the opposite. A clip is not filed — it is **fed to a
private recall engine** that runs on your machine. What you save today makes what
you read tomorrow smarter: the moment you land on a page, the extension can tell
you *you've read three things about this before*, surface them in-context, and let
you pull the thread — without a single byte leaving `127.0.0.1`.

What the reframe changes is the scope of *what you read*: pull requests, builds,
issues and docs are reading too, and the connectors already index them. Findable,
connected, private, on your own machine — same promise, wider corpus.

#### Why the reframe — plainly

The clipper is a decent clipper. It is also in a fight it cannot win:

- **Nobody is using it.** AMO reports `average_daily_users: 0` after two weeks
  on the store.
- **The category is occupied.** Obsidian Web Clipper has ~900k users at 4.8
  stars and already ships local Ollama. Karakeep has ~28k stars, the same
  AGPL licence, plus OCR, PDFs, mobile and an MCP server. Being a slightly
  better clipper than those two is not a plan.
- **The name is already taken.** "Web Clipper (Nimbus)" by Nimbus Web Inc has
  roughly 50,000 users, so as "Nimbus Web Clipper" we collided with it in every
  store search. That is why the extension is now **Nimbus Companion** — see
  [The name](#the-name--decided-nimbus-companion) below.
- **The cross-corpus idea isn't unique either.** SurfSense (~15.7k stars) has a
  comparable architecture — Gmail/Slack/Jira/Confluence/Linear/GitHub
  connectors and an MCP server. Execution and the local-first guarantee are the
  difference, not the idea.

What is *not* commodity is what sits behind the gateway: more than a dozen
working agents over an index that already spans your pull requests, builds,
issues and docs. No clipper has that. Reaching it from the page you are
already on is the product.

#### The name — decided: Nimbus Companion

**Status: decided 2026-09-21.** The extension publishes as **Nimbus Companion**;
until then it was "Nimbus Web Clipper".

The collision was real and not ours to win by argument. "Web Clipper
(Nimbus)" is published by **Nimbus Web Inc**, a Delaware company: roughly 50,000
users, 154 ratings, 3.4 stars, last updated 2026-04-30. They hold the name in
this category, and the clash is with *Nimbus* sitting next to *Clipper*, not
with one exact string — so the new name keeps the tie to the Nimbus gateway and
leaves the clipper category. It also fits the reframe above: capture is one
capability of the client, not the product.

Considered and not taken: "Nimbus — Change Impact Agent" (the job-not-mechanism
pattern [`nimbus-vscode`](https://github.com/nimbus-agent/nimbus-vscode) uses as
*Nimbus — On-Call & Incident Agent*), "PR & Build Context Agent", "Merge
Readiness Agent", "Blast Radius".

What the rename is, and what it deliberately is not:

- **It is the `name`, the UI headings and the store-listing copy — nothing
  deeper.** "Clip" survives as a verb ("Clip to Nimbus", the clip commands, the
  gateway's `nimbus clip pair` and `/v1/clips`): those name an action, not the
  product.
- **`FIREFOX_ADDON_ID` must not change.** `src/manifest/manifest.ts:17` pins it
  to the literal `web-clipper@nimbus-agent.dev`, and Firefox keys an install to
  that gecko id — changing it orphans every existing Firefox install. The Chrome
  item id is derived from the publisher's public key, not from `name`, so it
  survives a rename untouched.
- **The repo slug, package name, Sonar key and zip names stay
  `nimbus-web-clipper`.** None of them is visible on a store page; renaming the
  repo is separate outward-facing work.
- **Sequencing is no longer a blocker.** The earlier worry — relaunching under a
  new name while **Nimbus#1006** was live (listings claimed clips stay local
  while `web_clip` routed to OpenAI embeddings when a key was set) would invite
  scrutiny of a privacy claim we could not back — lapsed when #1006 closed on
  2026-08-11.

#### Why this is credible, not aspirational

Most of this was wiring existing capability to a new surface — and by now most
of that wiring has actually landed. Re-verified against merged upstream in the
[Nimbus gateway repo](https://github.com/nimbus-agent/Nimbus) (`main` at
commit `34601b24`, past the `v1.27.0` release), not against this roadmap's own
earlier account of it:

- **Thirteen agents ship today** (counted on 2026-08-13; as of 2026-11-26 the
  gateway registers 18 `agents.*` methods and serves 12 of them over
  `GET /v1/agents`, see the update under C5.2), not the eleven
  this section originally counted — catchup, conflicts, decisions, expert, ghost, glossary, huddle,
  impact, janitor, ownership, preflight, why and why-peek, in
  `packages/gateway/src/agents/`. `ownership` and `decisions` are the two
  added since: `agents.ownership` (reads the ownership graph derived from
  already-indexed blame data, v1.24.0) and `agents.decisions` (the implicit
  ADR extractor).
- **An `agents.*` IPC namespace is already dispatched** — `agents.why`,
  `agents.impact`, `agents.expert`, `agents.whyPeek` and the rest, in
  `packages/gateway/src/ipc/agents-rpc.ts`.
- **Bitbucket, Jenkins, Jira, GitHub and GitLab are indexed connectors** with
  sync handlers (`packages/gateway/src/connectors/*-sync.ts`).
- **URL→item resolution has the data it needs** — `bitbucket-sync.ts` indexes
  `type: "pr"` with a `canonicalUrl`, `jenkins-sync.ts` indexes `type:
  "ci_run"`, and `canonical_url` is a real column on `item`
  (`packages/gateway/src/index/unified-item-v3-sql.ts`).

**Both gaps this section used to name as "honestly not built" are closed, and
this client is what closed them:**

- **The browser can reach `agents.*`.** `POST /v1/agents/{agent}` (202 +
  `runId`) and `GET /v1/agents/runs/{id}` shipped on the gateway's HTTP API,
  bearer-authed and recorded in the egress ledger (v1.23.0, "invoke read-only
  agents over the HTTP API"). This client calls both — see **C2.1**, shipped.
- **A resolve-by-URL read exists.** `GET /v1/items/resolve` shipped (v1.25.0),
  and the prediction this section made about *how* was specific and correct:
  it does bring a migration with it, but not an index on `canonical_url`
  directly. `canonical_url` itself is still un-indexed today — the read
  instead matches on a new **derived, indexed** `resolve_key` column (the
  "V52" migration), computed server-side from `canonicalUrl ?? url` through
  the same normalisation the client cannot run itself
  (`packages/gateway/src/index/resolve-key-v52-sql.ts`,
  `item-store.ts`). This client calls it — see **C1.1**, shipped.

What is genuinely still open is downstream of both routes existing, not a
missing route: the remaining items below (**C2.3**, **C2.4**, **C2.5**) are
about which agent goes on which page, in what shape, and against which item —
not about whether the browser can reach the gateway's agents at all.

The design spec for this client
(`docs/superpowers/specs/2026-08-01-browser-gateway-client-design.md`) was
written and merged in the gateway repo — then pruned from that repo once the
feature it specified shipped (it lives on in that repo's git history, the same
convention this repo's own `CLAUDE.md` documents for its own specs). The
briefs below, not that now-pruned document, are the current authority.

#### The local-first bet is unchanged

The bet underneath this is deliberate. The read-it-later graveyard is real —
Pocket sunset, Omnivore acquired and shut down, and everyone's carefully-clipped
libraries went with them. Every one of those was a cloud service that owned your
reading. **Local-first is the only durable answer**, and it is also the only one
that can make privacy a *feature you can see* rather than a promise you have to
trust. We turn the constraint into the pitch.

It matters *more* now, not less. A clipper only ever pushed what you chose to
send. A client asks the gateway to **fetch things on your behalf**, so "where
does my data go?" gains a second half — "and what did it go and get?" — that we
have to answer just as visibly.

To be the best client in this space, we win on four axes at once. Not one — all
four. That combination is the moat: no cloud tool can be this private, and no
private tool has this much of your working context already indexed.

### The four pillars

Every feature in every phase serves one of these. If it doesn't, it's out of
scope.

#### 1. AI-native retrieval — the moat

The Nimbus index is a semantic engine, not a bookmark list — and more than a
dozen agents already run on top of it. The client's job is to make that power
feel like magic *where you already are*: recognise the page, resolve it to the
indexed item, and put the agent lanes (why · impact · expert) one glance away.
Related-items, never-save-twice detection, asking questions of your own
reading, and auto-understanding every clip on arrival are the shallow end of
the same capability. This is the axis no cloud tool can match privately, and
no private tool can match on context.

#### 2. Capture quality & coverage — reach what the connectors can't

A capture is only as good as what it captured — and capture is now the **last
resort, not the first move**. On a resolve miss the client asks the gateway to
sync that one item; capture is what's left for the surfaces with no connector at
all (an internal wiki, a vendor console) and for pages a sync can't reach. That
keeps the coverage and fidelity work valuable, but re-aims it: the pages worth
being excellent at are the ones your working day runs through, not the ones a
read-it-later app is judged on.

The bar for that work is unchanged — the widest coverage and highest fidelity of
any extension: beyond the readable article to PDFs, video transcripts, and the
hard cases (SPAs, infinite scroll), captured the way you read — full-page or
readable, region or highlight-stitched — with faithful author/date/canonical
metadata and preserved figures.

Two defects gated this pillar: **Nimbus#1005** (clip bodies truncated to 512
characters while `wordCount` reports the full length) and **Nimbus#1006**
(`web_clip` routes to OpenAI embeddings when a key is set, contradicting the
store listings' local-only claim). Both closed upstream on **2026-08-11**. The
gate held for a real reason — widening capture on top of a body that was
silently truncated, or an embedding path that left the machine, would have made
both problems bigger — and that reason is now cleared, not argued away:
**C3.2** shipped once both were closed.

#### 3. Frictionless UX — no context switch

The best answer is the one you didn't have to go and fetch. The gesture we are
optimising is no longer "clip this" but "*don't make me open a terminal*": the
panel recognises where you are and offers what makes sense there, keyboard-first,
with honest instant feedback and a queue that heals itself offline. A generic ask
box is explicitly not the shape — the surface should already know what page it's
looking at.

The best capture is still the one you don't have to think about, and none of that
work is retired: one-gesture paths that all land in the same place, smart tag
suggestions, a command palette and one-press undo. Organization is a keystroke,
not a chore — and now so is getting an answer.

#### 4. Privacy & trust as a feature — provable, not promised

Local-first is worth nothing if the user can't *see* it, and the bar rises the
moment the client can ask the gateway to fetch something. Keep everything that
exists — a visible trust surface that answers "where does my data go?", a
connection panel that names the single origin it talks to, a preview of exactly
what gets sent, a secret that never touches a page, an open, reproducible,
dependency-free build — and add the second half:
what the gateway went and did on your behalf, visibly, after the fact. The
fetch-and-index route is deliberately allowlisted as an **I13** write rather
than reclassified as a read, precisely so it stays on the surface that gets
audited.

---

### How to read the phases

Phases are ordered on one principle: **ship what we can build today first** — it
needs no other repo and delivers value now — then the work that needs the Nimbus
gateway/engine to grow a new surface, then the ecosystem bets. Within a phase,
highest value first.

The reframe adds a second, superseding lens: **the client phases come first.**
They are lettered **C1, C2, …** so nothing below has to be renumbered. The numbered
phases **1–10** are all still here and most are still wanted — they were written
for a clipper, so where the reframe changes an item's priority or shape it now
carries a `**Reframe**` line saying so, with the reason. Nothing was dropped
silently.

Every item carries three tags so you can pick work that fits:

| Tag | Meaning |
| --- | --- |
| 🟢 **client-only** | Buildable today against the existing locked contract — the three original clip routes, plus everything the C-phases have since landed upstream (the `/v1/items/*` reads and targeted fetch, `/v1/agents/*`, `/v1/briefs*`, `/v1/egress*`, `/v1/services/resolve`, `/v1/preflight/deploy`, `/v1/connectors`, `/v1/health`), most behind their own token scope and the rest on the gateway's public read-only table. `GATEWAY_PATHS` in `src/shared/gateway.ts` is the current list. No other repo needed. |
| 🟡 **needs-gateway** | Client UI is ready; blocked on a **new gateway surface** proposed in the [Nimbus gateway repo](https://github.com/nimbus-agent/Nimbus). The brief names the surface it needs. |
| 🔵 **ecosystem** | Depends on a sibling repo landing (the Nimbus SDK, the engine's plugin story). |

Effort is a rough shirt-size: **S** ≈ one slice (a few focused days), **M** ≈ a
couple of slices, **L** ≈ multi-slice, needs its own design spec first.

Each brief follows the same shape:

> **What** · one line. **Why it wows** · the delight. **Touches** · where to start
> in the tree. **Approach** · a sketch, not a mandate. **Done when** · the
> acceptance bar. **Depends** · anything it waits on.

---

### Foundation — shipped ✅

The base you're building on is real, not a promise. This is what is on `main`
today and works end-to-end in both Chrome and Firefox. (The last cut release is
**v0.11.0**, and everything below has shipped in a tagged release except the
command palette (3.1), which is on `main` and not yet released —
`CHANGELOG.md` says which; its `[Unreleased]` heading is the honest boundary
for anything newer.)

- **Pairing** — redeem a 6-digit gateway code → long-lived bearer token
  (`/v1/clips/pair/confirm`), stored in `chrome.storage.local`, held by the SW.
- **Capture** — readable-article extraction (bundled Mozilla Readability) or the
  current selection, with a meta-description/URL bookmark fallback.
- **Clip ingest** — `POST /v1/clips`, with `created`/`updated` status surfaced.
- **Related-items panel** — on-demand, injected into the page (`/v1/clips/related`).
- **Offline retry queue** — persisted, self-draining, badge-tracked; terminal vs.
  transient failures handled distinctly.
- **Quick-clip** — context menu + `Alt+Shift+C`/`Alt+Shift+S` hotkeys + in-page
  toast confirmation.
- **Resilience** — 429 rate-limit pausing (persisted across SW eviction) and 413
  payload-too-large as a terminal reason.
- **Connection management** — pairing status + unpair.
- **Page recognition (Phase C1)** — pure surface recognisers for Bitbucket /
  GitHub / GitLab PRs, Jenkins builds and Jira issues (SaaS hosts are built in;
  self-hosted instances are configured per origin, with optional path prefixes);
  a lane-based panel shell that leads with the recognised surface and the
  resolved item; opt-in page access, granted per host. The resolve read is
  shipped against the gateway's real contract — see C1.1. Since widened to
  Linear, Confluence, PagerDuty and CircleCI, and to incidents, docs, product
  dashboards and source files.
- **Agent lanes (Phase C2)** — the seven lanes in `AGENT_LANES`
  (`src/shared/types.ts`) run the gateway's own agents against the recognised
  item, with MV3-safe polling and per-surface lane rules.
- **Targeted fetch + capture fallback (Phase C3)** — a confirmed single-item
  sync on a resolve miss, and page capture only as the last resort.
- **Activity (Phase C4.1)** — `src/ledger/` reads the gateway's egress ledger
  back: what was fetched, when, for which page, and how it ended.
- **Research briefs (Phase C5)** — a question across the tabs you pick, over
  passages you collected and over the index, with a local disclosure log.
- **Item and file lanes (Phases C6, C7)** — an issue or an incident gets *why*,
  *expert* and *ownership*; a source file gets *impact*, *expert* and
  *ownership*, answered against the reader's own checkout; and the panel offers
  only the lanes the paired gateway publishes.
- **Structured answers and links (Phases C8, C9)** — every lane renders its
  typed findings, gaps and provenance rather than a paragraph, and evidence
  titles link to the item they name wherever the answer can carry one.
- **Deploy readiness (Phases C10.1, C10.3)** — on a pull request or a build, a
  verdict over active P1 incidents, failing CI runs and merge conflicts, keyed
  by a repo-to-service binding the gateway helps seed.
- **Release** — tag-driven build/package + Chrome Web Store / Firefox AMO publish
  automation.

Read [`docs/architecture.md`](./docs/architecture.md) before your first change —
the load-bearing decisions and the two state machines are documented there.

---

### Phase C1 — Know where you are 🟢/🟡

*Theme: the panel's first job is recognition. Turn "a tab is open" into "this is
a Bitbucket PR in repo X, and here is the indexed item for it". Everything in C2
is worthless without this — and half of C1 is buildable today.*

#### C1.1 Page → indexed item resolution · 🟢 · M — ✅ shipped
> **What** Resolve the current page's URL to a single indexed item (service,
> type, id) — or an honest miss.
> **Why it wows** The panel stops guessing. Naming the item it resolved to is
> the whole difference between a search box and a client that knows the page.
> **Touches** `src/shared/recognise/`, `src/background/gateway-client.ts`,
> `src/shared/messages.ts`, `src/panel/panel-view.ts` (header states + the
> ambiguous-candidate chooser).
> **Approach** Send the page URL, get back at most one item, an honest miss, or
> a short list to choose from — resolution, not ranking. The client must not
> fall back to fuzzy hits and pretend they are the page.
> **Status** Shipped end to end, against the gateway's real contract:
> `GET /v1/items/resolve?url=`, its `resolve` token scope, and all four 200
> outcomes (`found` / `not_indexed` / `unresolvable_url` / `ambiguous`) as a
> closed union. The client does identity normalisation only (Jira issue-key
> upper-casing); the gateway owns canonicalisation and match confidence
> (`matchKind`) — see [`docs/architecture.md`](./docs/architecture.md#the-recognition-pipeline).
> A pairing made before the gateway grew token scopes gets a named re-grant
> path (`nimbus clip scopes`) instead of a generic error. `fetchable` — whether
> the gateway could fetch this URL itself — is parsed and carried through the
> message boundary on the `not-indexed` / `unresolvable` / `ambiguous` arms,
> unrendered for now; it is **C3.1**'s targeted-sync trigger.
> **This closes out the contract adaptation** tracked in
> `docs/architecture.md` (the design spec was pruned on delivery):
> the client was originally built against a guessed shape while the gateway
> route was still proposed; both landed, and this phase closed the gap between
> them.

#### C1.2 Surface recognisers · 🟢 · M — ✅ shipped
> **What** Pure modules that classify the current page — Bitbucket PR, Jenkins
> build, Jira issue, GitHub/GitLab PR/MR — and extract the canonical URL for
> C1.1.
> **Why it wows** The panel is right about where you are before it says
> anything, and being wrong is cheap to fix in one pure file.
> **Touches** a new `src/shared/recognise/` (pure, unit-tested), consumed by
> `src/panel/` and `src/popup/`; `src/options/` for the origin list.
> **Approach** Origin + path patterns → a `SurfaceKind`. Bitbucket, Jenkins and
> Jira are routinely self-hosted, so hostnames cannot be hardcoded — the user's
> origins come from settings, and an unknown host is simply unrecognised.
> **Done when** A fixture set of real URLs per surface classifies correctly,
> ambiguous pages classify as unknown, and adding a surface is one pure module
> plus tests.

#### C1.3 The ambient panel shell · 🟢 · M — ✅ shipped (panel user-summoned; ambient cue shipped opt-in, per host)
> **What** Grow the injected related-items panel into a lane-based shell: a
> header naming the resolved item, then one collapsed lane per available action.
> **Why it wows** It reads as *a client for this page*, not a results list that
> happens to be docked.
> **Touches** `src/panel/panel-view.ts` (pure render), `src/panel/panel-in-page.ts`.
> **Approach** Keep the render pure and lane-agnostic so C2 adds lanes without
> touching the shell. Related-items (4.1) becomes the first lane.
> **Done when** Resolved / unresolved / loading / error states all render from
> pure view code under unit tests, with no lane content yet.
> **Status** Shipped with related-items as the first lane. The panel stays
> **user-summoned** — opening it is still always a click or a hotkey, never
> automatic.
> Closed: the panel pins the page it was opened on, so its header and its lanes
> can no longer describe different items, and it offers a deliberate re-read when
> you navigate away — see
> `docs/architecture.md` (the design spec was pruned on delivery).
> **The deferred ambient half has now landed too:** on a host the user has
> granted page access to and separately switched a per-host "Surface
> automatically" toggle on for, landing on a page that resolves to exactly one
> indexed item mounts a small corner cue naming it — before any click. Clicking
> it opens this same user-summoned panel; the panel itself is unchanged. Every
> non-`found` resolve outcome is silence, not a cue that leads nowhere, and
> nothing is invoked ambiently — no agent, no lane. See
> `docs/architecture.md` (the design spec was pruned on delivery).

#### C1.4 Per-origin, opt-in recognition · 🟢 · S — ✅ shipped
> **What** Recognition needs to see the URL of pages that are not the gateway —
> a permission the clipper never held (capture rides an `activeTab` gesture).
> Ask for it per origin, at runtime, only for the sites the user names.
> **Why it wows** The one genuinely new privacy cost of the reframe, handled in
> the open instead of buried in a manifest diff.
> **Touches** `src/manifest/manifest.ts` (`optional_host_permissions`), a
> permissions module in `src/browser/`, `src/options/`.
> **Approach** Never a static `<all_urls>`. The *network destination* stays
> loopback-only — this is page access, a different axis, and the UI and store
> listing must not blur the two.
> **Done when** A user grants recognition for exactly the hosts they choose,
> revoking one silences the panel there, and the shipped manifest still requests
> no broad host permission up front.
> **Status** Shipped: `optional_host_permissions` is inert at install, and Options
> grants/revokes **per host** from a user click. Recorded honestly — the panel
> works on `activeTab` alone today, so the grant currently buys only gesture-free
> recognition, which **C2** is the first to need. The store listing explains why
> the optional pattern is broad (self-hosted hostnames are not enumerable).
> **The grant now buys something concrete:** the ambient half of **C1.3**
> (shipped) is the first thing that actually consumes gesture-free recognition —
> it is what a granted, toggled-on host makes possible. That slice also closed a
> real gap this phase had left open: the **Recognised surfaces** list built its
> rows from the user's own stored, self-hosted origins only, so `github.com`,
> `gitlab.com`, `bitbucket.org` and Jira Cloud — recognised with no configuration
> — had no row at all. Since the Grant button lives on a row, there was until
> then no way to grant page access to any of them. Built-in rows (with grant/
> revoke and no Remove) now close that gap.

#### C1.5 A second way into the panel · 🟢 · S — ✅ shipped
> **What** Add a panel entry point the browser cannot silently withhold — a
> context-menu item, and Options surfacing whether the `show_related` shortcut is
> actually bound.
> **Correction (2026-08-11):** this brief claimed the panel had "exactly **one**
> entry point". It did not. The popup's *Show related* button has existed since
> Slice 2 (`src/popup/popup.html`, commit `e99749b`), which is also why the
> `Alt+Shift+R` failure below was survivable rather than fatal. What remains is
> the context-menu trigger and the shortcut's visibility — the keyboard-only risk
> is real, the "unreachable" framing was not.
> **Why it wows** It stops the feature from disappearing. `suggested_key` is a
> *suggestion*: when something else already claims the combo, Chrome leaves the
> command unbound, reports nothing, and the keystroke goes to the page instead.
> The panel is then unreachable, with no error, no empty state, and nothing in
> the UI hinting that a shortcut exists. A user in that state concludes the
> feature is broken.
> **Found by** The Phase C1 manual pass (2026-08-09), first time it was run.
> `Alt+Shift+R` did not bind in Chrome; pressing it opened GitHub's own
> "switch repository" menu. Every other entry point in the extension has a
> click-driven fallback — clipping has the popup *and* the context menu — so
> this is the only capability reachable by hotkey alone. This roadmap also
> claimed C1.3 shipped with a "popup button"; it did not, which is part of why
> the gap went unnoticed. That claim is corrected above.
> **Touches** `src/background/quick-clip.ts` or a sibling for the context-menu
> registration, `src/browser/context-menus.ts`, `src/popup/`,
> `src/background/service-worker.ts` (route the new trigger into the same
> `injectPanel` path the command already uses).
> **Approach** One handler, several triggers — the command, the menu item and any
> popup button must converge on the existing injection path so the panel cannot
> drift between them. Keep the `activeTab` story intact: each trigger is a user
> gesture, so no new permission is needed. Consider surfacing the bound shortcut
> (or its absence) in Options, since the browser will not.
> **Done when** The panel can be opened without touching the keyboard, on a
> profile where the `show_related` shortcut is unbound, in both Chrome and
> Firefox.
> **Note (2026-08-14, Slice 1 — "Setup that works"):** that slice added a
> staged Options flow whose stage 2 (Connection) is the natural home for
> surfacing whether `show_related` is actually bound — but the readout itself
> did **not** ship there. It remains this item's own scope, arriving with
> Slice 2, not before.
> **Status** Shipped both halves this brief named. A **Show related in
> Nimbus** context-menu entry (`src/background/menus.ts`) opens the panel
> through the same `openPanel` path the hotkey and the C1.3 ambient cue use —
> right-clicking a page in a non-focused window opens the panel in the
> clicked tab, not the focused one. Options stage 2 now lists all three
> commands with the shortcut the browser actually bound
> (`src/browser/commands.ts`), never the manifest's `suggested_key`; an
> unbound command reads **Not set**, alongside a copyable per-target path
> (`chrome://extensions/shortcuts` / `about:addons`) to fix it — Chrome
> refuses to let an extension page link there directly. Closed along the way:
> the previous context-menu routing treated every unrecognised id as "clip
> the page," so adding this third entry without also fixing that would have
> made a right-click on it silently clip instead of opening the panel. See
> [`docs/architecture.md`](./docs/architecture.md#a-second-way-into-the-panel-phase-c15).

### Phase C2 — Run the agents from the page 🟢

*Theme: the payoff. Three questions on a code-review page, answered by agents
that already exist, without leaving the tab.*

#### C2.1 The code-review lanes — impact · expert · 🟢 · L — ✅ shipped (two lanes, not three)
> **What** On a resolved pull request: *what breaks if it lands*
> (`agents.impact`), *who should review it* (`agents.expert`).
> **Why it wows** This is the demo. The answers already exist behind the
> gateway; today you must stop reviewing and open a terminal to get them.
> **Touches** `src/panel/`, `src/background/gateway-client.ts` +
> `handlers.ts`, `src/shared/messages.ts`.
> **Status** Shipped **two** lanes, not the three originally briefed here.
> *Why does this change exist* is **not** one of them — the roadmap named
> `agents.why` / `agents.whyPeek` for it, and neither fits this surface:
> `agents.why` takes `{ ref, line? }`, where `ref` is a **local filesystem
> path** resolved against configured `[[filesystem.roots]]` and answered by
> **git blame on a local checkout** — it answers "why does this *line*
> exist", not "why does this *change* exist", and a browser on a PR page has
> neither the path nor necessarily the repo cloned at all. `agents.whyPeek` is
> **excluded from the HTTP surface entirely** — it is the namespace's one
> *synchronous* method (it returns its payload directly and never calls
> `notify`), so it cannot be represented on the `{runId}` + poll contract this
> client depends on; polling it would just wait out its own TTL into a 410.
> See **C2.4** below for a browser-viable version of "why". This roadmap
> previously named both as if they were reachable here; that was wrong, not a
> simplification made for time — corrected as part of landing this phase. Full
> reasoning: `docs/architecture.md` (the design spec was pruned on delivery).
> **Done when** Each lane returns a cited brief for the resolved item, or a
> plain "couldn't answer, and here's why" — never a silent empty lane. ✅ — see
> `AGENT_ERRORS` (`src/shared/types.ts`) and `renderLaneBody`
> (`src/panel/panel-view.ts`).

#### C2.2 Progress and delivery under MV3 · 🟢 · M — ✅ shipped (abort deferred)
> **What** Agent runs that outlive the service worker: start, poll, show
> progress.
> **Why it wows** Invisible when it works; the whole feature feels broken when
> it doesn't.
> **Touches** `src/browser/alarms.ts`, `src/background/service-worker.ts`,
> `src/background/agent-run-store.ts`.
> **Status** Shipped **polling plus `chrome.alarms`, not SSE** — MV3
> terminates idle service workers and a hanging stream dies with them. A run
> started before a service-worker eviction still delivers its result: every
> state transition is persisted to `chrome.storage.local`
> (`agent-run-store.ts`, TTL and eviction cap mirroring the gateway's own),
> `chrome.alarms` exists purely as the **eviction net** (a real poll cadence
> would need `chrome.alarms`' one-minute floor, which is far slower than an
> agent run actually takes), and the panel closing never loses a result —
> reopening it and re-expanding the lane replays the stored `done` brief
> instead of invoking the agent a second time. A lane left `failed`
> deliberately does re-invoke on that expand (a failure is not an answer, and
> the expand is an explicit user action) — see
> [`docs/architecture.md`](./docs/architecture.md#the-agent-lanes-phase-c21--c23).
> **Abort is deferred, not shipped** — this roadmap item originally claimed
> it. There is no upstream cancellation to hook into: `agents.*` has no
> `AbortController` and runs are not tracked in any registry a cancel could
> target. A UI-only "abort" that merely stopped polling would claim to cancel
> a run that is, in fact, still going — that would be lying to the user about
> what happened, not a smaller version of abort. Deferred until upstream
> offers real cancellation. See `docs/architecture.md`'s agent-lanes section
> for the fuller reasoning.

#### C2.3 The remaining lanes, surface by surface · 🟢 · M — ✅ shipped (three service-scoped lanes, on a new dashboard surface)
> **What** Map the other agents onto the pages they belong on —
> `agents.catchup` for a repo or board you have been away from,
> `agents.conflicts` and `agents.ghost` where ownership is unclear,
> `agents.preflight` on a deploy/build page, `agents.glossary` on an unfamiliar
> term, plus `agents.huddle` and `agents.janitor`.
> **Correction (2026-08-11), read from upstream source at `34601b24`+:** three of
> the agents named above are not reachable from a browser.
> `agents.preflight` is excluded from the HTTP surface deliberately — it is one of
> the three members of `HTTP_EXCLUDED_AGENT_METHODS` in
> `packages/gateway/src/ipc/agents-rpc.ts`, with `agents.premortem` and
> `agents.whyPeek`, though each is excluded for its own reason: `preflight`'s and
> `premortem`'s is side effects on the owner's machine an external caller should
> not trigger unprompted, while `whyPeek`'s is the one C2.1 already records above
> (it is the namespace's only synchronous method, so it cannot be represented on
> the `{runId}` + poll contract). So the deploy/build lane above cannot be built
> as briefed. `agents.ghost` and
> `agents.conflicts` both take `{ file: string }` (`requireFileParam`), the same
> local-checkout requirement that sent "why" to C2.4. What *is* browser-viable is
> the service-scoped set — `agents.catchup`, `agents.decisions` and
> `agents.ownership` all accept `{ service }`, which the recogniser already knows
> — plus `agents.glossary` (`{ term }`), which a selection supplies. Same class of
> error C2.1 had to correct for `agents.why`/`whyPeek`; recorded rather than
> silently edited.
> **The rule is now written down.** `LANE_SURFACES` (`src/shared/types.ts`) is
> where a new lane declares the surfaces it belongs on; adding a lane without one
> is a type error. This phase's done-when asked for that, and it shipped early
> with the page-context slice.
> **Correction (2026-08-13), read from upstream source at `ea37e0d0`:** three more
> stale claims, found while designing the service-scoped set — recorded rather
> than silently edited, same as the 2026-08-11 correction above.
> The **exclusion count above is wrong**: `HTTP_EXCLUDED_AGENT_METHODS` has
> **four** members, not three. `agents.negotiate` is the fourth, and it is
> excluded for a reason distinct from the other three — it has no side effects
> and its `{runId}` + poll shape fits the HTTP contract fine, but combined with
> `--person` it would let any holder of the `agents` token assemble a
> contribution dossier on any indexed person without the owner initiating it.
> The **"thirteen agents" figure used elsewhere in this roadmap** (the north
> star, pillar 1) is itself stale as of this same upstream read — there are more
> than thirteen now, `agents.negotiate` among them. Not corrected globally here;
> flagged where this slice's own research surfaced it. (Since corrected: see
> the C5.2 update below.)
> And the **framing above undersold what `catchup`, `decisions` and `ownership`
> needed**: "map the other agents onto the pages they belong on" implied an
> existing surface would do. It would not — those three answer about the whole
> connector, not a page's item, so dropping them onto an item page (a repo, a
> board) would put the same connector-wide answer on every page of that host.
> They needed a surface whose scope matches theirs, which did not exist. Full
> reasoning: `docs/architecture.md` (the design spec was pruned on delivery).
> **Why it wows** Each surface grows its own reason to keep the panel open.
> **Approach** One lane at a time, each earning its place on a real page. A lane
> that fires everywhere is noise, and noise is how ambient UI dies.
> **Depends** C2.1's invocation surface.
> **Status** Shipped the service-scoped set only — `catchup`, `decisions` and
> `ownership` — on a new recognised surface, `SurfaceKind: "home"`: a product's
> own dashboard (GitHub root; GitLab root or `/dashboard`; Bitbucket
> `/dashboard/*`; Jira Cloud `/jira/your-work` and Server
> `/secure/Dashboard.jspa`; Jenkins instance root, past any configured path
> prefix). The three lanes render there and nowhere else. A dashboard makes
> **no resolve call** — `Recognition.product` is already the gateway's connector
> id, so the lane needs only the `agents` token scope, not `resolve` — and two
> self-hosted instances of one product share a single cached answer, because
> `service` is a flat connector id and both instances are one scope. The C1.3
> ambient cue stays silent on a dashboard: it gates on a `found` resolve, and a
> dashboard resolves to none. `agents.glossary` is not in this slice — it needs
> selection plumbing into the lane path that does not exist yet, its own slice.
> `agents.huddle` and `agents.janitor` are also unaddressed.
> **Update (2026-08-14): the glossary lane has now shipped**, in the slice that
> also closed **C2.5** and **4.2**. It is the first lane whose input is not the
> page, and it needed two things this brief did not anticipate. `LANE_SURFACES`
> became **`LANE_RULES`**, a discriminated union — `{input:"page", surfaces}` vs
> `{input:"term"}` — so a term lane cannot be given surfaces and a page lane
> cannot omit them. And the term arm declares **no surfaces at all**: the lane
> answers on any page the panel opens on, including one the recogniser rejects,
> because `POST /v1/agents/glossary` takes `{ term }` and no URL, so the gate that
> decides which page URLs may reach the gateway has nothing to gate here. The
> lane materialises only once a term exists — no term, no lane, anywhere — and an
> over-long selection is refused in the lane rather than truncated into a question
> nobody asked. Its three upstream modes (`list`/`term`/`miss`) need no client
> branch: the run route returns one `brief` string for every agent, so all three
> arrive as text. `agents.huddle` and `agents.janitor` remain unaddressed.
> **Done when** Every shipped lane appears only where it is useful, and the
> rule that put it there is written down. ✅ for the three lanes shipped here;
> unit suite green. The plan's manual dev-load pass (`docs/development.md`) is
> still outstanding — and now also covers the glossary lane's two menu entries.

#### C2.4 A browser-viable "why" · 🟢 · M — ✅ shipped
> **What** Answer *why does this change exist* from the browser, without
> `agents.why`'s local-checkout requirement. Two directions worth spiking
> before committing to either: (a) a PR-shaped variant of `why` the gateway
> exposes over HTTP — e.g. resolving `ref` from the PR's diff hunks against a
> checkout the *gateway* already has, rather than one the browser needs; or
> (b) recasting the question as "why was this PR opened" and answering it from
> `agents.expert`'s own inputs (PR title/description/commits) instead of git
> blame, accepting a different, shallower answer than `why` gives on a file.
> **Why it wows** Closes the gap C2.1 opened: two of the three review
> questions from the original demo pitch now have a lane; this is the third.
> **Touches** Whichever surface the gateway spike lands on —
> `src/background/gateway-client.ts` + `handlers.ts`, `src/shared/types.ts`
> (`AGENT_LANES` grows a member), `src/panel/`.
> **Depends** A gateway-side decision on which direction (a)/(b) above — or a
> third — is worth building. **Propose there first**, same as C2.1 originally
> needed an HTTP agents surface at all.
> **Status** **Neither briefed direction shipped.** Reading the upstream
> source (`agents.why`, `packages/gateway/src/agents/why.ts`) showed the
> premise underneath both was wrong: four of `why`'s six lanes already
> discard the file and ask `findPrForSha` for the pull request it belongs to.
> Blame was never their subject — it is the *adapter* that gets from "a file
> line" to "the pull request that changed it", and a caller that already has
> the pull request does not need the adapter. So (a)'s diff-hunk checkout and
> (b)'s recast question were both solving a problem `why` didn't actually
> have. What shipped instead: the gateway gave `agents.why` a second, explicit
> entry point, `{ prUrl }`, alongside the existing `{ ref, line? }` — removing
> the adapter rather than routing around it. Four of the six lanes (pull
> request, ticket, discussion, driver) answer unchanged on this arm; two do
> not — `authorship` (line-level, and a whole change has no line) and
> `downstream` (the question the shipped **impact** lane already answers). The
> gateway's own subject line names both silences rather than the brief
> quietly coming back shorter, and that disclosure is registered against
> upstream invariant **I31** so an LLM rewrite of this brief cannot silently
> drop it.
> The work also fixed a live defect in the already-shipped **impact** lane
> found on the way: `agents.impact` resolved a PR URL by reconstructing an
> identity — a GitHub-shaped regex, a hostname-to-service guess, and a
> hash-keyed external id — and failed three independent ways on GitLab (its
> merge-request path doesn't match the regex, and its entities are keyed with
> `!` rather than `#` even when it does), on every self-hosted forge (the
> hostname guess matches no connector), and then fell through to a title
> scan that returned *something*, so the lane looked like it worked while
> silently missing coverage. Both agents now share one parse-free resolver
> that asks the index — `resolvePrSubject`, keyed off the same
> `resolveItemByUrl` path this extension's own resolve already uses — correct
> for every forge and every self-hosted instance without a host table.
> Full design: `docs/architecture.md` (the design spec was pruned on delivery).
> **Done when** A lane answers "why does this change exist" for a resolved
> pull request, without requiring the browser to have a local checkout of
> anything. ✅ — the lane gated exactly as `impact`/`expert` did at the time
> (`LANE_RULES.why`, `surfaces: ["pr"]`; **C6** later widens `why`'s surfaces
> to `issue` and `incident` too — see that entry) and appears under both the
> `resolved` and `chosen` headers. **Appearing under `chosen` is not the same
> as answering about the item picked there** — see the known gap below;
> correct that claim if you are about to repeat it.
> **Known gap, recorded rather than fixed here.** `agentParams` sends
> `{ prUrl: resolved.resolveUrl }` — the **page's** URL, never the candidate a
> `chosen` header names — so on that header the gateway re-resolves the same
> page URL through `resolveItemByUrl` and, if it was ambiguous, resolves
> ambiguous again; `why` then returns its miss brief under a header naming the
> item the user just picked. That is the exact failure **C2.5** says it fixed,
> reappearing one layer down. Inherited, not introduced here — `impact` sends
> the same param through the same resolver since Nimbus#1260, so this is not
> this slice's to fix. `ResolveCandidate.url` (`src/shared/types.ts:199`)
> already carries the picked candidate's own URL; a future slice can send that
> instead of the page URL for both URL-parametrised lanes (`impact`, `why`).
> **Also: this lane needs gateway 2.8.0** (Nimbus#1260) for `why`'s `{ prUrl }`
> arm. A pre-2.8.0 gateway 400s the invoke, and `invokeAgent`
> (`gateway-client.ts`) has no 400 branch — it falls through to
> `server_error`, so the panel offers a Re-run that can never succeed.
> Recorded, not re-plumbed; mapping 400 to its own lane state is a larger
> change and a follow-up alongside the one above.

#### C2.5 The lanes on a candidate you picked · 🟢 · S — ✅ shipped
> **Status** Shipped, together with the glossary lane C2.3 deferred and 4.2, as
> the "lane path takes an input" slice — the three share one contract change.
> `agent-run`/`agent-state` grew an optional `itemId`, guarded in `messages.ts`
> like every other cross-boundary value, and `resolveForAgent` honours it **only
> after confirming it appears in the candidate set that resolve produced** — an
> id the gateway never offered is refused. No extra call: the resolve had to
> happen anyway. The `item` the lane path carries is typed `ResolveCandidate`,
> not `ResolvedItem`, so nothing downstream can read a `modifiedAt` a picked
> candidate does not have. The panel's lane gate moved into a new pure
> `src/panel/lane-input.ts` rather than growing inside the 1,256-line
> `panel-in-page.ts`.
> **What** Offer the two C2.1 lanes on an **ambiguous** page once the user has
> picked which indexed item it is — today they appear only under a `resolved`
> header, so an ambiguous page shows no lanes at all, before or after the pick.
> **Why it wows** Ambiguity is the one case where the user has told the panel
> something it could not work out on its own. Throwing that answer away one
> control later is exactly the kind of small betrayal that trains people to
> stop using a panel.
> **Why it is deferred, not shipped with C2.1** The `agent-run` message carries
> only `{lane, pageUrl}` (`src/shared/messages.ts`), so `handleAgentRun`
> re-resolves the page for itself — and on an ambiguous page that second
> resolve is ambiguous again, which `resolveForAgent` refuses with
> `not_resolved`. Rendering the lanes on a `chosen` header would therefore put
> *"Nimbus couldn't pin this page to one indexed item."* directly under a
> header naming the item the user had just picked, and `not_resolved` withholds
> Re-run, so it would be terminal: two dead controls, every time. Carrying the
> picked id through the message is a contract change, not a render tweak, so it
> is its own slice.
> **Touches** `src/shared/messages.ts` (`agent-run` / `agent-state` grow an
> optional item id, plus its guard), `src/background/handlers.ts`
> (`resolveForAgent` honours a supplied id instead of re-resolving),
> `src/panel/panel-in-page.ts` (send the chosen id; render the lanes under
> `chosen`).
> **Approach** The id arrives from a content script, so it is untrusted input
> like every other cross-boundary value: guard it in `messages.ts`, and have
> the handler use it as the cache key and the `expert` lane's title source only
> after the resolve it came from is re-checked or the id is confirmed present
> in the ambiguous candidate set. Note a `chosen` candidate carries no
> `modifiedAt` — that is why it is a separate header state — so nothing in the
> lane path may assume a freshness it does not have.
> **Done when** Picking a candidate on an ambiguous page offers both lanes, and
> each answers about *that* item — never a re-resolve, and never a refusal
> contradicting the header above it.
> **Correction (C2.4):** that bar holds for `expert`, which is asked with the
> picked item's own title. It does **not** hold for the URL-parametrised lanes:
> `impact` and `why` are both asked with the *page's* `resolveUrl`, so the
> gateway re-resolves it and an ambiguous page answers with a miss under a header
> naming the item the user just picked — the exact refusal this bar forbids. See
> C2.4's **Known gap**; the fix is to send `ResolveCandidate.url` for those two
> lanes, and it is not done.
> **Correction (C6.1):** the same failure now occurs on **three** surfaces, not
> one — `pr`, `issue` and `incident`, which is every surface an item lane runs
> on. `why`, `expert` and `ownership` on an `issue` or an `incident` send
> `{ itemUrl: resolveUrl }` — the page's URL again — so an ambiguous issue or
> incident answers with a gap under the header naming the candidate the user
> picked, exactly as `impact` and `why` do on a PR. Still inherited rather than
> introduced, and the `ResolveCandidate.url` fix named above does not reach it:
> upstream `itemEntityFor` resolves whatever URL it is handed, so the only fix
> for the item lanes is an upstream **`itemId` arm** on those agents. Recorded
> so the count stops being wrong.

### Phase C3 — On a miss, sync — don't scrape 🟡

*Theme: what to do when the page is real but the index has never seen it. The
answer is to ask the gateway to go and get it, not to shred the DOM.*

#### C3.1 Targeted sync of a single item · 🟢 · L — ✅ shipped (resolve-after-fetch)
> **What** On a resolve miss, ask the gateway to fetch and index *that one item*
> through the connector that owns it, then answer against it.
> **Why it wows** The client is never stuck on "I don't know that page" for a
> service you have already connected — and the answer comes from the connector's
> real data, not from whatever the page happened to render.
> **Touches** `src/background/gateway-client.ts`, `src/shared/messages.ts`,
> `src/panel/` (a miss → sync → answer state).
> **Approach** Recorded decision: this is a **fetch-and-index write**, added
> explicitly to the **I13** write allowlist rather than reclassified as a read,
> and scoped to the single resolved item. A DOM fallback was considered and
> rejected — it produces a second, lower-fidelity copy of data the connector
> already models.
> **Depends** the gateway surface above. **Propose there first.**
> **Done when** A PR the index has never seen resolves after a bounded sync and
> the lanes answer; an unconfigured connector says so plainly instead of
> retrying.
> **Status** Shipped against the gateway's real `POST /v1/items/fetch` contract
> (see [`docs/architecture.md`](./docs/architecture.md#the-targeted-fetch-path)):
> an explicit-click button on a fetchable miss, the six wire outcomes collapsed
> to four honestly-distinct client states, a client timeout that never reads as
> a failure, and one fetch per panel. Honest gap: the done-when above bundles two
> things — "a PR resolves after a fetch" **and** "the lanes answer". Only the
> first is delivered here; the lanes are **C2**, which is unbuilt. Once C2 lands,
> it answers against exactly the item this slice already knows how to fetch and
> resolve — no further work needed in this slice for that to happen.
> **Update (2026-11-12):** C2 has since shipped (see Phase C2 above), so both
> halves of that done-when are now met.

#### C3.2 Capture as the last resort · 🟢 · M — ✅ shipped
> **What** For a surface with no connector at all — an internal wiki, a vendor
> console — capture the page and ingest it so the agents have *something*.
> **Why it wows** The reframe doesn't abandon the long tail; it just stops
> pretending capture is the main road.
> **Touches** `src/capture/`, `src/shared/clip.ts`, `src/panel/` (offer capture
> only after resolution and sync have both missed).
> **Depends** **Nimbus#1005** and **Nimbus#1006** — both closed upstream on
> 2026-08-11 (see pillar 2).
> **Done when** An unconnectored page can be turned into an indexed item in one
> gesture, and the panel is honest that this is a captured copy, not connector
> data.
> **Status** Shipped: the offer is gated on the gateway having nothing left to
> try — a resolve miss with a fetch that is unfetchable, not configured, needs a
> re-grant, or was never a fetch candidate at all — never instead of a better
> answer that's still available. Re-capture ships in this slice too, as a
> low-prominence **Update this copy** control running the identical capture →
> preview → send flow; because ingest is an upsert, the result is one refreshed
> item, never a duplicate. The honesty is keyed on the item, not the moment —
> `service: "nimbus"` / `type: "web_clip"` renders the captured header whether
> the panel just captured the page or is opening on it a month later, so a copy
> never quietly ages into looking like connector data. Two known limitations,
> recorded rather than left to be discovered: the durable header holds only on a
> **recognised** page — an unrecognised page never reaches resolve at all, so
> the confirmation is a terminal "Saved a copy of …" line, not a durable header —
> and the offer does not appear while a fetch is merely rate-limited or still
> working — retrying beats scraping. See
> [`docs/architecture.md`](./docs/architecture.md#capture-as-the-last-resort-phase-c32).
> Full reasoning:
> `docs/architecture.md` (the design spec was pruned on delivery).

### Phase C4 — Trust for a client that fetches 🟢/🟡

*Theme: the extension can now cause the gateway to reach out. Pillar 4 has to
grow a second half to match.*

#### C4.1 "What did the gateway do for me?" · 🟡 · M — ✅ shipped
> **What** A browser-side record of the actions this extension caused: what was
> fetched, when, for which page, and how it ended.
> **Why it wows** "Nothing leaves without you seeing it" stops being only about
> outbound clips and starts covering everything done on your behalf.
> **Touches** `src/options/` (a log view), `src/background/gateway-client.ts`.
> **Approach** The gateway already has the primitive — an append-only egress
> ledger with `nimbus prove` (**I29**). Whether a targeted sync lands in that
> ledger is a question for the upstream design, not something to assume here;
> the client should read the gateway's record rather than keep a private one it
> could quietly disagree with.
> **Depends** a read surface over that record. **Propose in the gateway repo.**
> **Done when** Every gateway-side fetch the panel triggered is listed with
> time, target and outcome, and the list does not contradict the gateway's own.
> **Status** ✅ **Shipped, and the done-when is met.** Every gateway-side fetch
> the panel triggered is listed with time, target and outcome, and the list is
> the gateway's own record rather than a copy that could contradict it.
> `src/ledger/` is the Activity page, `src/options/ledger-summary-view.ts` the
> trust-panel line, and `src/shared/egress.ts` the partition both share so they
> cannot disagree about what is yours. The gateway half — the `egress` scope and
> the four read routes — landed in Nimbus#1319. A gateway older than that 404s
> and the page says so rather than showing an empty list. The two promises this
> brief could not originally reach — *which page* and *how it ended* — are both
> met now, and by the same mechanism: a completed fetch appends a second row
> (Nimbus#1325, gateway 2.18.0) carrying its outcome and, on success, the item
> id. That superseded the original plan to derive identity by parsing the URL
> before the fetch, which would have needed a normalised parser exported from
> five connectors. See
> `docs/architecture.md` (the design spec was pruned on delivery).
> The design reads the upstream and settles the question this brief left open:
> **yes, a targeted sync is ledgered.** `sync/targeted-fetch.ts` appends one row
> per fetch before calling the connector, and agent runs over HTTP append one
> `source_type='http'` row each. Three corrections to this brief follow from
> reading the rows themselves. **The dependency is narrower than "a read
> surface":** `egress.list`/`head`/`verify`/`proveWindow` already exist as IPC
> verbs — what is missing is an HTTP route over them, plus an `egress` scope
> (granted to an existing pairing with `nimbus clip scopes`, so no re-pair).
> **The done-when was not reachable from the rows as they then were:** a fetch
> row carried no item identity ("for which page") and is appended *before* the
> fetch, so it recorded authorization rather than outcome ("how it ended"). Both
> were proposed upstream and both have since landed — outcome as its own design
> there, carrying the item id with it. **The `Touches` line understates it:** the log outgrew
> an options section, so it is a summary line in the trust panel plus its own
> page, and the reads live in a new `egress-client.ts` rather than in
> `gateway-client.ts`. The client slices were sequenced to ship
> against the read route alone.

#### C4.2 Preview before a fetch · 🟢 · S — ✅ shipped
> **What** Extend the pre-send preview (1.3) to cover fetch requests: show
> exactly which item you are asking the gateway to go and get, before it goes.
> **Why it wows** Same promise as 1.3, applied to the new direction of travel.
> **Touches** `src/popup/popup.ts`, `src/panel/panel-view.ts` — folds directly
> into 1.3's preview component.
> **Done when** No gateway-side fetch happens without the user having seen what
> it will fetch, or having turned the confirmation off deliberately.
> **Status** Shipped, folded into **1.3**'s preview exactly as briefed: one pure
> builder in `src/shared/preview.ts` produces both previews and one renderer
> draws both, so the fetch confirm and the clip confirm cannot drift from each
> other or from the request actually sent. The panel's fetch button now names
> the service, the type and the address and waits for Send. Unlike the clip
> preview, this one has **no off switch** — a targeted fetch is an I13 write
> under your own stored credential, so it is always confirmed.

### Phase C5 — Ask across what you have open 🟢

*Theme: the first capability whose input is a set of pages rather than the page
you are on — and the one thing a browser surface can do that the terminal and
the editor structurally cannot.*

#### C5.1 Research briefs from your open tabs · 🟢 · L — ✅ shipped
> **What** Pick the tabs you have open, ask one question the recognised set
> scaffolds, and read a cited brief with findings, conflicts and gaps.
> **Why it wows** "The six things I have open right now" is context no other
> Nimbus surface has. Conflict detection across your own tabs is the output no
> clipper can produce at all.
> **Touches** `src/shared/brief.ts`, `brief-report.ts`, `brief-log.ts`,
> `safe-url.ts`; `src/background/brief-client.ts`, `brief-handlers.ts`,
> `brief-run-store.ts`, `brief-log-store.ts`; `src/brief/`;
> `src/options/brief-log-view.ts`.
> **Status** Shipped against the gateway's five-route research-briefs surface
> (`POST /v1/briefs` → `/sources` → `/run` → poll → `/save`), which was already
> built for a client like this one — `MAX_SOURCES_PER_RUN`'s comment reads "the
> client caps its composer at this number".
> **No new manifest permission, and that is not a compromise:** `tabs.query`
> withholds `url`/`title` without host permission for that tab, and host
> permission is exactly what capture needs — so the set the composer can *name*
> is the set it can *read*. An ungranted tab is counted, never guessed at. This
> is the second thing **C1.4**'s per-host grant buys, and the first that needs it
> on several tabs at once. **Qualifier (C5.3):** this holds for *enumeration* —
> `tabs.query` withholding a name without a host grant. A passage is named on an
> ungranted origin too, because the user selected the text and right-clicked it;
> the gesture is the grant, the same way it already is for `clip-selection`.
> **The question is scaffolded by the recognised set**, with free text behind a
> collapsed control — the non-goal below is about which affordance leads, not
> about forbidding typing.
> **The honest gap:** the client cannot promise synthesis stays local.
> `createBriefLlm` falls back to a remote provider when no local one is
> available, and no pre-run signal exists. So the confirmation names every source
> and states the uncertainty; the report says what actually happened. The
> upstream fix was proposed **in the gateway repo, not this one** — the
> `2026-08-17-brief-synthesis-destination-design` spec, on a
> `dev/asafgolombek/briefs-prerun-disclosure` branch that no longer exists: a
> synthesis policy echoed at create, a tighten-only `requireLocal`, and the
> `model` egress class raised. Only the last has landed (upstream's `model`
> coverage is `per-call` now), so a remote synthesis is recorded after the
> fact, but nothing signals it before a run and the gap stands.
> **Done when** A set of open tabs becomes one cited brief, a page that cannot be
> read is named rather than silently dropped, and nothing claims a destination it
> cannot know. ✅ Full reasoning:
> `docs/architecture.md` (the design spec was pruned on delivery).

#### C5.2 Corrections this phase records
> **5.1 "Ask-your-clips" is superseded, not delivered.** Its stated dependency —
> "a query/QA endpoint on the gateway (e.g. `POST /v1/clips/ask`)" — does not
> exist and, on this evidence, will not. The capability landed in a different and
> better shape: a staged brief whose sources the client supplies. Recorded the
> same way **3.4** was recorded as superseded by C1.3's ambient half, rather than
> silently retagged. **Update (C5.4):** the one piece this correction still
> called *genuinely unbuilt* — a brief with `useIndex: true` — has since shipped.
> After C5.4, nothing in 5.1 remains unbuilt.
> **2.3 "Highlight-stitching" is re-aimed.** Its reframe note already said the
> collect UI would have to live as a panel lane. A brief's source list is the
> better home for "assemble several things into one"; the selection half becomes
> a follow-up to C5.1.
> **C4.1 is half-delivered, and its approach note needs qualifying.** It says to
> read the gateway's record rather than keep a private one that could disagree.
> True for fetches; **false for `model`-class egress**, where
> `THIS_BINARY_COVERAGE.model` is `none` and there is no record to read at all.
> C5.1's local disclosure log is that half; reading the gateway's own record for
> the other half is still blocked on a read surface that does not exist.
> **Update (2026-10-03):** both halves have moved. C4.1's done-when is met (see
> its row), and upstream's `model` coverage is now `per-call`, so a remote
> synthesis does reach the gateway's record — as vendor, model and task only, so
> the local log is still the one record of the question and the source count.
> **C1.4's status line is stale.** It says the per-host grant "buys only
> gesture-free recognition, which **C2** is the first to need". C1.3's ambient
> half already dated that, and C5.1 is the first consumer needing the grant on
> several tabs simultaneously.
> **The "thirteen agents" figure is still stale**, as the 2026-08-13 correction
> flagged without fixing globally. Not fixed here either — this phase consumes no
> agent — but noted again so the next reader does not treat it as verified.
> **Update (2026-10-03):** fixed — the north star and pillar 1 no longer state a
> count. **Update (2026-11-26):** re-derived from the gateway source
> (`packages/gateway/src/ipc/agents-rpc.ts`): 18 agent methods are registered,
> and `EXTERNAL_EXCLUDED_AGENT_METHODS` withholds six (`preflight`, `premortem`,
> `whyPeek`, `negotiate`, `changelog`, `standup`), so `GET /v1/agents` serves 12
> (catchup, conflicts, decisions, expert, ghost, glossary, huddle, impact,
> janitor, oncall, ownership, why). The figure is
> derived (`EXTERNAL_AGENT_NAMES`), so read it from the route, not from here.

#### C5.3 Passages as brief sources · 🟢 · M — ✅ shipped
> **What** Right-click a selection anywhere → **Add to brief**. Passages
> accumulate across pages and across tabs; the brief composer shows each page
> as one row you can pick, passages by default; a page you highlighted three
> times arrives at the gateway as one source holding those three passages, in
> the order you collected them.
> **Why it wows** A brief's sources were whole pages; reading isn't — you find
> the three paragraphs that matter and want the brief built on those, not the
> navigation chrome and the eleven other sections that happened to share the
> URL. Because the text is captured *when you highlight it*, a passage
> survives closing the tab, and for the first time the pre-send preview can
> show the actual text that will leave rather than a description of it.
> **Touches** `src/shared/passage.ts` (new, pure); `src/background/passage-store.ts`,
> `passage-collect.ts` (new), `menus.ts`, `service-worker.ts`;
> `src/shared/messages.ts` (`BriefStartRequest.picks`'s shape guard — the outer fence, not the dedupe), `preview.ts`,
> `preview-view.ts`; `src/background/brief-handlers.ts`; `src/brief/brief-view.ts`,
> `brief.ts`, `brief.css`.
> **Approach** The collect gesture reuses `captureTab` — the same call the
> clip path already makes — never the menu click's `info.selectionText`, which
> the browser truncates without saying so; a passage is long by nature, so
> collecting off that field would file a silently cut excerpt under the user's
> own gesture. Passages sharing a fragment-stripped URL stitch into one source
> body joined by `PASSAGE_SEPARATOR`; `capturedAt` is the oldest passage's
> time, because a stitched body is only as fresh as its oldest text. One
> storage key, one pure rules module owning every cap, and a failed write
> refuses rather than evicts — a passage exists in exactly one place and was
> put there by hand.
> **Done when** A highlighted passage is named in the composer, its exact text
> is visible in the pre-send preview, and sending it removes it from the
> collection — while a run that fails, or a row sent as the whole page
> instead, leaves its passages untouched. ✅
> **Status** Shipped, with divergences from the plan worth recording. The
> whole-page toggle is reversible in both directions: a review caught that the
> first pass made passages vanish for the session once you clicked "Use the
> whole page instead", so a row already in whole-page mode now carries "Use
> its passages instead", and a tab closing releases whole-page mode rather
> than stranding the collection. "A URL is declared exactly once" is enforced
> in `handleBriefStart`, not the composer — the composer renders one row per
> page key, but the message guard checks shape, not uniqueness, so the dedupe
> lives at the layer that declares. A failed tab enumeration no longer hides
> the collection; a passage group needs no tab, so its rows render beneath the
> error line. And the preview shows the exact bytes: `stitch` and the
> preview's body join on the same imported `PASSAGE_SEPARATOR`, so what the
> preview shows is byte-for-byte what gets sent — asserted by
> `test/e2e/passages.e2e.ts` against what the mock gateway actually receives,
> which required fixing a real pre-existing bug: the mock gateway's `serve()`
> silently dropped every POST body, so no spec had ever been able to assert on
> one. This entry is itself a correction: Phase C5 had no brief for this work,
> only C5.2's note that it was coming. 2.3's status line below and C5.1's
> qualifier above record the other two the design's own *Corrections to the
> roadmap* lists. Full reasoning:
> `docs/architecture.md` (the design spec was pruned on delivery).

#### C5.4 Briefs over your index · 🟢 · M — ✅ shipped
> **What** One checkbox in the composer — **Also search what Nimbus has
> indexed** — lets a brief's gateway search its own index with the question
> text and cite what it finds, alongside the tabs and passages you picked.
> **Why it wows** A brief has only ever been built from what you have open
> right now; everything Nimbus already knows sat one process away and was
> never consulted. One box lets a brief draw on
> your own saved context without you going to find and re-open it.
> **Touches** `src/shared/brief.ts`, `preview.ts`, `messages.ts`,
> `brief-report.ts`, `brief-log.ts`; `src/background/index-pref.ts` (new),
> `brief-handlers.ts`, `brief-client.ts`; `src/brief/brief.ts`,
> `brief-view.ts`; `src/options/options.ts`, `options.html`,
> `brief-log-view.ts`; `test/e2e/index-brief.e2e.ts`, `mock-gateway.ts` (taught
> to serve index hits, which it did not before).
> **Approach** `index-pref.ts` is modelled on `preview-pref.ts` but fails the
> opposite way — default **off**, fallback **off** — because the safe
> direction for a control that widens what a run consults is "don't", not
> "show something nobody asked for". The index is a checkbox, not a source
> row: the composer's rows are things the client *feeds*; the index is
> something the gateway supplies. Because the client cannot read the
> gateway's index in advance, the pre-send preview names the bound it may
> draw on (up to 8 items) and says plainly it cannot list them and that the
> question text is what gets searched, rather than guessing at a list the
> finished report might then contradict — the report is where every item
> actually used gets named, and an indexed citation carries a visible marker
> and a type label so it never reads like a tab you chose. `kind: "clip"` is
> kept on the wire and redocumented as "an item from your index" rather than
> renamed, because it is persisted in every saved brief upstream; the new
> `itemType` carries what the item actually is, and only the type is shown —
> never the item id, which is a hex digest useless to a person.
> **Done when** Ticking the box before Send is what decides whether the
> create body carries `useIndex: true`; the preview states the bound and
> that the question is the text searched; the finished report marks every
> indexed citation distinctly; the choice persists across sessions and is
> visible and resettable in Options; and none of this relaxes the
> at-least-one-pick rule the composer already enforced. ✅
> **Status** Shipped in two steps, and the second one is the point. It shipped
> with every user-facing string deliberately NARROW — *your saved clips* —
> because the gateway's brief search was still scoped to `itemType:
> "web_clip"`, and `publish.yml` puts this copy into two public store listings
> off a `v*` tag with no manual gate, so a claim true only of an unmerged
> branch would have reached users before the behaviour did. The widening then
> landed upstream (Nimbus#1253) and the nouns widened with it: the composer
> checkbox and its hint, the Options toggle and its hint, `INDEX_NOTICE`, the
> egress-log line, the changelog and the docs. A citation's "from your index"
> never moved — true on both sides, since a clip is in your index. The rule
> that produced the narrow phase is the durable part: a client string that
> describes gateway behaviour states what the SHIPPED gateway does, and
> `test/unit/preview.test.ts` pins whichever side is currently true.
> **The index cannot be a brief's sole corpus, and this does not
> change that:** `POST /v1/briefs` 400s on an empty `sources` array
> regardless of `useIndex`, so an index-only brief — almost exactly what 5.1
> originally asked for — stays unreachable from the composer; allowing
> `sources: []` is an upstream validation change with its own consequences
> and belongs in its own slice, not a clause in this one. **The honest gap
> this slice discloses rather than closes:** clips are embedded locally, but
> the search's *query* — your question — is routed through the gateway's
> ordinary embedding configuration and may leave the machine; the preview
> says so. This entry is itself a correction: Phase C5 had no brief for this
> work, only C5.2's note that it was coming, which this entry's update now
> marks resolved. Full reasoning:
> `docs/architecture.md` (the design spec was pruned on delivery).

---

### Phase C6 — Lanes on an item 🟢

#### C6.1 Issue and incident get why, expert, ownership — and the panel stops guessing the lane list · 🟢 · M — ✅ shipped
> **What** A Jira issue, a Linear issue and a PagerDuty incident gain three agent
> lanes — *how did we get here*, *who should I talk to*, *who owns this* —
> answered about the one indexed item the page resolves to. The panel also stops
> asserting a hardcoded lane list: it reads `GET /v1/agents` on every resolve and
> offers only what the paired gateway actually publishes. That guarantee holds
> when the read succeeds. A gateway that cannot answer it is not second-guessed:
> the item lanes are withheld, because their arm was never confirmable, and every
> other lane renders exactly as it did before — offered without having been
> confirmed as published, which is the pre-C6 behaviour rather than a claim about
> this gateway.
> **Why it wows** C1.2's widening (#87, #88) reached these products and then had
> nothing to run on them — an issue got a header, a freshness line, Related and
> the glossary box, and no lane at all. This closes that without guessing at a
> gateway version: the panel asks.
> **Touches** `src/background/agents-capability.ts` (new — the roster read, the
> `ITEM_ARM_FLOOR` version gate), `handlers.ts` (`agentParams` generalised to
> `lane × surface`, the new `offeredFor`), `src/shared/types.ts` (`LaneRule`
> generalised to a `LaneSurfaceMap`, `scopeForLane`), `src/shared/messages.ts`
> (`offeredLanes` on the resolve response), `src/panel/panel-in-page.ts` (honours
> the offered set, item-surface lane titles).
> **Approach** `GET /v1/agents` answers `{ agents, version }` in one request,
> read fresh on every resolve rather than cached with the pairing, so an
> upgraded gateway is reflected without re-pairing. Agent names alone cannot say
> whether `why`, `expert` and `ownership` accept an item URL — all three have
> been published for releases — so the three item-surface pairs additionally
> require the gateway version to meet `ITEM_ARM_FLOOR` (`7.5.0`, the release
> upstream Nimbus#1421 shipped in). A gateway that does not report a version —
> including 7.5.0 itself, which has the arm but predates the field — fails
> closed and gets none of the three; a gateway too old to answer `GET
> /v1/agents` at all is not second-guessed: on a pull request or a dashboard
> the panel renders exactly as it did, with nothing withheld — and on an issue
> or an incident the three unconfirmable lanes are withheld, which is also
> exactly as it did.
> **Done when** The three lanes run on a Jira issue, a Linear issue and a
> PagerDuty incident, against the item each resolves to; the panel offers
> exactly the lanes the paired gateway's roster (and, for these three, its
> version) says it can serve; and neither `pr`'s existing
> `impact`/`expert`/`why` nor `home`'s `catchup`/`decisions`/`ownership`
> changed behaviour. **All four clauses are now met.**
> **Depends.** `GET /v1/agents` upstream answered `{ agents }` alone until
> Nimbus#1428 added the **version field** in **v7.7.0**; Nimbus#1421 had
> already added the item **arm**, in v7.5.0. `meetsFloor` needed both: below
> 7.7.0 (7.5.0 and 7.6.0 included) the gateway has the arm but cannot say what
> it is, so it fails closed and the three item lanes stay withheld — a
> locally built gateway included, since a local build reports no version at
> all rather than `0.0.0` and therefore fails closed before the
> development-build allowance in `meetsFloor` can apply. At 7.7.0 or later the
> lanes run. The manual checks in `docs/development.md` are runnable now.
> **The honest bound: a Confluence page still gets none of these.** It indexes
> upstream as `type: "page"`, which has no graph entity, and all three lanes
> answer from graph edges — offering them there would mean a permanently empty
> answer under a header that looks like every other lane. That reads as "there
> is nothing" when the truth is "this cannot be asked", so `doc` keeps exactly
> what it had: header, freshness, Related, `glossary`. **A gateway below the
> version floor is bound the same honest way** — not offered the three lanes,
> not shown them failing.
> **The `expert`-on-`pr` deferral is resolved, not re-triggered.** §4.2 wanted
> `expert` on a pull request switched from `{ topicOrFile: item.title }` to the
> item arm; a straight switch was rejected because it would have withheld a
> working, shipped lane from every gateway below the floor. It now sends
> `{ itemUrl }` when the gateway meets `ITEM_ARM_FLOOR` and falls back to
> `{ topicOrFile: item.title }` otherwise — floor-conditional, never withheld.
> See C7's entry for the arm-policy table this needed.
> **The ambiguous-page gap now reaches three surfaces, not one** — `pr`, `issue`
> and `incident`, every surface an item lane runs on. C2.4's known
> gap — a lane asked with the *page's* URL, which the gateway re-resolves and
> finds ambiguous again, reporting a miss under a header naming the item the
> user just picked — applies verbatim to `why`, `expert` and `ownership` on
> `issue` and `incident`, because they send `{ itemUrl: resolveUrl }` for the
> same reason `impact` and `why` send `{ prUrl: resolveUrl }` on a PR.
> Inherited, not introduced here, and the only real fix is an upstream `itemId`
> arm on those agents — sending `ResolveCandidate.url` would help only where the
> candidates have distinct URLs, which is exactly not the ambiguous case. Named
> once, here, rather than left as a fourth silent copy. See **C2.5**'s
> correction note.
> Full design:
> `docs/architecture.md` (the design spec was pruned on delivery)
> (§4; §5's file-page lanes are **C7**, below, and not part of this entry).

---

### Phase C7 — The file you are looking at 🟢

#### C7.1 A source file gains impact, expert and ownership · 🟢 · M — ✅ shipped
> **What** A GitHub, GitLab or Bitbucket file page (`.../blob/<ref>/<path>` and
> the Bitbucket `/src/` equivalent) is a recognised surface. It gains **three**
> agent lanes — *what breaks if this changes*, *who knows this file*, *who owns
> this* — answered about the file, resolved against the reader's own checkout
> by the gateway. **Not the five an earlier draft of the design named:** `ghost`
> and `conflicts` are federation-only, the forge arm refuses namespaces, and
> both would answer nothing on every gateway forever — see §4.7 of the design
> for why that is a permanent exclusion, not a deferral.
> **Why it wows** "What breaks if I touch this" and "who do I ask about it" are
> questions every reader of unfamiliar code has, on a surface (a lone file, no
> PR context) the panel previously did not even recognise.
> **Touches** `src/shared/recognise/` (the three forge matchers, each carrying
> the repo coordinate and an opaque `refAndPath` — the client cannot split a
> branch name from a path and does not try), `src/background/handlers.ts` (the
> `file` branch in `resolveForAgent`, the once-per-page probe run beside the
> roster read), `src/background/gateway-client.ts` (`resolveFile`, its outcome
> parser), `src/shared/messages.ts` (the probe's outcome on the resolve
> response), `src/panel/panel-in-page.ts` (the file header,
> `SURFACE_LANE_TITLES.file`, the two miss sentences, and offering the lanes
> only on a resolved file — this surface's gate is the probe, not
> `ITEM_ARM_POLICY`, which has no `file` rows).
> **Approach** The gateway disambiguates `refAndPath` against the file list it
> already holds for that repo — the same division of labour as C1.2's URL
> parsing. A file the gateway cannot place gets **one** sentence, not a lane
> each: `remote_not_tracked` ("no local checkout of this repo") is a different
> fact and a different remediation from `file_not_indexed` (the repo is known,
> the file is not), and the panel says which. A gateway that does not serve
> the resolve route — every one that exists today — leaves the page exactly as
> it rendered before this branch: recognised, no lanes, no banner — silently,
> the same fail-quiet the roster read makes.
> **Done when** All three lanes run on a file the gateway resolves, against the
> reader's own checkout; a file it cannot place shows the correct one of the
> two miss sentences and no lanes; a gateway without the probe route changes
> nothing about how the page renders. ✅ **Met.** The client half was complete
> at #98; what was missing was a gateway that could answer.
> **Status** `GET /v1/items/resolve-file` landed upstream in **Nimbus#1447**
> and ships in the release after 7.9.0 — a thin read over `resolveFileByRemote`
> under the existing `resolve` scope, returning `path` alone and never the
> reader's local `repoRoot`. It needed no client change and no re-pairing, as
> this entry predicted. The forge arm the lanes send once a file resolves
> (`{ service, repo, refAndPath }`) had already shipped in v7.6.0
> (Nimbus#1424). There is no version floor on either half: the route's
> **presence** is the capability signal the panel probes.
> Client rendering is now pinned end to end by `test/e2e/file-lanes.e2e.ts` —
> the hit, both miss sentences, and the fail-quiet 404 branch that made this
> feature silently inert for as long as it shipped without a gateway.
> **One bound, worth knowing before you file a bug.** Upstream
> `parseRemoteUrl` accepts only `github.com`, `gitlab.com` and `bitbucket.org`,
> and requires an `owner/name` path of exactly two segments. A **self-hosted**
> forge — GitHub Enterprise, self-hosted GitLab/Bitbucket — and any **GitLab
> subgroup** project therefore answer `remote_not_tracked` however the reader's
> checkout is configured, because no `repo` entity can exist for them. The
> client recognises self-hosted forges and sends `service: "github"` regardless
> of host, so it reaches the route and gets that answer. Widening it is a
> separate feature with its own config surface, not a defect in this one.
> Full design:
> `docs/architecture.md` (the design spec was pruned on delivery)
> (why only three lanes and not five — `ghost` and `conflicts` are federation-only —
> is recorded in that architecture section too).

---

### Phase C8 — The answer has structure 🟢

*Theme: the gateway has always sent two forms of an agent's answer on the same
response — the flattened markdown paragraph the panel renders, and the typed
object that paragraph was flattened from. The client has only ever read the
first. This phase reads both, one lane at a time.*

#### C8.1 `why` becomes a timeline, and every lane gets gaps and provenance · 🟢 · M — ✅ shipped
> **What** `GET /v1/agents/runs/{id}` narrows into `LaneState.done` as a typed
> `LaneFindings`, on the *why* lane first: a timeline grouped by kind
> (`authorship`, `pull_request`, `ticket`, `discussion`, `driver`,
> `downstream`), each entry with its date and, where the gateway supplied one,
> a clickable link. `gaps` (why an answer is empty, with the remediation the
> gateway supplied) and `synthesis` (whether a model wrote the answer, and
> whether it stayed local) render as **siblings** of `findings`, so they show
> on **all seven lanes** — including the six this slice does not model yet.
> **Why it wows** These are the first clickable references inside an agent
> lane's own answer body — the panel has linked Related items and resolved
> candidates since Slice 2, but never a lane's own findings — sourced from
> the gateway's own index rather than parsed out of model prose, and the
> first honest answer to "why is this lane empty" instead of a
> blank box under a header.
> **Touches** `src/shared/findings.ts` (new — the SDK-typed and mirrored
> field shapes), `src/shared/findings-guards.ts` (new — element-level guards,
> written at render depth because the SDK's own guards are dispatch-level
> only), `src/background/gateway-client.ts` (`findings`/`synthesis` carried
> off the poll body as `unknown`), `src/background/service-worker.ts`
> (`terminalLaneState` narrows against the lane it is now handed),
> `src/shared/types.ts` / `src/shared/messages.ts` (`LaneState.done` grows
> `gaps?`/`findings?`/`synthesis?`, `isLaneState` takes the lane), `agent-run-store.ts`
> (sanitises rather than evicts on a bad `findings` payload, and a byte bound
> that drops `findings` — never `brief` or `synthesis` — above 16 KiB rather
> than refusing the write), `src/panel/findings/` (new — `shared-view.ts`,
> `findings-css.ts`, `why-view.ts`), `src/panel/panel-view.ts` (`renderLaneBody`
> composes the new renderer and gained a required `nowMs` parameter).
> **Approach** `@nimbus-dev/sdk` is added as a type-only devDependency — zero
> runtime bytes, verified by grepping the built bundle rather than trusting
> the linter, since esbuild does not typecheck. `findings` stays `unknown`
> everywhere it crosses a boundary that does not know the lane (the gateway
> client, the storage guard's eviction path); it is narrowed only where the
> lane identity is known, which is `terminalLaneState` on the way in and a
> sanitising projection on the way out of storage. Absent or guard-rejected
> `findings` is indistinguishable from a lane this build has no renderer for:
> both fall back to exactly the paragraph the panel rendered before this
> phase, silently.
> **Done when** The `why` lane renders as a timeline against a realistic
> gateway response (the mock gateway's `AGENT_RUN_DONE` fixture carries a
> `findings`/`gaps`/`synthesis` payload, exercised by a manual step in
> `development.md`); `gaps` and `synthesis` render on all seven lanes
> regardless of whether `findings` parsed; a malformed or oversized `findings`
> payload never evicts the stored run, only the structured view; and a lane
> this slice does not model still renders the same answer *body* as before —
> not byte-for-byte, since gaps and provenance are now added to all seven
> lanes. **All four are met**, pinned by the guard-rejection, byte-bound and
> fallback tests named in the design's §5.
> **No gateway change and no re-pairing.** `findings` and `synthesis` have
> ridden every agent-run response since the route shipped
> (`agents/_lib/emit-brief.ts`); this phase is a client parser and a
> renderer, nothing else.
> Full design: the entry path, the projection/guard/renderer layering and the
> `sanitiseState` idempotence invariant are in
> [`docs/architecture.md`](./docs/architecture.md) under "The typed lane answer".
> The phase's design spec was pruned once C8 shipped, per the convention in
> `CLAUDE.md`; it is in this repo's git history if the slicing rationale is
> ever wanted.

#### C8.2 `glossary` and `decisions` gain their renderers · 🟢 · M — ✅ shipped
> **What** Two more `LaneFindings` arms — the two whose findings carry a real
> URL. *Define in Nimbus* now renders the term, its definition and where it
> came from, a meta line (mentions, service spread, ranking score, last seen),
> any synonyms and near-misses, and its `topSources` — linked when the gateway
> supplied a URL, plain text when it did not — and on an unknown term offers
> the near matches the index does hold as *"Did you mean"* rather than an empty
> answer. *What got decided* now lists the decisions themselves: statement, an
> `ADR` badge where one exists, when it was decided, the rationale and
> alternatives where recorded, and evidence rows — pull requests, commits,
> migrations, ADRs — linked wherever a URL exists, with a count of how many
> sources in the window were indexed with a truncated body.
> **Why it wows** `glossary` is the widest-reach lane in the product — it
> renders on any page, including one the recogniser rejects outright — and
> now answers with the same structure the item lanes got in C8.1. `decisions`
> is the first home-dashboard lane to gain one.
> **Touches** `src/panel/findings/glossary-view.ts`, `decisions-view.ts`
> (new), plus the matching arms on `LaneFindings` and their guards in
> `src/shared/findings.ts` / `findings-guards.ts`, and `LaneFindings`'s widening
> from a single-arm alias to a real union in `panel-view.ts`'s dispatch.
> **Approach** Same entry path as C8.1 — no gateway-side or message-boundary
> change, one more arm per lane in `laneFindingsFrom`'s dispatch table.
> `glossary.entries[].topSources[].url` and `decisions.entries[].evidence[].url`
> are the only two **remaining** URL-carrying fields across all seven lanes'
> findings — `why.findings[].url`, `why.changeSubject.url` and
> `why.itemSubject.url` already carry three — so both
> route through the shared link builder C8.1 already factored out
> (`findingLink`, `shared-view.ts`).
> **Done when** Both lanes render their typed answer against a real gateway
> response, their links pass through `safeHttpUrl` exactly as `why`'s do, and a
> malformed or absent payload on either falls back exactly as C8.1's fallback
> does. **All met.**
> **No gateway change and no re-pairing** — same as C8.1, this is a client
> parser and a renderer reading what the gateway already sends.
> Full design: see [`docs/architecture.md`](./docs/architecture.md) under "The
> typed lane answer". The phase's design spec was pruned once C8 shipped and
> lives on in git history.

#### C8.3 `expert`, `impact`, `ownership` and `catchup` gain their renderers · 🟢 · M — ✅ shipped
> **What** The last four `LaneFindings` arms — every one of them link-less:
> ranked reviewers with their evidence and the `personId`/`score` the markdown
> flattening drops, impacted items grouped by category with hop counts,
> per-target owner tables that say *unavailable* rather than *complete* when a
> count was never recorded, and `catchup`'s sections by service — including
> `involvement`, which upstream's own markdown renderer never prints at all.
> **Why it wows** `expert` and `impact` are two of the three original C2
> lanes — the ones every recognised page can already reach — gaining the
> detail their markdown paragraph has always thrown away. Closes out the
> seven-lane set.
> **Touches** `src/panel/findings/expert-view.ts`, `impact-view.ts`,
> `ownership-view.ts`, `catchup-view.ts` (new), plus their `LaneFindings` arms
> and guards.
> **Approach** Identical shape to C8.2. All four lanes' evidence carries only
> ids (`affectedItemId`, an evidence row's `itemId`, `catchup`'s per-item
> references), never a URL, so none of the four gets a link this slice — see
> the design's §4.6 on the reverse resolver that would change that.
> **Done when** All four lanes render their typed answer against a real
> gateway response, and a malformed or absent payload on any of the four falls
> back exactly as C8.1's fallback does. **All met.** `catchup`'s involvement
> line ended up carrying all four of its filters, not the three the design
> called for — `incidentServices` is one of the four facts that filtered the
> window down to the reader, and omitting it left the line answering its own
> question incompletely.
> **No gateway change and no re-pairing** — same as C8.1/C8.2, this is a
> client parser and a renderer reading what the gateway already sends.
> Full design: the corrected link inventory, including the `impact` entity-id
> trap, is in [`docs/architecture.md`](./docs/architecture.md) under "The typed
> lane answer" — it was carried there before the phase's design spec was
> pruned, which is why the trap survives the pruning.

---

### Phase C9 — A title you can follow 🟢

*Theme: `expert` and `catchup` have carried real item ids in their evidence
since C8.3 shipped them link-less — link-less because the contract had no way
to turn an id back into a URL. `GET /v1/items/resolve-ids` closes that gap —
proposed and landed upstream as Nimbus#1464 and Nimbus#1465, and consumed here.*

#### C9.1 `expert` and `catchup`'s evidence titles become links · 🟢 · M — ✅ shipped
> **What** The item ids `expert.ranked[].evidence[].itemId` and
> `catchup.sections[].items[].itemId` already carried on the wire now resolve
> to the URLs the index holds for them, and both lanes' titles render as
> clickable links wherever one resolves — the same `findingLink` /
> `safeHttpUrl` path `why`, `glossary` and `decisions` have used since C8.1.
> `impact` and `ownership` gain nothing, on purpose: `impact`'s
> `affectedItemId` is a `graph_entity.id` despite its name, and `ownership`
> carries person ids and paths, so neither has an item id a resolver could
> ever answer for.
> **Why it wows** These were the last two of the seven lanes' findings
> rendering an id as inert text next to titles the other five already link —
> closes the phase C8 opened, on the two lanes that were always going to get
> there once the gateway could answer.
> **Touches** `src/background/gateway-client.ts` (`resolveItemIds`, the
> single-request client method), `src/background/item-urls.ts` (new —
> `itemIdsOf`, the two-bound chunking resolver `resolveItemUrls`),
> `src/shared/findings.ts` (`ItemUrlMap`), `src/shared/findings-guards.ts`
> (`itemUrlMapFrom`), `src/shared/types.ts` (`LaneState`'s `done` arm gains
> `itemUrls?`), `src/background/agent-run-store.ts` (`putItemUrls` — a
> store-owned read-verify-write inside the existing single-writer lock, not a
> plain `getRun` then `putRun`; the byte bound now measures `findings` and
> `itemUrls` together), `src/background/service-worker.ts`
> (`resolveAndPersistItemUrls`, fired unawaited once a poll lands `done`),
> `src/panel/findings/expert-view.ts` / `catchup-view.ts` (a fourth, optional
> `itemUrls` parameter each).
> **Approach** Resolution happens once, in the background worker, the moment
> a run completes — never in the panel, which holds no token — and the
> resulting map is cached with the run rather than re-fetched on repaint. The
> route's two bounds (100 raw `?id=` params, and a query-string byte budget
> this client alone can enforce, since `item.id` is unconstrained `TEXT`) are
> both respected by the chunker; `"unsupported"` (404) and `"forbidden"`
> (403) stop the chunker outright, as both are permanent for the token,
> while a chunk-local `"failed"` does not. Every failure mode — an older
> gateway, a missing scope, a network error, an oversized run — ends the same
> way: no map, no links, no message. The route's **presence is the
> capability signal**, exactly as `resolve-file`'s is (C7.1): no version
> floor.
> **Done when** A resolved id renders as a link through `safeHttpUrl`; an
> unresolved id (absent from the response, or on a gateway that cannot
> resolve at all) renders as plain text with no error; a run stored before
> this shipped, with no `itemUrls` key, still renders. **All met**, pinned by
> `test/e2e/item-links.e2e.ts` end to end and by `item-urls.test.ts` /
> `agent-run-store.test.ts` / `service-worker.test.ts` at the unit level.
> **No re-pairing** — `resolve-ids` sits under the existing `resolve` scope,
> the same one `resolve` and `resolve-file` already use.
> Full design: the resolution flow, the two chunking bounds and the
> capability-signal reasoning are in
> [`docs/architecture.md`](./docs/architecture.md) under "What can be linked,
> and what cannot". The phase's design spec was pruned once C9 shipped, per
> the convention in `CLAUDE.md`; it is in this repo's git history if the
> full route contract is ever wanted.

---

### Phase C10 — Before you ship it 🟢

*Theme: `GET /v1/preflight/deploy` and `GET /v1/metrics/dora` are contracted,
shipped, and sit on the gateway's public read-only table — reachable today,
with no new token scope and no re-pairing. The one thing blocking them was
this client not knowing which Nimbus service the page in front of it belongs
to; that gap is what this phase closes.*

#### C10.1 Deploy readiness: the service binding and the panel section · 🟢 · M — ✅ shipped
> **What** A deploy-readiness section on a pull request or build page asks the
> gateway `is this safe to ship right now?` and shows the verdict over three
> checks — active P1 incidents, failing CI runs, merge conflicts — with each
> finding that carries a URL rendered as a clickable link. The first time a
> repo is seen, the section shows an editable bind form seeded with a guess
> instead of guessing silently, and validates the typed service id by asking
> the gateway rather than a new route. Options gains a table to review and
> correct existing bindings.
> **Why it wows** The one question every other lane sidesteps — right before
> you deploy, not sometime during review — answered from data the gateway
> already computes, with no new pairing and no new upstream work required to
> start.
> **Touches** `src/shared/recognise/*` (`Match.scope`, one per-product
> spelling), `src/shared/services.ts` (new — `ServiceBinding`, its guard, the
> slug guess), `src/background/service-binding-store.ts` (new — the worker as
> sole writer), `src/shared/deploy.ts` (new — the wire types and guards),
> `src/background/deploy-client.ts` / `deploy-handlers.ts` (new),
> `src/shared/messages.ts` (`deploy-preflight`, `service-bindings-list`,
> `service-bind`, `service-unbind`), `src/panel/deploy/` (new —
> `deploy-section.ts`, `deploy-view.ts`, `deploy-css.ts`),
> `src/options/` (the bindings management table), `src/shared/gateway.ts`
> (`preflightDeploy`, `items` in `GATEWAY_PATHS`).
> **Approach** The gateway holds a repo-to-service map internally but exposes
> no route over it, so the client keeps its own: a binding is keyed by a
> registry-supplied repo-level `scope` (not always a forge repo — Jenkins
> yields a job path), bound once per scope, validated by firing one preflight
> call and refusing to save an id every check reports `unknown_service` for.
> Bind is a panel gesture; managing bindings is an Options one; both mutate
> through the service worker, the store's single writer, never `chrome.storage`
> directly from Options. The section renders through the agent lanes' own
> pure views without joining `AGENT_LANES` — no roster-gate exemption, no
> collision with the `agents.preflight` method upstream never exposes.
> **Done when** An unbound repo shows the seeded bind form and binding reveals
> the verdict with no page refresh; a bound repo with a failing CI run shows
> that finding as a link; `verdict: "warn"` with a zero count and a gap on
> every check reads as "could not evaluate", never "all clear". **All met**,
> pinned by `test/e2e/deploy-readiness.e2e.ts` end to end and by
> `services.test.ts` / `service-binding-store.test.ts` / `deploy-client.test.ts`
> / `deploy-view.test.ts` / `deploy-section.test.ts` at the unit level.
> Full design: see [`docs/architecture.md`](./docs/architecture.md) under
> "Deploy readiness (Phase C10)".

#### C10.2 The DORA metrics page · 🟢 · M — ✅ shipped
> **What** A `dora.html` page shows, for a bound service, the four DORA metrics
> — deployment frequency, lead time for changes, change failure rate, MTTR —
> plus pull requests merged and incidents opened: six rows, each a headline
> figure from `GET /v1/metrics/dora` and a trend line from
> `GET /v1/metrics/stats`, over 4, 13 or 26 weeks (week-aligned, so the
> oldest bucket never reads as a false dip). Every gap the gateway reports is
> named once per row with its coverage, and a `null` is "—", never a zero.
> **Why it wows** The metrics half of "before you ship it", reachable from the
> same bindings C10.1 already collects, with an honesty rule that shows its
> own uncertainty instead of a confident-looking number nobody should trust.
> **Touches** `src/shared/dora.ts` (`RANGES`, the metric ids, the gap
> vocabulary, both parsers), `src/dora/` (`dora.ts`, `dora-view.ts`,
> `dora-format.ts`, `sparkline.ts`, `dora.html`/`dora.css`),
> `src/background/dora-handlers.ts` and a `routeDora` slice, the `dora`
> esbuild entry, Options ("DORA metrics") and the deploy-readiness section
> (an `open-dora` button, not a link).
> **Depends** C10.1's bindings, for the service picker.
> **Done when** Seven independently fallible reads each paint their own row
> (`Promise.allSettled` only for the page-level "can't reach" state, a
> generation counter against stale replies); a `null` value renders as a gap,
> never a zero; a gateway without `/v1/metrics/stats` shows the headlines and
> one "Trends need a newer Nimbus gateway." line, with no version floor.
> **All met**, pinned by `test/e2e/dora.e2e.ts` and the `dora*.test.ts` unit
> suites.
> Full design: see [`docs/architecture.md`](./docs/architecture.md) under
> "Deploy readiness (Phase C10)" — "The DORA page: a headline from `/dora`, a
> trend from `/stats`".

#### C10.3 The binding stops guessing · 🟢 · M — ✅ shipped
> **What** The bind form stops seeding itself with a guessed slug and asks the
> gateway which service claims the repo, offering the candidates when more than
> one does; Options gains a check that flags a stored binding the gateway no
> longer claims or now maps elsewhere, with the correction one click away.
> **Why it wows** The one place the deploy section still asks the user to know
> something the gateway already knows. C10.1 had to guess because no route
> exposed the repo-to-service map; one shipped two days later, built expressly
> to feed the two routes C10.1 consumes.
> **Touches** `src/shared/gateway.ts` (`servicesResolve`),
> `src/shared/services.ts` (`repoUrn` + `URN_PROVIDER`, and the opening comment
> that is now false), `src/shared/deploy.ts`, `src/background/deploy-client.ts`
> (`fetchServiceResolution` — the deploy family's first *bearer* read),
> `src/background/deploy-handlers.ts`, `src/shared/messages.ts`,
> `src/panel/deploy/`, `src/options/`, `scripts/screenshots/mock-gateway.ts`.
> **Approach** Asked in the worker, inside `handleDeployPreflight`'s existing
> `unbound` arm — the token never enters a page, and that arm already carries a
> seed and an optional note, so the seeding half needs no new message. Bearer
> read under the `resolve` scope C7 and C9 already use. The match upstream is an
> exact string comparison against `nimbus.toml`, so `service: null` proves only
> that no service spells the repo this way — the note says that and never that
> the repo is unconfigured, and the guess survives as the seed.
> **Done when** A bound-for-the-first-time repo shows the gateway's own answer
> rather than a slug guess; two claimants render as a picker; a gateway without
> the route behaves exactly as C10.1 shipped, silently and with no version
> floor; a stored binding the gateway now maps elsewhere is flagged in Options
> and correctable in one click, still validated by the existing preflight probe.
> Full design: see [`docs/architecture.md`](./docs/architecture.md) under
> "Deploy readiness (Phase C10)" — "`services/resolve` seeds the bind form
> from the worker, never the panel", "The exact-comparison limitation", and
> "Checking a stored binding for staleness: two messages, not one". C10.3 had
> no design spec of its own.

### Phase C11 — Gateway S4 features 🟢/🟡

*Theme: the gateway's S4 work (deploy risk, the on-call brief, PR pre-review,
incident records, outside-agent ledger rows) is mostly reachable from a page
this client already recognises. Ranked by value over cost; items a and b and e
need no gateway change, c and d do. Facts below were checked against the
gateway source on 2026-11-26, not against a live gateway.*

**Limits that do not move.** This phase adds no write and no approval. The
browser's one existing write path, clips through `POST /v1/clips`, is unchanged. The
HTTP write surface is the fixed `WRITE_ROUTE_ALLOWLIST` (I13: deployments,
SCIM, admin policy, Teams events, clips, pairing, agent invoke, briefs and
brief sources), and nothing in this phase adds to it. Approvals, remediation
and every consent prompt belong to a `cli` or `ui` connection on the local
socket, and an HTTP caller cannot claim those kinds. So every item here is a
read, or a read-only brief run; none offers an approve, remediate or
write button.

#### C11.1 Deploy risk on the deploy page · 🟢 · S — ✅ shipped
> **What** Show the advisory `risk` block that `GET /v1/preflight/deploy` now
> carries beside the deploy-readiness verdict: `level` (`low`, `elevated`,
> `high`, or `unknown`), the one-line `why`, and the four factors
> (`system_state`, `change_velocity`, `oncall_coverage`, `time_of_week`), each
> with `{ id, level, evidence, known }`.
> **Why it wows** The panel already answers "is this safe to ship?"; this adds
> "and how risky is the moment?", from the same call.
> **Touches** `src/background/deploy-client.ts` (parse the optional member),
> the deploy-readiness section of the panel and the palette's deploy entry.
> **Approach** The route is `{ kind: "public" }` in `http-route-auth.ts`, so no
> new scope and no re-pairing. `risk` is OPTIONAL and additive: a gateway
> without it, or a service with no risk config, simply has no member, and the
> section renders exactly as today. `unknown` is never shown as clear or low:
> render it as "not enough data", with the factors' `known: false` entries
> named. The risk never changes the verdict this client shows; the gateway
> decides that.
> **Done when** A gateway that sends `risk` shows its level, why and factors;
> one that does not shows no change; `unknown` and unknown factors are visibly
> not "clear".
> **Depends** Nothing to build upstream. Verified against the gateway source and
> its HTTP integration test (`preflight-deploy-route.test.ts`) on 2026-11-27; a
> live-gateway check is the human step in `development.md`.
> **Shipped with it** The block also carries `fail_at` and `verdict_escalated`:
> an owner-set threshold can turn a clean `ok` into `warn`, which the section
> used to render as "0 things to look at". The verdict line now names risk as
> the reason.

#### C11.2 On-call brief on PagerDuty and incident pages · 🟢 · M — ✅ shipped
> **What** On a PagerDuty or incident page, run the gateway's `oncall` agent
> and render who is on call and what is open, using the structured renderers
> the other lanes already have.
> **Touches** the lane registry and the agent-run path (`POST /v1/agents/oncall`,
> then `GET /v1/agents/runs/{id}`), plus a renderer for its payload.
> **Approach** `oncall` is among the 12 agents served over HTTP, behind the
> `agents` scope the extension already requests, so it needs no gateway change
> and no re-pairing. A read-only brief: it runs nothing and approves nothing.
> The renderer follows the findings-guard pattern: an absent or malformed
> payload falls back to plain text, a gap is named, and a link is built only
> through the shared safe-URL path.
> **Done when** A PagerDuty incident page offers the lane and renders its
> answer with gaps and freshness.
> **Depends** The agent and route need nothing upstream. The brief type is
> local to this client because `@nimbus-dev/sdk` does not carry `OncallBrief`.
> Confirm the payload shape against a live gateway (a human step in
> `development.md`).
> **Follow-up** Move `OncallBrief` and its guard into `@nimbus-dev/sdk`, then
> replace this client's local `OncallFindings` projection with the SDK type.

#### C11.3 PR pre-review brief on pull-request pages · 🟡 · M
> **What** On a pull-request page, a pre-review brief: files that usually
> change together with this one, and the owner's own past review notes on this
> repository.
> **Depends** NEW gateway work: a read-only external agent route,
> `POST /v1/agents/prereview`, under the `agents` scope. The brief exists today
> only as `nimbus pre-review` on the local socket; it is not in the served
> agent set. The gateway side is tracked as a row in the main repository's
> Engineering Excellence phase. **Blocked on the gateway.** Not started here.
> **Approach** Once the route exists it is an agent lane like any other
> (C11.2's shape); nothing is posted to the pull request, as on the gateway.

#### C11.4 Incident records on alert pages · 🟡 · M
> **What** On an alert or incident page, show the gateway's assembled incident
> record: the timeline, the change and chat lanes, and the ranked cascade.
> **Depends** NEW gateway work: no HTTP read route exists for incident
> records today (the `incident` namespace is local-socket only and off the
> LAN), so this needs a new read route AND a token-scope decision. It is
> **design-first** and tracked in the main repository's Engineering
> Excellence phase; do not build against a guessed route. Whatever ships here
> stays read-only: viewing a record is the most this client does with one.

#### C11.5 The Activity page learns the new ledger rows · 🟢 · S
> **What** `/v1/egress` now also carries rows for outside agents and for the
> incident engine: source ids of the form `agent:<captureId>`, model and
> chatops source types, and actions linked to an incident. The Activity page
> must keep reading them honestly.
> **Touches** `src/shared/egress.ts` (`partitionRows`, `actionClass`),
> `src/ledger/ledger-view.ts`.
> **Approach** Today a row is "ours" only on an exact device-label match, a
> `sourceType` other than `http`, `sync` or `outcome` is classed "Other", and
> any non-null `sourceId` that is not ours lands in "others". That is the safe
> default, so nothing breaks, but check three things: an `agent:<captureId>`
> row is classified by its `agent:` prefix as an outside agent's row before the
> device-label match runs, so it is never shown as ours even if a device label
> happens to have that form (the gateway does not forbid such a label); the "Other" class names the source type rather than showing a
> bare "Other"; and a gateway-set incident link in a payload summary is shown
> as text only, with no link built from it.
> **Done when** Rows from each new source type render with a truthful class,
> the verdict and partition are unchanged for a ledger with none of them, and
> a fixture of each new shape is in the tests.
> **Depends** Nothing upstream. **Unverified:** the exact wire shapes of the
> new rows were read from gateway docs and source comments, not captured from a
> live gateway.

### Phase 1 — Trust you can see 🟢

*Theme: turn the invisible privacy guarantee into a visible, provable feature —
and stop the single most common annoyance (clipping the same page twice). Cheap,
uniquely ours, and the fastest way to make the extension feel different.*

#### 1.1 Never-clip-twice · 🟢 · S — ✅ shipped
> **What** Opening the popup on a page Nimbus already has says so *before* you
> clip: "You clipped this 3 days ago." with **Update clip** in place of **Clip
> page**, or "Already in Nimbus from GitHub, updated 2 days ago." for an item a
> connector indexed.
> **Why it wows** No other clipper tells you "you already saved this" the
> instant you reach for the button.
> **Touches** `src/popup/` (`lookup-view.ts`, `popup.ts`), `src/shared/messages.ts`
> (`clip-lookup`), `src/background/handlers.ts` (`handleClipLookup`).
> **Approach** As the old reframe said: built on the resolve read, not on
> `/v1/clips/related` (which uses `canonicalUrl` to *exclude* the current host,
> not to match it). One `/v1/items/resolve` read for ANY http(s) page, made only for a
> valid URL on a paired browser — the
> panel's `resolve` message declines unrecognised pages before asking, and a
> blog post is the case that matters. Every failure is a silent `none`; the
> "jump to it" action was dropped with 4.1's open-in-Nimbus, since there is no
> Nimbus page to jump to.
> **Done when** Met: an indexed page shows the line, a clipped one relabels the
> button, and re-clipping still reports "Updated in Nimbus."

#### 1.2 "Where does my data go?" trust panel · 🟢 · S — ✅ shipped
> **What** A plain, always-reachable panel stating: one destination
> (`127.0.0.1`), no telemetry, no remote host, MIT + no runtime deps.
> **Why it wows** The privacy pitch becomes something a user can *read and verify*,
> not a claim they have to take on faith. Screenshot-worthy.
> **Touches** `src/options/options.html` + `options.ts`, or a new popup tab.
> **Approach** Static, honest copy driven by the real configured origin from the
> connection store; link to the source and the loopback check in `shared/gateway.ts`.
> **Done when** A user can see, in one place, exactly where clips go and what the
> extension can and cannot reach.
> **Status** Shipped as stage 4 of the staged Options flow — always open
> regardless of pairing state, because the answer has to be reachable before
> you commit to pairing, not only after. Driven by the real configured origin,
> the sites you have granted page access to, and the current settings, rather
> than fixed copy. See [`docs/architecture.md`](./docs/architecture.md#discovery-connection-health-and-the-trust-panel).

#### 1.3 Show exactly what gets sent · 🟢 · M — ✅ shipped
> **What** A pre-send preview of the clip payload — title, URL, mode, tags, and a
> body excerpt — before it leaves the browser.
> **Why it wows** "Nothing leaves without you seeing it" is a promise you can now
> *demonstrate*. It also doubles as a capture-quality check.
> **Touches** `src/popup/popup.ts`, `src/shared/clip.ts` (payload builder).
> **Approach** Render the built `ClipPayload` (never the token) in a collapsible
> preview; optional as a setting so power users can turn it off.
> **Done when** The user can inspect the outgoing payload and confirm/cancel; the
> bearer token is never shown (invariant).
> **Status** Shipped for the **toolbar popup only** — the gesture that already
> had a surface to confirm on. The hotkey and the right-click menu stay one
> gesture and report in the toast afterwards; giving a one-gesture path a
> confirm step would defeat the point of the gesture, and there is no popup DOM
> to render into. Off switch in Options stage 4. The fields are named one by one
> in a pure builder rather than iterated off the payload, so a field added to
> `ClipPayload` later can never leak into the preview unnamed — the token
> invariant holds by construction, not by review. The excerpt is cut, but the
> reported length is of the **whole** body, so a cut excerpt can never
> understate what leaves. Extended to fetch requests by **C4.2** above.

#### 1.4 Connection health at a glance · 🟢 · S — ✅ shipped
> **What** A live indicator: paired/unpaired, the origin, last-successful-clip
> time, and pending-queue depth.
> **Why it wows** The tool feels *alive* and honest — you always know its state.
> **Touches** `src/options/connection-view.ts`, `src/popup/queue-view.ts`,
> `src/background/handlers.ts` (extend `handleConnectionStatus`).
> **Done when** Connection state and queue depth are visible without guessing;
> a dead token surfaces as "needs re-pairing," not a silent failure.
> **Status** Shipped. `handleConnectionStatus` reports `{paired, origin, label,
> pairedAt, lastClipAt, queueDepth, reachable, stale}`; Options renders it as
> one honest line naming where you're connected, when the last clip landed,
> and how many clips are waiting to sync — and a token the gateway has
> rejected reads "Needs re-pairing" rather than leaving you to guess whether
> Nimbus is even running. See
> [`docs/architecture.md`](./docs/architecture.md#discovery-connection-health-and-the-trust-panel).

### Phase 2 — Capture anything, cleanly 🟢

*Theme: widen coverage and raise fidelity until "it didn't capture right" stops
happening. Each item is client-side capture feeding the unchanged ingest
endpoint.*

#### 2.1 PDF capture · 🟢 · M
> **What** Clip a PDF open in the browser (local or remote) as readable text.
> **Why it wows** PDFs are where most clippers give up. Papers, docs, and manuals
> become first-class, searchable clips.
> **Touches** `src/capture/`, `src/manifest/manifest.ts` (PDF-viewer contexts).
> **Approach** Detect the PDF viewer/content-type; extract text (bundle a small
> PDF text extractor, keeping the no-runtime-deps rule) → `CaptureResult`.
> **Done when** Clipping a PDF produces a text clip with title + source URL and a
> graceful fallback when text can't be extracted (e.g. scanned/image PDFs).
> **Reframe** Lower priority. Still wanted for the long tail (**C3.2**), but it
> is a read-it-later strength where the incumbents are already strong — it wins
> us nothing on the surfaces the client is being built for.

#### 2.2 Video transcript capture · 🟢 · M
> **What** Clip the transcript of a YouTube (and similar) video.
> **Why it wows** Turns hours of video into searchable, quotable text in your index.
> **Touches** `src/capture/capture-in-page.ts` (site-aware extractor).
> **Approach** Pull the transcript track from the page when available; title +
> channel + URL as metadata; `mode: "article"`.
> **Done when** On a video with a transcript, the clip contains the transcript and
> source metadata; no transcript degrades to the bookmark fallback.
> **Reframe** Lower priority — a reading-library feature, not a working-surface
> one. Kept because it is cheap and self-contained, not because it moves the
> north star.

#### 2.3 Highlight-stitching · 🟢 · M
> **What** Collect several selections across a page into one coherent clip.
> **Why it wows** Matches how people actually read — grab the three paragraphs that
> matter, not the whole page or a single blob.
> **Touches** `src/capture/capture-in-page.ts`, `src/panel/` (a small collect UI),
> `src/shared/clip.ts`.
> **Approach** An in-page "add to clip" affordance accumulates ranges; assemble in
> selection order into one body with light separators.
> **Done when** Multiple highlights on a page become a single clip preserving order
> and source; clearing/committing the collection is obvious.
> **Reframe** Lower priority, and it now competes with **C1.3** for the same
> in-page real estate — if both ship, the collect UI has to live as a panel lane,
> not as a second overlay. **Correction (C5.3):** the overlay half of that
> sentence stands; the lane half does not. It was written before `panel-in-page.ts`
> reached 1,939 lines and before **C1.5** gave the panel a second entry point — a
> lane costs a gesture per page before you can highlight into it, which defeats
> the point of collecting being cheap. The collect UI is a context-menu entry;
> the collection is reviewed where sources are already picked, the brief
> composer. Nothing in `src/panel/` changed.
> **Status** Delivered, re-aimed — not as written. Its own acceptance bar
> ("multiple highlights on a page become a single clip") is deliberately
> **unmet**: **C5.2** re-aimed this item at a brief's source list rather than a
> clip, and **C5.3** is where it landed. See
> `docs/architecture.md` (the design spec was pruned on delivery).

#### 2.4 Full-page vs. readable toggle · 🟢 · S
> **What** Let the user choose readable extraction or the full page content.
> **Why it wows** Readability is great until it isn't — give the escape hatch.
> **Touches** `src/popup/popup.ts`, `src/capture/capture-in-page.ts`.
> **Done when** The user can switch capture shape per-clip; the choice is
> remembered as a default.

#### 2.5 Faithful metadata & figures · 🟢 · M — ✅ shipped
> **What** Extract author, publish date, canonical URL, site name, and preserve
> key figures/images references.
> **Why it wows** A clip becomes a real record you can cite, not a de-styled dump.
> **Touches** `src/capture/capture-in-page.ts`, `src/shared/clip.ts`,
> `src/shared/types.ts` (extend `CaptureResult` — keep guards in `messages.ts` in
> sync).
> **Done when** Clips carry structured metadata where the page exposes it, within
> the existing ingest body shape.
> **Reframe** Higher priority. The canonical URL is now the *resolution key* the
> whole client turns on (**C1.1**/**C1.2**) — getting it right on redirecting,
> tracking-parameter-laden and self-hosted URLs is load-bearing, not cosmetic.
> **Status** ✅ shipped across three slices, two repos — **S1** the canonical
> resolver (#67, #68), **S2** the `source` passthrough upstream (Nimbus#1288,
> released in gateway 2.12.0), **S3** extraction and threading. The brief's
> "preserve key figures/images references" is met by `leadImage` alone; inline
> figures are deferred, because `body` is plain `textContent` by contract and
> preserving them means redesigning body extraction — its own feature, with its
> own body-cap and embedding consequences. JSON-LD reaches the client only via
> Readability, which returns nothing at all on a page it cannot read, so hard
> pages get `<meta>` tags only. See
> `docs/architecture.md` (the design spec was pruned on delivery).

#### 2.6 Hard-page robustness · 🟢 · M
> **What** Reliable capture on SPAs, infinite-scroll, and lazy-rendered content.
> **Why it wows** The pages that break other clippers just work.
> **Touches** `src/capture/capture-in-page.ts`, `src/capture/fallback.ts`.
> **Approach** Wait-for-content heuristics before extraction; smarter fallback
> chain (Readability → main-content heuristic → meta/bookmark).
> **Done when** A documented set of previously-failing pages capture correctly;
> the fallback never produces an empty clip.
> **Reframe** Narrowed, not demoted. The hard pages that matter are now the
> unconnectored internal tools of **C3.2**; a connectored page should be synced,
> never scraped harder.

### Phase 3 — Capture at the speed of thought 🟢

*Theme: strip every gram of friction from the capture gesture and from
organizing after.*

#### 3.1 Command palette · 🟢 · M — ✅ shipped
> **What** A keyboard-summoned palette: clip · clip-selection · show-related ·
> (later) ask · open options.
> **Why it wows** Power-user speed; never hunt for a button again.
> **Touches** new `src/panel/`-style injected overlay, `src/background/service-worker.ts`
> (a `commands` entry + message).
> **Done when** A single shortcut opens the palette on any injectable page and runs
> each action; restricted pages fail closed with a toast.
> **Reframe** Retained and re-aimed: the palette becomes the keyboard route into
> the **C2** lanes for the resolved item, not a list of capture verbs. Still not
> a generic ask box.
> **Status** ✅ shipped on `main` (#134), not yet in a tagged release (it sits
> under `[Unreleased]`; v0.11.0 predates it): `Alt+Shift+K` (the fourth and last suggested key Chrome
> allows) opens an overlay listing exactly the lanes the panel would offer, plus
> deploy readiness, related items and the two clip verbs, and a choice lands in the
> panel. The brief's "restricted pages fail closed with a toast" became the toolbar
> badge: a toast cannot be injected on exactly those pages. Design and decisions are
> in `docs/architecture.md` § The command palette (3.1) (the design spec was pruned
> on delivery).

#### 3.2 One-press undo · 🟢 · S
> **What** Undo the last clip immediately after it lands.
> **Why it wows** Forgiving by default — wrong clip costs one keypress, not a trip
> to the index.
> **Touches** `src/capture/toast-view.ts` (an undo affordance), `src/background/handlers.ts`.
> **Approach** Within a short window, offer undo from the toast; for a just-created
> clip, delete/soft-remove via the appropriate gateway call.
> **Done when** Undo from the confirmation toast reverses a just-made clip within
> the window; after it, undo is unavailable and says so.
> **Depends** may need a delete affordance on the gateway if none exists → if so,
> re-tag 🟡 and propose it (see [gateway proposals](#proposing-a-gateway-dependent-feature)).
> **Reframe** Lower priority — it protects the capture gesture, which is no
> longer the primary one. Still a good first contribution.

#### 3.3 Smart tag suggestions + tag memory · 🟢 · M
> **What** Suggest tags as you clip — from your recently-used tags and from tags on
> related indexed items.
> **Why it wows** Organization becomes a tap, informed by your own history.
> **Touches** `src/popup/popup.ts`, `src/shared/clip.ts`, `src/shared/related.ts`,
> a small tag store in `src/background/`.
> **Approach** Local frequency/recency memory of tags; augment with tags from
> `/v1/clips/related` hits. Purely additive to the current free-text tag input.
> **Done when** The tag field offers relevant suggestions; accepting one is a
> single interaction; suggestions improve with use.
> **Reframe** Lower priority — tagging is a filing behaviour, and filing is not
> what the client is for. Connector-sourced items arrive with their own metadata.

#### 3.4 Proactive related-on-landing · 🟢 · M — superseded, shipped as C1.3's ambient half
> **What** An unobtrusive ambient signal when you land on a page you have context
> for ("3 related items in Nimbus"), expandable into the panel.
> **Why it wows** Recall that finds *you* — the core magic, surfaced without a click.
> **Touches** `src/panel/panel-in-page.ts` + `panel-view.ts`,
> `src/background/service-worker.ts`, `src/manifest/manifest.ts`.
> **Approach** Opt-in; debounced `/v1/clips/related` on navigation; a quiet badge
> that never blocks the page. Respect activeTab/permission boundaries.
> **Done when** On pages with related context, a dismissible ambient cue appears;
> it is off by default or clearly opt-in and never noisy.
> **Reframe** Superseded, not dropped — this is the ancestor of the ambient
> panel. Build it as the related lane of **C1.3**, on **C1.4**'s per-origin
> permission, rather than as a standalone cue with its own opt-in.
> **Status** Shipped, exactly as the reframe directed: built on **C1.4**'s
> per-origin permission (a per-host toggle, off by default), as part of the
> **C1.3** panel's ambient half rather than a standalone feature with its own
> opt-in. It resolves the page to a single indexed item and names it, rather
> than counting related hits — a stronger, narrower claim than "3 related items
> in Nimbus" that only fires when there is one real answer. See **C1.3** above
> and `docs/architecture.md` (the design spec was pruned on delivery).

#### 3.5 Zero-config gateway discovery · 🟢 · S — ✅ shipped
> **What** Find the local gateway automatically so pairing is the only setup step.
> **Why it wows** Ten-second onboarding; the URL field disappears for most users.
> **Touches** `src/shared/gateway.ts`, `src/options/options.ts`.
> **Approach** Probe the known loopback origin(s) within the allowed host
> permissions; never widen beyond loopback.
> **Done when** A running local gateway is detected without the user typing a URL;
> manual override remains available.
> **Reframe** Higher priority. A client you have to configure before it can
> recognise anything is a client nobody keeps installed.
> **Status** Shipped as a sequential probe of exactly two loopback
> candidates — `http://127.0.0.1:7474`, then `http://localhost:7474` — never a
> port scan. `127.0.0.1` goes first because that is the literal address
> invariant I6 binds the gateway to; `localhost` is the fallback for dual-stack
> resolution quirks. The manual URL field stays exactly as briefed: no match is
> not a failure state, it's "ask the user." See
> [`src/shared/discovery.ts`](./src/shared/discovery.ts) and
> [`docs/architecture.md`](./docs/architecture.md#discovery-connection-health-and-the-trust-panel).

### Phase 4 — Ambient intelligence 🟢/🟡

*Theme: make the related panel feel less like search results and more like a
second memory. Mostly built on the existing `/related`; the deepest cuts need the
engine to grow.*

#### 4.1 Richer related panel · 🟢/🟡 · M — ✅ shipped (open-in-Nimbus dropped)
> **What** Grouped, previewable related items (source type, snippet, date) with
> open-in-Nimbus.
> **Touches** `src/panel/panel-view.ts`, `src/shared/related.ts`.
> **Done when** Related items are scannable at a glance and openable in one click.
> **Reframe** Retained as the first lane of the **C1.3** shell — same content,
> rendered inside the panel's lane contract instead of alongside it.
> **Status** Shipped, and two thirds of the brief turned out to be a correction
> rather than an addition. The **snippet was an extract of the title** —
> `snippet()`'s second argument is an FTS5 column index and V48 re-pointed
> `item_fts` to `(title, body)`, so index `0` returned the title the client was
> already printing above it. And the lane **excluded its own best results**: the
> gateway drops every hit sharing the host of the `canonicalUrl` sent, which on a
> GitHub pull request is every other github.com item. Both shipped as defects,
> not as gaps awaiting polish.
> `type` and `date` were **not buildable against the locked contract** — the wire
> hit was five fields — so this item is retagged 🟢 → 🟢/🟡: the projection was
> proposed and landed upstream, and the client consumes it.
> **`open-in-Nimbus` is dropped, not deferred.** It presumes a way to address an
> indexed item from outside the gateway and there is none: no route, and
> `grep -rn "nimbus://" packages` returns zero matches. The link to the item's
> source, which the lane already renders, is the only "open" that exists. If a
> deep-link primitive is ever proposed upstream this becomes a one-line client
> change.
> Design: `docs/architecture.md` (the design spec was pruned on delivery).

#### 4.2 Related-on-selection · 🟢 · S — ✅ shipped
> **What** Highlight text → see what's related to *that*, not just the page.
> **Touches** `src/panel/`, `src/background/service-worker.ts` (selection payload
> already supported by `RelatedRequest`).
> **Done when** Selecting text updates the related panel to that selection.
> **Status** Shipped with **C2.5** and the glossary lane. Half of it turned out
> to exist already: `readContext()` has always sent the live selection with the
> related request at panel-open. What was missing was re-running related with a
> NEW selection while the panel is open — a **What's related to this?**
> context-menu entry now does exactly that, and unlike *Define in Nimbus* it
> spends no agent run: the glossary lane appears for the same selection, but
> collapsed and unasked.

#### 4.3 "You've read N things about this" · 🟡 · M
> **What** A meaning-level ambient signal about a topic, not just page matches.
> **Depends** a richer relevance/topic signal from the engine beyond the current
> `/v1/clips/related` shape. **Propose in the gateway repo.**

### Phase 5 — Ask your reading 🟡

*Theme: the flagship AI feature — a question box answered from your own clips, on
your machine. The client is straightforward; the retrieval surface is the work.*

#### 5.1 Ask-your-clips · 🟡 · L — superseded by C5.1
> **Superseded, not delivered.** The dependency this item named —
> `POST /v1/clips/ask` — does not exist upstream and, on the evidence of the
> read that produced **C5.1**, will not. What landed instead is the staged
> research-briefs surface, where the *client* supplies the sources rather than
> the gateway searching its own index. **C5.1** consumes it. What remains
> genuinely unbuilt from this brief is the index-backed half — a brief with
> `useIndex: true` — which is a follow-up to C5.1, not a separate feature.
> **What** A question box (popup + command palette) that answers from the local
> index with citations back to your clips.
> **Why it wows** The thing no cloud clipper can safely offer and no local tool has
> the recall to. This is the "wow" people screenshot.
> **Touches** `src/popup/`, `src/panel/`, `src/shared/messages.ts` (a new
> request/response pair), `src/background/handlers.ts` + `gateway-client.ts`.
> **Depends** **a query/QA endpoint on the gateway** (e.g. `POST /v1/clips/ask` →
> answer + source hits). Contract owned and designed in the gateway repo; this repo
> consumes it. **Propose there first.**
> **Done when** A user asks a natural-language question and gets an answer grounded
> in citeable local clips, entirely over loopback.
> **Reframe** Reshaped and sequenced after **C2**. A generic ask box is
> explicitly *not* the direction — the recognised page is the better prompt, and
> the agents are better answers than a bare QA endpoint. Keep this as the escape
> hatch for "I have a question this page's lanes don't cover", built on whatever
> invocation surface **C2.1** lands.

### Phase 6 — Understand on clip 🟡

#### 6.1 Auto-tags + one-line summary on clip · 🟡 · M
> **What** Every clip lands with suggested tags and a summary already attached.
> **Why it wows** A clip is useful the *second* it's saved — no manual triage.
> **Touches** `src/popup/popup.ts` (surface + accept suggestions),
> `src/shared/messages.ts`, `src/background/gateway-client.ts`. Folds directly into
> the tag UI from **3.3**.
> **Depends** **the ingest response (or an enrichment read) returning suggested
> tags + summary.** Design in the gateway repo. **Propose there first.**
> **Done when** After a clip, engine-suggested tags/summary are shown and one-tap
> acceptable; absent the surface, the client degrades to local suggestions (3.3).
> **Reframe** Lower priority — it rides on the capture path (**C3.2**) and
> inherits its gating defects (**Nimbus#1005**/**#1006**).

### Phase 7 — Search & resurface 🟡

#### 7.1 Search your clips from the toolbar · 🟡 · M
> **What** Full-text/semantic search of your index from the popup — without opening
> the main Nimbus app.
> **Depends** **a search/browse endpoint** on the gateway. **Propose there first.**

#### 7.2 Resurfacing ("on this day", "continue reading") · 🟡 · M
> **What** Gentle resurfacing of past clips worth revisiting.
> **Depends** a browse/query surface (shares 7.1's dependency).
> **Reframe** Lower priority — a reading-library ritual. The client's version of
> resurfacing is `agents.catchup` on a surface you have been away from (**C2.3**).

### Phase 8 — Adopt the Nimbus SDK 🔵

*Theme: delete the duplication. This repo would be the first consumer and proof
surface of an SDK gateway client.*

#### 8.1 Migrate onto the Nimbus SDK · 🔵 · L
> **What** Replace hand-rolled `gateway-client.ts`, `handlers.ts`, and
> `connection-store.ts` with SDK calls — identical behavior and invariants.
> **Why it wows** Less surface to maintain, and the same client spine every Nimbus
> tool shares. Proof that "any repo can build on it" is real.
> **Touches** `src/background/*`; the message routing, capture pipeline, and state
> machines are untouched by design (see
> [architecture: the SDK seam](./docs/architecture.md#the-sdk-seam-where-this-goes-next)).
> **Depends** a browser-capable gateway-client spine in the Nimbus SDK —
> proposed only. `@nimbus-dev/client` exists, but it is a local-socket IPC
> wrapper (the CLI and the VS Code extension use it), so it cannot serve a
> browser, which reaches the gateway over its HTTP API with a scoped bearer
> token. The SDK repo's own roadmap covers the authoring contract and its
> language bindings and carries no HTTP gateway client.
> **Done when** The bespoke gateway code is gone, the test suite is green against
> the SDK's `MockNimbusGateway`, and behavior is unchanged.
> **Reframe** Higher priority. Once the browser and the editor are both clients
> of the same gateway running the same agents, the duplicated client spine stops
> being tidiness and starts being the thing that keeps two surfaces in step.

### Phase 9 — Extend the engine 🔵

#### 9.1 Register as a first-class capture source · 🔵 · L
> **What** The clipper registers with Nimbus as a capture source rather than only
> calling it.
> **Depends** the engine's plugin/registration story. **Propose / track in the
> gateway + SDK repos.**
> **Reframe** Broadened: the interesting registration is as a *surface* — a
> client the engine can address and notify — with capture as one of the things
> it can offer. Unbuilt and unspecified on either side; this is a bet, not a plan.

### Phase 10 — Reach 🔵

#### 10.1 More browsers & surfaces · 🔵 · M
> **What** Additional Chromium browsers and, where feasible, mobile, sharing the
> same pure core.
> **Why it wows** The same private recall, everywhere you read.
> **Touches** `src/manifest/manifest.ts` (new targets), `scripts/`.
> **Done when** A new target builds, passes `check-build`, and ships through the
> existing tag-driven release.

---

### Good first clips

New here? These are small, self-contained, high-value, and need nothing from
another repo — ideal first contributions:

- **Add a surface recogniser** — a new product module under
  `src/shared/recognise/`, its entry in `RULE_BY_PRODUCT` in `registry.ts`, its
  id in `PRODUCT_IDS` in `src/shared/types.ts`, and fixtures; the module's own
  `ProductRule` carries its display name, its dashboard-scope noun (`corpus`)
  and its self-hosted-picker eligibility (`selfHostable`), so nothing derives
  from a separate table anymore. For an `origin`-kind host (a SaaS product
  recognised on a fixed hostname — every shipped product except Jira,
  Confluence and PagerDuty, which are `suffix`-kind, and Jenkins, which has no
  built-in host at all), that is not the whole cost: it also forces a
  conscious edit to **seven literal test lists**, pinned
  on purpose so a product cannot land silently under-tested:
  `BUILT_IN_ORIGINS`, `BUILT_IN_SURFACES`, its
  built-in-row count, and `PRODUCT_SERVICE_ID` (all in
  `recognise-registry.test.ts`); the per-product `pages` fixture in
  `recognise.test.ts`'s "every surface pattern matches a real page URL" case;
  and, for a self-hostable product, `SELF_HOSTABLE_PRODUCTS`
  (`recognise-registry.test.ts`) and the rendered `<option>` list in
  `options.test.ts`.
- **2.4 Full-page vs. readable toggle** — one setting, one capture branch.
- **3.2 One-press undo** — a toast affordance + a short window (mind the gateway
  note).

Each maps to the codebase via its **Touches** line. Read
[`docs/architecture.md`](./docs/architecture.md) and
[`docs/development.md`](./docs/development.md) first, then pick one.

### Contributor guardrails

The vision is bold; these boundaries are not negotiable. A change that breaks one
of these will not be accepted, no matter how good the feature.

- **Loopback only.** The one network destination is the gateway on `127.0.0.1` /
  `localhost`. Never add `<all_urls>` or a remote origin. Origin validation lives
  in `src/shared/gateway.ts` (**I6**).
- **Page access is a separate axis from network access, and it is opt-in.**
  Recognition needs to see the URL of pages that aren't the gateway; that is
  granted per origin at runtime (**C1.4**), never as a static broad host
  permission, and it never changes where the client can *send* anything.
- **The token is the only secret, and it stays invisible.** Never in a page DOM,
  never logged, never displayed. The pairing code is treated the same. `noConsole`
  in `src/` is enforced by Biome.
- **Don't redesign the wire contract here.** It's owned and versioned by the
  gateway repo. A feature needing a new surface is 🟡 — propose it there (below).
- **Bundled, no runtime deps.** The shipped extension has no `node_modules`. New
  capability = bundle it or inject it; heavy deps are a smell.
- **Keep pure logic out of the `chrome.*` seam** so it stays unit-testable. New
  decision logic goes in a pure module with injected deps + a Vitest test.
- **Strict TypeScript, no `any`.** Cross-boundary data is `unknown`, narrowed by a
  guard in `src/shared/messages.ts`.

Every PR runs `typecheck`, `lint`, `test`, `build`, and `check-build`, and the
Playwright suite (`test:e2e`) in a second job (see
[`CLAUDE.md`](./CLAUDE.md#commands)). Green is the bar.

### Proposing a gateway-dependent feature

A 🟡 item is blocked on the Nimbus gateway growing a new surface. The client work
can be *designed* and even *stubbed* here, but the contract is decided upstream:

1. Write the client-side brief here (or in a `docs/superpowers/specs/` design —
   that directory is a workspace for work in flight, and its contents are pruned
   once the feature ships, so anything still true afterwards belongs in
   `docs/architecture.md`) — including the **shape** of the endpoint you'd need
   (request/response), tagged clearly as *proposed, not yet contracted*.
2. Open the contract proposal in the [Nimbus gateway repo](https://github.com/nimbus-agent/Nimbus).
   The gateway is the authority; it decides the versioned shape.
3. Once the surface ships and is versioned, the item flips 🟡 → 🟢 and the client
   consumes it. Never fork or fake the contract client-side.

### Measures of success

"Best clipper" is measurable. We hold ourselves to:

- **Capture success rate** — the fraction of clip attempts that produce a faithful,
  non-empty clip, tracked against a fixed corpus of hard pages (locally, never as
  telemetry).
- **Time-to-clip** — from gesture to confirmation, kept sub-second on the happy
  path.
- **Resolve rate** — the fraction of recognised work pages that resolve to an
  indexed item without a targeted sync. This is the number that says whether the
  client knows where you are.
- **Time-to-answer** — from landing on a page to a lane's first useful line, with
  the sync path measured separately and honestly (it is slower, and saying so is
  part of the design).
- **Related usefulness** — related items a user actually opens; the panel earns its
  place or it's noise. The same bar applies per agent lane: a lane nobody expands
  is removed, not tuned forever.
- **Zero-leak** — provably one destination, no telemetry, verifiable by the trust
  surface and the source. Non-negotiable, not a metric to trade off.

### Non-goals

The vision is bold, but the boundaries are not. These keep us honest:

- **No cloud, no telemetry, no remote host.** If a feature needs a server we don't
  own, it's not this product.
- **We do not redesign the gateway contract here.** New surfaces are proposed
  upstream and land here as consumers — never forked or faked client-side.
- **The token is the only secret, and it stays invisible.**
- **Not another read-it-later silo.** No competing cloud library, no social layer.
  The value is private recall, not a walled garden.
- **Not a generic ask box.** The surface should know what page it is on. If a
  feature only works by asking the user to type what they are looking at, it is
  the wrong feature for this client.
- **We don't scrape what a connector already models.** On a resolve miss the
  client asks the gateway to sync that item; shredding the DOM for a second,
  lower-fidelity copy was considered and rejected (**C3.1**).
