# Ask about this page, inside the panel (Phase 1.1, panel half) — design

ROADMAP § 1.1. The palette half shipped in #147: its row opens `brief.html?tab=<id>` with the
page picked, and the answer lands in another tab. This half answers in the in-page panel.
Revised after two Antigravity review rounds.

## Intent

The extension makes the gateway easy to use where the user already is. A question about the
page you are reading should be answered beside it, not in a second tab. **Done when:** from
the panel, a question about the page is answered in the panel, with this page (and, when the
user chose it, their index) as named sources.

The roadmap's condition — "build it only if the palette entry is used" — is waived: the owner
asked for it (2026-12-01). Recorded here because the roadmap stated the condition.

## Goals, non-goals, anti-goals

- **Goals.** Ask a question about *the panel's page* from the panel; see exactly what will be
  sent before it is sent; read the answer, its citations, its gaps and any shortening in the
  panel; one run at a time; a run in progress is not lost by closing the panel.
- **Non-goals.** Saving the brief to the index from the panel (the brief page does it).
  Several tabs or collected passages as sources (the brief page's job). Any new gateway route.
  A stored "search my index" choice shared with the brief page (see Index search).
- **Anti-goals.** A context-free ask box (ROADMAP non-goal): the box is about the panel's page,
  leads with questions that page earns, and always sends that page. Anything leaving the
  machine without a real user gesture and a visible preview. Sending — or declaring — a page
  other than the one the panel names. A second brief engine.

## How it works today (what this reuses, and what it lacks)

- `handleBriefStart(deps, { question, picks, useIndex })` (`background/brief-handlers.ts`)
  re-reads the tabs (`listTabs`), creates the run declaring each tab's *current* URL and title,
  feeds each pick (`captureTab(tabId, tab.url)`), runs it and settles once. `deps.onState`
  is `broadcastBriefState`, which both broadcasts and — the only place — starts the worker's
  poll loop (`startBriefPollLoop`) on `running`. `tickBriefPoll` calls `handleBriefPoll`
  (whose `settleRun` emits through `onState` again) and broadcasts the terminal state. Run
  state persists in `brief-run-store.ts` (`StoredBrief`, 30 min TTL, 16 kept);
  `brief-state { id }` → `{ run: StoredBrief | null }`.
- **Every state is broadcast** to every extension page, and `brief.ts` renders each one
  without checking its id: a second run anywhere overwrites an open brief page, Save included.
- **No failure copy exists**: `brief-view.ts` prints `state.reason` raw. `handleBriefStart`
  drops `created.scopeGap`, and when nothing was captured, the per-source reasons.
- `handleBriefPoll` and `handleBriefSave` hard-code `truncated: []`, so a run settled by the
  worker's loop loses "shortened to fit" on the brief page too.
- The panel repaints by `body.replaceChildren(renderShell(...))` and re-appends `deployHost`
  afterwards — so even that persistent element is disconnected once per paint. The shadow
  root is `mode: "open"`; no panel control checks `event.isTrusted` (the palette and the cue
  do), and the panel does not isolate key events from the host page (the palette does).
- The panel pins its page at mount (`pinnedUrl`). `reread()` runs only on a click or intent; an
  SPA navigation shows "You've moved on" (on an unrecognised SPA, not even that).

## Approaches considered

1. **A panel section that runs a one-tab brief over the panel's page (chosen).** Reuses the
   engine, store, log, preview and report renderer.
2. **Embed `brief.html` (iframe).** Needs it web-accessible, which lets any site probe for the
   extension (why `open-dora` exists). Rejected.
3. **A single-page "ask" route.** None exists (`nimbus ask` over HTTP is an upstream ask);
   faking one violates "no redesigning the gateway contract". Rejected.

## Design

### Worker

- **Routing.** A new `routeBriefPanel(message, sender)` beside `routeBriefMessage` (which stays
  as it is — it is near Sonar's cognitive-complexity cap), reached from the same sub-router
  slot, for two kinds narrowed in `messages.ts` and added to `ExtensionRequest`:
  - `brief-panel-start { question, useIndex, pageUrl }` (`isBriefPanelStartRequest`):
    `question` trimmed non-empty, at most `BRIEF_CAPS.maxQuestionChars`; `useIndex` a
    **required** boolean; `pageUrl` passes `safeHttpUrl`.
  - `brief-panel-latest { pageUrl }` (`isBriefPanelLatestRequest`).
  The tab is always `sender.tabId`, never the payload.
- **The page is the panel's page — checked, then enforced.** Before anything is created:
  no `sender.tabId`, or the tab's URL cannot be seen (`tabUrl` → `null`: no host grant and
  `activeTab` lapsed) → failed `no_sources`; a visible URL that is not exactly `pageUrl` →
  failed `url-changed`. No gateway run exists in either case. Then `handleBriefStart` runs
  with `picks: [{ kind: "tab", id, url: pageUrl }]`: the tab pick gains an optional `url`,
  and `resolvePick` drops a tab whose current URL is not it — so a navigation between the
  check and `listTabs` can never declare or capture another page (the run then fails
  `no_sources` before `createBrief`). `isBriefStartRequest` accepts the optional `url`
  (through `safeHttpUrl`); the brief page never sends it.
- **Panel runs are never broadcast, and are still polled.** `StoredBrief` gains
  `surface?: "panel"` (absent = the brief page; `toStoredBrief` forwards it). The panel path
  calls `handleBriefStart` with `panelBriefDeps` — `briefDeps` whose `onState` only starts the
  poll loop on `running` (`startBriefPollLoop` split from the broadcast), and whose
  `store.put` stamps `surface: "panel"` on every write, so the first `feeding` write and every
  later phase write carry it. `tickBriefPoll` reads the stored run first: **none** (expired,
  evicted, cleared) → it drops the id from the loop, disarms the alarm if idle and returns —
  no `handleBriefPoll`, no broadcast (today it broadcasts the `idle` that `handleBriefPoll`
  returns, which would blank an open brief page for a run it never showed); `surface:
  "panel"` → it polls with `panelBriefDeps` and skips its terminal broadcast. It
  re-checks `pairingChangedSince` after that new read, and never broadcasts an `idle` result:
  a run that vanishes between its read and `handleBriefPoll`'s own read stops the loop silently
  too.
  `resumeBriefPolls` goes through `tickBriefPoll`, so it inherits both. With panel runs
  silent, the brief page needs no id filter.
- **Nothing is lost on the way.** `StoredBrief` gains `truncated?: readonly string[]`, written
  when `/run` is accepted and forwarded by `toStoredBrief` (each optional field spread only
  when present, for `exactOptionalPropertyTypes`); `handleBriefPoll` and `handleBriefSave` read it back instead of
  `[]` (the brief page gains this too). The `failed` `BriefState` gains
  `skipped?: readonly SkippedSource[]` on `no_sources_captured` (reply only, not stored).
  All new fields optional and guarded; stored runs without them still read.
- **Reattach.** `brief-panel-latest { pageUrl }` → `{ run }`, `null` unless `pageUrl` is the
  sender tab's current URL (bound to `sender.tabId` like the start, so a content script reads
  back only its own page's answer): the newest unexpired
  `surface: "panel"` run whose single declared URL is `pageUrl` **and whose phase is
  `running` or `done`**, else `null`. A failed run is never reattached (the composer shows
  instead); a `feeding` run is not either (its start is still in flight in the worker, and
  becomes `running` — reattachable — or fails).

### Panel: the "Ask about this page" section

- **Connected across repaints.** `paint()` changes to render the shell into a dedicated
  `shellHost` (`shellHost.replaceChildren(renderShell(...))`), with `deployHost` and the new
  `askHost` as permanent siblings in `body` — appended once, never detached. A lane poll then
  never disconnects the textarea, so focus, caret and an IME composition survive.
  `focusKeeper`, `readOpenState` and `attachLaneToggles` scope to `shellHost`. Two existing
  `body` writes move with it: `reread()` clears `shellHost`, not `body` (clearing `body` would
  detach all three hosts for good); `appendDeploySection` no longer appends `deployHost` —
  it mounts into it on a deploy surface and otherwise calls a new
  `unmountDeploySection(host)` in `deploy-section.ts`, which deletes the host's ctx key, resets
  the class the section claimed and empties it (same element). Emptying alone is not enough:
  the key left behind would make the next mount for the same ctx a no-op (a blank section after
  PR → non-deploy → same PR, or a re-read of the same build), let an in-flight bind's
  `isCurrent()` pass and ask a preflight for the old page, and leave the empty host drawing
  its border. Deleting the key is not enough for in-flight work either: a same-ctx remount
  writes the identical key back, so `isCurrent()` changes to compare a per-mount token (a fresh
  object stored on the host by each mount, removed by `unmountDeploySection`) rather than the
  ctx string, while the ctx string stays the idempotency check. The old page's section never lingers through `reread()`'s loading
  paint or onto a non-deploy page, and a repaint never moves or detaches it. `askHost`'s
  contents are built by `ask-section.ts` (state machine behind injected `send`/`setTimer`) and
  `ask-view.ts` (pure renderer) and repaint only themselves. `panel-in-page.ts` creates the
  section, resets it on `reread()` and stops it in `teardown()`.
- **Key isolation.** `askHost` stops `keydown`, `keyup` and `keypress` from propagating out of
  the shadow root (as the palette does), so typing a question never fires the host page's
  single-key shortcuts. The panel's Escape handler ignores `event.isComposing`.
- **Shown** once the header has loaded, on every header arm (pairedness and the `briefs` scope
  cannot be known before asking). A `<details>`, collapsed by default; never auto-runs. On
  mount it asks `brief-panel-latest` once and, if a run comes back, opens on it.
- **Composer.** Two questions the page earns, as buttons that fill the textarea (never send),
  from a new pure `pageQuestions(recognition: Recognition | null)` in `shared/brief.ts`:
  - PR: "What does this change do?", "What could this change break?";
  - issue / incident: "What is being asked here?", "What has already been tried?";
  - build: "What happened in this build?", "What changed since the last good run?";
  - anything else: "What are the key points?", "What should I know before acting on this?".

  Then a textarea (`maxlength` = `maxQuestionChars`), the checkbox **"Also search what Nimbus
  has indexed"** with the brief page's helper line, and the live preview —
  `renderPreview(buildBriefPreview({ question, sources: [{ title: pinnedTitle, url: pinnedUrl
  }], useIndex }))`; `pinnedTitle` is `document.title` captured at mount and at `reread()`,
  the URL when empty. **Ask** is disabled while the trimmed question is empty and while a
  start is in flight.
- **Real gestures only.** `useIndex` and the question live in `ask-section`'s closure, not in
  the DOM: the checkbox's `change` updates `useIndex` only when `event.isTrusted`; an untrusted
  one is reverted (the box re-rendered from the closure), and Ask reads the closure, never
  `checkbox.checked` — so a page script setting `.checked` or calling `.click()` cannot turn on
  index search. Ask and the suggestion buttons act only on `event.isTrusted`.
- **Index search.** Off every time, not stored: the panel cannot read extension storage, and a
  stored egress choice flipped from inside a page's panel is the wrong default. Stated bound:
  it does not follow the brief page's stored choice.
- **Running.** "Reading this page…" until the start reply; then poll `brief-state { id }` every
  `AGENT_POLL_MS` (1 s, a local read — the worker owns gateway polling) until `done` or
  `failed`: "Your gateway is writing the answer." A reply that is not `{ run }` (the router's
  `server_error`), `{ run: null }` (expired, evicted, re-paired) or a rejected `sendMessage`
  ends the run with a failure line and Ask again — never an endless poll.
- **Done.** `brief-view`'s report renderer, refactored to
  `renderBriefReport(root, report, { skipped, truncated, save })` where
  `save: false | { savedItemId?, saveError? }` — the panel passes `false`, `renderState`
  passes the brief page's save fields, so its Save controls are unchanged. The synthesis
  banner always renders. "Ask another" returns to the composer, question kept.
- **Failed.** `briefFailureText(reason, where: "panel" | "page")` in
  `src/brief/brief-failure.ts`, used by the brief page too (which prints raw reasons today):
  `not_paired` → pair this browser in Options; `unauthorized` → re-pair this browser in
  Options; `insufficient_scope` → this browser's pairing cannot run briefs — run
  `nimbus clip scopes` on the gateway and add `briefs`; `busy` → three briefs are already
  running, try again shortly; `rate_limited`; `disabled` (+ the gateway's hint, already on the
  state); `unreachable`; `url-changed` → this tab has moved on, re-read the page first;
  `no_sources` → panel: "Nimbus can't read this tab — grant access in Options, or open the
  panel from the toolbar", page: the brief page's existing wording; `no_sources_captured` +
  each `skipped` reason through the same file's own source-reason copy (capture errors
  `empty` / `url-changed` / `injection-failed` / `restricted`, and feed errors such as
  `refused`, `rate_limited`, `unreachable`, `run_capacity`), unknown reasons as text;
  anything else → a generic line with the reason as text.
