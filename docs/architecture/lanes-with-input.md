# Lanes that take an input (C2.5 · glossary · 4.2)

Part of [Architecture](../architecture.md).

Three optional fields on `agent-run`/`agent-state` carry everything a lane needs
beyond the page (`itemId`, `term`, `resourceRef`), all narrowed in `messages.ts`
because they arrive from a content script. The run and the poll must send identically: they key one cache
entry, so a poll that dropped a field would look up a different subject and
report `collapsed` forever. `src/panel/lane-input.ts` is the single source both
read from, which is what makes that impossible rather than merely unlikely.

**`itemId` — the candidate the user picked.** On an ambiguous page the panel
offers a chooser; before this the answer was thrown away one control later,
because `handleAgentRun` re-resolved for itself, got `ambiguous` again, and
refused with `not_resolved` under a header naming the item just picked.
`resolveForAgent` now honours a supplied id **only after confirming it appears in
the candidate set that resolve produced** — an id the gateway never offered is
refused. The carried item is typed `ResolveCandidate`, not `ResolvedItem`, so
nothing downstream can read a `modifiedAt` that a picked candidate does not have.

**Known limitation: the URL-parametrised lanes still ask about the page.** The
picked id is honoured by the client and is `expert`'s title source on a PR only below the
version floor (at or above it, `expert` sends the page URL too), but
every lane whose request carries a URL sends the **page's** `resolveUrl`: `impact`
and `why` on a PR (`{ prUrl }` / `fileOrPrUrl`), and `why`, `expert` and
`ownership` on an `issue` or an `incident` (`{ itemUrl }`). The gateway
re-resolves that URL, finds it ambiguous again, and answers with a miss or a gap
under a header naming the item the user just picked. Sending
`ResolveCandidate.url` would help only where candidates have distinct URLs —
exactly not the ambiguous case — so the real fix is an upstream **`itemId` arm**
on those agents. It is listed in the roadmap's upstream asks.

**`term` — a selection.** `glossary` skips the recogniser gate and the resolve
call entirely: `POST /v1/agents/glossary` takes `{ term }` and no URL, and the
gate exists to decide which page URLs may reach the gateway. So the lane answers
on any page the panel opens on, including one the recogniser rejects — often
exactly where an unfamiliar term is. Like a service lane, it needs only the
`agents` scope. The term is normalised once, in `shared/term.ts` (whitespace
collapsed, control characters turned into spaces so two lines do not weld into
one word), and anything over 128 characters is **refused, never truncated** —
answering about the first 128 characters of a 3,000-character selection would
look exactly like the feature working. The panel renders that refusal itself,
without a round trip, because it is the side that still has the user in front of
it; the message guard refuses the same input independently.

`RunSubject` (`agent-run-store.ts`) grew an arm for terms, with a
**sub-budget of 6 inside the unchanged 16** — shared, since Phase 1.4, by resource
refs, which are as unbounded as terms: items and services are bounded by
what the user visits, a term is bounded only by what can be selected, so the
unbounded subject must not evict the bounded ones. A PR brief is expensive to
regenerate; a term lookup is cheap and usually asked once.

**Delivery.** Three selection-context menu entries — *Define in Nimbus*, *What's
related to this?* and *Is this resource still used?* — carry `info.selectionText`, which is authoritative in a way
the page is not: the browser captures it when the menu opens, so it survives a
page script that clears the selection, and it includes text selected inside an
`<input>` or `<textarea>`, which `window.getSelection()` reports as empty. The
worker cannot deliver by re-injecting `panel.js` — that entry self-toggles and
would close the panel it is trying to reach — so `deliverIntent`
(`browser/scripting.ts`) calls a hook on the mounted panel's host element and
injects only on a miss. The element id and hook name live in
`src/shared/panel-host.ts` so the two sides cannot drift; a mismatch there fails
silently, which is the worst way for this to fail. A panel also snapshots any
live selection when it mounts, so the lane appears — collapsed — without a menu
entry at all; that is the convenience path, and the menu is the contract.

## Resource lanes (Phase 1.4 · is this resource still used?)

`janitor` answers "is anyone still using this?" about a selected resource id:
`POST /v1/agents/janitor` with `{ resourceRef }` and nothing else. The gateway does
not look at the cloud: it sends the id to **every paired teammate's gateway**, each
of which checks its own index (by substring over titles and previews) and answers
only "seen, N days ago" or "not seen". So the answer is about mentions by paired
teammates — not the asker's own index, not the cloud — and the copy says so: never
"idle" as a verdict, never a cleanup control. `idleDays`, `cleanupAction` and
`allowGaps` are never sent; the gateway's strict defaults stand.

