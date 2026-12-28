# Development

## How to read the checklists below

Every step in the manual-verification checklists below carries one of three
labels:

- A step marked `<!-- e2e:<id> -->` is covered by an automated suite in
  `test/e2e/` and runs in CI on every pull request (the `e2e` job in
  `.github/workflows/ci.yml`). Run the suite locally with `bun run test:e2e`.
- A step marked **(human — reason)** can never be automated; the reason says
  why (it asserts against real browser eviction, a real gateway index, a
  gesture the harness cannot drive, and so on).
- A step marked **(not yet automated — reason)** is automatable in principle
  but has no suite covering it yet; the reason names what would close the gap.
- An unmarked step has not been triaged into one of the labels above yet.

`test/unit/e2e-coverage.test.ts` keeps the markers and the suites honest: it
fails if a checklist step claims `e2e:` coverage no suite declares, or if a
suite declares coverage no checklist step names.

A `e2e:` marker means a test asserts *something* about that step — not
necessarily the step's whole claim. When the e2e narrows what it actually
proves (only part of the step, a substituted mechanism, a different page than
the step describes), that narrowing is stated as a bracketed note right after
the step's own marker; a marker with no bracket covers the step's full claim.
`test/unit/e2e-coverage.test.ts` only compares marker **ids** against
declared `COVERS` ids — it has no way to check that a step's prose matches
what its test actually asserts, so this convention is not machine-enforced.
Read the bracket, not just the marker.

## Build & load

```bash
bun install
bun run build          # → dist/chrome and dist/firefox
```

- **Chrome:** chrome://extensions → Developer mode → Load unpacked → `dist/chrome`.
- **Firefox:** about:debugging#/runtime/this-firefox → Load Temporary Add-on → `dist/firefox/manifest.json`.

Reload the extension from the browser's extensions page after each `bun run build`.

