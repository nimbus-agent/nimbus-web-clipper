# Research briefs

Part of [Architecture](../architecture.md).

One question across several tabs you have open, answered by the gateway reading
them together. It is the first capability here whose input is a *set* of pages
rather than the page you are on, and that shapes almost every decision below.

**Its own page, not a panel lane.** The panel deliberately pins the one page it
was opened on, so its header and its lanes can never describe different items. A
brief spans many tabs, so a lane would fight that invariant rather than extend
it. The popup was ruled out on a harder mechanic: it is destroyed on blur, and a
run outlives it. So `brief.html` is a normal extension page, reached from a popup
button and an Options link — both click-driven, deliberately not a `commands`
entry (see [The shortcut readout](./panel-entry-points.md#the-shortcut-readout-exists-because-the-browser-will-not-tell-you-otherwise)
on why a hotkey-only capability can vanish silently).

**"Ask about this page" (Phase 1.1) is a third way in, from the palette.** (The
panel answers the same question in place — see "Asking about one page from the
panel (1.1)" below.) The
row sends `AskPageRequest` — no payload; the worker takes the tab from
`sender.tabId` — and the worker opens `brief.html?tab=<id>`. It needs no page
access: the palette opens only from its keyboard command, which grants
`activeTab` for that tab, and `listCandidateTabs` names (and `captureTab` can
read) any tab whose URL the extension can see, so the page is already a
pickable source on the brief page. The grant lasts until the tab navigates or
closes; a discarded background tab and a single-page app that changes its own
URL end it too, and both surface as an ordinary failed capture. `brief.ts`
reads `?tab=` once (`parseAskTab`: a canonical positive integer or nothing),
and inside the first `loadTabs()`, before its paint, selects the **row that
covers** that tab — whole-page, since the user asked about the page — rather
than `tab:<id>`: the composer shows one row per URL and a page with passages
renders as a passages row, so a hard-coded id would be swept by `paint()`. It
opens and focuses the question box, and never re-applies on a later reload. A
tab that can no longer be read gets a status notice, not an error.

**The staged protocol.** Five routes, in order: `POST /v1/briefs` (create) →
`POST /v1/briefs/{id}/sources` once per tab (feed) → `POST /v1/briefs/{id}/run` →
`GET /v1/briefs/{id}` (poll) → `POST /v1/briefs/{id}/save`. `src/background/brief-client.ts`
owns the wire; `src/background/brief-handlers.ts` owns the order.

**Every picked tab is declared at create, even the ones that then fail to
capture.** `BriefRun.declared` is fixed at create and never grows, and the
gateway reports the shortfall in the report's `gaps` ("2 of 3 sources"). Capturing
first and declaring only the survivors would produce a report with no gap entry —
hiding the shortfall by routing around the contract's own honesty mechanism. The
client adds *which* tabs and *why*, which the gateway cannot know.

**The extraction cap is 200 KB, and that number is load-bearing.**
`MAX_RUN_BYTES / MAX_SOURCE_BYTES` is exactly 16, so a client that truncated at
the gateway's 256 KB per-source ceiling would fit only sixteen sources into a run
whose declared limit is twenty — the seventeenth feed refused, every time.
Upstream sized the run budget against a 200 KB client cap and says so. Asserted
by a test against the real constants, not left as a comment.

**Two different `413`s.** `payload_too_large` arrives for both an over-cap source
and a full run, distinguished only by `detail`: `source_too_large` re-cuts and
retries that one source, `run_capacity` stops feeding and runs what was already
accepted. Collapsing them would turn a run that is complete enough to answer into
what looks like a client bug.

**Truncate and declare** — the opposite of the clip path. `POST /v1/clips` has no
way to say a body was cut, so a truncated clip would be a silent lie (the defect
Nimbus#1005 actually was). `BriefSource.truncated` is a contract field, so here
the honest move is to cut and say so, and the page names the shortened sources.

**The worker is the only poller.** Live cadence is a `setTimeout` backoff in the
service worker (to a 5s ceiling, slower than the lanes' 2s because synthesis runs
for tens of seconds); `BRIEF_POLL_ALARM` is the eviction net only, and is
disarmed **only when no run is left running** — two briefs can overlap, since the
gateway allows three concurrent runs, and clearing on the first would orphan the
second. The page never polls and never calls the gateway; it sends a message and
renders what comes back. Polls honour `pairingGeneration` for the same reason
agent polls do: a poll that outlives its pairing must write nothing.

**No text captured FOR a run is ever persisted.** `BriefSource.body` built from
an open tab is ephemeral by contract ("never written to disk"), and this client
must not hold what the gateway refuses to hold. `chrome.storage.local` gets the
run record (id, question, declared url/title, phase) and the disclosure log —
asserted by tests that grep the whole store. For the same reason briefs are
**never queued**: the offline queue persists payloads, and there is nothing
here it may persist. A passage (below) is the one deliberate exception: it is
captured *before* any run exists, by the user's own gesture, and must survive
a closed tab — so it is the one piece of source text this client holds **ahead
of any send**. The queue's own persisted `body` is text the user already
committed to sending; a passage is text held before that moment ever arrives.

## Passages: a source collected ahead of any run

A right-click **Add to brief** on a selection stores the text immediately,
under its own `passages` key in `chrome.storage.local` — separate from the run
record above, because a passage exists before any run and is not cleared with
the run records (unpairing keeps it). A run drops only the passages it actually
sent, and only once `/run` is accepted — the moment the text left — so a run
that fails before then keeps everything (`forgetFed`, `brief-handlers.ts`).
One pure module, [`src/shared/passage.ts`](../../src/shared/passage.ts),
owns every rule (grouping by fragment-stripped URL, stitching with
`PASSAGE_SEPARATOR`, every cap); [`passage-store.ts`](../../src/background/passage-store.ts)
only persists what that module returns, so it cannot drift from the rules.
It differs from the offline queue's storage in one deliberate place: a failed
write **refuses** rather than evicts — the queue drops its oldest entry under
pressure, but a passage exists in exactly one place and was put there by hand,
so a refusal the user can act on beats a silent loss. The collect gesture
itself reuses `captureTab` — the same call the clip path makes — rather than
the menu click's browser-truncated `selectionText`, so a passage can never be
a silently short excerpt.

## Why there is a local disclosure log

When the log was built, the gateway's egress ledger did **not** cover a brief's
model call. `THIS_BINARY_COVERAGE.model` was `none` (`egress/egress-coverage.ts`)
— the `model` source type was declared but its appender had not landed — and
`agent-brief-egress.ts` covers `agents.*` briefs, which is a different route from
`/v1/briefs`. So `nimbus prove` showed nothing for a brief's synthesis, and
without a local record the only disclosure (`Report.synthesis`) died with the
run's 30-minute TTL.

[The activity ledger](./activity-ledger.md)'s caution — read the gateway's record rather than keep a private one that
could quietly disagree — binds wherever a gateway record exists. For this class
none did, and a local record cannot disagree with one that was never written.

**Upstream has since closed half of that gap.** `THIS_BINARY_COVERAGE.model` is
now `per-call`: a decorator on every provider in the gateway's route table
(`egress/model-egress.ts`) appends one `model` row before each non-local
generate call, and that includes a `/v1/briefs` synthesis — so on a current
gateway `nimbus prove` does show a remote synthesis. That row names the vendor,
the model and the task, and nothing else: no question, no source list, nothing
tying it to this run. A local synthesis appends nothing, correctly, because
nothing left the machine. So the log still earns its place — it is the only
record of which question and how many sources a run sent, and the only record
of any kind against a gateway older than that change.

The log is written when `/run` is **accepted** — the moment of egress — not when
the report arrives, so a run that fails during synthesis still gets an entry: the
source text left either way. Eviction favours keeping **unsaved** runs, which is
the opposite of the intuitive rule: `brief-save.ts` persists `synthesis` as its
own metadata field on the saved item, so dropping a saved run's entry loses a
pointer, while dropping an unsaved one loses the only record anywhere. It renders
in Options stage 4 and is **not** cleared on unpair — a past egress does not
un-happen when the pairing changes.

## Also searching what Nimbus has indexed (C5.4)

`useIndex` is one boolean that travels a short, fully-typed path:
`brief-view/composer.ts`'s checkbox → `index-pref.ts` (`isIndexSearchEnabled` /
`setIndexSearchEnabled`, read on load, written on toggle) → the `useIndex`
field on the `brief-start` message (`messages.ts`) → `buildCreateBody`'s third
parameter (`shared/brief.ts`), which puts it on the `POST /v1/briefs` body. No
step in between reinterprets it; the pref store is the only place it can turn
itself off, and it does that by never turning on in the first place —
`index-pref.ts` defaults **off** and falls back **off** on a read failure,
the opposite direction from `preview-pref.ts`, because the fail-safe direction
for a control that *widens* what a run consults is "don't."

**The disclosure names a bound, not a list.** With the flag on, the gateway
searches the index during the run, over a corpus this client cannot read in
advance — so `buildBriefPreview` cannot name the items the way it names every
tab and passage. Naming a guess the finished report would then contradict
would be worse than the alternative: `INDEX_NOTICE` (`shared/preview.ts`)
states that the gateway will also search what it has indexed, that it may draw on
up to 8 items that cannot be listed before the run, and that the question text
itself is what gets searched — including that the search may send that text
to whichever embedding provider the gateway is configured to use. The report
that comes back is where enumeration belongs: every item actually used is
cited, and an indexed citation is visibly marked as such (`renderCitations`)
rather than reading like a tab the user picked.

**The egress record completes when the report does.** `brief-log.ts`'s entry is
written when `/run` is accepted, before any report exists, so it carries
`usedIndex` and nothing about what came back. When the run settles,
`settleRun` patches it with the synthesis model and `countIndexHits(report)` —
the number of **distinct** indexed items cited, so a clip quoted in three
findings counts once and the recorded number can never exceed the bound the
pre-send notice named. Options renders the count beside the marker, and only
when it was recorded: a run whose report never arrived keeps the marker without
a count rather than implying zero.

**The user-facing noun tracks the shipped gateway, not a branch.** It shipped
narrow — *your saved clips* — while the gateway still scoped the brief search
to `itemType: "web_clip"`, because `publish.yml` uploads to two public store
listings off a `v*` tag with no manual gate, so a claim that is only true of an
unmerged branch would have reached users before the behaviour did. That filter
is gone (Nimbus#1253), so the nouns widened together: the composer checkbox and
its hint, the Options toggle and its hint, `INDEX_NOTICE`, and the egress-log
line. A citation's "from your index" never moved and never needed to — a clip
*is* in your index, so it was true on both sides of the change.

The rule outlives this instance: when a client string describes gateway
behaviour, it states what the shipped gateway does. `test/unit/preview/fetch-and-brief.test.ts`
pins whichever side of that is currently true, so widening early — or failing
to widen after the gateway does — fails loudly rather than drifting.

The index widens what a brief may draw on; it does not replace what the user
chose — `POST /v1/briefs` 400s on an empty `sources` array regardless of
`useIndex`, so a brief cannot be built from the index alone, and the composer
still requires at least one picked tab or passage.

## Asking about one page from the panel (1.1)

The panel's *Ask about this page* section runs the same engine
(`handleBriefStart`) with a one-tab pick, through `brief-panel-start`. The worker
takes the tab from `sender.tabId`, never the payload, and refuses unless that
tab is still on the panel's pinned URL (`url-changed`); the pick carries that URL
too, so `resolvePick` drops the tab if it moves while the run starts.
`brief-panel-latest` reads back the newest running-or-done panel run for the
page, and is bound to the sender tab's current URL the same way — a content
script reads back only its own page's answer. Its capture is **interactive**,
unlike a brief's (the palette's row included, which opens the brief page): the
user asked from the tab they are viewing, so a video's transcript may be opened
for the answer and closed again (see [Video transcripts](./video-transcripts.md)).

**Panel runs are never broadcast.** `panelBriefDeps` stamps every write
`surface: "panel"`, and its `onState` only starts the poll loop. The tick reads
the stored run first: a panel run is polled under `panelBriefDeps` and its end is
not broadcast; a run that is gone is dropped with no poll and no broadcast; and
an `idle` answer is never broadcast at all. A `brief-state` broadcast lands on an
open brief page and replaces what it shows, so a panel run reaching it would
overwrite the user's brief with an answer about another page. The panel polls
the stored run itself (`brief-state { id }`, once a second, a local read).

**A request is not a broadcast.** A content script's `runtime.sendMessage`
reaches every extension page, not only the worker, so the panel's poll request
`{ kind: "brief-state", id }` arrives at an open brief page too. The page acts
only on a message carrying a `state` object; before 1.1 it acted on the kind
alone, and the panel's request blanked it.

`truncated` is stored with the `running` phase, so a poll the worker resumes
after the starting call has returned still reports "shortened to fit".
`skipped` is not: it is per-attempt and only the start's reply carries it.

The question and the index choice live in the section's closure and change only
on trusted events; index search starts off every time and is never stored. Both
surfaces share `renderBriefReport` (the panel passes `save: false`) and
`briefFailureText`, so failure copy is the same words in both places.

Four decisions are not visible from the code. **The box is about the panel's
page, never context-free** (ROADMAP's non-goal): it leads with two questions that
page's kind earns (`pageQuestions`), and it always sends, and the preview always
names, that one page. It is a collapsed `<details>` shown on every header arm
(pairedness and the `briefs` scope cannot be known before asking) and never
auto-runs; on mount it only asks `brief-panel-latest` once. **Gestures are real
or nothing happens**: the question and the index checkbox live in the section's
closure, not the DOM, and an untrusted `change` is reverted, so a page script
setting `.checked` or calling `.click()` cannot turn index search on and send the
page's text to the index. Index search is off every time and unstored because a
stored egress choice flipped from inside a page's panel is the wrong default (the
panel cannot read extension storage, and it deliberately does not follow the
brief page's stored choice). **A run is reattached only while it is under way or
`done`** (`feeding` shows as running, like `running`): a `failed` one shows the
composer instead, so a stale failure never greets a fresh visit. The section also stops `keydown`/`keyup`/`keypress` at its
shadow root, as the palette does, so typing a question fires none of the host
page's single-key shortcuts.

Rejected: embedding `brief.html` in an iframe (it must be web-accessible, which
lets any site probe for the extension — the reason `open-dora` exists), and a
single-page "ask" route (none exists upstream; `nimbus ask` over HTTP is an
upstream ask, and faking one client-side would redesign the contract). The stated
bound is an ungranted site whose `activeTab` has lapsed (Firefox revokes it on
navigation): it cannot be asked about, and the failure copy says how to fix that.

## What the client cannot promise

It cannot say synthesis stays on your machine. `createBriefLlm` resolves
`[briefs].prefer_local` and falls back to remote when no local provider is
available; `GET /v1/health` reports only liveness; `/v1/admin/status` needs the
admin token this client does not hold. So the pre-run confirmation names every
source and states the uncertainty, the report's `synthesis.remote` is what
actually happened, and the model is named on its own line — because on a remote
run the banner is the gateway's `disclosure` string verbatim, and that string is
not guaranteed to name the model.

A gateway-side proposal to close this was written up **in the Nimbus repo**, not
this one — `2026-08-17-brief-synthesis-destination-design`, on a
`dev/asafgolombek/briefs-prerun-disclosure` branch that no longer exists: a
synthesis policy echoed at create, a request-side `requireLocal` that may only
tighten it, and the `model` egress class raised behind a router chokepoint. Only
the third has landed, and as a decorator on every non-local provider in the
gateway's route table rather than a chokepoint (see "Why there is a local
disclosure log" above). That records a remote synthesis after the fact; nothing
signals the destination before a run, so this section's limit still stands.
