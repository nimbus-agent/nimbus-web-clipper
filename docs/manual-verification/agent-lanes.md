# Checklists: the agent lanes

How to read these steps: [Development](../development.md#how-to-read-the-checklists).

## Manual verification — Agent lanes (C2.1)

Prereq: paired, gateway running, a token scoped with `resolve`, `fetch` and
`agents` (grant it if needed: `nimbus clip scopes <label> --set
clip,briefs,resolve,fetch,agents`) for steps 1–3 below; step 4 deliberately
pairs with `agents` withheld to exercise the scope-gap guidance. To exercise
steps 1–2 reproducibly, run `bun run mock-gateway` and pair against
`http://127.0.0.1:8765` — its mock agent routes always return a fixed run id
and report the run `done` immediately with a fixed brief, so a lane never sits
in "Working…" long enough to make a manual pass flaky.

1. **Expand a lane on a resolved PR:** open a GitHub PR the gateway resolves
   (a github.com PR: any one with the mock gateway, else an indexed one)
   and press `Alt+Shift+O`. → Below Related, three collapsed lanes read *"What
   breaks if it lands"*, *"Who should review it"* and *"Why does this change
   exist"*. Expand *What breaks if it lands* or *Who should review it*. → It
   shows "Working…" briefly, then, against the mock, the brief as plain text (no bold, no links,
   no headings — even if the brief contains something that looks like
   markup). Collapse and re-expand it → the same brief reappears with no
   second "Working…" flash and no second network call (confirm in the
   gateway's own log, or DevTools' Network panel, that only one
   `POST /v1/agents/<lane>` fired). The mock's fixture is `why`-shaped, so only
   *Why does this change exist* renders structured there — see the next step.
2. **The `why` lane's structured findings (C8.1):** against the mock gateway,
   expand *Why does this change exist* on the same PR. → "Working…" briefly,
   then a **timeline**, not a plain-text paragraph: a subject heading linking
   to the pull request (`AGENT_RUN_DONE.findings.changeSubject`,
   `gateway-fixtures.ts`), grouped under *Authorship*, *Pull requests* and
   *Tickets* headings (`LANE_TITLES`, `why-view.ts`) in that fixed order
   regardless of which the gateway emitted first, each row a clickable
   `https://` link except the authorship row, whose `url` is `null` and
   renders as plain text instead. Below the timeline, a shaded gap note (*no
   chat connector is indexed…*) with its remediation command on its own
   line, then *"Assembled
   by Nimbus…"* or *"Written by local-fixture, a local model."* depending on
   the fixture's `synthesis` arm. In dark mode (OS or browser set to dark)
   every link is legible — accent-coloured, not the browser's blue-underline
   default — and the gap note visibly stands apart from the answer above it,
   not just another paragraph in the same colour.
3. **Close and reopen the panel mid-run:** against a gateway slow enough to
   stay `running` for a few seconds (a real gateway with an LLM configured;
   the mock gateway is too fast for this step), expand a lane, then close the
   panel (`Alt+Shift+O` or Esc) before it settles, and wait past however long
   the run takes. Reopen the panel and expand the same lane again. → The
   finished brief appears immediately, because the run kept polling in the
   worker after the panel closed and the result was cached in
   `chrome.storage.local`. **Expect a brief "Working…" flash first** — a
   reopened panel has no lane state, so this expand does send `agent-run`, and
   the panel paints "Working…" optimistically before the answer comes back;
   that is not a second run. What must NOT happen is a second
   `POST /v1/agents/<lane>` (confirm in the gateway's log or DevTools' Network
   panel): the cached `done` short-circuits inside the worker.
4. **Scope guidance, `resolve`+`fetch` only:** scope a token with `resolve` and
   `fetch` but not `agents` (`nimbus clip scopes <label> --set
   clip,briefs,resolve,fetch`), open a recognised, resolved page, and expand a
   lane. → "This pairing can't run agents yet." plus a pasteable
   `nimbus clip scopes <label> --set clip,briefs,resolve,fetch,agents` command
   built from the gateway's own 403 response (your real device label and full
   scope set, `agents` named as the missing one) — not a hand-edited
   placeholder, and not the `resolve`/`fetch` guidance from
   [the panel's checklists](./panel.md) (a different scope, a different fix).
5. Repeat 1 in Firefox.

### The eviction check — why this one stays manual

No unit test can cover a run surviving a *real* service-worker eviction: the
harness fakes the eviction net's alarm by calling its handler directly, so
whether Chrome actually preserves a registered `chrome.alarms` alarm across a
genuine eviction, and honours its one-minute period, is unverifiable in this
suite by construction — the test would be asserting behavior of Chrome's own
alarm scheduler, not of this code. See `AGENT_POLL_ALARM`'s doc comment
(`service-worker/agent-polls.ts`) for why the alarm exists only as that net, not as the
poll cadence itself.

Run this in **both** browsers separately — a pass in one is not evidence for
the other. Only Chrome uses `background.service_worker` (an event page that is
evicted after ~30s idle); Firefox runs `background.scripts` and evicts on
different rules entirely. That asymmetry is exactly what the C1 grant/revoke
manual check ([Page recognition](./panel.md#manual-verification--page-recognition-phase-c1)) found the hard way — the same reasoning applies here.

1. **Chrome:** pair, open a recognised resolved page, expand a lane so a run
   starts. Immediately open `chrome://serviceworker-internals`, find this
   extension's worker, and click **Stop** (or just wait out Chrome's ~30s idle
   timeout without touching the extension). Leave the panel closed until well
   past however long the run takes to finish. Reopen the panel and expand the
   same lane. → The brief is there — the alarm fired on a fresh worker start,
   resumed the poll, and the result made it into the store despite the
   worker having been fully torn down mid-run.
2. **Firefox:** same steps, but evict via `about:debugging` → **This
   Firefox** → this extension → **Terminate Service Worker** (or your Firefox
   build's equivalent for `background.scripts`).

## Manual verification — Service lanes (C2.3)

**Steps 1–4, 7 and 8 run on every PR** (`test/e2e/service-lanes.e2e.ts`), so this
pass is no longer outstanding for them — the summary form folded into
[Setup that works](./options.md) (item 8) is now redundant with the
suite for those same six steps; it stays as a quick human sanity check, not as
the thing that proves the slice works. Steps 5 and 6 still need a human pass —
see their own notes below.

Prereq: paired, gateway running, a token scoped with `agents` (`resolve` and
`fetch` are not required — a service lane needs neither, see
"Item lanes vs. service lanes" in [The agent lanes](../architecture/agent-lanes.md)). `bun run mock-gateway`
(pair against `http://127.0.0.1:8765`) makes steps 1–5 reproducible, the same as
the checklists above — its mock agent routes always return a fixed run id and
report the run `done` immediately with a fixed brief (see the C2.1 section
above). **Step 6 requires a real gateway with no git-aware
`[[filesystem.roots]]` configured**: the gap brief it checks for comes from the
real `ownership` agent noticing the absence of a configured root, which the
mock's fixed brief cannot produce.

1. <!-- e2e:service-lanes-1 --> On `https://github.com/` with page access
   granted, open the panel. The header reads **GitHub dashboard** and names
   the scope; the three service lanes are present; there is no Related lane
   and no fetch button.
2. <!-- e2e:service-lanes-2 --> Expand *What happened while I was away*. It
   reaches `running`, then `done` with a brief — or a named failure. Never an
   empty lane.
3. <!-- e2e:service-lanes-3 --> Close and reopen the panel, then re-expand the
   same lane. The stored brief replays; no second run starts.
4. <!-- e2e:service-lanes-4 --> Open the panel on a pull request. Related,
   *What breaks if it lands*, *Who should review it* and *Why does this
   change exist* are present; none of the three service lanes are.
5. **(not yet automated — the ambient cue's silence on a dashboard is decided
   by a 600ms in-worker debounce with no outbound request behind it for a HOME
   page, so nothing this harness's mock can hold open or count makes the
   debounce's conclusion observable; the pure decision is already exhaustively
   covered by `ambient.test.ts`'s unit suite, and this project's own
   no-arbitrary-sleep rule rules out proving the silence by timing it instead
   — it would need a deliberate completion hook exposed from the ambient
   machinery itself, not the mock).** On the dashboard, confirm **no ambient
   cue** appears, with the per-host toggle on.
6. **(human — needs a real gateway with no `[[filesystem.roots]]`
   configured).** With no `[[filesystem.roots]]` configured, *Who owns what*
   renders the gateway's gap brief including its `nimbus index add` line — not
   a blank lane.
7. <!-- e2e:service-lanes-7 --> **The `decisions` lane's structured findings
   (C8.2):** on the dashboard, expand *What got decided*. It renders the
   decisions themselves — each with its rationale and alternatives where
   recorded, an `ADR` badge where one exists, and its evidence rows linked
   wherever a URL exists — plus a count of how many sources in the window were
   indexed with a truncated body, never the flattened paragraph.
8. <!-- e2e:service-lanes-8 --> **The `catchup` lane's structured findings
   (C8.3):** on the dashboard, expand *What happened while I was away*. It
   renders one group per service, each item's title, age and relevance
   reasons, and — when the gateway's answer says anything filtered the window
   to you — an involvement line naming all four of `ownedServices`,
   `activeRepos`, `incidentServices` and `collaboratorPersonIds`, never the
   flattened paragraph, and no result links anywhere in the lane.

## Manual verification — Item lanes and the version floor (C6)

> **This pass needs a gateway at v7.7.0 or later for steps 2–5 to pass.** The
> item lanes are gated on the gateway reporting its own version from
> `GET /v1/agents` — upstream Nimbus#1421 added the item **arm** in v7.5.0, and
> Nimbus#1428 added the version **field** in v7.7.0. A gateway below 7.7.0
> (7.5.0 and 7.6.0 included) reports no version, so `meetsFloor` fails closed
> and the three lanes stay withheld — that is correct, not a bug: a gateway
> that cannot say what it is has not told us it can answer. Below the floor,
> only two steps mean anything: **step 1**, which is exactly that state and
> includes its "the PR page is unaffected" check, and **step 6**, which passes
> only vacuously — nothing offers an item lane below the floor, so Confluence
> and CircleCI not offering one proves nothing about them. At or above the
> floor, run the full pass below.

Not a unit test, and it is the pass that catches what none of the above can:
whether the gateway's rendered brief actually names the item it answered
about, and whether the panel's capability discovery behaves across two real
gateway builds. **Against the mock, an issue page does get a narrowed list:**
its `GET /v1/agents` route does not exist, so `offeredLanes` reads
`unavailable`, and the three item lanes are withheld on the issue — exactly
the filtered set steps 1–2 below are checking. The mock cannot show the
other half: a version at or above the floor, so the lanes offered and run. To
verify both halves, pair against two gateway builds: one below 7.7.0 (with or
without the item arm — `meetsFloor` fails closed on either) and one at 7.7.0
or later.

Prereq: paired, a Jira issue Nimbus has indexed (a Linear issue or a PagerDuty
incident works identically for steps 1–3), and — for step 6 — a Confluence
page and a CircleCI pipeline, also indexed.

1. **Below the floor:** run a gateway build at v7.6.0 or earlier — it has the
   item arm (Nimbus#1421, in v7.5.0) but predates the version field
   (Nimbus#1428, in v7.7.0), so `GET /v1/agents` reports no version and
   `meetsFloor` fails closed. Open the Jira issue. → header, freshness,
   Related — and none of the three new lanes (*How did we get
   here*, *Who should I talk to*, *Who owns this*). The PR page is unaffected
   by any of this: `impact`, `expert` and `why` are all still offered there
   and still work.
2. **At the floor:** restart with a gateway that reports a `version` at or
   past `7.7.0` from `GET /v1/agents` (Nimbus#1428). Open the same Jira
   issue. → *How did we get here*, *Who should I talk to* and *Who owns
   this* are all offered. Run each. (`meetsFloor` in
   `src/background/agents-capability.ts` also accepts `0.0.0` as a development
   build — but only if the gateway reports it, and a local build reports no
   version at all, so that allowance cannot rescue this step either.)
3. **Read what comes back.** The client renders `run.brief` as a string — it
   never parses the brief's subject fields, so whether the answer names its
   subject is entirely the gateway's business. Read each of the three briefs
   from step 2 and confirm the text names the issue it answered about. If one
   does not, that is an upstream defect (the Nimbus design spec's F6 rule, one
   surface over — that spec has since been pruned from the gateway repo and
   lives in its git history) and it gets its own upstream issue — do not paper
   over it client-side.
4. **An ambiguous page, and expect it to disappoint** (needs a Jira issue
   whose URL resolves to more than one indexed row — optional if you cannot
   produce one). Pick a candidate from the chooser and run the three lanes. →
   a **gap**, not an answer: upstream `itemEntityFor`
   (`packages/gateway/src/agents/expert/authorship-lanes.ts`) calls `resolveItemByUrl` and
   returns `null` on anything that is not `found`, and an ambiguous resolve is
   not found — so each lane reports a gap that the URL is not
   an item it can answer about, under a header naming the item you just picked. This is a
   known limitation, not fixed here — see "Known limitation: the URL-parametrised lanes
   still ask about the page" in
   [Lanes that take an input](../architecture/lanes-with-input.md). Record what you
   actually see; do not change client code to hide it.
5. **The miss:** open a Jira issue that is NOT indexed. → one honest "this
   page is not in your index" per lane, from the existing `not_resolved`
   copy — never an empty answer.
6. **The negative check — Confluence and CircleCI:** open the Confluence page,
   then separately the CircleCI pipeline. → neither offers any item lane:
   Confluence by design (upstream F8 — no graph entity for a `type: "page"`
   item; see "One surface kind carries no lane" in
   [The agent lanes](../architecture/agent-lanes.md#item-lanes-vs-service-lanes-phase-c23)),
   CircleCI because it is not an item surface `LANE_RULES` names at all.
7. **The file surface — the suite covers the client half; this step is the
   other half.** `GET /v1/items/resolve-file` landed upstream in Nimbus#1447
   and ships in the release after 7.9.0. The client rendering is now pinned by
   `test/e2e/file-lanes.e2e.ts` against the mock, so what is left here is the
   one thing a mock cannot prove: that a **real** gateway resolves a real
   checkout. Against a gateway carrying #1447, with `resolve` in your token's
   scopes, open a blob URL for a file in a repository you have cloned locally
   and indexed (a file, not a directory or the repo root). → all three lanes
   (*What breaks if this changes*, *Who knows this file*, *Who owns this*),
   answered about that file. No version floor is involved: the route's
   presence is the capability signal, and the forge file arm it needs shipped
   in v7.6.0 (Nimbus#1424).
   **Use `github.com` itself, not a self-hosted host** — upstream
   `parseRemoteUrl` accepts only `github.com`, `gitlab.com` and
   `bitbucket.org`, and requires an `owner/name` path of exactly two segments,
   so a GitHub Enterprise blob URL or a GitLab subgroup project answers
   `remote_not_tracked` no matter what you have cloned. That is a real bound,
   not a misconfiguration; see "The bound worth knowing before filing a bug" in
   [The file surface](../architecture/lanes-by-page.md#the-file-surface-phase-c7).

## Manual verification — The file surface (C7)

**Steps 1–4 run on every PR** (`test/e2e/file-lanes.e2e.ts`), so this pass is
not outstanding. Step 5 is the one a mock cannot make: the suite drives the
mock gateway, which answers whatever fixture it is given, so it proves the
client half — the coordinate the recogniser builds, the request the worker
sends, and what the panel renders from each answer — and nothing about whether
a real gateway can resolve a real checkout.

That gap is structural, not an omission. Reaching a forge surface on loopback
means registering the mock's origin as a **self-hosted** GitHub, and upstream
`parseRemoteUrl` accepts only `github.com`, `gitlab.com` and `bitbucket.org`,
so the origin the suite uses is one no real gateway could resolve even in
principle. Step 5 therefore uses `github.com` itself.

1. <!-- e2e:file-lanes-1 --> On a blob URL (`/{owner}/{repo}/blob/{ref}/{path}`)
   with page access granted, open the panel. The header reads **GitHub file ·
   `owner/repo` `filename`** and carries no banner.
2. <!-- e2e:file-lanes-2 --> The three lanes are present under their **file**
   titles — *What breaks if this changes*, *Who knows this file*, *Who owns
   this* — not the item titles. Related is present too (it is withheld only on
   a dashboard); there is no capture offer. Expanding one lane runs it through
   to a brief.
3. <!-- e2e:file-lanes-3 --> Each miss reason renders its own sentence and no
   lanes: `remote_not_tracked` says Nimbus has no local checkout of the repo,
   `file_not_indexed` says the checkout exists but the file is not in its
   index. The two are never collapsed into one.
4. <!-- e2e:file-lanes-4 --> Against a gateway that does not serve
   `GET /v1/items/resolve-file`, the page renders exactly as it did before C7 —
   recognised, named, no lanes, no banner, no error state. An older gateway is
   not a fault.
5. **(human — needs a real gateway.)** See item 7 of "Manual verification —
   Item lanes and the version floor (C6)" above: the positive case against a
   gateway carrying Nimbus#1447 and a repository you have actually cloned and
   indexed.

## Manual verification — Item links (C9)

**Step 1 runs on every PR** (`test/e2e/item-links.e2e.ts`), so this pass is
not outstanding for the client half. What it cannot prove is a real gateway's
`resolve-ids` answer — the mock returns exactly the fixture a scenario hands
it, never a real index lookup.

Prereq: paired, gateway running, a token scoped with `resolve` (the same scope
`resolve` and `resolve-file` already use — no new pairing). `bun run
mock-gateway` makes step 1 reproducible.

1. <!-- e2e:item-links-1 --> On a dashboard, expand *What happened while I was
   away* (or, on a pull request, *Who should review it*). Once the run lands,
   an item whose id `GET /v1/items/resolve-ids` resolves becomes a clickable
   link a moment later — the resolve call is a second, unawaited write after
   the brief itself, so the title starts as plain text and turns into a link
   on the panel's next repaint, not immediately. An item whose id the gateway
   does not resolve stays plain text permanently, not just before that
   repaint.
2. **(human — needs a real gateway.)** Pair against a gateway older than the
   route (any build predating it) and confirm both lanes render exactly as
   they did before this phase — titles as plain text, no error, no banner.
   `GET /v1/items/resolve-ids`'s absence is the capability signal (a 404
   `resolve_disabled`), the same pattern C7's `resolve-file` uses: withhold,
   say nothing. This path is pinned at the unit level
   (`item-urls.test.ts`, `test/unit/gateway-client/`) but not by this e2e suite,
   which only drives a mock that always serves the route.

## Manual verification — On-call brief (C11.2)

Needs a gateway whose `GET /v1/agents` roster publishes `oncall` — there is no
version floor; the roster naming it is the signal — with PagerDuty synced for
step 4. On a gateway that does not publish it, or whose roster cannot be read,
an incident page renders exactly as before: no on-call lane.

1. <!-- e2e:oncall-lane-1 --> [Against a loopback origin configured as
   PagerDuty, not a real `*.pagerduty.com` host.] Open a PagerDuty incident page
   (`/incidents/<ID>`) the index holds, and open the panel. A **Who’s on call
   and what changed** lane is offered.
2. <!-- e2e:oncall-lane-2 --> [Against the mock's fixture — a hand-mirrored
   `OncallBrief`.] Expand it. The answer is structured, not a paragraph: **On
   call now** names who is holding the service; **Last deploy before the alert
   — timing, not a cause** shows the deploy (as a link, timed against the
   alert), its pull request and its CI run; and **Earlier incidents on this
   service · N** heads at most three rows with the gateway's total, ending
   "(+M more)" when it listed fewer than it found.
3. <!-- e2e:oncall-lane-3 --> On a Jira issue — same gateway, same roster —
   the on-call lane is absent, while the issue's own item lanes are offered.
4. **(human — needs a live gateway with PagerDuty synced.)** On a real incident,
   expand the lane and confirm the answer renders structured as in step 2, not
   as the prose fallback. That is the proof the real agent's payload still
   matches the client's guard: the e2e only proves the guard accepts the mock's
   mirror of the upstream type.
5. **(human — Firefox.)** Repeat steps 1–3 in Firefox. The e2e launcher drives
   Chromium only.

## Manual verification — Lanes that take an input (C2.5 · glossary · 4.2)

Prereq: paired, with the `agents` scope. The glossary steps need at least one
term in your Nimbus glossary; the ambiguity step needs a URL that resolves to
more than one indexed item (the panel shows a chooser when it does).

1. <!-- e2e:input-lanes-1 --> **(e2e covers the handler; the context-menu
   gesture itself is human, and so is the worker's click routing to
   `deliverIntent` — including its mount-on-miss fallback, which the suite
   simulates in two visible steps rather than exercising directly.)** On any page, select a word → right-click →
   **Define in Nimbus**. The panel opens, a lane titled with that term is
   **already expanded**, and it answers.
2. <!-- e2e:input-lanes-2 --> **(e2e covers the handler; the context-menu
   gesture itself is human, and so is the worker's click routing to
   `deliverIntent` — including its mount-on-miss fallback, which the suite
   simulates in two visible steps rather than exercising directly.)** With the panel still open, select a *different*
   word → **Define in Nimbus**. The panel must **stay open** (this is the
   toggle hazard: the worker reaches the open panel through its hook, never by
   re-injecting `panel.js`), and the lane retitles and re-answers for the new
   term.
3. <!-- e2e:input-lanes-3 --> **(e2e covers the handler; the context-menu
   gesture itself is human, and so is the worker's click routing to
   `deliverIntent` — including its mount-on-miss fallback, which the suite
   simulates in two visible steps rather than exercising directly.)** Select a whole paragraph → **Define in
   Nimbus**. The lane says *"That's a passage, not a term"*. Confirm in
   DevTools' network/SW logs that **no** `/v1/agents/glossary` call went out.
4. <!-- e2e:input-lanes-4 --> **(e2e covers the handler; the context-menu
   gesture itself is human, and so is the worker's click routing to
   `deliverIntent` — including its mount-on-miss fallback, which the suite
   simulates in two visible steps rather than exercising directly.)** Repeat step 1 on a page Nimbus does **not**
   recognise — an internal wiki, a vendor console. The lane must still work;
   the page lanes must still be absent. This is the slice's central claim.
5. <!-- e2e:input-lanes-5 --> **(e2e covers the handler; the context-menu
   gesture itself is human, and so is the worker's click routing to
   `deliverIntent` — including its mount-on-miss fallback, which the suite
   simulates in two visible steps rather than exercising directly. And
   specifically here, so is the browser's own capture of `selectionText` from
   inside the field, which the e2e suite cannot drive either: it hands the
   lane a term already read out of a `<textarea>`'s own selection range, not
   one captured via a right-click.)**
   Select text inside a `<textarea>` or `<input>` and define it — it must work
   (this is why the entry reads the browser's captured `selectionText` rather
   than the page's own selection).
6. <!-- e2e:input-lanes-6 --> **(e2e covers the handler; the context-menu
   gesture itself is human, and so is the worker's click routing to
   `deliverIntent` — including its mount-on-miss fallback, which the suite
   simulates in two visible steps rather than exercising directly.)** Select text → **What's related to this?**. The
   Related lane re-runs against the selection, and the glossary lane appears
   **collapsed and unrun** — no agent run is spent on a question nobody asked.
7. <!-- e2e:input-lanes-7 --> Open the panel with no selection anywhere: **no
   glossary lane at all**.
8. <!-- e2e:input-lanes-8 --> On an ambiguous pull request, pick a candidate. The
   pull-request lanes now appear under the chosen header and answer —
   never *"Nimbus couldn't pin this page to one indexed item."*
9. <!-- e2e:input-lanes-9 --> Navigate away within an SPA and re-read: the
   glossary lane is gone, because the selection belonged to the page the panel
   has stopped describing.
10. **(human — Firefox; the harness loads the Chrome build).** Repeat 1, 2, 6
    and 8 in Firefox.
11. **(human — needs a real gateway; the mock's *default* fixture is
    why-shaped, though the e2e suite opts into a glossary one)** **The
    `glossary` lane's structured findings (C8.2):** against a real gateway,
    repeat step 1 for a term with more than one
    `topSources` row — one item with a URL, one without (an indexed item that
    itself carries no URL, such as a local note, supplies the second). → the
    lane shows the term, its definition, a meta line (mentions, service
    spread, ranking score, last seen), any synonyms and near-misses, and its
    sources: the linked one is a clickable `<a>`, the URL-less one is plain
    text. Repeat step 4's unrecognised-page case with the same term — the
    structured render is identical there too. **This is the property worth
    checking: the glossary lane renders on any page, including one Nimbus
    rejects outright, and no other lane in the product has it.** On a term
    with no glossary entry, the lane offers whatever near matches the index
    does hold as *"Did you mean"*; with neither an entry nor a suggestion, it
    says nothing is defined for that term yet.
