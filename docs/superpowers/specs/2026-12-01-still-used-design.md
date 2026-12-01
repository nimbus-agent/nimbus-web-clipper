# Phase 1.4 — "Is this resource still used?"

**Status:** design, approved approach A (2026-12-01); Antigravity review folded in.
Roadmap: `ROADMAP.md` § 1.4.

## Intent

"Is anyone still using this?" is asked in a cloud console, a ticket or a cost
report, and answered today by `nimbus janitor <ref>` at the terminal or by a chat
thread. The browser should answer it in place: select the resource id, ask, read
the answer. In keeping with the extension's direction — **ask, save and see
suggestions, never act** — the answer is a hint; nothing is cleaned up from the
browser, and no cleanup action is ever sent.

### What the gateway actually answers

`POST /v1/agents/janitor` (`agents` scope; on the HTTP surface —
`EXTERNAL_EXCLUDED_AGENT_METHODS` excludes `preflight`, `premortem`, `negotiate`,
`standup`, `changelog` and `whyPeek`) does **not** look at the cloud. It fans a
**content-free recency probe** out to **every paired teammate's gateway**
(`fanOutProbe`, no namespaces): each peer checks its own index for an item whose title
or preview mentions the ref and answers only `{ touched, lastSeenDaysAgo }`. The brief
(`JanitorBrief`, SDK):

- `idle: true` only with positive evidence — at least one peer answered clear, none
  touched it within `idleDays` (14 unless sent), and no gap;
- `proposalSuppressed: true` when no peer touched it but coverage was incomplete;
- `peersTouched[]` `{ peerId, who, lastSeenDaysAgo }` (`null` days = recency unknown,
  counted as in use); `peersClear` a count; `gaps` as every agent;
- with no paired peers: `idle:false`, gap "no paired peers — run `nimbus team pair`".

Facts that shape the copy:

- It checks **only paired teammates' indexes** — not the asker's own index, not the
  cloud, not anyone unpaired — by substring over title and preview
  (`resource-probe.ts`), so it can miss a mention deep in a body and over-match a short
  ref.
- A peer with no network address is skipped silently, so a brief can come back with no
  peer asked and **no gap**: `{ idle:false, proposalSuppressed:false, peersClear:0,
  peersTouched:[], gaps:[] }`.
- The gateway rejects only an empty ref (400); a short or bad-character ref is accepted
  and settles `done` with `proposalSuppressed` and a gap. Validating in the browser
  saves that round trip and says what is wrong where the user is.

So the honest question is **"have my paired teammates mentioned this lately?"**, and
the UI says so — never "idle" as a fact about the resource. The probe carries the
selected ref to every paired peer, so it is sent **only on an explicit gesture**.

## Goals

- A selection-driven lane, `janitor`, titled with the ref: *Is “<ref>” still used?*
- Two explicit gestures: a **context-menu entry** on a selection, *Is this resource
  still used?*, and a **palette row** of the same title when the page has a selection.
  Either opens the panel with the lane expanded and asked.
- Three answers, plainly: **no teammate has mentioned it lately** (a hint), **still in
  use** (who, how recently), **can't tell** (why).
- Validate the ref in the browser as the gateway's probe does and **refuse, never
  truncate** — rendered locally, without a round trip.

## Non-goals / anti-goals