- **Lifetime.** One run per panel. `reread()` resets the section and re-pins `pinnedTitle`. A
  late reply after a reset or close is dropped (the panel's `generation` guard). Closing stops
  polling; the run finishes in the worker and is reattached on the next mount for the page.

### Styling

`ask-css.ts`: explicit rules for every element the report renders (`h2`, `p`, `ul`, `li`,
`blockquote`, `a`) under `:host { all: initial }`, and the preview's source rows stacked so a
long page title does not wrap into a ribbon in the 340 px panel. `brief-view`'s `el()` builds
on the page's `document`, which is fine inside the panel's shadow root.

## Constraints

- Loopback only; nothing new leaves except through the existing brief routes. The page text is
  captured by the worker, never sent from the content script.
- `textContent` only for every gateway string; citation URLs only through `safeHttpUrl`.
- No new permission. Stated bounds: an ungranted site whose `activeTab` lapsed (Firefox revokes
  it on navigation) cannot be asked about — the copy says how to fix it, and a human step
  covers it in Chrome and Firefox. A `briefs` scope gap names `nimbus clip scopes` without this
  device's label (the brief path does not carry the label or `scopeGap`; threading them is a
  separate change). A poll-time `unauthorized` does not mark the pairing stale (pre-existing in
  the brief path). A navigation in the instant between `listTabs` and capture is caught by
  `captureTab`'s own `expectedUrl` check, after `/v1/briefs` was created; that run expires on
  its own.

