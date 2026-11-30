# Phase 1.1 — Ask about this page — design

**Date:** 2026-11-30 · **Status:** draft for review · **Roadmap:** `ROADMAP.md`
§ 1.1 · **Approach:** A (owner's pick, 2026-11-30)

## Intent

Asking Nimbus a question about the page you are on means opening the brief page
from Options and ticking tabs today. For the commonest case — *this* page — that
is three steps too many, and it is what sends people back to the terminal. The
brief machinery already does everything else (suggested questions, a preview of
what will be sent, the run, saving the answer to the index). What is missing is
the entry point.

**Goal:** from any page the command palette opens on, one row — **"Ask about this
page"** — opens the brief page with this page already picked as the source and
the cursor in the question box.

## Approaches considered

- **A — the palette opens the brief page with this page preselected (picked).**
  Reuses the shipped composer end to end; the answer appears in the extension's
  own brief tab rather than on the page.
- **B — ask inside the in-page panel.** No tab switch, but it rebuilds the brief's
  answer view, preview and save inside `panel-in-page.ts` (~1,900 lines): several
  times the work. A later step if A is used a lot.
- **C — capture the whole page as a passage, then open the brief page.** Robust to
  the temporary grant ending, but bends "passages" (collected selections) into
  whole pages and freezes the source.

## The fact the design rests on

The brief composer's source pool is `listCandidateTabs()` (`src/browser/tabs.ts`):
every tab whose `url` the extension can read, which is the same set it can capture
(`scripting.executeScript`). The manifest holds `activeTab`. Opening the palette
is a user gesture (its keyboard command), and that grants the extension
temporary access to the current tab **until the tab navigates or closes**, in both
Chrome and Firefox. While that grant lasts, the tab's `url` is readable, so the
tab **already appears** in the composer's list and `handleBriefStart` can capture
it — even on a site the user never granted page access to. No new permission, no
capture at palette time.

When the grant is gone (the tab navigated or closed before the user ran the
brief), the tab drops out of the list again — the same honest behaviour as any
other unreadable tab. Two more ways it ends, both already handled as a failed
capture by `captureTab` and named here so nobody files them as bugs: the browser
**discarding** the background tab to save memory (destroys the document and the
grant), and a single-page app changing its own URL (`captureTab` refuses on
`url-changed`). Verified independently by review against Chromium's
`ActiveTabPermissionGranter` and Gecko's `TabManagerBase`: switching tabs or
opening a new one does not revoke the grant.

## Design

### 1. The palette row

`src/palette/palette-view.ts` gains one row — `id: "ask-page"`, title **"Ask
about this page"** — enabled on every page the palette opens on (the palette never
opens on a restricted page — the toolbar badge flashes instead, unchanged). Order
of the instant rows: deploy readiness (when offered) → related items (when not a
`home` surface) → **ask-page** → clip the page → clip the selection. Its action is
a new arm, `{ readonly kind: "ask-page" }`, in the row-action union.

`src/palette/palette-in-page.ts` must handle the arm in both places that switch on
it: `send(action)` sends `{ kind: "ask-page" }` (typed `AskPageRequest`) through
the existing `sendMessage` seam, and `closeHowFor(action)` returns `"dismiss"`
for it — the palette closes, as it does for an intent row.

### 2. One message, the tab from the sender only

