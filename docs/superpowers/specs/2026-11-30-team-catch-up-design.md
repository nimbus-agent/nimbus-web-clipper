# Phase 1.3 — Team catch-up in the palette — design

**Date:** 2026-11-30 · **Status:** draft for review · **Roadmap:** `ROADMAP.md`
§ 1.3 · **Approach:** A (owner's pick, 2026-11-30) · **Gateway checked:** Nimbus
`be43971a3`

## Intent

"What has my team been doing?" is the morning question a manager or an on-call
engineer asks before opening anything. The gateway answers it with the `huddle`
agent — each paired teammate's recent pull requests, tickets and incidents — and
serves it over HTTP, but the browser cannot ask it: today it needs the terminal.

**Goal:** a palette row, **"What has my team been doing?"**, opens the in-page
panel with a `huddle` lane asked and rendered.

## Owner decisions this rests on

- **The browser may trigger federation fan-out** (owner, 2026-11-30). `huddle`
  asks every paired teammate's gateway; the browser's `agents` token may cause
  that. Recorded here because it is the first browser-triggered fan-out.
- **Approach A:** a panel lane summoned from the palette — not its own page, not
  shown in the palette overlay.

## What the gateway does (verified at `be43971a3`)

- `POST /v1/agents/huddle`, `agents` scope; `agents.huddle` is not in
  `EXTERNAL_EXCLUDED_AGENT_METHODS`, so `GET /v1/agents` lists it.
- Params (`requireHuddleParams`, `ipc/agents-rpc/params-common.ts`):
  `{ sinceMs?, namespace?, namespaces? }`. **With no namespaces the agent asks
  every known namespace** (`agents/huddle.ts`: `ctx.store.list()`), so the browser
  sends `{}` and never needs a list of teammates. `sinceMs` defaults to 24 h.
- Answer: `HuddleBrief` from `@nimbus-dev/sdk` —
  `{ kind: "huddle", query: { sinceMs }, contributions: HuddleContribution[], gaps, … }`
  with `HuddleContribution = { peerId, who: string | null, prs, tickets, incidents }`
  and each item a `FederatedItemLite = { title, snippet, service, modifiedAt }`
  (**no URL**). With no paired peers the gateway adds a federation-reach gap.
- Read-only: a brief, no write, no approval.

## Design

### 1. A third lane input: `summoned`

`LaneRule` (`src/shared/types.ts`) has two input arms today: `page` (derived from
the page, gated by surface) and `term` (a user selection; `glossary`). It gains
**`summoned`**: the lane has no page input and appears **only when the user asks
for it**. `LANE_RULES.huddle = { input: "summoned" }`, and `huddle` joins
`AGENT_LANES` (render order: after `glossary` and `oncall`, before the page lanes
— it leads only when summoned, which is when it is what the user asked for).

`LaneContext` (`src/panel/lane-input.ts`) gains
`readonly summoned: readonly AgentLane[]` — the summoned lanes asked for on this
surface. `lanesFor` gets one arm: `input === "summoned"` → `ctx.summoned.includes(lane)`.
The roster gate (`ctx.offered`) still outranks it: a gateway that does not serve
`huddle` never shows it.

- **The palette** builds its context (in `palette-in-page.ts`'s `resolvedFrom`,
  which calls `laneContextFrom`; `palette-view.ts` only consumes it) with
  `summoned` = every `summoned`-input lane, so the row appears on every page the
  palette opens on, whenever the roster offers `huddle`. Its intent is the
  existing `{ kind: "lane", lane: "huddle" }` — but the message guard must learn
  to accept it (§2a).
- **A summoned lane fails closed on an unknown roster.** `lanesFor` shows it only
  when `ctx.offered !== null && ctx.offered.includes(lane)` — unlike page lanes,
  whose `offered === null` means "do not filter". And `handleResolve` must
  populate `offeredLanes` on an **unrecognised** page too: today it returns early
  (`handlers.ts` ~L455-465, `!recognition.ok`) before reading the roster, so
  `offered` is `null` exactly where a summoned lane is most likely to be asked
  for. When paired (the read carries the bearer token, so it stays below the
  `getConnection()` null check), it reads the roster through the existing
  `readAgentRoster` dep and returns `offeredLanes: offeredOnAnyPage(roster)`, a new
  export of `agents-capability.ts` beside `offeredLanes` (which needs a
  `SurfaceKind` an unrecognised page does not have):
  - roster `unavailable` → every lane **except** the summoned ones (fail closed
    for them; the glossary lane keeps today's behaviour);
  - roster known → the `AGENT_LANES` it publishes.
  Only page lanes need surface floors, and an unrecognised page shows none, so no
  floor applies. The read is one `GET /v1/agents` (not cached), made only when the
  user opens the panel or palette on an unrecognised page: the ambient cue never
  resolves an unrecognised page (`decideAmbient` returns `unrecognised` first), so
  no navigation triggers it. An unpaired resolve makes no request, as today.
- `LaneContextInput` gains `readonly summoned?: readonly AgentLane[]` (default
  `[]`), threaded into `LaneContext.summoned`.
- **The panel** starts with `summoned = []`. `applyLaneIntent(lane)` — for a lane
  whose rule is `summoned` — adds it to the panel's summoned set **before** its
  existing "only a lane this panel would show" check, then proceeds exactly as for
  any lane (expand, ask if `collapsed`/`failed`, focus). A page lane keeps today's
  rule (a lane the page does not offer runs nothing).
- The summoned set is **cleared on `reread()`** (a single-page-app navigation),
  like `term`, and on close: a summoned lane belongs to the panel view the user
  summoned it in. The answer itself is not lost — see the shared cache key (§2).

### 2a. The message guard accepts a summoned lane

`isPanelIntent` (`src/shared/messages.ts` ~L824-846) accepts a `lane` intent
only for `isPageLane` (`LANE_RULES[lane].input === "page"`), so today the
palette's `{kind:"lane", lane:"huddle"}` would be **dropped by the worker**. It
accepts `input` ∈ {`page`, `summoned`} (a term lane still needs its
`selection` intent). `messages.test.ts`'s "accepts every page lane and no term
lane" (~L2178) is updated deliberately to that rule.

### 2. The worker: a summoned lane needs no resolve

`resolveForAgent` (`src/background/handlers.ts`) routes by `LANE_RULES[lane].input`;
`term` already goes to `resolveTermLane`. `summoned` goes to a new
`resolveSummonedLane(deps)`: no resolve call, no recogniser gate — like the term
lane it needs only the `agents` scope — returning a new `scope: "summoned"`. Its
request body is `{}`. Nothing from the page is sent.

**The run subject.** The agent-run store keys on `makeKey(subject, lane)`
(`src/background/agent-run-store.ts`), and `subjectFor` (`handlers.ts`
~L1084) maps every scope to an `item`/`service`/`term`/`file` subject — a
`summoned` scope would fall through to `resolved.item.id` and throw. `RunSubject`
gains `{ readonly kind: "summoned" }` (no fields: the lane is already in the key),
with its arms in `subjectValue` and `isRunSubject`, and `subjectFor` returns it
for `scope: "summoned"`. So **one team catch-up is shared across pages** for the
store's TTL — the answer is not about the page, and re-asking it on every tab
would fan out to every teammate again for the same result.

**Exhaustive sites** that must learn the new lane, scope or findings kind, each a
compile error otherwise: `LANE_TITLES` (`lane-input.ts`, `huddle: "What has my
team been doing?"`), `laneState`/`laneOpen` seeds (`panel-in-page.ts`),
`LANE_PARSERS` (`findings-guards.ts`), `renderFindings` (`panel-view.ts`,
`case "huddle"`), `itemIdsOf` (`item-urls.ts`, `case "huddle": return []`),
`AgentParams`/`agentParams` (`handlers.ts`, `{}` for `summoned`).
`agents-capability.test.ts`'s exact lane list (~L337) gains `huddle`.

### 3. The answer: projection, guard, renderer (the C8 pattern)

- `src/shared/findings.ts` gains a `HuddleFindings` projection and
  `src/shared/findings-guards.ts` its guard, built on the SDK **type**
  (`HuddleBrief`) — the SDK seam stays type-only, as enforced. The guard checks
  closed shapes field by field; `who` may be `null`; items need string `title`,
  `snippet`, `service` and a finite `modifiedAt`. A malformed answer falls back to
  the prose brief, like every lane.
- `src/panel/findings/huddle-view.ts` renders, per contribution: the teammate as
  **`who`, or "A paired teammate" when `who` is null** — **never `peerId`** (an
  opaque federation id is not a name) — then up to three groups, **Pull
  requests · Tickets · Incidents**, each item as title, service and age (via the
  shared freshness formatter), snippet as secondary text. **No links**: the items
  carry no URL, and none is built from a title.
- An empty `contributions` list renders one line (`renderEmptyLine`): "No
  activity from your team in the last <window>." — never an empty list. **Gaps are
  NOT rendered by the view**: `renderDoneLaneBody` (`panel-view.ts`) already
  appends `renderGaps` after every lane's findings, so rendering them here would
  show "no paired peers — run `nimbus team pair`" twice (the catchup view is the
  model). The window comes from `query.sinceMs` through a new pure
  `formatWindow(ms)` (`src/shared/freshness.ts`): whole hours below 48 h ("24
  hours", "1 hour"), whole days from 48 h ("3 days"); `formatAge` formats a past
  timestamp, not a duration.
- The gateway drops teammates with no items at all (`huddle.ts`), so an empty
  list means "nothing from anyone", not "nobody answered" — the gaps say the latter.

### 4. What does not change

No new message kind (`palette-intent` with a `lane` intent already exists), no
new route, no permission or manifest change. Page lanes, the glossary lane and the
roster gate behave exactly as today.

## Security and privacy

- The panel shows teammates' item titles and snippets inside a third-party page's
  DOM — the same exposure every lane already has (shadow root, `textContent`
  only). Nothing is linked.
- No page data is sent to the gateway for this lane: the body is `{}`.
- The fan-out is the owner's decision above; the browser adds no namespace and
  cannot target one teammate.

## Tests

- `lane-input.test.ts`: `lanesFor` shows `huddle` only when `summoned` includes it
  and `offered` allows it; never by surface; the roster hides it even when
  summoned.
- `palette-view.test.ts`: the row appears on a recognised and an unrecognised page
  when offered, with intent `{kind:"lane", lane:"huddle"}`; absent when the roster
  does not offer `huddle`; the exact-order assertions are updated deliberately.
- `panel-in-page.test.ts`: a `lane` intent for `huddle` on a page with no page
  lanes expands and asks it; a `lane` intent for a page lane the page does not
  offer still runs nothing (unchanged).
- `handlers.test.ts`: a `huddle` run sends `POST /v1/agents/huddle` with body `{}`,
  makes no resolve call, and needs only the `agents` scope.
- `lane-input.test.ts` (fail-closed): with `offered === null`, `huddle` is hidden
  even when summoned; a page lane with `offered === null` is still shown (unchanged).
- `handlers.test.ts` (resolve): a paired resolve of an **unrecognised** page
  returns `offeredLanes` from the roster; an unpaired one does not read it.
- `agent-run-store.test.ts` / `handlers.test.ts` (subject): a `huddle` run started
  from page A is found by an `agent-state` poll from page B (one shared subject),
  and `isRunSubject` accepts `{kind:"summoned"}` and still rejects unknown kinds.
- `messages.test.ts`: `isPaletteIntentRequest` accepts `{kind:"lane", lane:"huddle"}`
  and still rejects `{kind:"lane", lane:"glossary"}`.
- `freshness.test.ts`: `formatWindow` — 1 h → "1 hour", 24 h → "24 hours",
  47 h → "47 hours", 48 h → "2 days", 90 d → "90 days".
- `findings-guards.test.ts` + `huddle-view.test.ts`: a full brief; `who: null` →
  "A paired teammate" and the `peerId` never appears; an empty contribution list →
  the "No activity … 24 hours" line from `sinceMs`, and the view renders no gap
  itself (a `panel-view` test asserts a done huddle lane with a "no paired peers"
  gap shows it exactly once); a malformed item → prose fallback; no `<a>` anywhere.

*Review: Antigravity read this spec against the client code and the gateway
(2026-11-30). It verified every gateway claim (including that the HTTP path does
fan out for `huddle`), and its three critical findings — the message guard
dropping the intent, `subjectFor` throwing on a summoned scope, and the roster
gate absent on unrecognised pages — plus its exhaustive-site, double-gap and
test-impact findings are folded in above.*

## Left to the builder

The exact row title if the palette's lane titles have a house style (the lane
title is the row title); CSS for the three groups; where `huddle` sits in
`AGENT_LANES` if the order above breaks an existing exact-order test (update it
deliberately).