**Shortcuts.** The checklists name the manifest's *suggested* keys: `Alt+Shift+O`
(panel), `Alt+Shift+D` (clip page), `Alt+Shift+S` (clip selection) and
`Alt+Shift+K` (palette). A browser keeps whatever a profile already bound, so a
profile that loaded a build from before 0.13.0 may still hold the old
`Alt+Shift+R` / `Alt+Shift+C`, or nothing. Before a pass, open Options →
Shortcuts: it lists what the browser actually bound. Bind the suggested keys
there (or at the browser's shortcuts page it names), or press what it shows.

## Manual verification — Slice 1 (pair and clip)

Prereq: a Nimbus gateway running with `NIMBUS_HTTP_PORT` set; run `nimbus clip pair`
to get a code.

1. **Pair:** Options → enter `http://127.0.0.1:<port>` + the code → "Paired as …".
   - Wrong code → "Code wrong or expired".
   - Non-loopback URL → "Enter a 127.0.0.1 / localhost URL".
2. **Clip article:** open a news/blog article → popup → add a tag → Clip page →
   "Saved to Nimbus". Re-clip → "Updated in Nimbus".
3. **Clip selection:** select text → Clip selection → "Saved to Nimbus".
4. **Bookmark fallback:** open an app page that has rendered no text at all (an
   empty shell) → Clip page (with *Readable* selected) → "Saved as a bookmark". An
   app page that does have text saves it instead — see "Manual verification —
   Hard pages".
5. **Restricted page:** on chrome://extensions → Clip page → "Nimbus can't clip
   browser system or store pages."
6. **Offline:** stop the gateway → Clip page → "Can't reach Nimbus".
7. **Search:** in Nimbus, `nimbus search` for a word in the clip → it appears.
8. Repeat 1–4 in Firefox.

### Never-clip-twice (1.1)

1. Clip an article from the popup, close the popup, and open it again on the
   same page. Under the title it says "You clipped this just now." and the
   first button reads **Update clip**; pressing it reports "Updated in Nimbus."
   **(not yet automated — a Playwright-opened popup is its own active tab, a `chrome-extension://` page, so the lookup never fires there)**
2. Open the popup on a page a connector indexed (for example a GitHub pull
   request on a gateway with GitHub configured). It says "Already in Nimbus
   from GitHub, updated …" and the button still reads **Clip page**.
   **(not yet automated — a Playwright-opened popup is its own active tab, a `chrome-extension://` page, so the lookup never fires there)**
3. Open it on a page Nimbus has never seen, on an unpaired browser, and with
   the gateway stopped. In all three the line is absent and clipping works as
   before. **(not yet automated — a Playwright-opened popup is its own active tab, a `chrome-extension://` page, so the lookup never fires there)**

## Manual verification — Slice 2 (related panel)

Prereq: paired (Slice 1) and the gateway has some indexed items.

1. **Open from popup:** on an article, popup → **Show related** → the right-edge
   panel mounts and lists related items (title · service badge · snippet).
2. **Open from hotkey:** press `Alt+Shift+O` → the same panel opens. Re-press →
   it closes (toggle). Press again → opens; **Esc** closes it; the X button closes it.
3. **Esc isolation:** on an app that uses Esc (e.g. GitHub command palette), opening
   the panel and pressing Esc closes only the panel.
4. **Selection query:** select text → open the panel → results reflect the selection.
5. **Links:** a hit with a URL opens in a new tab; a URL-less hit is plain text.
6. **States:** with the gateway stopped → "Can't reach Nimbus…"; while unpaired →
   "Pair a browser first (Options)."; no matches → "No related items found."
7. **Restricted page:** on `chrome://extensions`, the popup **Show related** shows
   "Nimbus can't show related on browser system pages."; the hotkey does nothing.
8. **Dark mode:** with the OS in dark mode, the panel renders dark.
9. Repeat 1–6 in Firefox.

## Manual verification — Slice 3 (offline retry queue)

Prereq: paired (Slice 1). To force the transient path, stop the gateway (or point
the Options origin at an unused port) so clips fail with "Can't reach Nimbus".

1. **Queue on failure:** with the gateway stopped, Clip page → status reads
   "Saved offline — will sync when Nimbus is back."; the popup shows a "Waiting to
   sync (1)" section and the toolbar badge shows `1`.
2. **Dedup:** re-clip the same page → still one entry (payload replaced), badge `1`.
   Clip a second page → badge `2`, two rows.
3. **Auto-drain:** start the gateway and wait ~1 min (or reopen the popup) → the
   queue drains, the section hides, the badge clears.
4. **Manual retry:** queue some clips offline, start the gateway, open the popup,
   press **Retry all** (and a per-row **Retry**) → those entries sync and disappear.
5. **Remove:** press a row's **Remove** → the entry is dropped; badge decrements.
6. **Unpaired backlog:** with entries queued, unpair (Options) → the badge still
   shows the backlog; entries don't drain until re-paired.
7. **Restart persistence:** queue offline, then disable+enable the extension (or
   restart the browser) → the queue and badge survive; it drains when the gateway
   returns.
8. **Not-queued errors:** while paired but mid-session token loss (or a 400) → the
   clip reports its error and is **not** queued.
9. Repeat 1–5 in Firefox.

## Manual verification — Connection management (Options)

1. **Unpaired state:** with no connection stored, open Options → the **pairing form**
   is shown (gateway URL + code + Pair); the Connection panel is hidden.
2. **Pair → paired panel:** complete a pairing → the form is replaced by
   *"Paired as "<label>" to <origin>, since <date>."* and an **Unpair** button.
3. **Persistence:** reload the Options page → it still shows the paired panel (state
   comes from the service worker, not the page).
4. **Unpair two-step:** click **Unpair** → it becomes *"Click again to confirm
   unpair"* with a **Cancel**; click **Cancel** → reverts (still paired); click
   **Unpair** twice → returns to the pairing form.
5. **Token never exposed:** with DevTools open on the Options page, confirm no
   bearer token appears in the DOM or in the `connection-status` message payload
   (only label/origin/pairedAt).
6. **Re-pair after unpair:** pairing again from the form returns to the paired panel.
7. **Queued clips survive unpair:** with offline clips queued (Slice 3), unpairing
   leaves them queued; after re-pairing they drain on the next flush.
8. Repeat 1–6 in Firefox.

## Manual verification — Quick clip (context menu + hotkeys)

Prereq: paired (Slice 1), gateway running. Reload the extension after building so
the context menus are re-registered.

1. **activeTab grant (do this first).** On a normal `https://` article, clip via the
   **context menu** (right-click → "Clip page to Nimbus") and then via the
   **hotkey** (`Alt+Shift+D`). Both must show the "Saved to Nimbus." toast. If
   either shows *"Nimbus can't clip browser system or store pages."* on an ordinary
   page, the `activeTab` grant did not apply for that entry point and `tab.url` came
   back empty — the manifest declares `activeTab` but deliberately not `tabs`, so
   this is the one thing unit tests (which fake `chrome.tabs.query`) cannot catch.
2. **Context menu — page:** right-click a page (no selection) → "Clip page to
   Nimbus" and "Show related in Nimbus" are offered → click
   the first → "Saved to Nimbus." toast; re-clip → "Updated
   in Nimbus.". Confirm it also lands in Nimbus (`nimbus search`).
3. **Context menu — selection:** select text → right-click → "Clip selection to
   Nimbus" → toast; the clipped body is the selection, not the whole article.
4. **Hotkeys:** `Alt+Shift+D` clips the page; with text selected, `Alt+Shift+S`
   clips the selection. Both show the same toasts.
5. **Nothing selected:** press `Alt+Shift+S` with no selection → "Select some text
   first." — nothing is sent to the gateway.
6. **Offline:** stop the gateway → quick-clip → "Saved offline — will sync when
   Nimbus is back." toast; the toolbar badge shows the pending count; restarting the
   gateway drains it (Slice 3 behaviour is unchanged).
7. **Unpaired:** unpair in Options → quick-clip → "Pair a browser first (Options)."
8. **Restricted page:** on `chrome://extensions` (no page script possible) →
   `Alt+Shift+D` → no toast; the toolbar badge flashes `!` for ~1.5s and then
   **returns to the queue count** (queue something offline first to see it restore
   to a number rather than blank).
9. **Toast lifecycle:** clip twice quickly → a single toast (not two stacked), its
   dismiss timer reset; the toast never appears in the page's own DOM tree
   (Shadow DOM) and does not shift page layout.
10. **No duplicate menus:** reload the extension a few times → each Nimbus
    item still appears only once in the context menu.
11. **Clicked tab wins:** open two windows; with window B focused, right-click a page
    in window A → the clip and its toast belong to the page in window A.
12. Repeat 1–10 in Firefox (`about:debugging` → reload the temporary add-on; check
    the shortcuts in about:addons → Manage Extension Shortcuts).

## Manual verification — Gateway rate limiting

Prereq: paired (Slice 1), gateway running. The gateway caps `POST /v1/clips` at
20 requests/min on a sliding window; the rate bucket is global across all
paired devices.

1. **Burst clip:** clip 25 distinct pages in under a minute.
2. **Queued responses:** the first ~20 save normally ("Saved to Nimbus"); the
   rest show "Nimbus is busy — queued, will retry shortly." in the popup
   status line and quick-clip toast; the popup queue section shows "Nimbus is
   busy" above those entries.
3. **Auto-drain:** the badge stops growing; the queue drains on its own within
   ~1–2 minutes, with no burst of failures in the gateway's audit log.
4. **Manual retry during pause:** with the queue paused (popup shows "Nimbus
   is busy"), press **Retry all** → it attempts immediately rather than
   waiting for the rate-limit pause to expire.

Note: When dev-loading the unpacked extension (not a store-shipped zip),
Chrome's 30-second minimum on alarm delays does not apply; retry timing
observed in dev mode will differ from the computed Retry-After. Verify pacing
with a shipped extension or configured interval for production accuracy.

## Manual verification — Page recognition (Phase C1)

Prereq: paired, gateway running. The gateway route is `GET /v1/items/resolve?url=`,
under a `resolve` token scope a browser paired before the gateway grew scopes will
not have — its header then correctly says the pairing needs the scope re-granted
(`nimbus clip scopes`). A gateway build with no resolve route at all 404s and the
header says *"This Nimbus gateway can't resolve pages yet."* To exercise the
resolved path reproducibly, run `bun run mock-gateway` and pair against
`http://127.0.0.1:8765` — its mock resolve route always returns a `found` item.

1. **Recognised, resolved:** open any GitHub PR (e.g.
   `https://github.com/acme/web/pull/482`) and press `Alt+Shift+O`.
   → The header reads `GitHub PR · acme/web #482` and names the resolved item.
   The Related lane is below it, collapsed/expandable.
2. **Sub-tabs still resolve:** navigate to the PR's *Files changed* tab and reopen
   the panel. → The header is unchanged; the client sends the address-bar URL
   as-is (it does no canonicalisation of its own) and the gateway's match ladder
   trims the sub-tab segment to find the PR, so the result may show as a
   closest, not exact, match.
3. **Unrecognised:** open any news article and press `Alt+Shift+O`.
   → *"Not a recognised Nimbus surface"*, and **the Related lane still renders**.
4. **Gateway down:** stop the gateway and repeat step 1. → The surface line still
   shows (recognition is local); the header reports it can't reach Nimbus.
5. **Self-hosted with a path prefix:** in Options → **Your sites**, add
   `https://corp.example/jira` as *Jira*. → A page at `/jira/browse/PLAT-9` is
   recognised as `Jira issue · PLAT-9`; a page at `/wiki/Home` on the same host
   is not — the built-in `/wiki` prefix belongs to Confluence on
   `*.atlassian.net` only, and a product's built-in hosts never widen what a
   user's own entry matches.
6. **Two products, one self-hosted host:** add `https://corp.example/wiki` as
   *Confluence* alongside the Jira entry above. → `/wiki/spaces/ENG/pages/1/Title`
   is `Confluence doc · ENG/1` and `/jira/browse/PLAT-9` is still
   `Jira issue · PLAT-9`; neither claims the other's paths. Longest matching
   prefix wins, which is the same rule that splits Confluence from Jira on
   `*.atlassian.net`.
7. **Case sensitivity:** add the same instance as `/Jira` instead. → Pages under
   `/jira` are **not** recognised. This is deliberate: the prefix is carried
   verbatim into the resolve key.
8. **Recognition works before any grant:** with no origin granted, steps 1–5 all
   still work — the `Alt+Shift+O` gesture supplies `activeTab`.
9. **Grant / revoke, in BOTH Chrome and Firefox:** click **Grant page access** on
   a row. → The browser's permission prompt appears; accepting flips the row to
   **Revoke page access**; declining leaves it on **Grant** with the status
   *"Page access was not granted."*; **Revoke** flips it back. Run this on both
   targets — the prompt and its gesture rules are the browser's, not ours, and a
   grant that silently resolved `false` on one would otherwise only show up in
   the wild.
10. **Shared-host note:** add two prefixed entries on one host (`/jira` and
    `/jenkins`), grant, then revoke one. → The status names the sibling origin the
    revoke also affects (grants are per host, not per prefix).

**Known limitation, confirm rather than fix:** on a client-side (SPA) navigation
— clicking from one PR to another without a page load — an open panel keeps
describing the page it was opened on, and says "You've moved on." with a
**Re-read page** button. Press it to correct the panel.

## Manual verification — Targeted fetch (C3.1)

Prereq: paired, gateway running, a token scoped with `fetch` (grant it if
needed: `nimbus clip scopes <label> --set clip,briefs,resolve,fetch`, replacing
`<label>` and the list with your device's real name and current scopes — see
`nimbus clip status`), and at least one connector (e.g. GitHub) configured on
the gateway.

1. **Recognised, unindexed, fetchable:** open a GitHub PR the gateway's index
   has never seen and press `Alt+Shift+O`. → The header reads "Not indexed."
   with a **"Fetch this from GitHub"** button. Click it, then **Send** on
   the preview. → The header shows
   "Fetching from GitHub…", then settles into the `resolved` state naming the
   item once the gateway answers `indexed` and the panel re-resolves. Reopen the
   same page's panel — the item now resolves without a fetch button.
2. **Not configured:** repeat step 1 against a service with no connector
   configured on this gateway. → "No <Product> connector is configured on your
   gateway." with **no button** — this is terminal, unlike a retryable error.
3. **403 with only `resolve` granted:** scope a token with `resolve` but not
   `fetch` (`nimbus clip scopes <label> --set clip,briefs,resolve`), open a
   recognised, unindexed page, click Fetch, then **Send**. → "This pairing can't fetch
   pages yet." plus a pasteable `nimbus clip scopes <label> --set
   clip,briefs,resolve,fetch` command built from the gateway's own 403 response
   (your real device label and full scope set) — not the `resolve`-scope
   guidance from the page-recognition checklist above (a different scope, a
   different fix), and not a literal `<label>` you have to edit by hand.
4. **One fetch per panel:** after a fetch lands (step 1) or is declined
   (steps 2–3), the button never reappears for that same panel instance, even if
   you trigger a recovery re-resolve that comes back as another miss. Close and
   reopen the panel to get the offer back.
5. **Rate-limited → Try again → success:** trigger a fetch while the gateway's
   fetch route is itself rate-limited (e.g. fire several fetches back to back,
   or use `bun run mock-gateway` if it can simulate a `rate_limited` status) →
   the header reads "Rate limited — try again shortly." with a **Try again**
   button. Click it, then **Send**. → A second fetch goes out and, once the gateway allows it,
   settles normally (Fetching… → resolved). This is the one path where a second
   outbound fetch is deliberately permitted: `rate_limited` means nothing was
   sent the first time, unlike `timeout` (step 4's recovery), so retrying here
   is exactly as safe as the first attempt.
6. Repeat 1–3 in Firefox.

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
   placeholder, and not the `resolve`/`fetch` guidance from the checklists
   above (a different scope, a different fix).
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
manual check (above) found the hard way — the same reasoning applies here.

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

## Manual verification — Ambient surfacing (Phase C1.3)

Prereq: paired, gateway running. Nothing here is unit-testable end to end — the
cue is injected into a real page, same as the panel/toast/capture surfaces
above. `bun run mock-gateway` (pair against `http://127.0.0.1:8765`) makes step
1's "indexed" case reproducible, same as the page-recognition and targeted-fetch
checklists above.

1. **Grant, then switch on:** Options → **Grant page access** on the
   `github.com` row (this row exists as of this release — see the C1.4 note
   below), then tick **Surface automatically**.
2. **Cue on a hit:** open an indexed pull request. Within a second a cue appears
   top-right naming it. Click it: the panel opens on that same item, and the
   cue disappears.
3. **Same item, no re-cue:** reload the same PR. No cue.
4. **Different item, new cue:** navigate (in the same tab) to a different
   indexed PR. A cue appears.
5. **Sub-tab is the same item:** switch to that PR's **Files** tab. No second
   cue — `sameItem` (product + kind + ref) treats it as unchanged.
6. **Miss is silence:** open a PR Nimbus has never indexed. Nothing appears at
   all.
7. **Toggle off:** untick **Surface automatically**, reload an indexed PR.
   Nothing appears.
8. **Revoke turns it off too:** re-tick the toggle, then revoke page access.
   The toggle greys out (never shows ticked-but-disabled) and no cue appears.
9. **Background tabs stay silent:** middle-click three PRs into background
   tabs. No cue in any of them until you focus one and navigate.
10. **A cue survives a tab switch:** open a PR, then quickly switch tabs and
    back. The cue is there when you return — the active-tab check runs only
    before the resolve, not after.
11. **Restricted page:** on `chrome://extensions` or another restricted page,
    nothing appears, and no error surfaces anywhere.
12. **Gateway down:** stop the gateway, then open an indexed PR. Nothing
    appears — silence, not an error toast.
13. Repeat steps 1–4 in Firefox.

**C1.4 note:** before this slice, `github.com`, `gitlab.com`, `bitbucket.org`
and Jira Cloud had no row in **Your sites** at all — only the user's
own self-hosted entries did — and since the Grant button lives on a row, there
was no way to grant page access to them. They're now listed alongside the
user's entries, each with its own grant/revoke and toggle, and no Remove
button (they aren't the user's to delete).

## Manual verification — Panel entry points (C1.5)

Prereq: paired, gateway running, a recognised page available (any GitHub/GitLab/
Bitbucket PR, Jenkins build or Jira issue works). Reload the extension after
building so the context menu is re-registered.

1. Right-click a normal page → **Show related in Nimbus** appears; clicking it
   opens the panel.
2. Right-click a page in a **non-focused** window → the panel opens in *that*
   tab, not the focused one.
3. On `chrome://extensions` → the entry either does not appear or does
   nothing; no error surfaces.
4. Options stage 2 lists every command (four, with the palette) with their real bindings.
5. Deliberately rebind `Alt+Shift+O` to something else in the browser's
   shortcut settings → Options reflects the change on reload.
6. Unbind it entirely → Options shows **Not set**, and the context-menu route
   still opens the panel.
7. Repeat 1–6 in Firefox, confirming the hint names `about:addons` rather than
   the Chrome path.

## Manual verification — Service lanes (C2.3)

**Steps 1–4, 7 and 8 run on every PR** (`test/e2e/service-lanes.e2e.ts`), so this
pass is no longer outstanding for them — the summary form folded into "Manual
verification — Setup that works" below (item 8) is now redundant with the
suite for those same six steps; it stays as a quick human sanity check, not as
the thing that proves the slice works. Steps 5 and 6 still need a human pass —
see their own notes below.

Prereq: paired, gateway running, a token scoped with `agents` (`resolve` and
`fetch` are not required — a service lane needs neither, see
"Item lanes vs. service lanes" in [The agent lanes](./architecture/agent-lanes.md)). `bun run mock-gateway`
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
   known limitation, not fixed here — see
   "Item lanes on an issue or an incident (Phase C6)" in [`lanes-by-page.md`](./architecture/lanes-by-page.md). Record what you actually see; do not change client code
   to hide it.
5. **The miss:** open a Jira issue that is NOT indexed. → one honest "this
   page is not in your index" per lane, from the existing `not_resolved`
   copy — never an empty answer.
6. **The negative check — Confluence and CircleCI:** open the Confluence page,
   then separately the CircleCI pipeline. → neither offers any item lane:
   Confluence by design (upstream F8 — no graph entity for a `type: "page"`
   item; see "Item lanes on an issue or an incident" in [`lanes-by-page.md`](./architecture/lanes-by-page.md)),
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
   not a misconfiguration; see the C7 design's §4.5 note on it.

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

## Manual verification — Deploy readiness (C10)

**Every numbered step except 4 and 6 runs on every PR**
(`test/e2e/deploy-readiness.e2e.ts`), so this pass is not outstanding for the
client half. What it cannot prove is a real `GET /v1/preflight/deploy` answer
— the mock returns exactly the fixture a scenario hands it, never a real
preflight computation over a real index.

Prereq: paired, gateway running, page access granted on a repo you have bound
or want to bind. The verdict's route (`preflight/deploy`) is on the gateway's
public read-only table — no scope, no re-pairing, no `nimbus clip scopes`.
The page's branch rides on the resolve answer the panel already has
(`item.branch`, gateway v10.13.0+, under `resolve`); without it the section names
the branch it fell back to, or says CI was not checked. Step 3's
seeding is the exception: `services/resolve` is
a bearer read under the `resolve` scope, so a browser paired before scopes
existed gets the pasteable `nimbus clip scopes` line there, and the bind form
keeps its guess until the owner grants it.

1. <!-- e2e:deploy-bind --> On a pull request or a build page whose repo has no
   service binding yet, the deploy-readiness section — headed **Deploy
   readiness**, below Related and below every agent lane, on `pr` and `build`
   surfaces only, never on a dashboard, an issue, a doc or a source file —
   renders an editable input seeded with a guess — the repo's last path
   segment — never a silent auto-bind. Typing a Nimbus service id and
   submitting saves the binding **only if the gateway recognises it**: an id
   the gateway calls unknown (a 400, or `unknown_service` on every check from a
   gateway older than v11.23.2) is refused, with the input
   left in place to retype. On success, the same section repaints in place
   with the verdict — no page refresh, no re-opening the panel.
2. <!-- e2e:deploy-verdict --> On a repo that already has a binding, the
   section renders the verdict directly. `verdict: "ok"` reads as clear to
   deploy; `verdict: "warn"` names how many things need a look, broken down
   per check (active P1 incidents, failing CI runs, merge conflicts) — **never**
   a bare count with no explanation when every check reports a gap instead
   (that combination means "could not evaluate", not "all clear", and the
   section says so in words, not a checkmark). Every finding that carries a
   `url` — an incident, a CI run, a pull request — renders its title as a
   clickable link; one that carries none renders as plain text, never a raw id.
3. <!-- e2e:c10-3-bind-seeded --> <!-- e2e:c10-3-bind-ambiguous --> On a repo
   `GET /v1/services/resolve` (C10.3) names, the bind form's seed comes from the
   gateway's own answer, not the slug guess: a repo one service claims is
   pre-filled with that service's id; a repo more than one service claims
   offers a candidate button per service, and clicking one rewrites the input
   before the user ever submits. A repo the route does not recognise, or a
   gateway too old to have it, falls back to the guess exactly as before — this
   route's absence changes nothing visible.
4. **(human — needs a real gateway with a real repo indexed.)** Confirm the
   `target_ref` ladder against a live checkout: on a gateway at v10.13.0 or
   later, open a PR or build page whose indexed item carries a branch and
   confirm the verdict checked that branch (no "doesn't know this page's branch"
   caveat); then one whose item has none (or a gateway older than v10.13.0) and
   confirm the section names the binding's `defaultBranch`, or says CI was not
   checked. The mock's resolve fixture carries `item.branch` whether or not a real
   index would, so only a real gateway can show which items have one.
5. <!-- e2e:deploy-risk --> <!-- e2e:deploy-risk-escalated --> (C11.1) On a
   gateway whose preflight answer carries the advisory `risk` block — there is
   no version floor; the block's presence is the signal, and an answer without
   it renders exactly as before — the section shows **Risk right now:**
   with the level, the gateway's reason verbatim, and one row per factor under
   the three checks. A factor the gateway could not evaluate reads "not enough
   data", never "low", and nothing in the block is a link. The verdict above it
   is unchanged by the risk, except when the gateway escalated it: a `warn` with
   every check clean then reads "No blockers found for `<id>`, but deploy risk
   is … right now — your gateway is set to warn at …", never "0 things to look
   at".
6. **(human — needs a real gateway.)** Set `[preflight.risk] fail_at = "elevated"`
   in the gateway's `nimbus.toml`, open a pull request on a bound repo, and
   confirm a real risk block renders with four factors; on a moment the gateway
   scores elevated or higher with clean checks, confirm the verdict names risk.
   The mock serves the fixture it is handed and never computes a risk.

## Manual verification — Pre-review on pull requests (N8.1)

**Steps 1–3 run on every PR** (`test/e2e/prereview.e2e.ts`). What they cannot
prove is a real `POST /v1/prereview` answer — the mock returns exactly the
status and body a scenario hands it, never a brief computed over a real index.

Prereq: paired, page access granted on a forge you have indexed. The route is a
bearer-authed read over POST under its own `prereview` scope — not `agents` — so a
browser paired before that scope existed gets the grant hint in step 2 until
the owner runs `nimbus clip scopes`. There is no version floor: the route's
presence is the capability signal.

1. <!-- e2e:prereview-brief --> On a pull request the index holds, open the
   panel. Once the header has resolved, a section headed **Pre-review** appears
   on `pr` pages only: a size line ("Changes N lines — larger than P% of …"),
   the areas that usually change together, each with its example pull requests
   as links, your past review notes on this code with the words that recur in
   them, and any gaps the gateway reported.
2. <!-- e2e:prereview-scope-hint --> [With a device label `scopeCommand`
   vouches for; a label it refuses gets the generic guidance instead of a
   command. The Options toggle that brings the hint back is not driven.] On a
   browser without the `prereview` grant, the section reads
   "Pre-review needs a separate grant.", with **How to grant it** disclosing the
   pasteable `nimbus clip scopes … prereview` command and a **Don't show this
   again** button. Pressing it hides the section, and closing and reopening the
   panel keeps it hidden. Options can bring the hint back.
3. <!-- e2e:prereview-old-gateway --> Against a gateway without the route (a
   plain 404), the panel shows no Pre-review section at all — no heading, no
   error line.
4. **(human — needs a real gateway with a pull request indexed and the
   `prereview` grant.)** Open a real pull request and confirm the brief renders
   as in step 1 — the proof that the real gateway's payload still passes the
   client's guard, which the e2e only proves against the mock's fixture.
5. **(human — needs a real gateway paired without the `prereview` grant.)**
   Confirm the real 403 body produces the hint and command of step 2; run the
   command, close and reopen the panel, and confirm the brief appears without
   re-pairing.

## Manual verification — Incident records (N8.2, N8.7, N8.8)

**Steps 1–6 run on every PR** (`test/e2e/incident-record.e2e.ts`). What they
cannot prove is a real `GET /v1/incidents` answer — the mock returns exactly the
status and body a scenario hands it, never a record assembled over a real index.

Prereq: paired, page access granted on your PagerDuty host (and, for steps 5
and 10, on `*.sentry.io` or your self-hosted Sentry, added in Options; for steps
6 and 11, on `getmontecarlo.com`). The route is a
bearer-authed read under its own `incidents` scope — not `data` — so a browser
paired before that scope existed gets the grant hint in step 2 until the owner
runs `nimbus clip scopes`. There is no version floor: the route's presence is
the capability signal. Monte Carlo pages are the exception that has a floor all
the same: the gateway stores a Monte Carlo alert's page only from v12.9.0, so
on v12.8.0 every Monte Carlo page reads as not indexed.

1. <!-- e2e:incident-record --> On a PagerDuty incident the index holds, open
   the panel. A section headed **Incident record** appears on incident pages
   (and Sentry issue and Monte Carlo alert pages, steps 5 and 6) only: the
   incident's headline, status and service, what changed before it
   (deployment, pull request and CI run as links), incidents open at the same
   time, earlier incidents on the service, and any gaps the gateway reported.
2. <!-- e2e:incident-scope-hint --> [With a device label `scopeCommand`
   vouches for; a label it refuses gets the generic guidance instead of a
   command.] On a browser without the `incidents` grant, the section reads
   "The incident record needs a separate grant.", with **How to grant it**
   disclosing the pasteable `nimbus clip scopes … incidents` command and a
   **Don't show this again** button. Pressing it hides the section, and closing
   and reopening the panel keeps it hidden.
3. <!-- e2e:incident-old-gateway --> Against a gateway without the route (a
   plain 404), the panel shows no Incident record section at all — no heading,
   no error line.
4. <!-- e2e:incident-data-gate --> Against a gateway older than the `incidents`
   scope, which refuses with `required: "data"`, the panel stays silent: no
   section and no prompt to grant `data`.
5. <!-- e2e:incident-sentry --> On a Sentry issue — or any page under it, such
   as one event at `…/issues/<id>/events/<eventId>/` — the header reads
   **Sentry issue · `<id>`**, the Incident record section appears as in
   step 1, and the lanes are an issue's: no "Who’s on call and what changed".
   The gateway is asked about the issue's own URL, never the event's.
6. <!-- e2e:incident-montecarlo --> On a Monte Carlo alert —
   `https://getmontecarlo.com/alerts/<uuid>`, or any page or query under it,
   such as the `?utm_source=webhook` link a Monte Carlo notification carries —
   the header reads **Monte Carlo alert · `<uuid>`** in lower case, the
   Incident record section appears as in step 1, and there is no "Who’s on call
   and what changed". The gateway is asked about the alert's own URL with its
   UUID in lower case, whatever case the address bar shows.
7. **(human — needs a real gateway with a PagerDuty incident indexed and the
   `incidents` grant.)** Add the grant with
   `nimbus clip scopes <label> --set clip,briefs,incidents` (keep the scopes the
   device already has), open a real incident and confirm the record renders as
   in step 1 — the proof the real payload passes the client's guard, which the
   e2e only proves against the mock's fixture.
8. **(human — needs a real gateway paired without the `incidents` grant.)**
   Confirm the real 403 body produces the hint and command of step 2; run the
   command, close and reopen the panel, and confirm the record appears without
   re-pairing.
9. **(human — needs a real gateway older than the `incidents` scope.)** Open an
   incident page and confirm the panel shows nothing for the section and never
   suggests granting `data`.
10. **(human — needs a real gateway with Sentry synced, an issue the gateway
    assembled a record for, and the `incidents` grant.)** Open that issue on
    `<org>.sentry.io` (and, if you run one, on a self-hosted Sentry added in
    Options) and confirm the record renders as in step 5 — the proof that the
    page URL ladders onto the permalink the connector stored. An issue below the
    gateway's qualifying severity reads as not assembled, which is correct.
11. **(human — needs a gateway at v12.9.0 or later with Monte Carlo synced, an
    alert the gateway assembled a record for, and the `incidents` grant.)**
    Open that alert from a Monte Carlo notification link and confirm the record
    renders as in step 6 — the proof that the page URL ladders onto the page the
    connector stored. On a v12.8.0 gateway the same page reads as not indexed,
    which is expected.

## Manual verification — Delivery metrics (C10.2)

Needs a gateway at v7.19.0 or later for steps 1–2, and an older one (or the
mock with `/v1/metrics/stats` returning 404) for step 3.

1. <!-- e2e:dora-from-options --> With one service bound, open Options and press
   **DORA metrics**. The page opens on that service: four Delivery rows with a
   figure, `n=` and a trend line each, and two Activity rows whose figure reads
   "total · N of 13 weeks reported". A metric the gateway cannot compute shows
   "—" and says why — never a 0.
2. <!-- e2e:dora-from-panel --> On a pull request whose repository is bound,
   open the panel. Under Deploy readiness's verdict, press **Delivery metrics
   for `<id>` →**; the page opens on that service.
3. <!-- e2e:dora-old-gateway --> Against a gateway without the trend route, the
   page shows "Trends need a newer Nimbus gateway." once, draws no trend lines,
   and still shows every headline figure.
4. Unpair the browser (Options → Unpair this browser) and open
   `dora.html?service=<id>` directly. The page says the browser isn't paired
   yet and offers **Open Options to pair** — never "Can't reach your Nimbus
   gateway."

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

## Manual verification — Setup that works (discovery, connection health, the trust panel)

Prereq: a Nimbus gateway available to start/stop on demand. Step 1 needs a
fresh, never-paired profile; steps 2–6 need to be able to stop and restart the
gateway. Step 8 folds in the Service lanes (C2.3) manual pass above — its
steps 1–4 now run on every PR (see that section), so this is a quick human
sanity check alongside the suite, not the thing that proves the slice works.

1. Load unpacked in Chrome. On a fresh profile, Options shows stage 1 active
   and 2–3 dimmed.
2. With the gateway stopped, press **Find my gateway** → "No gateway found",
   URL field still editable.
3. Start the gateway, press it again → the URL fills in.
4. Pair. Stages 2 and 3 open; the health line names the origin.
5. Clip a page, reopen Options → the health line reports the last clip.
6. Stop the gateway, reopen Options → "Can't reach …", and stages 2 and 3 are
   **still usable** (confirm Unpair is clickable).
7. Repeat 1–6 in Firefox.
8. **C2.3 backlog:** on a GitHub/GitLab/Bitbucket/Jira/Jenkins dashboard,
   confirm the three service lanes render and answer, and that the ambient cue
   stays silent there. See "Manual verification — Service lanes (C2.3)" above
   for the fuller version of this pass.

## Manual verification — Show what leaves (1.3 / C4.2)

Prereq: paired, and a gateway you can watch the request log of (or a proxy) —
several steps assert that **nothing was sent**, which only the gateway side can
confirm.

The clip preview (popup):

1. On an article page, open the popup and press **Clip page**. The payload
   appears *before* anything is sent: Title, URL, Mode, Tags, and a body
   excerpt with a length. Confirm the gateway logged **no** request yet.
2. Press **Cancel** → still nothing sent, and the popup is usable again (you
   can immediately clip once more).
3. Press **Clip page** → **Send**. Exactly one clip lands, and the status
   reports it as before.
4. Type tags first, then clip → the preview lists those tags. With no tags it
   reads **none**, not a blank.
5. On a long article, check the excerpt is cut but the reported length is the
   **whole** body — the number is bigger than the text shown.
6. Repeat 1 and 3 with **Clip selection**: the preview says `selection` and
   shows the selected text.
7. Confirm the preview contains no token: DevTools → inspect the popup DOM.

The off switch:

8. Options stage 4 → uncheck **Show me the payload before sending…**. Reopen
   the popup and clip → it sends straight away, as it did before this slice.
9. Re-check it → the preview is back. Reload Options and confirm the checkbox
   still reflects the stored value.

The fetch preview (panel) — this one has **no** off switch:

10. On a fetchable-but-not-indexed item (see "Targeted fetch (C3.1)" above),
    open the panel and press **Fetch this from …**. The panel names Service,
    Type and Address. Confirm the gateway logged **no** `/v1/items/fetch`.
11. Press **Cancel** → nothing sent, **and the Fetch button still works**.
    Press it again → the preview reopens.
12. Press **Send** → exactly one fetch, then the re-resolve, as before.
13. Force a `rate_limited` outcome and press **Try again** → it opens a fresh
    preview rather than re-sending, and step 12's behaviour repeats.
14. Repeat 1, 3, 10 and 12 in Firefox.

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

## Manual verification — Related lane (richer rows)

This is the first checklist section to carry all three coverage labels a step
can have, so later suites follow its lead: a step marked `<!-- e2e:<id> -->` is
asserted by the e2e suite and runs in CI; **(human — reason)** can never be
automated, and the reason says why; **(not yet automated — reason)** is
automatable but has no suite covering it yet, and the reason names what would.

Prereq: paired, gateway running, a resolved GitHub pull request available.

1. <!-- e2e:related-lane-1 --> Open the panel on any page — Related renders
   whether or not the page is recognised (see "Lanes that take an input" step
   4 for why): every hit the gateway returns is rendered as a row — none
   dropped client-side.
2. <!-- e2e:related-lane-2 --> Each row has a kind chip.
3. <!-- e2e:related-lane-3 --> Each row has an "Updated …" line.
4. <!-- e2e:related-lane-4 --> Rows group under a service heading with a count.
5. <!-- e2e:related-lane-5 --> The preview line is prose from the item, not its
   title repeated.
6. **(human — host filtering is a GATEWAY behaviour this repo does not own: it
   belongs to the gateway repo's own suite, not to a client harness whose mock
   stands in for that gateway).** Related shows items *from github.com* — the
   host filter that used to hide them is working.
7. **(not yet automated — the mock's `/v1/clips/related` route is
   deliberately unconditional on the query (see step 6 above), so "the
   results must change" has nothing to change against; input-lanes.e2e.ts's
   intent hook can already drive the gesture, this just needs a
   query-aware related route in the mock to answer differently).** Select a
   phrase and run *What's related to this?* — the results must change, and
   the PR you are on must not appear among them.
8. **(human — a design judgement, not an assertion).** Note whether the groups
   are mostly one row each: if they are, the headings are noise and grouping
   should be dropped from the lane rather than tuned (see "Grouping by service
   never reorders relevance" under "What the related lane asks about" in
   [`recognition.md`](./architecture/recognition.md)).

## Manual verification — Capture as the last resort (C3.2)

Prereq: paired, gateway running. `capture-in-page.ts` — like the popup/options
DOM and the SW glue — IS unit-tested through jsdom (`test/unit/capture-in-page/`,
`test/unit/popup/`, `test/unit/options/`, `test/unit/service-worker/`). What this
checklist covers is what jsdom cannot: the real browser, the real injected
bundle, and the real extension plumbing.

1. <!-- e2e:capture-1 --> On a real page Nimbus does not recognise (an
   internal wiki, a vendor console), open the panel. It offers to capture the
   page. Click it.
2. <!-- e2e:capture-2 --> Confirm the copy is labelled as yours: the terminal
   *"Saved a copy of …"* line. This page never reaches resolve (see step 4),
   so this line — not a captured header — is the honest signal here.
3. <!-- e2e:capture-3 --> On a **recognised** page (a self-hosted instance the
   gateway cannot fetch, e.g. a `not-configured` connector) run the same
   capture, then close and reopen the panel. → It still shows the captured
   header — the durability is real, because a recognised page's resolve
   reaches the gateway again on reopen and gets the same `web_clip` item back.
   **[The e2e seeds `resolveDefault` with an already-captured item, so resolve
   answers "captured" from the very first open — it proves only the header's
   durability across a reopen, not that a real capture is what produced that
   item. That a capture actually populates this state needs a real index —
   see step 5.]**
4. <!-- e2e:capture-4 --> Repeat on the **unrecognised** page from step 1:
   close and reopen the panel. → No durable header — the page never reaches
   resolve at all, so reopening shows the ordinary `unrecognised` state. The
   one honest signal that the copy was saved is the terminal *"Saved a copy
   of …"* line shown right after step 2's save; confirm it appeared then, not
   that it persists across a reopen.
5. Run **Update this copy** on a captured header. → The gateway reports
   `updated`, and `nimbus search` (or the Nimbus app) shows one item for that
   page, not two. **(human — asserts against a real index; a mock cannot
   honestly stand in for "one item, not two")**
6. <!-- e2e:capture-6 --> Navigate an SPA away from the panel's pinned page,
   *then* click the capture offer → the panel refuses with `url-changed`
   before ever injecting `capture.js`, rather than filing the new page's
   content under the old address. **[This is the PRE-injection guard
   (`captureTab`, `capture-tab.ts`) — the tab has already moved by the time
   the click reaches the worker. The separate MID-capture guard
   (the second check in `capture-tab.ts`, catching a route change *during* the injected
   capture's own round trip) is not reachable this way; it is covered by
   `test/unit/capture-tab.test.ts` instead.]**
7. <!-- e2e:capture-7 --> In Options stage 4, switch the 1.3 preview off, then
   repeat step 1. → The offer button is replaced by a status line (*Saving to
   Nimbus…*), and the run ends on the terminal *"Saved a copy of …"* line —
   the same end state as step 2, because this is step 1's unrecognised page
   and it never reaches resolve. What this step proves is that the in-flight
   feedback does not depend on the preview being on: with the confirm step
   gone, *Saving to Nimbus…* is on-screen evidence that something is
   happening, before the terminal line supersedes it. (*Capturing this
   page…*, the line shown before *Saving to Nimbus…*, is step 8's claim, not
   this one's — see its own marker below.)

   **(not yet automated — repeating this on step 3's recognised page, where
   the captured header settles at the end instead of the terminal line, needs
   a second scenario/page combination this suite does not yet drive).** Repeat
   once on step 3's **recognised** page to see the other ending: there the
   captured header settles at the end, superseding the terminal line.
8. Confirm the *Capturing this page…* line appears too — immediately after
   clicking the offer, and before *Saving to Nimbus…*. **(not yet automated —
   this phase makes no request to the gateway at all: it is
   `chrome.scripting.executeScript` plus a local DOM read inside the tab, so
   nothing the mock gateway can hold open makes it observable; it would need
   a deliberate delay hook inside `capture-in-page.ts`/`capture-tab.ts`
   itself, not the mock)**
9. <!-- e2e:canonical-1 --> On a page whose `<link rel="canonical">` points at
   another origin (or edit one in via devtools), open the popup and clip. The
   preview shows no **Canonical URL** row and a **Note** saying the
   declaration was ignored; the clip is filed under the address bar URL.
   **[The e2e drives this through the panel's last-resort capture offer
   (same entry point as step 1), not the popup — the two share the exact
   same preview machinery (`shared/preview.ts`/`preview-view.ts`), so a
   rejected declaration renders identically either way.]**
10. <!-- e2e:canonical-2 --> Set the page's canonical to `/some/path` in
    devtools and clip: the preview's **Canonical URL** row shows the full
    `https://host/some/path`, not `/some/path`. **[Same substitution as
    above: driven through the panel's capture offer.]**
11. Open the panel on the same page as either step above — its related lookup
    uses the same resolved value, so it must not disagree about which page
    you are on. **(not yet automated — no suite cross-checks the panel's
    related request against the capture preview's resolved canonical on one
    live page; `test/unit/panel-in-page/` covers the panel's own
    resolution in isolation, and `test/e2e/canonical.e2e.ts` only exercises
    the capture preview)**
12. <!-- e2e:metadata-1 --> On a page carrying `<meta name="author">`,
    `og:site_name`, `article:published_time`, `og:image` and an `<html lang>`,
    clip it: the preview lists **Author**, **Published** (as a calendar day),
    **Site**, **Language** and **Lead image**, with a relative image
    absolutised against the page's own origin — and the body the gateway
    receives carries the same five under `source`. Needs the **gateway release
    that added it, 2.12.0**, or later for them to be stored (a floor from an
    old release line — the gateway's own version has since passed **7.8.1**);
    an older gateway accepts the clip and drops them with no error. **[Same
    substitution as steps 9–10: driven through the
    panel's capture offer, which shares `shared/preview.ts` with the popup.]**
13. <!-- e2e:capture-shape --> On a page with a sidebar, open the popup and
    pick **Full page**, then clip: the clip is `article` mode and its body
    includes the sidebar's text but no script or hidden text; pick
    **Readable** and clip again: the sidebar is gone. Close and reopen the
    popup: the choice is remembered. Repeat the Full page clip in Firefox: the
    sidebar is kept, the script and hidden text are not. **[The e2e clips
    through the panel's Save a copy (Playwright cannot clip from the popup,
    whose active tab would be the popup itself) and checks the popup's memory
    separately; the Firefox repeat is human-only.]**

## Manual verification — Tag memory

1. <!-- e2e:tag-memory --> After clipping a few pages with tags from the
   popup, open the popup again: the tags you used appear as chips under
   **Tags**, most recent first. Type a few letters: only matching chips stay.
   Click one: it fills the field. Then open Options, stage 4, click **Forget
   tag history**: the status reads "Tag history cleared." and a reopened popup
   shows no chips. **[The e2e seeds the history from the service worker rather
   than recording it from a clip.]**
2. Not yet automated: clip a page with tags from the real popup, then reopen
   it: those tags are suggested. A clip sent by the hotkey or right-click menu,
   or the panel's *Save a copy*, records nothing. Repeat in Firefox: a popup
   clip's tags are suggested, and *Forget tag history* reports cleared.

## Manual verification — Video transcripts

Prereq: paired. The YouTube steps (2–10) are **(not yet automated — CI cannot
reach youtube.com; a suite would need a recorded copy of YouTube's watch-page
markup, which goes stale as fast as the selectors do)**. When one fails because
YouTube changed its markup, the fix is the `YT_SELECTORS` table in
`src/capture/youtube-transcript/panel.ts`, with the new check date.

Before the steps below, and before every release, run `bun run check:youtube`
(`scripts/check-youtube-live.mjs`; add `-- --channel=chromium` for the other
headless mode, and run each a few times: YouTube serves more than one layout).
It runs the reader itself against a live watch page in a headless Chromium and
covers the default read of steps 2 and 5, a re-clip, and a research brief
reading an open panel. It does not load the extension, so the popup wording,
the preview and Firefox stay with the steps below. It found, on 2026-12-25,
that YouTube had moved the transcript to another panel and every YouTube clip
was a bookmark.

1. <!-- e2e:video-transcript --> On a page whose only content is a `<video>`
   with a same-origin captions `<track>` (no article text), clip the page: the
   clip is `article` mode and its body is the cue text, with no VTT markup
   (`<v Speaker>` and the like are gone); the wire body carries no `transcript`
   field; afterwards the track's `mode` is back to `disabled`. **[The e2e saves
   through the panel's Save a copy (Playwright cannot clip from the popup), on
   the mock gateway's `/sample-video` fixture, in Chromium only; the preview's
   and the popup's transcript wording are covered by unit tests.]**
2. On a YouTube video that has a transcript, with the description collapsed
   and the transcript panel closed, click **Clip page** in the popup: the
   buttons stay disabled while the status reads "Clipping…" (a few seconds at
   most); the transcript panel opens and closes again and the description
   collapses again by itself; the result reads "Saved the video's transcript to
   Nimbus." and the item's text in Nimbus is what is said in the video, in
   paragraphs, with no timestamps. Clip again: "Updated the video's transcript
   in Nimbus.", with no 5 s wait — a re-clip of the same video in the same tab
   accepts the panel's segments it read last time. With preview on, the preview says "This is the video's
   transcript." and the Mode row reads `article (transcript)`.
3. Collapsed description: before clipping, check in DevTools that
   `#description #expand` has a non-zero size; right after it is clicked, the
   **Show transcript** button (`ytd-video-description-transcript-section-renderer
   button`) is present and laid out. If the button only appears later, the
   capture finds none and saves a bookmark — that is a selector or timing fix.
4. Segment selector: in DevTools, inside the open transcript panel, check which
   of the two segment selectors matches — the newer layout's
   `transcript-segment-view-model .ytAttributedStringHost` (the one live on
   2026-12-25) or `ytd-transcript-segment-renderer .segment-text` (last seen
   live on 2026-12-15); if neither matches, update the table. Note the panel's
   `target-id` too: `PAmodern_transcript_view`, none ("In this video") or
   `engagement-panel-searchable-transcript`.
5. With the transcript panel already open before clipping: the clip reads it,
   and the panel stays open afterwards.
6. A video with no transcript (transcripts disabled, or captions only in the
   player): the clip is a bookmark — "Saved as a bookmark." — not the page's
   comments or recommendations, in both the Readable and the Full page shape.
7. A long video (an hour or more): the preview carries "Nimbus keeps the first
   16,384 characters (about the first 20 minutes)." and its excerpt line ends
   "All of it is sent; Nimbus keeps the first 16,384."
8. In the same tab, clip one video, then click through to another video and
   clip again: the second clip is the **second** video's transcript, not the
   first one's and not a bookmark. YouTube may reuse the panel's segment
   elements between videos; if it does, the capture sees no new segments and
   saves a bookmark. Check the address too: with preview on, the second clip's
   URL row is the second video's address (`?v=` its own id), and so is the
   Nimbus item's — never the first video's, even if YouTube left the first
   video's `<link rel=canonical>` or `og:url` in the head.
   With the panel left **open**: clip one video, reopen its panel by hand,
   click through to another video with the panel still showing the first
   video's segments, and clip: the first video's text is never saved as the
   second's (the clip waits for the second video's segments, or saves a
   bookmark). This holds only for segments a clip has read in this tab: a panel
   opened by hand on the first video, never clipped, and carried open to the
   second, cannot be told apart from the second's (a stated bound) — note what
   YouTube does to the open panel on that navigation.
9. Open a video's transcript panel by hand, close it, then clip (with no
   earlier clip of that video in the tab): this is a stated bound — the
   segments the panel still holds were not read by a clip, so they count as
   stale, and the clip may wait about 5 s and save a bookmark. Note whether it
   does; if YouTube re-renders the segments on reopening, the clip is the
   transcript.
10. Watch whether YouTube **replaces** the transcript panel element while it
    loads (in DevTools, keep a reference to the panel and check `isConnected`
    after the segments appear). If it does, a clip must still finish well within
    5 s and save the transcript — the wait watches the panel's parent too, so a
    swapped panel is followed. Separately, click through to the next video
    while a clip waits: nothing is saved under the first video's address — the
    result is the new page's bookmark (or, from the panel's Save, "You've moved
    on — this panel is still about the page you opened it on.")
11. Open three YouTube videos in tabs, none with the transcript panel open, and
    ask a research brief over them from **Brief from open tabs…**: no tab's
    transcript panel opens and nothing in those tabs is clicked; a tab whose
    panel you had opened by hand before asking is read. **(not yet automated —
    CI cannot reach youtube.com)**
12. Repeat step 2 in Firefox. **(not yet automated — the e2e harness drives
    Chromium only)**
13. <!-- e2e:video-transcript-lang --> With Transcript language set to Hebrew,
    clip `/sample-video-multilang`: the clip is the Hebrew captions, its
    language is `he`, and each track's `mode` is back as found. **[The e2e
    sets the preference through extension storage and saves through the panel's
    Save a copy, in Chromium only.]**
14. **(human-only)** On a live YouTube video with a second caption language,
    and Transcript language set to that language: note which panel the
    transcript opens in. In the panels live on 2026-12-25 (the newer one and
    "In this video") there is no language menu inside the panel, so the clip
    is in the language YouTube shows, the panel is closed again, and nothing
    else on the page has moved: no settings list is left open. Only if YouTube
    shows the older panel, with a language menu in its footer: the clip is in
    the wanted language; the menu and the panel are back as found; a re-clip
    of the same video works; and with the panel already open, it stays open in
    its language.

## Manual verification — Hard pages

Prereq: paired. Default (Readable) capture shape.

1. <!-- e2e:hard-pages --> Clip each page of the hard-pages corpus: a plain
   article, and a blog post inside a `<main>` beside a related-posts sidebar,
   save the article, without the sidebar; an app shell with a long link sidebar,
   and an admin console whose only real paragraph is its legal footer, save their
   `<main>` — without the sidebar, without the footer — and the confirm step
   reads "No article found on this page. This is the page's main section." with
   the Mode row `article (main section)`; a dashboard with no marked section, a
   page whose `<main>` is thin, and one whose `<main>` is hidden each save the
   page's visible text ("… This is all of the page's visible text, menus
   included.", `article (whole page)`), never the hidden text; a page that
   renders its article a moment after the clip starts saves that article, and
   an app whose menu renders first and whose `<main>` fills in late saves the
   `<main>` once it has — in both, the content lands well after the capture was
   called, so only the settle wait saw it; an empty app shell saves the bookmark,
   whose body is the page's description. Three pages built from web components:
   a console whose `<main>` sits in an open shadow root saves that `<main>`,
   without its nav; an app with no `<main>` saves the page's visible text, its
   shadow text and the paragraph its slot places included and the light child no
   slot renders left out; a page with a widget in a closed shadow root saves its
   light text, never the closed root's. Three pages built from frames: a
   frameset console of a nav frame and a content frame saves both frames' text
   (the page's visible text), never its `<noframes>` fallback; an app whose
   `<main>` sits in a same-origin `srcdoc` iframe saves that `<main>`, without
   the top page's sidebar; a page embedding a frame from another origin (the mock
   gateway as `localhost`) saves its own text, never the frame's, once the frame
   is seen on screen. The wire body never carries `fallback`,
   and the run prints `capture success N/M`, naming any fixture that failed.
   **[The e2e saves through the panel's Save a copy (Playwright cannot clip from
   the popup) on the mock gateway's `/hard/<slug>` fixtures, in Chromium only;
   the popup's and the shortcut toast's wording are covered by unit tests.]**
2. On a real internal tool with no article — an admin console, a homegrown wiki
   page in an app shell, a dashboard — click **Clip page** in the popup: with
   preview on, the confirm step names the part it is about to send (main section
   or whole page) and the excerpt is the page's content, not its loading
   skeleton; the result reads "Saved the page's main section to Nimbus." or
   "Saved the page's text to Nimbus.", and clipping again reads "Updated …".
   Reload the page and clip at once, while it is still rendering: the clip waits
   (at most about 3 s) and saves the rendered content. Clip a real news article
   or blog post: it saves the article, with no notice and no wait, as before.
   Repeat in Firefox. **(human — needs a real internal tool, which CI cannot
   reach)**
3. On a page that keeps changing (a live clock or a ticker) with little text,
   clip with the hotkey: the toast arrives about 3 s later, once, with the page's
   text; on a page with an article, the toast arrives at once, as before.
   **(not yet automated — a suite would need a fixture that mutates without end
   and a timing assertion loose enough not to flake on a shared runner)**
4. **(human — the e2e harness is Chromium only)** In Firefox, with the mock
   gateway running (`bun run mock-gateway`), open `/hard/frameset-console` and
   `/hard/iframe-app` on it and click **Clip page** with preview on: the confirm
   step reads "whole page" (`article (whole page)`) for the frameset, with
   `CONTENT-MARK` and `NAV-MARK` in the excerpt, and "main section"
   (`article (main section)`) for the iframe app, with `MAIN-MARK` in the excerpt
   and no `SIDEBAR-MARK`. Then open `/hard/cross-origin-frame` and clip it the
   same way once its embedded widget shows `FOREIGN-MARK`: the excerpt has
   `PAGE-MARK` and never `FOREIGN-MARK`. That frame is the mock gateway as
   `localhost`, a host the extension holds permission for, so Firefox can hand
   the content script its document; only the origin check keeps it out. Firefox
   reads a frame's document through Xray wrappers, which this step is the only
   check of.

## Manual verification — PDF capture

Needs gateway v12.8.0 or later (Nimbus#2432) and a browser with the `pdf`
scope (`nimbus clip scopes`). Steps 1–8 are "not yet automated — Playwright cannot
clip from the popup or press a hotkey"; steps 9–12 are human-only, because no e2e
can drive a PDF viewer.

1. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   open a public PDF in Chrome and click **Clip page**: the status reads "Saved
   PDF text to Nimbus (N pages)." and the button becomes **Update clip**. Clip it
   again: "Updated PDF text…". With the preview on, a confirm shows the URL first.
   With the hotkey, the toast says the same.
2. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   open an arXiv `/pdf/<id>` URL in Chrome and in Firefox. Chrome clips as above.
   In Firefox Clip page shows the old error and a **Clip as PDF** button (click it
   and the clip proceeds); Clip selection shows the old error only. The Firefox hotkey shows only the toolbar badge.
3. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   a PDF behind a sign-in: "This PDF needs a sign-in." followed by "Saved as a
   bookmark."
4. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   a scanned PDF: "This PDF has no text to read (it may be a scan)." plus the
   bookmark line.
5. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   against an older gateway (no route): "Your Nimbus doesn't read PDFs yet —
   updating it adds PDF text." and a bookmark.
6. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   without the `pdf` scope: the line says Nimbus needs the pdf permission and the
   popup shows the `nimbus clip scopes` command; the hotkey toast tells you to use
   the toolbar button. A bookmark is saved either way.
7. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   open a local `file:` PDF and clip: "Nimbus can only clip PDFs from the web, not
   ones saved on this computer." Nothing is saved. **Clip selection** on a web PDF
   says to use Clip page.
8. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   clip a slow PDF (one that takes over 25 s to download) in Chrome and in
   Firefox. Expect the timeout line ("Nimbus didn't answer in time — the PDF may
   still be saved; check again in a minute.") and the item to appear in Nimbus
   shortly after. Chrome stops a service worker whose `fetch()` takes over 30 s,
   so the client gives up at 25 s; Firefox event pages have their own idle rules,
   so record what happens there.
9. **(human — no e2e can drive a PDF viewer)** In Chrome, open a public PDF and
   open the panel (the panel hotkey or the ambient cue). Click **Save**: a
   confirm shows the PDF's URL; click **Send** and the header re-resolves to a
   saved copy ("Update this copy" from then on). Check the item in Nimbus holds
   the PDF's text, not the URL.
10. **(human — no e2e can drive a PDF viewer)** In Chrome on a PDF tab, open the
    command palette and run the clip: the toast says the PDF text was saved, as
    the hotkey does. On a local `file:` PDF the palette's clip says only web PDFs
    can be clipped and saves nothing.
11. **(human — no e2e can drive a PDF viewer)** On a PDF behind a sign-in, Save
    from the panel: the panel says the PDF needs a sign-in and that it saved a
    bookmark, and stays on that line. Without the `pdf` scope, Save shows the
    `nimbus clip scopes` command.
12. **(human — no e2e can drive a PDF viewer)** The `isTrusted` check. With the
    panel open on a PDF tab, run a synthetic `.click()` from DevTools on the
    panel's Save, then on the confirm's Send: nothing happens and nothing is
    sent. A real click works. This is the one condition of the content-script
    exception only a real Chrome PDF viewer can prove. In Firefox the panel and
    the palette do not open on its PDF viewer; that is unchanged.

## Manual verification — Research briefs

**Needs a REAL gateway, and this checklist is mostly unverifiable without one.**
`scripts/screenshots/mock-gateway.ts` now forwards the real POST body to its five
`/v1/briefs` routes and echoes back real `expected`/`received`/`accepted` counts
(see "Manual verification — Passages as brief sources" below for what that lets
an e2e prove), but it enforces none of the gateway's own business rules — no
caps, no `413` refusals, no `briefs_busy`, no disabled-seam distinction beyond a
fixed 404. A pass against the mock is still not evidence for any of the four
caps, the two `413` details, `briefs_busy`, or the disabled-seam 404. Enable the
gateway's briefs seam first for those.

1. Open three tabs on a host you have granted page access to, open the brief page
   from the popup's **Brief from open tabs…**, tick all three.
2. Pick a suggested question. Confirm the preview names **all three** sources
   individually and states that synthesis may be local or remote — it must not
   claim the run stays on your machine.
3. Send. Confirm progress counts up (`n of 3`), then the report renders with a
   summary, findings, and — if your sources disagree — a conflicts section.
4. Confirm the banner says local or remote, that the model is named on its own
   line, and that a remote disclosure appears **exactly once** (not repeated in
   *Not covered*).
5. Open a fourth tab on a host you have **not** granted. Reopen the brief page:
   it must be **counted, not named** ("1 open tab is on a site you haven't
   granted page access to").
6. Grant that host in Options stage 3, switch back to the brief tab. The new tab
   must appear **without a manual reload** (`permissions.onAdded` + focus).
7. Start a brief, then navigate one source tab away before it finishes. The brief
   must still complete and name the skipped page under *Pages that couldn't be
   read*.
8. With 17+ large tabs selected, confirm feeding stops on `run_capacity` and the
   brief still answers, with the shortfall named in the gateway's own gaps.
9. Turn the gateway's briefs seam **off**; confirm the page reports it using the
   gateway's own hint rather than a generic error.
10. Start a fourth concurrent brief; confirm `briefs_busy` reads as "already
    writing three briefs" and does **not** auto-retry (there is no `Retry-After`).
11. Save a finished brief. Confirm Options stage 4 lists the run, marks it saved,
    and that a report over the 64 KB metadata ceiling says its quotes were
    dropped from the saved copy.
12. Leave a finished brief open for 30+ minutes, then Save. It must say "no
    longer available to save" **with the report still on screen** — not replace
    it with an error panel.
13. Unpair. Confirm stored briefs are gone and the **disclosure log survives**.
14. Repeat 1–4 in Firefox.

**Service-worker eviction (Chrome only, and unverifiable by construction):** start
a brief, then force-stop the service worker from `chrome://extensions` while it is
running. Within a minute the alarm should resume the poll and the result should
still land. Whether Chrome preserves a registered alarm across a genuine eviction
is Chrome's behaviour, not ours.

## Manual verification — Also search what Nimbus has indexed (C5.4)

Prereq: paired. `test/e2e/index-brief.e2e.ts` drives every step below against
the mock gateway, whose `POST /v1/briefs` now records the `useIndex` a create
body actually carried and answers the poll route with clip citations only for
a run that asked for them — the composer, the preview and the citation
rendering are all client-side, so none of this needs a real gateway index to
prove. If you do run this by hand against a real gateway rather than the mock,
it must have a **non-empty** index: a `useIndex: true` brief against an empty
index only exercises the "nothing matched" gap and proves nothing about
citations.

1. <!-- e2e:index-brief-1 --> Open the brief composer, pick a page, and type a
   question. Before ticking anything, the preview says nothing about the
   index.
2. <!-- e2e:index-brief-2 --> Tick **Also search what Nimbus has indexed**.
   The preview now names the bound (up to 8 items), says those items cannot
   be listed in advance, and says the question itself is the text that gets
   searched.
3. <!-- e2e:index-brief-3 --> Send. The request the gateway receives carries
   `useIndex: true`.
4. <!-- e2e:index-brief-4 --> The finished report marks every indexed
   citation "from your index" with a readable type label — including one
   from a connector type this client's code has never heard of — and no raw
   item id appears anywhere on the page.
5. <!-- e2e:index-brief-5 --> Reopen the brief composer: the checkbox is
   still ticked. The preference is sticky.
6. Untick the box and send a second brief: the finished report carries no
   clip citations at all. **(not yet automated by the e2e above — it proves
   the `useIndex: true` path end to end; the `false` path is covered instead
   by `test/unit/brief.test.ts` and the mock's own default fixture.)**

## Manual verification — Passages as brief sources

Prereq: paired. `test/e2e/passages.e2e.ts` seeds the collection through the
service worker rather than the context-menu gesture — see that file's own
header comment for why.

1. On a normal article page, select a paragraph, right-click → **Add to
   brief**. Confirm the toast reads *"Added — 1 passage from this page."*
   Select a second paragraph and repeat; the toast now says *2 passages*.
   Right-click the same text a third time: *"Already collected."*
2. <!-- e2e:passages-2 --> Open the brief page. The page appears as **one**
   row saying *2 passages*, not two rows and not a whole page.
3. <!-- e2e:passages-3 --> Pick it, choose a question, and read the preview:
   it names the source as passages and shows both, with `[...]` between them.
4. <!-- e2e:passages-4 --> Send. The finished brief cites that page.
5. <!-- e2e:passages-5 --> Reopen the brief page: the sent page is gone from
   the collection.
6. With that page still open in a tab, collect a passage, then use *use the
   whole page instead* and send. Reopen: the passages are still there.

## Manual verification — Activity: what the gateway did for you (C4.1)

Needs a gateway offering `GET /v1/egress` and a token holding the `egress`
scope. Against the mock, both are given. Against a real gateway, grant the
scope in place with `nimbus clip scopes <device> --set <scopes>` — there is no
re-pairing step, and `--set` REPLACES the set, so name every scope the device
should keep.

1. <!-- e2e:ledger-summary --> Open Options and read stage 4. Under "Where your
   data goes", the line *"and what did it go and get?"* states how many
   outbound actions were recorded and how many were this browser's. It says
   nothing about verification.
2. <!-- e2e:ledger-page --> Press **Open Activity**. The page lists the actions
   newest first with a time, a service and a kind. In **Yours** it shows only
   rows carrying this browser's label, and — because a targeted fetch carries
   no caller identity yet — a notice naming how many fetches in the window
   cannot be attributed. Switch to **All**: the other client's rows and the
   background syncs appear, the unattributable ones marked as such.
3. <!-- e2e:ledger-verify --> Press **Verify chain**. Only now does the page
   claim *"Chain verified."* Before pressing it, no such claim appears
   anywhere.
4. <!-- e2e:ledger-old-gateway --> Point the extension at a gateway without the
   route (or force a 404). The page says your gateway does not offer the
   activity ledger yet — never an empty list, which would read as "nothing
   happened".
5. Press **Export proof**. A `nimbus-egress-proof.json` downloads carrying the
   digest, the signature and the public key. It is the only action that spends
   the gateway's signing budget, so it must never fire on page load.

## Manual verification — Command palette (3.1)

The palette opens on `Alt+Shift+K` (the `open_palette` command). The e2e suite
cannot fire `chrome.commands`, so it injects `palette.js` from the service
worker the way `showPalette` does, with the `PaletteInit` the worker would
build. Keys and clicks it sends are trusted input.

1. <!-- e2e:palette-1 --> On a recognised page, open the palette. The input has
   focus, the lane rows appear above *Related items*, *Clip page* and *Clip
   selection* once resolve lands, and typing filters them. A filter that
   matches nothing leaves one disabled *No matching actions* row.
2. <!-- e2e:palette-2 --> Arrow to a lane row and press Enter. The palette
   closes, the panel opens, and that lane is already asked and answers.
3. <!-- e2e:palette-3 --> With the panel already open and a word selected on
   the page, run the glossary row. The open panel gets the term; it is not
   re-injected (which would close it).
4. <!-- e2e:palette-4 --> On an ambiguous page, pick a candidate in the panel,
   then open the palette. Lane rows are offered (not *Pick the item in the
   panel*) and run against the picked item.
5. <!-- e2e:palette-5 --> With the panel and palette both open, press Esc. Only
   the palette closes.
6. <!-- e2e:palette-6 --> Click a row (for example *Related items*). It runs,
   and the click did not first take focus away and close the palette.
7. <!-- e2e:palette-7 --> Run *Clip page*. The palette closes and the page is
   ingested.
8. <!-- e2e:palette-8 --> Select text, open the palette and run *Clip
   selection*. The clip carries the selected text, not an empty selection.
9. <!-- e2e:palette-9 --> Press Tab: the palette closes. Reopen it and focus a
   page element: it closes and the page element keeps focus, with no error from
   the host being removed while focused.
10. **(human — a real shortcut binding)** On a fresh Chrome profile and a fresh
    Firefox profile, load the build and check `Alt+Shift+K` is bound (chrome
    ://extensions/shortcuts, `about:addons` Manage Extension Shortcuts) and
    opens the palette.
11. **(human — real sites with their own shortcuts)** On GitHub, Jira and
    Confluence, press `Alt+Shift+K`. It reaches the extension and not the
    site. If it collides, change the suggested key before release.
12. **(human — contenteditable selection behaviour)** Select text inside a
    contenteditable (a GitHub comment box, a Jira description editor), open
    the palette and run *Clip selection*. The selection survives and is
    clipped.
13. **(human — a real click into page text)** Select some text, open the
    palette, then click into plain page text elsewhere (or drag a new
    selection). The palette closes, and the new caret or selection is the one
    left on the page: the old selection is not restored over it. A real click
    on non-focusable text blurs the input with a null `relatedTarget`, the
    `dismiss` path that restores the saved selection, so this checks that the
    restore never undoes the user's own click.
14. **(covered by unit tests — not e2e)** Command routing (`open_palette` to
    the palette, not the panel) and the restricted-page badge: on a
    `chrome://` page the toolbar badge flashes and nothing is injected.
15. **(human — the activeTab grant from a real shortcut)** On a site you have
    NOT granted page access to, press `Alt+Shift+K` and choose *Ask about this
    page*. The brief page opens in a new tab with that page ticked and the
    question box open and focused. Type a question: the preview names the page.
    Switch to another tab and back: the box is still open and focused. Run the
    question: the page is captured although the site was never granted. Then
    navigate the original tab to a different site that ALSO has no page-access
    grant (a granted one keeps the tab readable) and reload the brief page:
    the page is no longer ticked and the "can't be read any more" notice shows.
    Do this in Chrome and in Firefox. (Playwright cannot press a `commands` key,
    and injection grants no `activeTab`.)
16. **(human — a real federation peer)** On a gateway with a teammate paired
    (`nimbus team pair`), open the palette on any page — a recognised one and
    one no recogniser knows — and choose *What has my team been doing?*. The
    panel opens with that lane expanded, listing each teammate by name (or "A
    paired teammate") with their pull requests, tickets and incidents, and no
    links; a busy group ends "and N more". (The gateway asks only the namespaces
    it has learned, so run one `--namespace` federation query at the terminal
    first.) On a gateway with no teammate paired, the lane shows "no paired peers
    — run `nimbus team pair`" exactly once, and no "No activity" line. On a
    gateway that does not serve `huddle`, the row is absent. (Federation needs a second, paired gateway, which neither the mock
    nor CI has.)
17. <!-- e2e:excellence-lane --> On a page no recogniser knows, open the palette
    on a gateway that publishes `excellence` and choose *How are my services
    doing?*. The panel opens with that lane expanded, showing Services, Recent
    change, DORA, Flags and Incidents sections (a section the gateway could not
    answer shows its one-line reason instead), and nothing was sent but an empty
    body. On a gateway that does not publish `excellence`, or whose roster
    cannot be read, the row is absent. The real payload needs a live gateway,
    which the mock stands in for.
18. **(human — a real federation peer)** With a teammate paired, select a resource
    id on any page — one their Nimbus mentions, and one it does not — right-click,
    and choose *Is this resource still used?*. The panel opens with *Is “<id>”
    still used?* expanded: "Still in use." with their name and how many days ago,
    or "No teammate has mentioned it lately." with the window and the "hint, not
    proof" line — and no button or link either way. Repeat from the palette
    (`Alt+Shift+K`; the row sits after the page's own lanes, hinted "Asks your
    paired teammates"). Select "my bucket": the lane refuses it and nothing is
    sent. With no teammate paired: "Can't tell." and "no paired peers — run
    `nimbus team pair`". With the panel closed, the right-click still opens it with
    only that lane (no Definition lane). Do this in Chrome and in Firefox.

## Manual verification — Ask about this page in the panel (1.1)

The panel's *Ask about this page* section, below the lanes. It appears once
the header has loaded, collapsed, and never runs on its own.

1. <!-- e2e:ask-panel-1 --> With the brief page open in another tab, open the
   panel on a page, expand *Ask about this page*, click a suggested question
   (it fills the box and sends nothing), then *Ask*. The panel shows "Reading
   this page…", then "Your gateway is writing the answer.", then the report —
   with no *Save* button — and *Ask another*. One brief is created declaring
   exactly that page, with index search off, and its text is fed. The brief
   page shows what it showed before: a panel run is never broadcast to it.
2. **(human — a site with no page-access grant)** On a site you have NOT
   granted page access to, open the panel from the toolbar button and ask a
   question. It answers: the toolbar click's `activeTab` grant is what lets the
   worker read the tab. Do this in Chrome and in Firefox.
   (Playwright cannot click the toolbar button, so no e2e run holds a real
   `activeTab` grant.)
3. **(covered by unit tests — not e2e)** A page script cannot turn on index
   search, fill the question or send (untrusted events are ignored and the
   checkbox reverts); typing a question never fires the page's single-key
   shortcuts; a lane poll never disturbs a half-typed question; a re-read
   resets the section; closing the panel stops its poll; and reopening the
   panel on the same page picks a running or finished answer back up.

## Security check

- The bearer token never appears in the page DOM, the popup/options DOM, or any
  log. Confirm via DevTools that no `console` output or DOM node contains it.
- A brief's citation links point only at `http(s)` addresses. A citation whose
  url is `javascript:` or `data:` must render as plain text, never as a link
  (`safeHttpUrl`, `src/shared/safe-url.ts`).