`src/shared/messages.ts` gains `AskPageRequest { kind: "ask-page" }` — **no
payload** — its guard `isAskPageRequest`, and its member in the
`ExtensionRequest` union. `routePalette` (`src/background/service-worker.ts`)
handles it: the tab id comes from `sender.tabId` (the `SenderInfo` the listener
unwraps from `sender.tab?.id`), **never** from the message (the rule "Three messages, tabs from the
sender only" in `docs/architecture.md`, which this extends to a third); a sender
with no tab is refused silently, like the other two. The handler opens
`brief.html?tab=<id>` via `openExtensionPage`, in a new tab, and returns `false`
(no reply). The palette closes after sending, as it does for its other rows.

### 3. The brief page honours `?tab=`

`src/brief/brief.ts`, on start-up:

- Reads `tab` from `location.search` once. Accepted only as a **canonical
  positive integer** (`/^[1-9]\d{0,9}$/`, then `Number`), anything else ignored —
  a malformed value is never an error the user sees, just no preselection.
- The preselection is applied **inside the first `loadTabs()`**, after `named`
  and `passages` are assigned and **before** its `paint()`, so the first paint and
  preview already show it (a later mutation of `selected` would not repaint).
- If `named` contains a tab with that id, the **row that covers it** is selected —
  not a hard-coded `tab:<id>`. A page can be covered by a row whose pick id is
  not its own: the composer dedupes tabs by `groupKey(url)` (two tabs on one URL
  share the first tab's row), and a URL with collected passages renders as a
  `passages` row unless it is in `wholePage`. "Ask about this page" means the
  page, so the handler adds that URL's group key to `wholePage` (making the row a
  whole-page `tab` row, exactly as the existing "use the whole page instead"
  switch does), then selects `pickId` of the row whose group key equals the
  target tab's. Otherwise `paint()`'s live-pick sweep deletes the selection.
- The existing pick-limit rule still applies.
- The custom-question box gets focus and its `<details>` is **opened**: it is
  rendered collapsed when empty (`details.open = typed !== ""`), and focusing an
  input in a closed `<details>` shows nothing. `ComposerModel` gains
  `openCustom?: boolean`; `renderComposer` opens the details when it is true;
  `brief.ts` passes `true` on the paint that applies the preselection only.
- The index toggle is left at the user's sticky preference.
- If no named tab has that id (it navigated or closed, or the grant lapsed), the
  composer renders as it does today plus one notice: **"The page you asked about
  can't be read any more — it navigated or closed. Pick a tab below, or ask again
  from the page."** `ComposerModel` gains `notice?: string`, rendered as
  `p.brief__notice` with `role="status"` above the sources — a notice, not the
  `error` banner, because nothing failed. It is cleared on the next pick change.
- The preselection is applied **once**, at start-up. The later reloads of the tab
  list (`focus`, permission added) never re-apply it, so a user who unticks the
  page is not fought.
- Nothing runs on its own: the user still types or picks a question and presses
  the run control. The preview of what will be sent is unchanged.

### 4. What does not change

The brief flow itself (questions, preview, run, polling, save, the disclosure
log), its scope (`briefs`), the source cap, page-access rules, and every other
palette row. No new permission and no manifest change.

## Security notes

- The tab id is taken from the sender, so a hostile page cannot make the palette
  open the brief page about another tab.
- `?tab=` is read on an extension page; a web page cannot navigate a tab to an
  extension page that is not web-accessible, and even a forged value can only
  preselect a tab the extension can already read — it never runs anything.
- The page title and URL render through the composer's existing `textContent`
  path.

## Tests

- `palette-view.test.ts`: the row is present and enabled on a recognised and on an
  unrecognised page, in the stated position, with action `{ kind: "ask-page" }`.
- `palette-in-page` (existing harness): choosing the row sends exactly
  `{ kind: "ask-page" }` and closes the palette.
- `messages.test.ts`: `isAskPageRequest` accepts `{kind:"ask-page"}` and rejects
  other kinds; a payload carrying a `tabId` field is accepted but the field is
  never read (assert in the router test).
- Service-worker router test: `ask-page` from a sender with tab 7 opens
  `brief.html?tab=7`; a `tabId: 99` field in the message is ignored; a sender with
  no tab opens nothing. `test/unit/helpers/chrome-mock.ts` has no
  `chrome.tabs.create` or `chrome.runtime.getURL` today: add both (a `vi.fn()`
  recorder and `getURL = (p) => \`chrome-extension://mock/${p}\``).
- `brief-view.test.ts`: `openCustom: true` opens `.brief__custom`; `notice`
  renders `p.brief__notice[role=status]` and no error banner.
- `brief-page.test.ts`, the collision cases: `?tab=7` where tab 7's URL has
  collected passages → the whole-page row for that URL is selected and the page is
  in whole-page mode; two tabs (5 and 7) on the same URL with `?tab=7` → the
  shared row is selected.
- e2e: Playwright cannot press a real `commands` shortcut, so the existing
  `palette.e2e.ts` opens the palette by injection, which grants no `activeTab`.
  An e2e case (if added) runs on an origin the test grants page access to, and
  checks only that the row opens `brief.html?tab=<id>` with the page picked; the
  `activeTab`-only path stays a human step in `development.md`.
- `brief` page test (jsdom, existing harness): `?tab=7` with tab 7 in the
  enumeration → `tab:7` checked and the question box focused; `?tab=7` with no tab
  7 → nothing checked and the notice shown; `?tab=abc`, `?tab=0`, `?tab=-1`,
  `?tab=7.5`, `?tab=007` → nothing checked, no notice; a later `focus` reload
  after the user unticks tab 7 leaves it unticked.

## Left to the builder

The exact wording of the row if the palette has a house style for verbs; where
in `brief.ts` the parse lives (a small pure helper is preferred, so the integer
rule is unit-testable without jsdom).

*Review: Antigravity read this spec against the code and the browser engines (2026-11-30). It confirmed the activeTab claim, and its three critical findings (the palette send path, the passage-row collision, the collapsed question box) and eight others are folded in above.*
