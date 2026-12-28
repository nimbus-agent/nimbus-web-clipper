# Deploy readiness (Phase C10)

Part of [Architecture](../architecture.md).

`GET /v1/preflight/deploy` returns a deploy verdict over three checks — active
P1 incidents, failing CI runs, open merge conflicts. It is contracted, shipped,
and sits on the gateway's public read-only table (`dispatchReadOnlyDataGet`),
the same table `GET /v1/connectors` already answers from: no bearer, no scope,
no re-pairing. One thing blocked reading it before C10, and it was the whole
of the phase's novelty — the client did not know which Nimbus **service** the
page in front of it belongs to. This page is the durable record of that
gap and how it closed; the design specs that worked it out were pruned
once the phase shipped, and live on in git history.

## `deploy.preflight` is not `agents.preflight`

The names collide and one of them is a trap. `agents.preflight` is a member of
`EXTERNAL_EXCLUDED_AGENT_METHODS` upstream (`packages/gateway/src/ipc/agents-rpc.ts`)
— deliberately absent from every external surface, because a caller that could
invoke it could queue consent prompts on the owner's machine. It will never
appear in the `GET /v1/agents` roster C6's connector-health gate reads.

`GET /v1/preflight/deploy` is a different thing entirely: a side-effect-free
read over the local index. Since C6, the panel offers only the lanes the
roster publishes (`src/background/agents-capability.ts`) — and this section
never asks that gate anything. A lane registered as `preflight` would be
withheld on every gateway forever while looking correct in review, which is
why this was never made a lane at all (see "Deploy readiness is a section, not
a lane" below). Naming rule, enforced by
convention rather than a type: `deploy-preflight` in code (the message `kind`,
`deploy-client.ts`, `deploy-handlers.ts`), "Deploy readiness" in the UI, never
bare `preflight`.

## The service binding, and the map the client keeps despite the gateway holding one too

A Nimbus **service** is a `[metrics.dora.<id>]` block in the gateway's own
config, carrying `repos = [...]` as provider URNs. It is not `PRODUCT_SERVICE_ID`
(`src/shared/recognise/registry.ts`), which maps a product to its *connector*
id (`"github"`, `"jenkins"`) — a different axis, and not what `/v1/preflight/deploy`
or `/v1/metrics/dora` take as `service`.

The gateway holds this reverse map internally
(`buildServiceIdentityResolver`, `packages/gateway/src/metrics/service-identity.ts`).
At the time the binding was designed it exposed no `GET` route over it — only
the I13 write dispatcher could see it — which is why the client keeps its own
copy at all: `src/shared/services.ts` declares
`ServiceBinding { product, origin, scope, serviceId, defaultBranch? }`, keyed by
`` `${origin}:${product}:${scope}` ``, persisted by
`src/background/service-binding-store.ts`. `origin` is the matched
`ConfiguredOrigin.origin` (`Recognition.origin`), and it is part of the key
because `upsertOrigin` (`src/shared/origins.ts`) dedupes configured origins by
origin, not by product — two self-hosted instances of one product (two
Jenkins, two Bitbucket Servers) are a supported configuration. Keying a
binding on `(product, scope)` alone would let a job path shared by both
instances collide onto one binding, so a page on ONE instance could silently
render a deploy verdict computed against the OTHER's service. `origin` is
never sent to the gateway, exactly like `scope` — it exists only to keep two
bindings that would otherwise collide apart.

`GET /v1/services/resolve?repo=<urn>` (Nimbus#1491, gateway v7.19.0) landed a
day after the above was written and answers the reverse-map question directly.
It does **not** retire the binding store, for a reason worth stating plainly
because it is easy to assume the route made the store redundant: the store is
still the only thing that is ever actually sent to the gateway as `service` on
`/v1/preflight/deploy` and `/v1/metrics/dora`, and `resolve`'s own match is an
exact string comparison a live page's coordinate can legitimately fail (see
"The exact-comparison limitation" below). `resolve` makes the binding
**accurate to seed and cheap to check**; it does not make it optional. See the
next two subsections for how it is used and where it stops being trusted.

**What a verdict's branch is based on.** `failing_ci_runs` is the one ref-scoped
check, and the gateway answers `count: 0` for a green branch and for a branch that
does not exist alike. So `handleDeployPreflight` returns `refBasis` beside the
verdict: `page`, `default_branch` or `none`. The third is the literal `HEAD`, which
matches no branch, so the view drops the count, refuses to say "clear" and repaints
an `ok` as `warn`. `default_branch` keeps its count and names the branch it checked.

The page's branch comes from the resolve answer the panel already has: since
gateway v10.13.0 (Nimbus#1836) `GET /v1/items/resolve` returns `item.branch`
under the `resolve` scope, precisely so a client need not hold `data` to learn
one string. `parseItem` (`gateway-client/resolve.ts`) and `isResolvedItem`
(`messages.ts`) keep it only when it is a non-empty string within
`MAX_BRANCH_LEN` — otherwise it is omitted, never a reason to reject the item.
The panel's `DeployCtx` carries it as `targetRef` (part of the section's key, so
a resolve that lands after the first mount re-asks with the page branch), and
`deploy-preflight` sends it; an over-long one falls back to the binding's
default branch rather than reaching `fetchPreflight` as `malformed`. No new
request and no new scope. A gateway older than v10.13.0, or an item the index
holds no branch for, sends no `targetRef`, and the verdict falls back to the
binding's `defaultBranch` (`default_branch`) or `HEAD` (`none`).

Before this, the branch came from a tokenless `GET /v1/items/{id}` that left the
public table in gateway v10.0.0 (Nimbus#1702) for the `data` scope; the client
never sent `data`, so from v10.0.0 on almost every page landed on `none`. That
read and its `GATEWAY_PATHS` entry are gone. Holding `data` was rejected then and
still is: it opens every item's full body, `/v1/people` and `/v1/audit`.

Validation needs no new route either: the client cannot list services, and it
does not have to. Since gateway v11.23.2 an unknown service id is refused with a 400
whose body has a message and no code, so `deploy-client.ts` tells it from any other 400 by
how the message starts (`unknown service "`) and reports `unknown_service`; an older gateway
answers `warn` with `gap: "unknown_service"` on all three checks. So
binding **validates by asking**: `handleServiceBind` (`deploy-handlers.ts`)
fires one preflight call with the typed id and saves nothing when that call fails, when the
gateway refuses the id, or when every
check reports `unknown_service` (`isUnknownService`, `src/shared/deploy.ts`)
— a service that exists with no repos bound is a different, more fixable
problem (upstream separated the two gaps deliberately), and the client saves
that binding and shows the gap rather than refusing it. `resolve` never
shortcuts this: it proposes an id for the bind form to seed, `handleServiceBind`
still decides whether that id — or whatever the user typed over it — is ever
saved. "A binding is never saved unverified" held before `resolve` existed and
still holds with it in the loop.

## `services/resolve` seeds the bind form from the worker, never the panel

Two routes answered `/v1/preflight/deploy` and `/v1/metrics/dora` before this
one, and both sit on the gateway's public read-only table — no bearer, no
scope. `services/resolve` is the deploy family's **first bearer-authed read**,
under the same `resolve` scope `resolveFile` (C7) and `resolveIds` (C9) already
use, and that changes where it can be asked from: the bearer token lives in the
service worker and never enters a page, so a panel-side fetch would need the
token in a content script, which the architecture forbids outright (see [The
bearer token is the only secret](../architecture.md#2-the-bearer-token-is-the-only-secret)). The resolution is therefore asked
**inside `handleDeployPreflight`, in its existing `unbound` arm**
(`resolutionFor`, `deploy-handlers.ts`), not as a new panel round trip.

That arm was already the right seam before this route existed:
`DeployPreflightResponse`'s `unbound` case already carried a seed
(`guessServiceId`) and the panel's bind form already took one, so widening what
the seed is backed by needed no new message and no new state on the panel side
— only a richer payload on an arm that was already there. `guessServiceId` is
also **required**, not optional, on that arm: `guessServiceId(scope)` returns
`string`, never `undefined`, so an optional marker only ever forced a `?? ""`
at the one call site that read it.

Reaching the gateway as a bearer read cost `DeployDeps` its `getOrigin` method.
`getOrigin: () => Promise<string | null>` was enough for two public routes that
need only an address; a bearer read needs the token too, and a 403 on it needs
the device **label** as well, because the pasteable
`nimbus clip scopes <label> --set …` command cannot be built without it and the
403 body itself cannot carry client-side state. So `getOrigin` was **replaced**
by `getConnection: () => Promise<Connection | null>` — the same shape
`EgressDeps` already exposes (`egress-handlers.ts`) — rather than adding a
second dependency beside it: `getOrigin`'s own doc comment said the address was
learned from the pairing, so every caller that had an origin already had a
connection to get it from. The 403 path is the egress reads' own, not a copy of
it: `fetchServiceResolution` reads through `http-json.ts`'s `scopedGet` — the
same status ladder, timer and `parseScopeGap` the four egress reads use — and
the handler attaches the label with the same `withLabel` the egress handlers
call, so it builds the same pasteable command the egress surfaces already show.

The outcome the worker hands back, `ServiceResolutionOutcome`
(`messages.ts`), is a five-member discriminated union, never prose — the
worker decides, `deploy-view.ts` owns every English sentence, the layering the
rest of the repo keeps. One member of it is easy to get backwards:
**`ambiguous` still carries a non-null `serviceId`, seeded from the gateway's
own `candidates[0]`, and `serviceId === null` (folded into `unclaimed` here)
happens exactly when `candidates` is empty.** Nothing in an example response
body shows this — `resolveServicesByRepoUrn` upstream returns
`{ serviceId: claimants[0] ?? null, candidateServiceIds: claimants }`, so there
is no gateway answer where several services claim a repo and `service` is
still null. Code that assumed `ambiguous ⇒ serviceId === null` would carry a
dead branch and seed an empty input on the one outcome with the most to offer;
`resolutionFor` seeds from `service`, in both the single and the ambiguous
case, and never indexes into `candidates` itself.

Those properties are asserted at **two** boundaries, not one, and the two must
not drift. `parseServiceResolution` (`shared/service-resolution.ts`) validates the wire
body: every id bounded by `MAX_SERVICE_ID_LEN` and non-empty, `ambiguous`
exactly when there are two or more candidates, and the nominated `service`
among them. `isServiceResolutionOutcome` (`shared/messages/deploy.ts`) validates the
same data again as it crosses `chrome.runtime`, and for a while it asked only
`typeof === "string"` — so a message the wire parser would have rejected still
reached the panel, which faithfully rendered the impossible thing it described:
an "ambiguous" picker with a single chip, or a seed no chip can re-select after
a refused bind. The message guards now go through the parser's own exported
`sendableId` rather than respelling the bound, and `isBindingCheckStatus` holds
the same line for the Options table — minus membership, since that status
carries no `serviceId` to be a member of.

A refusal is the one case where the gateway's id does **not** win.
`renderBindForm` takes a `seed` beside the resolution and prefers the
resolution's vouched-for id — but only on the FIRST render. Its `noteOverride`
is only ever a bind refusal, and on that repaint `seed` is the id the user
actually submitted; preferring the resolution's would silently swap their
choice, so picking `cart` out of an ambiguous set and having the bind refused
would leave the form reading `checkout` — and the next click binding a service
they never selected, while looking exactly like a retry of the one they did.

404, `unauthorized`, `rate_limited`, `unreachable` and a guard-rejected body all
fold into one `silent` outcome at this boundary, because the bind form renders
all five identically: the same guess it always showed, and no note. The
distinctions are not lost — they live on the client's own result type and the
Options check ("Checking a stored binding for staleness" below) reads them
apart — they are simply not worth carrying into a form that would say nothing
with any of them. Two of those five are worth naming directly because a reader
could otherwise wonder why they are not surfaced:

- **No version floor.** A gateway that predates `services/resolve` 404s, and
  that renders exactly as `silent` — the bind form looks precisely as it did
  before this feature existed, on gateway or client. `GATEWAY_PATHS` records no
  minimum version for this route, deliberately, the same pattern C7's file
  lanes and C9's links both followed: the route's answer, or its absence, is
  the entire capability signal.
- **The 404's cause is deliberately not reported**, even though it is folded
  into the same bucket as every other silent case for a second reason beyond
  "the form says nothing anyway": upstream's `services_disabled` 404 tests that
  the clips surface is *mounted*, not that this particular route exists, so a
  gateway too old to carry `services/resolve` and a paired gateway with no
  matching client surface answer identically. A client cannot tell those two
  apart, and both readings lead to the same fallback, so nothing is lost by not
  trying.

## The exact-comparison limitation: `service: null` does not mean unconfigured

This is the one property of `services/resolve` most likely to come back as a
confused bug report — "the panel says my repo isn't configured, but it is" —
so it is recorded here even though nothing about it is fixed. Upstream's match,
`resolveServicesByRepoUrn`, tests `u.provider === query.provider &&
u.providerId === query.providerId` against the URNs in the owner's
`nimbus.toml`. Nothing is normalised: not case, not coordinate form. Three real
ways a correctly-configured repo still comes back `null`:

- **Case.** GitHub treats `Acme/Web` and `acme/web` as the same repository;
  this comparison does not.
- **Bitbucket Server.** The recogniser's scope is `projectKey/slug`, which is
  not necessarily the coordinate form the owner spelled in `nimbus.toml`.
- **Jenkins.** The scope is a job path, and whether an owner's
  `jenkins:<job path>` URN is spelled the same way is not something this
  client can verify from a page.

So `service: null` proves only that no configured service spells this repo the
way this client just did — never that the repo is unconfigured, that DORA is
not set up, or that the user should go add one. The `unclaimed` note is worded
to say exactly the narrower true thing, and never the broader false one: a
confident wrong sentence here is worse than the guess it replaced, because the
user would go edit a config that was already correct. For the same reason, the
pre-`resolve` guess **survives as the seed** on `unclaimed` (and on `forbidden`
and `silent`) rather than being replaced by an empty input — `null` is not
evidence against the guess, only an absence of confirmation.

## Checking a stored binding for staleness: two messages, not one

A stored binding goes stale silently whenever the owner edits `nimbus.toml`
after the fact — `handleServiceBind`'s own comment already named this failure
("a stored wrong id produces a permanently confusing section") before
`services/resolve` existed to do anything about it. Options can now ask.

`service-bindings-check` is a **second** message beside
`service-bindings-list`, not a parameter on it, because the two answer
different cost questions. `list` is a local storage read: free, offline-capable,
and it is what paints the bindings table every time Options opens for any
reason — pairing, surfaces, shortcuts, the brief log. `check` costs one
`services/resolve` request per stored binding and needs a paired,
`resolve`-scoped gateway; folding that cost into the read that paints the page
would make the table's normal path slower, and failable, for a check the user
did not ask for. So `check` is behind its own button, disabled while unpaired
or in flight, and nothing calls it on page load.

`handleServiceBindingsCheck` resolves every binding through
**`Promise.allSettled`**, never `Promise.all`, so one unreachable or
rate-limited binding never discards every good answer; a rejected promise
becomes its own `unchecked` row instead of failing the whole check. Fan-out is
unbounded on purpose, for now: the destination is loopback, this route carries
no rate limiter of its own today, and bindings are created by hand, one page
at a time, so a handful is the realistic count. The fact that argues the other
way is recorded rather than ignored — upstream reads and re-parses
`nimbus.toml` on every call, deliberately uncached so it can never answer from
a config the owner has since fixed — so N bindings is N concurrent parses, and
a small concurrency pool is the fix if that ever shows up as a slow or failing
check.

Each row lands in one of five states (`agrees`, `disagrees`, `unclaimed`,
`ambiguous`, `unchecked`), and `disagrees` — the staleness case, where the
gateway now names a *different* id — offers a one-click correction that submits
through the ordinary bind path, so `handleServiceBind`'s own preflight probe
still decides whether the gateway's newer answer is actually saved; `resolve`'s
proposal is never trusted blindly even here. `unchecked` deliberately keeps the
finer-grained reason (`CheckUncheckedReason`, `messages/service-bindings.ts`) rather than
collapsing to the bind form's single `silent` bucket: Options is the one
surface where the difference between "your token lacks `resolve`", "this
gateway has no such route" and "the gateway is rate-limiting you" is worth the
words, because the user came here specifically to manage bindings.

The check renders straight from its own response rows rather than re-reading
the list — one round trip answers both "what do I have" and "does the gateway
still agree" — which makes that snapshot **stale the moment anything mutates a
binding**, and only the check button is disabled while it runs. So a
module-level generation counter in `options/options/bindings-section.ts`, bumped by every mutation and
compared before the paint, lets a superseded check discard its render instead
of resurrecting an unbound row complete with a working correction button.
Disabling the per-row Unbind controls for the duration would not do: the
correction path mutates too.

That reason type is also the one place this feature quietly extends a rule
`src/shared/egress.ts` already states: nothing under `src/shared/` may import
from `src/background/`, because that layer is bundled into every page and
content script, so a dependency the other way round would ship background code
into a content script. `ServiceResolveError` — the finer-grained failure the
worker's own client produces — lives in `src/background/deploy-client.ts` for
exactly that reason. `CheckUncheckedReason` in `messages/service-bindings.ts` does not import
it; it is a second, hand-declared runtime list
(`CHECK_UNCHECKED_REASONS`) whose members are kept in step with
`ServiceResolveError`'s by hand and by comment, not by the type system. This is
not an oversight to eventually fix by finding a shared location — the layering
rule is exactly why a shared import is not on offer, and mirroring the
vocabulary by hand at the boundary is the deliberate, if slightly repetitive,
alternative.

## The binding scope is not a forge repo — and `Recognition.ref` could never have been it

A binding is keyed by a **repo-level scope**, and the client had no such
coordinate before C10, nor could one be derived from `Recognition` by
string-splitting an existing field:

- `ref` is documented as *"Human header text"* — on a `pr` it is per-PR
  (`"acme/web #482"`), identifying the wrong thing at the wrong granularity to
  serve as a stable per-repo key.
- `forgeFile` carries `{ repo, refAndPath }` but only on `kind === "file"`.

**It is not always a forge repo, and `Match.scope`'s type does not pretend
otherwise.** GitHub, GitLab and Bitbucket yield `owner/repo`. Jenkins yields a
**job path** — a job hierarchy, not a repository, and one that need not
resemble the `repos = ["github:owner/repo"]` URNs in the gateway's config at
all. That is fine: the scope's only job is to be a stable key the user binds
*once*. It is never sent to the gateway and never parsed by it — only the
`serviceId` crosses the wire. So the registry itself supplies `scope` on
`Match`, carried through to `Recognition`, the same way it already supplies
`forgeFile` — each product spells its own, once, rather than every caller
deriving the same coordinate its own way and drifting.

## The single-writer rule the binding store has and `origin-store.ts` does not need

`origin-store.ts` gets away with a bare read-modify-write because `setOrigins`
has exactly one caller (`options/options/surfaces-section.ts`). The binding store has **two** would-be
writers — the panel's inline bind and the Options management table — and a
bare cycle between them is a lost update.

`createWriteChain()` (`keyed-store.ts`) does **not** fix this on its own: it is
an in-memory lock scoped to one JS context. A chain held in the service worker
would serialise the worker against itself while the Options page, a different
context entirely, overwrote the same key regardless — a race that looks fixed
in the worker's own code and is not. The fix is upstream of the lock: **the
service worker is the only writer.** Options mutates bindings by messaging the
worker (`service-bind` / `service-unbind`, routed in `service-worker/report-routes.ts`)
rather than writing `chrome.storage` directly, and the worker serialises its
own writes with `createWriteChain()` inside `service-binding-store.ts`. Reads
stay direct from either context — `chrome.storage` is shared, and a stale read
costs nothing here. A future edit that "simplifies" Options to write storage
directly, mirroring `origin-store.ts`'s shape, silently reintroduces the lost
update; `service-binding-store.ts`'s own header comment says so at the point
of the temptation.

## Deploy readiness is a section, not a lane

It renders like a lane, through the same lane views' `findingLink` /
`safeHttpUrl` path, and is not one. Two alternatives were rejected:

- **An eighth member of `AGENT_LANES`.** Maximum reuse, but it needs an
  exemption from the C6 roster gate (see [Lanes on an issue, an incident and a file](./lanes-by-page.md)), a fabricated `runId` for a
  store built entirely around poll cycles, and it collides by name with an
  agent upstream refuses to expose. Carving an exception into the invariant C6
  exists to enforce, to admit the one reader that is not an agent, is how that
  invariant stops meaning anything.
- **A new "direct lane" kind in `LaneState`.** Honest, and one interaction
  model. But it perturbs `AGENT_LANES`, `LANE_RULES`, `AGENT_ERRORS`,
  `agent-run-store.ts` and `agents-capability.ts` at once, each carrying its
  own exhaustiveness invariant, to serve a single synchronous non-agent read.

**Chosen:** its own panel section — `src/panel/deploy/deploy-section.ts` (the
in-page controller, mounted from `panel-in-page/page-sections.ts` via one `mountDeploySection`
call per repaint, idempotent for an unchanged `(origin, product, scope, itemId)` so
the ~20 repaints a panel session can go through neither re-ask the gateway nor
wipe a half-typed bind input) and a pure `deploy-view.ts` — rendering through
the lanes' existing views without joining `AGENT_LANES`. Nothing in the agent-lane machinery moves, no
exemption is needed, and the roster gate is never consulted because this was
never an agent. The cost, paid deliberately: expand/collapse and loading
affordances are implemented once more in `deploy-section.ts` rather than
inherited, rather than weakening a live invariant to avoid it. It surfaces on
`pr` and `build` only (`DEPLOY_SURFACES`), because only those carry a
repo-level `scope` a binding can be keyed by — a dashboard's `home` resolves
to `ref: ""` by construction and has nothing to key a binding by, `file` has
the coordinates but a pre-deploy verdict on a single source file is judged
noise rather than a missing feature.

## The gap rule: a zero count with a gap is not "all clear"

`PreflightVerdict` has two values, `"ok" | "warn"` — there is no third. The
gateway counts findings: `warn` means that a check found something, or (since
C11.1) that the deploy risk reached the owner's threshold, covered in the next
section. Whether a check could run at all travels in its `gap` instead, and an
`ok` can sit on top of three of them: a service with only a Jenkins pipeline
and no PagerDuty mapping gets exactly that. So **`count: 0` with any gap on a
check means "could not evaluate" — never "all clear", and never "0 problems
found".** `verdictLine` (`src/panel/deploy/deploy-view.ts`) asks this first,
whatever the verdict: when every check is gapped and none found anything, the
line reads *"Could not evaluate `<service>` — see below,"* never a checkmark. A
gap on some checks leaves the gateway's `ok` standing, with the reason below it.

**A gap beside findings hides nothing.** `unknown_mergeable_state` and
`ci_not_evaluable` say that a check could run only in part: one pull request
conflicts, others have no known state. `renderCheck` then shows the count, the
gap sentence and the findings; only a gap with a zero count replaces the count.

Every `PreflightGap` member renders through `GAP_NOTE`, a `Record` rather than a
switch with a `satisfies never` backstop: a `Record` is provably exhaustive by
deleting an arm and watching the build go red, and it leaves no permanently
unreachable line for the coverage gate to count against the change — a
`switch` with a backstop compiles just as safely but pays that cost.

**A gap this version does not know degrades one check, never the envelope.**
The gap union is open upstream — it has already been split once (F24) — so
`parseGap` maps any *string* outside `PREFLIGHT_GAPS` to `UNRECOGNISED_GAP`
(`src/shared/deploy.ts`), a client-only member that is never on the wire and is
kept distinct from `null`. Rejecting the whole envelope instead, which is what
a strict parse does, would take the entire verdict dark the day the gateway
adds another reason — including the two checks that answered perfectly well.
A gap of the wrong *type* is a different thing: that is a shape violation, not
a newer vocabulary, and still rejects the check. `GAP_NOTE` carries a sentence
for the unrecognised member like any other, because a gapped check that says
nothing renders as a bare label under a zero — the "all clear" this whole rule
exists to prevent.

## The risk block is advisory, and parsed to fail soft (C11.1)

The same `GET /v1/preflight/deploy` answer can carry an optional `risk` block
(upstream `packages/gateway/src/preflight/deploy-risk.ts`): a level, a
one-line `why`, four factors with their evidence, the owner's
`[preflight.risk] fail_at`, and `verdict_escalated`. It rides the response the
worker already fetches and is parsed inside `parseDeployPreflight` — no second
fetch and no new message kind.

**Two shapes, two guards.** The worker hands the panel its *parsed* result
(camelCase, tagged factor ids), not the wire body. `isDeployPreflightResponse`
does re-run `parseDeployPreflight`, but over a parsed `risk` the wire parser
finds no `verdict_escalated`, returns no member, and so would accept *any*
value there. The parsed block therefore has its own guard, `isDeployRisk`
(`src/shared/deploy-risk.ts`), and a message whose `risk` fails it is rejected. The
same re-parse is harmless for the checks, whose parsed and wire shapes
coincide; it is not for any member the parser renames.

**A bad advisory never costs the verdict.** `parseDeployRisk` returning `null`
makes the member *absent*, never the envelope `null`. The split is the gap
rule's: a value of the wrong *type* is a broken shape and rejects (the whole
block, or that one factor, which is counted in `unreadableFactors` so the view
can say "N factors could not be read"); an unfamiliar *string* is a newer
vocabulary and degrades visibly — a level becomes the client-only
`"unrecognised"`, a factor id is kept as `{ known: false, value }` and shown
as "Other factor". A factor whose wire `known` is false is forced to
`"unknown"` whatever level it claims. Text is capped at `RISK_TEXT_MAX` and
only the first `RISK_FACTORS_MAX` raw entries are read.

**`unknown` never reads as clear.** It renders as "not enough data", in the
muted tone; `low` renders in the plain body colour, deliberately not the
verdict's `--ok` accent, so a low risk is never a second green light. The
gateway's `why` and evidence are rendered verbatim through `textContent` —
not rewritten, not parsed, never linked.

**The verdict is the gateway's.** The client never derives a verdict from the
risk. When `verdict_escalated` is true the gateway has already turned a clean
`ok` into `warn`, and `verdictLine` says so. Its arms run in a fixed order —
every-check-gapped, then `ok`, then counted problems, then escalation, then
some-check-gapped ("could not fully evaluate"), then a "sent no reason this
version can read" line — because "no blockers found" is a
claim about checks and is only true when they ran clean. The old fall-through,
"0 things to look at before deploying", can no longer be produced.

The escalation sentence says why in the gateway's own terms: "No blockers found
for `<service>`, but deploy risk is `<level>` right now — your gateway is set to
warn at `<failAt>`." When CI was not checked (`basis: "none"`) it adds "but CI
was not checked," — an answer about `HEAD` is never repeated as clear — and an
escalation with no `fail_at` (a contradictory payload) ends "warn on risk"
rather than on a blank. The risk lives only in the deploy section: it is not on
the DORA page, in the popup or a palette row of its own (the palette's "Deploy
readiness" row opens the section that now contains it).
