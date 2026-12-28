# The agent lanes (Phase C2.1 / C2.3)

Part of [Architecture](../architecture.md).

On a resolved page (the `resolved` header state) the panel offers three
collapsed lanes below Related — *what breaks if it lands* (`agents.impact`),
*who should review it* (`agents.expert`) and *why does this change exist*
(`agents.why`) — each answered by an agent that already exists behind the
gateway. C2.3 added a second class of lane, gated on a different page kind and
skipping resolve entirely — see "Item lanes vs. service lanes" below. Two
routes, shared by both classes:

```
POST /v1/agents/{agent}        202 { runId }            · 404 unknown agent · 429 busy (Retry-After)
GET  /v1/agents/runs/{id}      200 { status, brief?, failureReason? } · 404 · 410
```

Expanding a lane is the only trigger — nothing runs on panel open, and within
one panel session a second expand of an already-`running`/`done`/`failed` lane
never re-invokes (only its Re-run button does): `onLaneToggle` sends `agent-run`
only while the lane's in-memory state is still `collapsed`. Across a panel
*reopen* that in-memory state is gone and every lane starts `collapsed` again,
so the first expand does send `agent-run` — and the handler's own cache decides:
`running`/`done` short-circuit, `failed` re-invokes (see the store bullet
below).

A `chosen` header — a candidate the user picked out of an ambiguous answer —
gets its lanes too, since **C2.5**. Before that it got none: `agent-run`
carried only `{lane, pageUrl}`, so the handler re-resolved the page, got the
same ambiguous answer back, and `resolveForAgent` refused it as
`not_resolved` — a lane there would have contradicted its own header with a
refusal it could never retry past. `agent-run` now carries the picked id; see
[Lanes that take an input](./lanes-with-input.md) for how it is checked before it is trusted.