## Tests

Unit: `pageQuestions` per kind and `null`; the two request guards (blank, over-long, missing or
non-boolean `useIndex`, bad `pageUrl`); `isBriefStartRequest` with and without a tab `url`;
`resolvePick` drops a tab whose URL moved; the panel route — `sender.tabId` only, no tab or an
unseen URL → `no_sources` and a URL mismatch → `url-changed`, both with **no** `createBrief`;
`surface: "panel"` stored on the first and every later write; a tick whose run is gone stops
the loop with no `handleBriefPoll` call and no broadcast, and one whose `handleBriefPoll`
answers `idle` does not broadcast either; no broadcast from start, from `tickBriefPoll` or from a resumed poll
of a panel run, yet the poll loop runs and settles it; the brief page's runs still broadcast;
`truncated` stored, kept by `getBriefRun`, and read back by `handleBriefPoll`/`handleBriefSave`; `skipped` on
`no_sources_captured`; `brief-panel-latest` returns the newest running/done panel run for the
URL and ignores failed, feeding, page runs, other URLs and expired runs; old stored runs still
read; `briefFailureText` for every listed reason in both places and an unknown one;
`ask-section.ts` — compose → running → done/failed, Ask disabled when blank and in flight,
poll stop on `server_error`, `run: null` and a rejected send, generation drop, reset, reattach,
untrusted clicks and an untrusted checkbox change ignored, `.checked = true` not sent;
`ask-view.ts` — suggestions, preview (index notice when ticked), report without Save, failure;
`renderBriefReport` keeps the brief page's Save, saved and save-error states; panel tests that
a lane repaint leaves `askHost` connected (same node, value, focus, open state), that `reread()`
keeps all three hosts in `body`, that `deployHost` empties (same element, no section class) when a
re-read lands on a non-deploy page, re-mounts when it comes back to the same PR, and is not
moved by a repaint; `unmountDeploySection` makes a pending bind's follow-up ask a no-op, also when the same ctx
has been mounted again before the bind settles; that key
events from the textarea do not reach the page, and that `teardown()` stops the ask poll.

E2E (one suite, `COVERS` id and a `development.md` marker): the mock gateway gains a scenario
answering `running` on the first poll and `done` on a later one; open the panel on the sample
page, pick a suggested question, Ask; assert the wire (`POST /v1/briefs` declares the sample
page's URL and title, `useIndex: false`, one source fed with the page text) and the panel
showing the summary after polling; an open brief page is not disturbed. A human step in
`development.md` covers an ungranted site in Chrome and Firefox.

## Left to the builder

Exact CSS; the order of the suggestion buttons; whether "Ask another" clears the preview.