- **No cleanup.** No button, no console link, no `cleanupAction` sent, no `allowGaps`
  (the gateway's strict default stands). An answer that reads like a go-ahead when a
  teammate could not be asked is a failure even if it renders.
- No `idleDays` knob: the gateway applies its default (`requireJanitorParams`, 14); the
  answer renders the window it used (`query.idleDays`), never a hardcoded 14.
- No automatic offer: a ref-shaped selection never makes the lane appear by itself.
- No recogniser for cloud-console resource pages (a later, optional step).
- Never worded as if the cloud, or the asker's own index, was checked.

## Design

### 1. A selection-input lane kind: `resource`

`LaneRule` gains a fourth arm, `{ input: "resource" }`. `LANE_RULES.janitor` is it;
`janitor` joins `AGENT_LANES` directly after `huddle` (panel render order: an
asked-for lane leads, like `glossary` and `huddle`).

The panel holds a `ResourceState`, the twin of `TermState` and separate from it:
`none | ready(ref) | refused(reason)`. Separate on purpose — a "still used?" gesture
must not make the glossary lane appear, and a definition must not make the janitor lane
appear. Only the explicit gesture sets it; the mount snapshot of a live selection
does not.

`LaneContext` gains `resource: ResourceState`; `LaneContextInput.resource` is optional,
defaulting to `none` (like `summoned`). In `lane-input.ts`:

- `lanesFor`: a `resource` lane shows iff `ctx.resource.kind !== "none"` **and** the
  roster names it — fail closed on `offered === null`, like a summoned lane. A
  `refused` ref still shows the lane so the refusal renders, as a refused term does.
- `laneCanRun` false for a refused ref; `laneRequestInput` → `{ resourceRef }` only
  (its return type gains the field).
- `laneTitle` takes the resource too: *Is “<ref>” still used?* when ready, else
  `LANE_TITLES.janitor` = *Is this resource still used?*.
- `visibleLane`'s refusal dispatches by input kind (`termRefusal` / `resourceRefusal`).
- One predicate, `failsClosed(lane)` = input is `summoned` or `resource`, used by
  `lanesFor`, `offeredLanes` (withheld from the list an unreadable roster yields) and
  `offeredOnAnyPage`. `visibleLanes` keeps fail-closed lanes on an unhealthy dashboard
  connector, as for `huddle`.

`isPanelIntent`'s `lane` arm accepts `page` and `summoned` lanes only: a `resource`
lane, like a `term` lane, crosses only as a `selection` intent, so a forged
`{kind:"lane", lane:"janitor"}` is refused.

### 2. Normalising a ref: `src/shared/resource-ref.ts`

Pure, used on both sides of the message boundary (like `shared/term.ts`):

- trim surrounding whitespace (the gateway trims too);
- refuse `empty`; `too_short` under **4** characters (`MIN_RESOURCE_REF_LEN`);
  `bad_chars` unless every character is in `[A-Za-z0-9_:.\-/]` (`RESOURCE_REF_RE`) —
  internal whitespace included; `too_long` over **512** (our bound: the ref is part of
  the run cache key; real ARNs fit);
- idempotent, so the message guard can demand already-normalised input;
- the header names its source of truth: Nimbus
  `packages/gateway/src/federation/resource-probe.ts`.

Refusal copy (rendered by the lane, and as the palette row's hint):
- empty / too short: "Select a resource id — at least 4 characters."
- bad characters: "That isn't a resource id — letters, digits and _ : . - / only."
- too long: "That's longer than any resource id — select just the id."

### 3. Gestures

- **Context menu** (`menus.ts`): `MENU_STILL_USED`, *Is this resource still used?*,
  `contexts: ["selection"]`, delivered like *Define in Nimbus* — a `selection` intent
  carrying `info.selectionText`. Always shown on a selection (Chrome cannot hide an
  entry by content); an invalid selection is refused in the panel. No new permission.
  `service-worker.ts`'s `handleSelectionMenu` and `addMenuClickListener` (an exhaustive
  switch) gain the entry.
- **`PanelSelection.intent`** gains `"still-used"`; `SELECTION_INTENTS` accepts it.
- **In the panel**, `still-used` differs from `define` in four ways, each a defect
  otherwise:
  1. **It waits for the header.** It parks in `pendingIntent` while
     `header.kind === "loading"`, like a `lane` intent, so the roster is known before
     anything is sent (`laneCanRun` does not read `offered`; on a fresh mount the
     fail-closed rule would otherwise be bypassed).
  2. **It replaces the mount snapshot's term.** A fresh mount snapshots the live
     selection into `term` before the intent arrives; `still-used` sets `term = none`
     and `resource = resourceStateFrom(text)`, so no glossary lane appears unasked.
  3. **It says so when it cannot be asked.** If, once the header lands, `janitor` is
     not visible (the roster does not name it, could not be read, or a resolve failure
     left none, or the browser is not paired), the panel shows one line instead of
     nothing: "Nimbus can't answer “still used?” here — pair this browser with your
     gateway, or check that your gateway offers it." Unpaired included: on a page no
     recogniser knows, an unpaired header carries no pairing guidance of its own.
  4. **A new ref supersedes the old one.** The run and every poll carry the ref they
     were sent with; a response whose ref is no longer the panel's `resource` is
     discarded; a new ref clears the lane's poll timer and in-flight mark and resets it
     to `collapsed` before asking — so ref A's verdict never paints under ref B's
     title, and an invalid ref B never polls with no ref.

  Then: expand `janitor`, ask it if it can run, focus its title. `reread()` and close
  clear `resource`.
- **Palette**: `palette-in-page.ts`'s `resolvedFrom` passes `resource:
  resourceStateFrom(selection)` (`none` for an empty or whitespace-only selection), so
  the row follows `visibleLanes`. `palette-view.ts`'s `laneRows` special-cases
  `janitor`: title always the generic *Is this resource still used?*; action the
  `selection` intent with `intent: "still-used"`; enabled with the hint "Asks your
  paired teammates" (the selection leaves the machine), or disabled with the refusal as
  hint; placed **after every other lane row**, so it is never the default Enter target
  on a page whose own lanes lead.

### 4. The worker

- `AgentRunRequest`/`AgentStateRequest` gain `resourceRef?: string`; the guards accept
  it only already normalised (`isNormalisedResourceRef`), as `term`. `LaneInvocation`
  picks it.
- `resolveForAgent` routes `input === "resource"` to `resolveResourceLane`: no
  recogniser gate, no resolve. Order as `resolveTermLane`: a new `no_resource` reason
  first when a forged message omits the ref, then `not_paired`. Scope `"resource"`,
  carrying the ref.
- `agentParams` → `{ resourceRef }` only (no `idleDays`, `cleanupAction`, `allowGaps`),
  returned before the per-lane switch; the switch groups `janitor` onto the
  unreachable-at-item-scope case, as `huddle`.
- `RunSubject` gains `{ kind: "resource"; ref }`: one run per ref, shared across pages.
  `subjectValue` and `isRunSubject` (a runtime guard the compiler does not check —
  omitting it drops every stored resource run on read) gain the arm. Resource subjects
  count against the **term sub-budget**: both `kind === "term"` predicates in `putRun`
  become "selection-keyed" (term or resource); the export `MAX_STORED_TERM_RUNS` keeps
  its name.
- `AgentError` gains `no_resource`: unique copy "Select a resource id first — this lane
  needs one.", no Re-run, as `no_term`. `renderFailedLaneBody`'s exhaustive ladder
  gains the branch.

### 5. The answer (the C8 pattern)

`JanitorFindings` (projection of the SDK `JanitorBrief`, `import type` only):
`{ kind:"janitor", query:{ idleDays }, idle, proposalSuppressed, peersClear,
peersTouched: { who, lastSeenDaysAgo }[] }`. Dropped: `peerId`, `cleanupAction` (never
sent, always null), `query.resourceRef` (the title names it). `query` stays nested for
guard idempotence. The guard rebuilds every object; `query.idleDays` a positive
integer; `lastSeenDaysAgo` a non-negative integer or null; `peersClear` a non-negative
integer.

`src/panel/findings/janitor-view.ts` — one verdict line, then detail (N =
`peersClear`, D = `query.idleDays`, singular/plural throughout):

- `idle` → **"No teammate has mentioned it lately."** "None of the N teammates asked has
  it in their Nimbus in the last D days. That's a hint, not proof — it checks paired
  teammates' indexes, not your own or the cloud. Any cleanup is yours to do, from your
  console or `nimbus janitor`; this extension never changes anything."
- any `peersTouched` → **"Still in use."** then one row per teammate: `who` or "A paired
  teammate", and "today" / "1 day ago" / "N days ago" / "recently" (null).
- otherwise → **"Can't tell."** plus, when `proposalSuppressed`, "Not every teammate
  could be asked, so Nimbus won't call it unused."; when `peersClear === 0` and there
  are no gaps, "No teammate could be asked." Gaps (rendered after, once, by the lane
  body) say why otherwise.

No links; `textContent` only. `renderFindings` gains `case "janitor"`; `itemIdsOf`
returns `[]`; `LANE_PARSERS` gains `janitorFindingsFrom`.

### 6. What does not change

No new route, permission, manifest key or message kind. Page, term and summoned lanes
behave as today.

## Security and privacy

- The ref leaves the machine to **every paired teammate's gateway** — that is what the
  agent does — only on the explicit gesture, never on mount or on selection alone.
- Peers return a boolean and a day count, never content. No peer id renders from the
  findings (the projection drops it).
- Gap text is the gateway's own and may name an unreachable teammate by peer id (the
  1.3 upstream ask covers it). A prose fallback would be the gateway's CLI wording ("Consider
  cleanup", peer ids); the projection is tiny, so fallback means a guard rejection.
- Any 4–512-character id-shaped selection is valid, including words and secrets that
  happen to match; the explicit gesture and the palette hint are the safeguards.
- Upstream asks (ROADMAP): check the owner's own index too; count a peer that answered
  with an error object as not clear (`fanOutProbe` does not check `result.kind`).

## Testing

- `resource-ref.test.ts`: each refusal and its boundary (3/4 chars, 512/513, a space,
  a `*`), trim, idempotence, a real ARN and an instance id accepted.
- `lane-input.test.ts`: janitor hidden with no resource, `offered:null`, or not offered;
  shown for a ready or refused resource with an offering roster; refused cannot run and
  yields its copy; `laneRequestInput` is `{ resourceRef }`; titles; unhealthy dashboard.
- `agents-capability.test.ts`: janitor withheld on unavailable rosters; render order.
- `messages.test.ts`: `still-used` accepted; `{kind:"lane", lane:"janitor"}` refused; a
  non-normalised `resourceRef` refused.
- `handlers.test.ts`: `{ resourceRef }` only, no origins/resolve read, unrecognised page;
  `no_resource` before `not_paired`; subject `{kind:"resource"}`; two refs apart, one ref
  shared across pages.
- `agent-run-store.test.ts`: resource subjects round-trip and share the selection budget.
- `findings-janitor-guard/-view.test.ts`: drops `peerId`/`cleanupAction`, idempotent,
  bad `idleDays` rejected; each verdict's copy with D from `query.idleDays`; plurals;
  null days; the no-one-asked line; no `<a>`; never "delete" or "idle" as a verdict.
- `menus.test.ts`, `service-worker.test.ts`: seven entries; `still-used` delivered.
- `palette-view.test.ts` / `palette-in-page.test.ts`: row enabled/disabled/absent, last
  among lane rows, sends the selection intent.
- `panel-in-page.test.ts`: on a fresh mount, `still-used` waits for the header and runs
  once with the ref; no glossary lane; a roster without janitor shows the "can't answer
  here" line and sends nothing; an invalid ref renders the refusal and sends nothing; a
  second ref supersedes an in-flight first (no misattributed verdict); `reread` clears it.
- `development.md`: a human step with a paired teammate and with none.

## Known test and doc touch points

Pinned lists that change deliberately: `agents-capability.test.ts` (render order; its
`offeredOnAnyPage` unknown-name fixture uses `"janitor"` — switch it to another name),
`menus.test.ts` and `service-worker.test.ts` (six menu ids → seven), `messages.test.ts`
(lane intents accept page and summoned), `panel-view.test.ts` (unique copy per error,
no-Re-run list), the `ctx()` helpers in `lane-input.test.ts`/`palette-view.test.ts`,
`item-urls.test.ts`, `findings-guards.test.ts` (idempotence list). Prose:
`architecture.md`'s `AGENT_ERRORS` count, lane count, `LANE_RULES` arm list, "two
selection-context menu entries", `isPanelIntent` notes, link inventory;
`store/listing.md`'s `contextMenus` justification (names every entry);
`ROADMAP.md` (1.4 removed, coverage row ✅, its link removed); `CHANGELOG.md`.

## Left to the builder

CSS placement, fixture shapes, the fail-closed predicate's home, and where the "can't
answer here" line renders in the panel shell.