`impact` receives `recognition.resolveUrl` as
`fileOrPrUrl`; `expert` receives it as `itemUrl` (below the version floor, the item's `title` as `topicOrFile`);
`why` receives the same `recognition.resolveUrl` as `prUrl` — all three request
bodies pass through to the gateway's validator verbatim, so the client sends
exactly the shape each agent's own scope expects, no more.

- **404 and 410 on the poll route collapse into one `stale` state.** Upstream
  distinguishes "unknown, possibly lost to a gateway restart" from "known, but
  past its TTL" — but the client's answer to both is identical: re-issue, never
  keep waiting. Modelling two client-facing reasons for one recovery action
  would be a distinction with no behavioral difference, so `AGENT_ERRORS`
  (`src/shared/types.ts`) has exactly one `stale` member and `getAgentRun`
  (`gateway-client.ts`) folds both statuses into it before the client ever sees
  a difference. `renderLaneBody` gives `stale` a working Re-run button — as it
  does four other reasons: `not_paired`, `unreachable`, `server_error` and
  `agent_failed`, five of the eleven `AGENT_ERRORS` in all. The rule is whether a
  retry *from this panel* can succeed, not whether the fix is local:
  `unreachable`/`server_error`/`stale` are transport blips, `agent_failed`
  reached the agent and may answer differently next time, and `not_paired` is
  fixed in Options but retried here — its copy names pairing first, so the
  button is never the whole instruction. The remaining six (`unauthorized`,
  `insufficient_scope`, `unsupported`, `not_resolved`, `no_term`, `no_resource`)
  get guidance
  and no button: each needs re-authentication, a scope grant, a different
  gateway, a different page or a selection before any retry could do
  anything but fail identically.
- **`chrome.alarms` is the EVICTION NET, not the poll cadence.** The real
  cadence is an in-worker `setTimeout` loop (`tickAgentPoll`/`scheduleAgentPoll`
  in `service-worker/agent-polls.ts`) that backs off from 500ms toward a 2s ceiling while
  the worker is alive — agent runs finish in seconds, and `chrome.alarms` has a
  hard one-minute floor, so alarm-driven polling would turn a two-second answer
  into a minute-long wait. The alarm (`AGENT_POLL_ALARM`) exists only so a run
  whose worker was evicted mid-poll is still picked up: on wake, its handler
  (`resumeAgentPolls`) reads the store's still-running runs and resumes a
  `setTimeout` loop for each, then clears the alarm once nothing is left
  running. `activeAgentPolls` (an in-memory `Set<runId>`) keeps a periodic
  alarm tick — which Chrome fires whether or not an eviction actually
  happened — from spawning a second, uncoordinated backoff loop for a run
  already being polled locally.
- **Runs outlive the panel; the store is what makes that true.** `putRun`
  persists every state transition to `chrome.storage.local`
  (`agent-run-store.ts`), keyed by resolved item id + lane, with a TTL mirroring
  the gateway's own and a bounded, oldest-first eviction cap. Closing and
  reopening the panel — or the worker itself being evicted and restarted mid-run
  — replays from that store through `handleAgentRun`, NOT `handleAgentState`: a
  reopened panel holds no lane state, so every lane starts `collapsed` and the
  first expand sends `agent-run` exactly as a first-ever expand does.
  (`handleAgentState` is only an OPEN panel's ~1s repaint poll — it never
  invokes.) `handleAgentRun` then reads the store and short-circuits on a cached
  `running` or `done`, which is what makes re-expanding a finished lane replay
  the brief instead of spending a second model call. A cached `failed` is
  deliberately NOT short-circuited: a failure is not an answer, `agent-run` only
  ever arrives from an explicit user action, and re-invoking self-heals the
  moment the cause is fixed (a scope granted, a gateway brought back up). Note
  the panel paints one optimistic "Working…" frame on any expand that sends
  `agent-run` — including a cached hit, since the paint precedes the round trip.
  **Persisting `findings` (Phase C8) widens what sits in `chrome.storage.local`
  in kind, not just size** — item ids, person ids, evidence rows, not only a
  paragraph — and that is stated here rather than inherited silently, because
  upstream deliberately does not persist agent briefs to disk at all, calling
  it a privacy expansion; this client already made the opposite call for
  `brief` text, bounded by the same TTL, and extends it to `findings`. Size is
  bounded separately: `putRun` (`agent-run-store.ts`) measures one run's
  `findings` in UTF-8 bytes (`MAX_FINDINGS_BYTES`, 16 KiB) before persisting,
  and over that bound it **drops findings and keeps the run** — storing
  `{ kind: "done", brief, gaps, synthesis }` instead of refusing the write.
  That is the opposite of the passage store's refuse-rather-than-evict rule,
  deliberately: a passage was put there by hand and exists in exactly one
  place, while findings are a cache of something the gateway will re-derive,
  so losing the write would lose the `brief` too.
- **The brief renders as `textContent`, never parsed, never `innerHTML`.** On a
  gateway with an LLM configured, the brief is model output rendered inside a
  Shadow DOM that overlays the user's authenticated session on the page it was
  opened on (e.g. `github.com`). Interpreting any of it as markup — even a
  "safe subset" markdown pass — would be a direct prompt-injection-to-XSS path:
  a brief containing `<img src=x onerror=...>` must create zero elements, only
  a text node. The same rule applies to `failed`'s `failureReason`/`detail` —
  it is free text from the gateway, not from the model, but it is still
  attacker-adjacent (an agent's own explanation of why it failed) and gets the
  identical `textContent` treatment in `renderLaneBody`. This is the line most
  likely to be "optimised" away by someone adding rich formatting later — the
  cost (no headings, no bold, no clickable links) is accepted deliberately, and
  a real safe renderer is its own separate, explicit decision, not a drive-by
  addition here.
  **`brief` is one of two forms of the answer on the same response, and it is
  the lossy one** (Phase C8): the gateway also sends `findings`, the typed
  object `brief` was flattened from, and a run's `synthesis` alongside both —
  both forms ride the same response, always, whether or not this client has a
  renderer for the lane that answered. `findings` narrows into `LaneState.done`
  as a typed `LaneFindings` — one arm per agent — and is rendered by a per-lane
  module under `src/panel/findings/`, never by `panel-view.ts` parsing `brief`
  itself. **All eleven lanes render it as of N8.5**: `why` (C8.1), `glossary`
  and `decisions` (C8.2), `expert`, `impact`, `ownership` and `catchup`
  (C8.3), `oncall` (C11.2), `huddle` (Phase 1.3), `janitor` (Phase 1.4), then `excellence` (N8.5) — see [The typed lane answer](./lane-answers.md) for
  how an arm is structured, and [What can be linked, and what cannot](./lane-answers.md#what-can-be-linked-and-what-cannot-46) for which
  of the eleven carry a URL, a resolvable id, or neither. The `textContent` rule
  above is unchanged; it now applies **per field** rather than to one blob — a
  `findings` string (`why`'s `title` and `detail`, `glossary`'s `definition`,
  `decisions`' `statement` and `rationale`, and every string field the other
  arms add) is exactly as attacker-adjacent as the paragraph it used to be
  flattened into, and a URL inside `findings` goes through `safeHttpUrl` before
  it is ever allowed to become an `href`, rendering as plain text on rejection
  rather than being dropped. A lane whose `findings` payload fails its guard —
  or, before C8.3, one whose arm this build did not have yet — renders exactly
  the `brief` paragraph described above: the fallback is also the mechanism
  that let `LaneFindings` ship one arm at a time across C8.1–C8.3 without ever
  widening what a malformed payload could break.
- **No `busy` `AgentError` member.** A 429 from the invoke route never
  reaches the panel as a failure. `invokeAgent` (`gateway-client/agent-runs.ts`) reports
  it as `{ ok: false, reason: "busy", retryAfterMs }`; `handlers/agent-lanes.ts`'s
  `invokeWithRetry` is what absorbs it — backing off for the gateway's own
  `Retry-After` (sized at ~1s, because a slot frees when some other run
  finishes) and retrying exactly once. A second `busy` within that window
  means genuine contention a longer wait would not fix, and reports
  `server_error` rather than backing off again — `busy` itself never escapes
  as a stored lane state.
- **Abort is deferred, not shipped.** C2.2 named it in the roadmap, but
  `agents.*` has no upstream cancellation — no `AbortController`, no job
  registry a cancel could target. A UI-only "abort" that just stopped polling
  would claim to cancel a run that is, in fact, still going. A real cancel is
  listed in [`ROADMAP.md`](../../ROADMAP.md#upstream-asks)'s upstream asks.

## Which lanes appear where

`LANE_RULES` (`src/shared/types/agent-lanes.ts`) says what each lane needs before it can be
asked anything. It is a discriminated union, not a table of independent fields,
because the arms are exclusive and each carries something the others must not
have:

- `{input: "page", surfaces}` — the lane's whole input comes from the page. Since
  Phase C6, `surfaces` is not a plain list: it is a `LaneSurfaceMap`, one entry
  per `SurfaceKind` the lane belongs on, and the value is the **scope** that
  surface supplies — `"service"`, `"item"` or `"file"`. `impact` maps `pr` to
  `"item"`; `why` and `expert` map `pr`, `issue` and `incident` all to `"item"`;
  `catchup` and `decisions` map `home` to `"service"`; `ownership` maps `home` to
  `"service"` and `issue`/`incident` to `"item"`. See "Item lanes vs. service lanes" below for what
  `"home"` is, and [Lanes on an issue, an incident and a file](./lanes-by-page.md) for the item surfaces.
- `{input: "term"}` — the lane's input is a selection the user made, so a surface
  list would be meaningless. `glossary` is the only member.
- `{input: "summoned"}` — the lane takes no input at all and appears only when the
  user asks for it by name. `huddle` and `excellence` are the members; see
  [Summoned lanes](./lanes-with-input.md#summoned-lanes-phase-13--team-catch-up).
- `{input: "resource"}` — the lane's input is a resource id the user selected and
  explicitly asked about. `janitor` is the only member; see
  [Resource lanes](./lanes-with-input.md#resource-lanes-phase-14--is-this-resource-still-used).

Summoned and resource lanes **fail closed** on a roster that could not be read
(`failsClosed`, `src/shared/types/agent-lanes.ts`): page and term lanes rendered before the
roster existed, so not knowing leaves them as they were; these never did.
`huddle` and `janitor` also send something to teammates' gateways; `excellence`
is a local read.

`impact` and `expert` were previously gated on "the page resolved to an item"
alone, so a resolved Jira issue or Jenkins build offered *What breaks if it
lands* and handed that page's URL to `agents.impact` as its `fileOrPrUrl` — a
question that does not apply, from an input the agent was not built for.

The table is keyed by `AgentLane`, so adding a lane without declaring its rule is
a type error, and `LaneSurfaceMap`'s value type is a bare (non-optional) `LaneScope`
under `exactOptionalPropertyTypes`, so a lane that claims a surface without
declaring what supplies its input there is a compile error too — not an absent
entry that silently reads as "not applicable". Surface gating is on the
recogniser's `kind` — a closed union this repo owns — and not on
`ResolvedItem.type`, which is a free-form string from the wire. `scopeForLane`
(`src/shared/types.ts`) is the single reader both the panel's render gate and
`agentParams` (`handlers/agent-params.ts`) use, so "is this lane offered here" and "what does
it send here" can never answer from two different tables — before this table
generalised, that was exactly the hole a fourth item-scope lane could have fallen
into: `agentParams` mapped one lane to one param shape, so a lane offered on two
surfaces with two different inputs (`ownership` on `home` and on `issue`) would
have compiled, rendered and invoked while silently sent the wrong surface's
params.

## Item lanes vs. service lanes (Phase C2.3)

`impact`, `expert` and `why` answer about *this pull request* — a resolved
item, keyed by the gateway's item id. `catchup`, `decisions` and `ownership`
answer about *the whole connector* — everything indexed from one service, e.g.
all of GitHub. That is a coarser scope than any item page can honestly claim,
so it needed a page whose scope actually matches: the product's own dashboard,
recognised as `SurfaceKind: "home"` (GitHub root; GitLab root or `/dashboard`;
Bitbucket `/dashboard/*`; Jira Cloud `/jira/your-work` and Server
`/secure/Dashboard.jspa`; Jenkins instance root, past any configured path
prefix; CircleCI `/pipelines` and `/home`; a Linear workspace's `/inbox` and
`/my-issues`; a Confluence site's `/wiki`, `/wiki/home` and
`/wiki/dashboard.action`, relative to the `/wiki` path prefix on
`*.atlassian.net`; PagerDuty's `/incidents`, and nothing else).

**A service lane makes no resolve call.** `Recognition.product` already IS the
gateway's connector id — the `Product` values are exactly upstream's
per-connector `SERVICE_ID` constants — so `resolveForAgent` (`handlers/lane-subject.ts`)
branches on `recognition.kind === "home"` before ever calling `resolveItem`,
and returns a `service`-scoped result straight from the recogniser. There is no
item to resolve and no `found` outcome to require, which also means a service
lane works on a pairing that never received the `resolve` scope — it needs only
`agents`. Each product's own `ProductRule` (`src/shared/recognise/<product>.ts`)
carries that connector id as its `serviceId` field, and `PRODUCT_SERVICE_ID`
(`src/shared/recognise/registry.ts`) derives the `Product → connector id` map
from those rules with a cast. The cast is safe to write because the coupling
between this client's `Product` union and the gateway's connector ids —
convention between two repositories, not contract — is greppable from both
sides regardless. That buys **discoverability, not enforcement**: the map only checks that
every `Product` has an entry, so an upstream connector rename (e.g.
`"jenkins"` → `"jenkins-ci"`) would keep it typechecking green while every
Jenkins lane quietly answered about a service that no longer exists.

The same `ProductRule` also carries `corpus` (the noun for a dashboard's scope
line — "across all indexed Jenkins builds", read via `productCorpus()`) and
`selfHostable` (whether the product has a self-hosted edition at all — Linear
is the first `false`). Both used to be separate tables a new product could be
added without: `corpus` lived in a standalone `PRODUCT_CORPUS` map in
`panel-view.ts`, and the Options page's self-hosted-instance picker was
hardcoded `<option>` markup. The picker is now `SELF_HOSTABLE_PRODUCTS`
(`PRODUCT_RULES` filtered on `selfHostable`), rendered into the `<select>` on
load. See `src/shared/recognise/registry.ts` for both derivations; this file
does not restate their reasoning.

**One surface kind carries no lane, by construction — and it is not the one it
used to be.** `SurfaceKind` gained `doc` (a Confluence page) and `incident` (a
PagerDuty incident) in the same widening pass that added `issue`, and for a
while `LANE_RULES` named only `pr` and `home`, so all three of `issue`, `doc`
and `incident` rendered exactly what an unrecognised page's header does:
nothing but header, freshness, Related and the `glossary` term lane.

Phase C6 closed that for `issue` and `incident`: both now carry the three item
lanes described in
[Item lanes on an issue or an incident](./lanes-by-page.md#item-lanes-on-an-issue-or-an-incident-phase-c6). `doc`
still carries none, and that is deliberate, not leftover — a Confluence page
indexes upstream as `type: "page"`, which has no graph entity, and every one of
these lanes answers from graph edges. Offering them on a `doc` page would mean
three lanes that return an empty answer or a gap forever, for a reason no user
could act on; an empty answer reads as "there is nothing", not as "this cannot
be asked". Adding a page-graph populator upstream would light the lanes up with
no client change — the surface list is a one-line table edit — but until that
lands, `doc` gets exactly what it gets today. `SurfaceKind` is itself
now derived from a `SURFACE_KINDS` `as const` array, mirroring `PRODUCT_IDS`,
so a kind added to the array and left out of some `Record<SurfaceKind, …>` is
a compile error rather than a hand-written list that silently under-covers it.

**A `suffix` host may share its host with another product, split by path.**
`HostRule`'s suffix arm can carry a `pathPrefix` — Confluence owns `/wiki` on
the `*.atlassian.net` host Jira takes the rest of — and the split is decided by
`matchOrigin`'s longest-matching-prefix rule, the same rule that already
settles two self-hosted products on one origin; registry key order plays no
part. It can also carry host-level guards, all checked in `suffixEntry`
before any matcher runs. `excludedLabels` names leftmost host labels that are
the vendor's own subdomains, not tenants: `status.pagerduty.com/incidents`
matches PagerDuty's suffix and a recognised dashboard path at once, so
PagerDuty's rule excludes `status` and nineteen other vendor-published names.
`minTenantLabelLength` carries the short ones structurally — PagerDuty
documents a five-character minimum for account subdomains, so its rule declares
`5` and every shorter label (`go`, `app`, `api`, `www`) is refused without
anyone having had to list it. Both are per rule, not shared, because
`www.atlassian.net` is a real Jira Cloud tenant and Atlassian publishes no
length rule — either guard applied there would break a genuine customer's site.
Sentry's `*.sentry.io` rule is the third shape: its `excludedLabels` mirror the
vendor's own published list (`RESERVED_ORGANIZATION_SLUGS` in Sentry's
`src/sentry/constants.py`, plus `status`), and it declares no length floor —
Sentry documents none, and its reserved list itself carries one-letter `a`.
It adds a third guard, `singleLabelTenant`: Sentry's org host is a template
with one `{slug}` placeholder, so a tenant is exactly one label before the
suffix, and a deeper host (`o<n>.ingest.us.sentry.io`, or anything nested under
a vendor host) is refused — otherwise `excludedLabels`, which reads only the
leftmost label, could be walked around. PagerDuty cannot declare it: its EU
tenants are `acmeco.eu.pagerduty.com`.
Nothing downstream backstops them: a vendor host that gets past them is handed
to the matcher as a tenant, so an item-id pattern is not a second line of
defence (a vendor's own ids look like the product's own — PagerDuty's status
page mints `PV31RQ5`), and only the matcher's narrowness stands between that
page and a wrong header.

**The run store keys on scope, not just on an item.** `StoredRun`'s subject is
a `RunSubject` — `{kind:"item", id}` or `{kind:"service", service}`, joined
since by `{kind:"term", term}` (C2.5) and `{kind:"file", repo, refAndPath}`
(C7) — and `agent-run-store.ts`'s `makeKey` encodes the kind alongside the
value, so an item id and a service id can never collide even if they happened
to share a string. One consequence is deliberate: **two self-hosted instances of one
product share a single cached answer.** `jenkins.dev.local` and
`jenkins.prod.local` both recognise as `product: "jenkins"`, so
`catchup { service: "jenkins" }` is one scope and one cache entry — navigating
between them replays the stored answer instead of re-invoking. That mirrors
the gateway's own data model: connector-written item ids carry no host
component, so upstream itself has no per-instance segmentation to preserve
here.

**Cached runs are cleared on unpair, and on a confirmed re-pair.** A stored
brief belongs to the gateway that produced it; either event may point the
extension at a different gateway, so both call the run store's `clearRuns`
(`handlePair` in `handlers/clipping.ts`, `handleUnpair` in `handlers/queue.ts`) rather than let a brief from the
old gateway answer for the new one.

**The panel header for a dashboard is not a miss state.** It names the product
and states the scope ("across all indexed Jenkins builds") — deliberately not
the instance host, which would understate the answer's real, connector-wide
scope — and carries no item link, no freshness line, no fetch button and no
candidate chooser. The related lane is suppressed there too: `/v1/clips/related`
keyed on a dashboard's own title and URL would return noise dressed as recall.
The related *request* still fires in parallel with resolve, before recognition
is known, and its answer is simply discarded — a deliberate trade-off rather
than an oversight, because both fixes
considered cost more than the one wasted loopback call: short-circuiting
`handleRelated` would tax every item-page related request to save a call on the
dashboard path, and checking the URL from the panel would work for the
built-in SaaS hosts and silently not for self-hosted Jenkins/Jira/Bitbucket,
exactly where dashboards matter most.

**The ambient cue (C1.3) stays silent on a dashboard.** Its one contract is
"this page resolves to exactly one indexed item, and here it is"; a dashboard
resolves to none, so it gates closed by the same non-`found`-is-silence rule
every other miss already uses. Dashboards are panel-only — the user summons
the panel, same as C1.3 kept the panel itself user-summoned.

**`ownership` is a known-weak lane.** It derives ownership from git blame over
configured `[[filesystem.roots]]`; with none configured — the normal case for a
browser-first user — the gateway returns a gap-only brief rather than an
answer. The client cannot detect this in advance (there is no read that reports
whether roots are configured), so the lane cannot be hidden when it will not
answer. The gap brief already carries its own remedy (a `nimbus index add`
line), and the client must never pattern-match that free-text brief to add its
own action beside it — briefs are rendered with `textContent` and never parsed,
and a client that greps gateway prose breaks silently the first time upstream
rewords a sentence.

## The connector-health gate

The service lanes above answer about a whole connector — but until this gate, they
answered *unconditionally*: a dashboard rendered its three lanes whether or not the
gateway held a working credential for that connector, so an unconfigured GitHub or
Jira connector produced three real invocations that each came back with nothing,
which reads as "you have no work" rather than "Nimbus isn't connected to this". The
gate makes `handleResolve` (`handlers/resolve.ts`, see [the recognition pipeline](./recognition.md)) read the connector's own health on a
dashboard and attach it as `connector` on the resolve response, and lets one pure
function — `gatePolicy`, applied by the panel — decide what the panel does with the
answer before it ever offers the service lanes.

**The read.** `readConnectorHealth` (`src/background/connector-health-store.ts`)
wraps `getConnectors` (`gateway-client/pairing.ts`), a call that carries no bearer,
like the health probe (see [The health probe runs before there is a
connection](./discovery.md#the-health-probe-runs-before-there-is-a-connection-and-repeats-the-loopback-check)), and reads `GET /v1/connectors` and returns a `connectorId → ConnectorHealth` map — or `null`
on anything short of a clean 200: a 404 (a gateway that does not serve the route
yet), an unreachable origin, a timeout, or a body `parseConnectorHealth` cannot
parse. `resolveForAgent` treats `null` and a map with no row for this connector
identically — both fall back to `{state: "unknown"}` (`gatePolicy("unknown")`
renders exactly like `healthy`: lanes on, no note) — so a gateway that predates this
route, one that is briefly unreachable, and a connector the gateway has simply never
heard of are indistinguishable to the panel, and every one of them renders **exactly
the panel that shipped before this gate existed, with nothing said about it.**

**The 60-second dedupe.** `connector-health-store.ts` caches one read per gateway
origin for `CONNECTOR_HEALTH_TTL_MS` (60s) so that one panel sitting costs one
`/v1/connectors` request, not one per lane check. It is a dedupe, not a memory: a
failed read (`null`) is never cached, and the TTL is kept short and is never raised
for efficiency, because the sequence that matters is remedial — a user told a
connector is unconfigured leaves, configures it, and reopens the panel, and that
reopen must see the fix. Full reasoning, including why the in-flight reader is keyed
per origin rather than held as one slot, is in that file's module doc.

**The seven states upstream defines, plus this client's own eighth.**
`CONNECTOR_STATES` (`src/shared/connector-health.ts`) lists upstream's seven —
`healthy`, `not_configured`, `degraded`, `error`, `rate_limited`, `unauthenticated`,
`paused` — and adds `unknown` for a row this client cannot parse, or a ninth state
upstream adds later that this client does not recognise yet: coercing to `unknown`
rather than throwing is what keeps an old panel working against a newer gateway.
`unknown` means **the read itself failed** and nothing else — a 404 from a gateway too
old to serve the route, an unreachable one, a timeout, a body the guard rejects. A
successful read that simply *omits* a connector is `not_configured`, not `unknown`:
`getAllConnectorHealth` selects `FROM sync_state`, whose only production insert lives
inside `transitionHealth`, so a connector the scheduler has never touched has no row to
list — which is exactly the never-configured connector this gate exists for. Upstream's
own single-connector accessor answers `not_configured` for that same missing row.
`connectorStateFor` (`src/background/handlers/resolve.ts`) is where the two are kept apart, and
they must stay apart: `unknown` is the only state that renders the ungated panel, so
collapsing them either makes every older gateway withhold lanes, or sends every
unconfigured connector back to answering three times with nothing.

`gatePolicy` maps each to what the panel renders:

| State | Lanes | What's shown |
| --- | --- | --- |
| `healthy` | on | scope line, no caveat, plus a "Synced n ago" age line when the gateway supplied `lastSuccessfulSync` |
| `unknown` | on | same two lines as `healthy` with no sync time — never an age line, even with a timestamp (see below) |
| `degraded` / `rate_limited` / `paused` | on | scope line, a state-specific caveat, and a "Synced n ago" age line when the gateway supplied `lastSuccessfulSync` |
| `not_configured` | **off** | one line: never synced, not "never configured" (see below) |
| `unauthenticated` | **off** | one line: the credential was rejected |
| `error` | **off** | one line: the last sync failed |

Rendering itself — the exact header lines, and why the note and age line live in
the `service` arm of `renderHeader` rather than at the lane-gating site in
`panel-in-page/shell-painter.ts` — is `appendServiceHeader`'s own doc comment (`panel-view/header-subject.ts`);
this section does not repeat it.

**Four rules the design turns on, each enforced at the point closest to the risk
it guards against:**

- **`lastError` never reaches the page.** Upstream's row can carry a free-form
  string that includes a URL with a credential in it. `parseConnectorHealth` reads
  it off the wire and discards it before it ever becomes part of a
  `ConnectorHealth` — the type has no field for it, so no later caller can forward
  it into the DOM even by accident. Pinned by `connector-health.test.ts`, which
  serialises the whole parsed map and asserts the string is absent from it.
- **No note names a command.** `/v1/connectors` carries no remedy string, and
  `gatePolicy`'s copy does not invent one — the same rule `parseScopeGap` already
  holds to for scope-gap text.
- **`not_configured` does not assert what the user did.** Its copy reads "Nimbus
  has never synced X", not "you haven't set this up" — upstream returns this same
  state for a connector with no credential ever stored *and* for one configured a
  minute ago whose first sync has not landed, and the client has no way to tell
  which. Saying more than that would sometimes be a lie.
- **Every failure degrades silently to `unknown`, never to an error state.** A 404,
  an unreachable gateway, a timeout and a malformed body all become "no data for
  this connector" — rendered identically to `healthy` — rather than something that
  reads as broken. This is also what makes a pre-gate gateway invisible: nothing
  about its panel changes.