- **Asked only by an explicit gesture.** The right-click entry *Is this resource still
  used?* (on every selection; Chrome cannot hide an entry by content) or the palette
  row of the same title (last among the lane rows, hinted "Asks your paired
  teammates"). Both send a `selection` intent with `intent: "still-used"`; a bare
  `{kind:"lane", lane:"janitor"}` is refused by `isPanelIntent`, as for a term lane.
- **Validated where the user is** (`shared/resource-ref.ts`): trimmed, 4–512
  characters, `[A-Za-z0-9_:./-]` only — the gateway's probe rule, plus our upper
  bound (the ref keys a cached run). Refused, never truncated; the lane renders why.
- **The panel's resource is its own state** (`ResourceState`), never the term: a
  still-used selection REPLACES a fresh mount's term snapshot, so no Definition lane
  appears beside it.
- **It waits for the header.** Unlike `define`, the intent parks until the roster is
  known; if `janitor` is then not visible (not offered, unreadable, unpaired), the
  panel says so in one line (`PanelState.notice`) and sends nothing. Focus moves onto
  that line: a `role="status"` inserted already holding its text is not reliably
  announced.
- **A new ref supersedes the old one.** Runs and polls carry `resourceSeq`; an answer
  for a question that moved on is dropped, the old poll timer and in-flight mark are
  cleared, and a poll is never sent without a ref.
- **One run per ref**, `RunSubject {kind:"resource", ref}`, shared across pages and
  counted against the term sub-budget.
- **The answer** (`JanitorFindings`) drops each touch's peer id, the echoed ref and
  `cleanupAction`, and keeps `query.idleDays` so the copy names the window the gateway
  used. A touch outranks the brief's `idle` flag; a brief that asked nobody and
  carries no gap says "No teammate could be asked."
- **Its prose is never shown.** The gateway writes the janitor's brief for its CLI
  ("Consider cleanup." and the owner's cleanup command). The lane is the one
  exception to the prose fallback: without a typed answer it says where to read
  one (`nimbus janitor`), and its gaps still render.
- Upstream asks (ROADMAP): check the owner's own index too; count a peer that
  answered with an error object as not clear.

## Summoned lanes (Phase 1.3 · team catch-up)

`huddle` answers "what has my team been doing?": `POST /v1/agents/huddle` with
`{}`, and the gateway fans out to the owner's paired teammates
(`nimbus team pair`) and returns each one's recent pull requests, tickets and
incidents. Nothing from the page is sent, so the lane belongs on no surface: it
appears when the user picks *What has my team been doing?* in the command palette,
which sends the ordinary `{kind:"lane", lane:"huddle"}` intent. The message guard
(`isPanelIntent`) accepts a page or a summoned lane there; the term and resource
lanes still only cross as a selection. Browser-triggered fan-out was confirmed with the
gateway owner as intended for this agent.

- **It fails closed on an unknown roster.** `offered === null` means "filter
  nothing" to a page or term lane — that is what they rendered before the roster
  existed. A summoned lane never rendered before, so not knowing is no reason to
  offer it: `lanesFor` shows it only when the roster names it, and `offeredLanes`
  withholds it from the list an unreadable roster yields on an item surface.
- **The roster is read on an unrecognised page.** That is where a summoned lane
  is most likely to be asked for, and `offeredLanes` needs a `SurfaceKind` such a
  page does not have, so `handleResolve` returns `offeredOnAnyPage(roster)`
  there — one `GET /v1/agents`, only when paired (it carries the token), and
  still no resolve call. The ambient cue never triggers it: `decideAmbient` stops
  at an unrecognised page before resolving, so only the user opening the panel or
  palette costs the read.
- **One run, shared across pages.** The run is cached under
  `RunSubject {kind:"summoned"}` — no fields, the lane in the key is the whole
  subject — so the fan-out runs once per run TTL, not once per tab. The panel's
  summoned set is per view: `reread()` (a single-page-app navigation) and close
  both clear it, like the term; the answer outlives both in the cache.
- **The answer** follows the C8 pattern. `HuddleFindings` drops each
  contribution's `peerId` in the guard — an opaque federation id is not a name —
  so a contribution shows `who`, or "A paired teammate". Gap text is the
  gateway's own and rendered as sent: a gap about an unreachable teammate with no
  display name names them by peer id, with the error the gateway saw (an upstream
  ask). Items carry no URL and none is built from a title, so there are no links.
  Gaps render from the lane body like every lane's, identical ones once (the
  gateway repeats a gap per namespace it queried). An empty list with no gap
  renders "No activity from your team in the last <window>", the window being the
  gateway's own `query.sinceMs`; with a gap it renders nothing of its own, since
  "no activity" would be a claim about teammates nobody could ask.
- **Bounded.** The gateway sends up to 50 items per teammate per namespace —
  repeated once per namespace — with 280-character snippets. The guard drops the
  repeats, keeps each group's five newest (saying "and N more") and shortens
  snippets to 140 characters; a summoned run's findings budget is 64 KB, not 16,
  which is safe because at most two summoned runs exist (`huddle`, `excellence`),
  so the store's worst case grows by 96 KB (2 x 48 KB) over its 256 KB base. A team past that falls back
  to the prose brief, like any lane over budget.
- **Before it can answer.** Sent `{}`, the gateway asks the namespaces it has
  already learned, and it learns one only from a federation query run with a
  namespace at the terminal. Until then a paired owner sees "no known namespaces
  — pass --namespace <name>": the gateway's words, aimed at the terminal. An
  upstream ask: discover namespaces from grants over HTTP.
- **On a recognised page whose resolve failed** (no `resolve` scope, a timeout)
  the roster is not carried on the failure arm, so the team row is absent there —
  fail-closed, and the user still has it on any other page.
- **Exposure.** Like every lane, the answer renders in the panel's shadow root on
  the page the user summoned it from. Here that is teammates' ticket and incident
  titles, not the reader's own index.
- **A dashboard whose connector is down** still shows a summoned lane: the
  connector-health gate blanks the lanes whose answers come from that connector,
  and a teammate's activity does not.

### `excellence` (N8.5 · how are my services doing?)

`excellence` is the second summoned lane. The palette's *How are my services
doing?* posts `{}` to `POST /v1/agents/excellence` and renders the gateway's
whole-scope brief: Services, Recent change, DORA, Flags and Incidents. Unlike
`huddle` and `janitor` it sends nothing to anyone: it is a local read of the
owner's own gateway (no federation, no egress). The gateway first released it
in v11.25.0 (Nimbus#2274); there is no version floor, roster presence in
`GET /v1/agents` is the capability signal, and it fails closed on an unreadable
roster like every summoned lane. The palette lists summoned rows in
`AGENT_LANES` order: `excellence` sits right after `huddle`, `janitor` moved
last, and `huddle` stays the default row.

- **What it sends.** `{}` and nothing else: never `service`, `team` or
  `windowDays`. A per-service variant was considered and declined by the owner,
  so there is no scoping, and no page text, URL or selection reaches the agent.
- **Bounds.** The guard (`src/shared/excellence.ts`, the fourth hand-mirrored
  gateway type after `OncallBrief`, `PrereviewBrief` and `IncidentView`) caps services at 50,
  owners per service at 10, change rows at 50 (the `top` rows first, then the
  disclosure rows, then the rest, so a ranked service declared late still
  renders), `top` at 3, DORA services at 10, metrics at 8, incidents at 50
  (non-clean rows first), stale keys at 10, the four flag lists at 20 each and a
  row's gaps/sources/unsynced at 10. Identifier strings (service ids, metric
  names and units, gap codes, owner sources, provider names) are kept exactly
  and any over 256 characters rejects the answer; free text (a lane's `reason`,
  empty-binding lines, owner values, stale keys) is cut at 280 characters plus
  an ellipsis. Drops from services, change rows, incidents, stale keys and the
  four flag lists are counted in `omitted`, and their section ends with "N more
  not shown — run `nimbus excellence` for the full brief." Three cuts are not
  counted: `top` and DORA services/metrics, whose caps the gateway never reaches
  (it ranks at most three services, four metrics each), and a row's own
  gaps/sources/unsynced/owners list, which is marked `cut: true` and ends in "…"
  instead; a
  re-run over its own output is a no-op, so a stored answer re-read by
  `sanitiseState` is byte-identical.
- **Size.** Measured, not estimated: a typical large scope (30 services, two
  owners each, 30 change and incident rows) projects to about 12 KB, well inside
  the 64 KB summoned findings budget. A fully max-bounded answer (every list at
  its cap, every free text at 280) is about 680 KB, so an extreme catalog falls
  back to the prose brief, as any over-budget lane does.
- **Exposure.** The answer (service ids, owner names, stale flag keys) renders in
  the panel's shadow root on whatever page the user summoned it from. Nothing is
  sent to that page or off the machine.
- **Shared failure.** Each section is a gateway `Lane`, ok or a reason. When the
  same reason fails every section (nothing declared), the view
  prints it once rather than four times, and catalog-only services are still
  listed. An incident source that is unsynced, capped or of unknown status never
  reads as "0 open".

## Capture as the last resort (Phase C3.2)

Capture is the fallback for a page nothing else can help with, not a second way
to get a page nothing else *tried*. Which header states offer it follows
directly: `unrecognised`, a `not-indexed` miss that is `fetchable: false`, and
every terminal `fetch-blocked` arm (`unfetchable`, `not-configured`,
`needs-fetch-scope`) all offer capture, because in each of them the gateway has
nothing left to try. A `not-indexed` miss that **is** fetchable does not — C3.1's
fetch button is the better answer and it is right there, and a scrape would be a
lower-fidelity copy of data the connector already models properly. A *transient*
fetch failure (`rate_limited`) is deliberately not an offer either: a retry beats
a scrape, so the panel renders "Try again," not a capture button, while the
gateway is only busy rather than permanently unable.

**Capture refuses on a pinned-URL mismatch, because the DOM cannot be pinned.**
The panel pins the URL it opened on, but on an SPA the live page can navigate
while a capture is in flight — and capturing that live DOM under the pinned
URL would file the new page's content against the old page's address, a
corrupt index entry that is worse than either capturing the wrong page or
refusing outright. So the check is an equality test against the pinned URL,
run twice: once before injecting `capture.js` (closing the window before
injection starts), and once against `CaptureResult.url` — `location.href` read
*inside* the page at capture time — on the result that comes back (closing the
window opened by the injection round-trip itself, which an SPA can navigate
inside of). Either mismatch yields `url-changed`, never a captured item filed
under the wrong address.

**The scheme guard lives in the worker, not the panel, because the caller is a
content script.** The panel's offer only ever renders on an injectable page, so
a well-behaved panel could never send a `capture` message for `chrome://` or
similar. But the panel is untrusted input the same as every other cross-boundary
sender in this repo — a hostile or compromised page script can send whatever
`capture` message it likes — so `capture-tab.ts` re-checks `isRestrictedUrl`
itself before injecting, rather than trusting that the rendering rule holds.
The guard's correctness does not depend on the offer never being rendered
somewhere it shouldn't be.

**The captured-copy header keys off `service`/`type`, not recency.** A resolved
item with `service: "nimbus"` and `type: "web_clip"` renders as a captured
copy, whichever way the panel arrived at it — capturing it just now, or
opening the panel on it a month later. Flagging the state right after
capturing instead would be wrong: a page captured last week resolves like
anything else on a later visit and would then quietly present as connector
data, the same dishonesty the header exists to prevent, just delayed. Those two
values are `CLIP_SERVICE` and `CLIP_TYPE`, named once in `src/shared/types.ts`
rather than left as a literal buried in a predicate — each with the upstream
`file:line` (`packages/gateway/src/clips/clip-ingest.ts:7-8`) in its comment.
This is a real coupling to a constant this repo does not own, across two
separate repositories with nothing to import from: if the gateway ever renames
either value, the header silently degrades to the ordinary resolved arm rather
than breaking outright — the failure mode worth knowing, not solved locally by
vendoring a shared-constants package the "bundled, no runtime deps" rule
forbids. It is the same class of duplication the proposed Nimbus SDK (see [The
SDK seam](../architecture.md#the-sdk-seam-where-this-goes-next)) exists to absorb.

**The durability that header promises holds only on a recognised page.** A
resolve request is only ever sent for a page the pure recogniser accepts —
`handleResolve` (`src/background/handlers/resolve.ts`) short-circuits to
`not-indexed` on an unrecognised URL, before any resolve call (the one request it
may make there, paired, is the agent roster — which carries no URL), and that gate is
deliberate: it is the C1.4 page-access privacy boundary, and loosening it to
ask the gateway about arbitrary un-configured URLs was considered and
rejected. So a wiki page captured today can never come back as a resolved
`web_clip` item on a later visit — it stays `unrecognised` every time, gateway
untouched. The panel's answer there is not the durable header; it is a
terminal *"Saved a copy of …"* confirmation rendered once, right after a
successful save, which is what makes the unrecognised path honest without
needing the gateway to ever be asked about that URL again.
