# Checklists: the panel

How to read these steps: [Development](../development.md#how-to-read-the-checklists).

## Manual verification — Slice 2 (related panel)

Prereq: paired ([Slice 1](./clipping.md)) and the gateway has some indexed items.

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

## Manual verification — Ambient surfacing (Phase C1.3)

Prereq: paired, gateway running. Nothing here is unit-testable end to end — the
cue is injected into a real page, same as the panel/toast/capture
surfaces. `bun run mock-gateway` (pair against `http://127.0.0.1:8765`) makes step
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

## Manual verification — Related lane (richer rows)

This is the first checklist section to carry all three coverage labels a step
can have, so later suites follow its lead: a step marked `<!-- e2e:<id> -->` is
asserted by the e2e suite and runs in CI; **(human — reason)** can never be
automated, and the reason says why; **(not yet automated — reason)** is
automatable but has no suite covering it yet, and the reason names what would.

Prereq: paired, gateway running, a resolved GitHub pull request available.

1. <!-- e2e:related-lane-1 --> Open the panel on any page — Related renders
   whether or not the page is recognised (see step 4 of
   [Lanes that take an input](./agent-lanes.md#manual-verification--lanes-that-take-an-input-c25--glossary--42)
   for why): every hit the gateway returns is rendered as a row — none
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
   [`recognition.md`](../architecture/recognition.md)).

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
