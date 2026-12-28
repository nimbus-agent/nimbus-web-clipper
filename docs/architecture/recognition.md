# The recognition pipeline

Part of [Architecture](../architecture.md).

Capture pushes a page *into* the index. Recognition asks the opposite question —
**what is this page, and is it already in the index?** — and it is the foundation
the roadmap's Phase C2 agent lanes hang off.

```
Alt+Shift+O / popup button
      │
      ▼
panel-in-page.ts  ──{ kind:"resolve", pageUrl: location.href }──►  service worker
                                                                        │
                            getOrigins()  ◄── the user's self-hosted instances (storage)
                                   │
                            recognise(url, origins)     shared/recognise/ — PURE
                                   │
                    ┌──────────────┴───────────────┐
                    │                              │
              not recognised                  recognised
              (no resolve call;         { product, kind, ref, resolveUrl }
               paired: roster only)
                    │                              │
                    │                    resolveItem(resolveUrl)
                    │                    GET /v1/items/resolve?url=
                    │                              │
                    │       ┌──────────┬──────────────────────┬───────────┬──────────┐
                    │     found    not_indexed /            ambiguous   403 / 404
                    │       │     unresolvable_url                │          │
                    ▼       ▼            │                        ▼          ▼
              "unrecog-  "resolved"      ▼                    chooser →   "needs-
               nised"                "not indexed"            "chosen"    scope" /
                                     (one header state for                "can't
                                      both — see note below)              resolve
                                                                          pages yet"
```

Four decisions worth knowing before you change any of it:

- **Recognition runs in the service worker, not the injected panel.** The
  configured origins live in extension storage and the bearer token lives in the
  SW; putting classification in the page would drag both into an injected script
  for no gain. The panel is a dumb renderer that sends one message and renders
  the state it gets back.
- **`location.href` is the recognition input, not the DOM's canonical link.** On
  a self-hosted Jenkins build or a Bitbucket PR the URL *is* the identity, and a
  canonical link is usually absent. The related-items query still reads the DOM
  canonical — a different question, kept separate.
- **The product is declared per origin, never inferred from the path.** Bitbucket,
  Jenkins and Jira are routinely self-hosted, often behind a reverse proxy on a
  sub-path, so origins are matched longest-prefix-wins and the prefix is stripped
  before the product's path pattern is applied. Path matching is case-sensitive
  for the same reason.
- **The gateway owns canonicalisation — the client does identity normalisation
  only.** `resolveUrl` is the address-bar URL with exactly one narrow change: the
  matched path prefix swapped for the matcher's normalised form (Jira upper-cases
  the issue key and Monte Carlo lower-cases its alert UUID; Sentry's and Monte
  Carlo's matches consume the item's sub-path, so their form is the item root —
  see [Incident records](./incident-records.md) for why). The query string, and every other
  product's sub-tab path segments, are sent as-is; stripping them client-side is
  exactly the duplicate canonicalisation this design removed. `GET /v1/items/resolve?url=` runs the URL
  through its own `canonicalizeUrl` (drops the fragment, `utm_*`/click-ids, a
  trailing slash) and then a bounded match ladder — exact key, then the
  query-stripped key, then up to three trimmed trailing path segments — reporting
  which rung matched as `matchKind`. `path_trimmed` is a weaker claim than the
  other two (part of the URL was discarded to get a hit) and the panel renders it
  as such; `exact` and `query_stripped` are shown with equal confidence. Identity
  normalisation stays client-side because the ladder is case-sensitive — a
  lower-cased Jira key would miss rungs 1 and 2 and then get trimmed away
  entirely on rung 3. The swap needs the address bar to start with the
  parser-normalised base, prefix and matched path; an address not in that form
  (a doubled slash, a host in another case) is sent raw — except where the
  matcher consumes a sub-path, which sends the normalised item root plus the
  query instead, so Sentry's event id never leaves the browser. Tab URLs are
  already browser-normalised, so in practice only a doubled slash reaches this.
  `matchOrigin` compares `url.origin`, which ignores userinfo, so
  `https://user@<host>/…` is recognised on every product. Sent raw, it resolves
  nowhere, since no stored key carries userinfo; but where the matcher consumes a
  sub-path (a Sentry or Monte Carlo sub-page) the rebuilt item root drops the
  userinfo with it, so that address resolves like any other.
- **All four resolve outcomes are HTTP 200 — a miss is an answer, not a
  failure.** `found` (with `item` + `matchKind`), `not_indexed`, `unresolvable_url`
  and `ambiguous` (up to 5 candidates, `truncated` when the gateway held more back
  — see below) are modelled as a closed `ResolveOutcome` union, never as a
  generic 200/404 split. A 403 is `insufficient_scope`: every token paired before
  the gateway grew scopes lacks `resolve` (`LEGACY_SCOPES` is `["clip","briefs"]`),
  and the panel says so by name (`nimbus clip scopes`) rather than reporting a
  Nimbus error — the fix is a re-grant, not a re-pair. A 404 means this gateway
  build has no resolve route at all, and still surfaces as "this gateway can't
  resolve pages yet". Resolution is at most one item — the panel never passes
  ranked related hits off as "the page".
- **`not_indexed` and `unresolvable_url` render as the same header state.** The
  client models both as distinct `ResolveOutcome` arms (`not-indexed` and
  `unresolvable` in `ResolveOutcome`, kept apart because they mean different
  things server-side: one is "we looked and it isn't there", the other is "we
  couldn't even parse the URL you sent"). But `unresolvable_url` can only happen
  if this client sent the gateway a `resolveUrl` its own `canonicalizeUrl` can't
  parse — a bug in `recognise()`, not a fact about the user's page. The panel
  deliberately has no `HeaderState` arm for it: `header-state.ts`'s
  `headerFrom` folds `unresolvable` into `not-indexed` before it ever reaches
  `renderHeader`, so both read as "Not indexed." to the user. A user-facing
  "can't resolve this URL" distinction would be reporting a client bug as if it
  were information about their page.
- **`chosen` is a separate header state from `resolved`, not a rendering of the
  same state.** When the outcome is `ambiguous`, the panel renders a chooser over
  `candidates`; picking one repaints the header as `chosen`. A candidate has no
  `modified_at` — the gateway sends freshness only for a resolved item, never for
  a candidate — so rendering a chosen candidate as `resolved` would mean
  inventing an age for it, which is precisely the invisible staleness this header
  exists to avoid. `truncated` renders no chooser at all: the gateway sends an
  empty candidate list on that arm specifically so the client cannot imply the
  right answer is sitting on a shortened menu.
- **The freshness line says "Updated", not "Indexed", and the distinction is not
  cosmetic.** `modified_at` is the item's own last-modified time as its source
  system reports it — GitHub's `updated_at` for a pull request. It has no relation
  to when the row was written: a targeted fetch can index a PR in under a second
  and be told it was last touched three days ago. The header said "Indexed" until
  the C3.1 manual pass caught it against a real connector item; every unit fixture
  and the earlier manual pass had used web *clips*, whose `modified_at` IS the clip
  time, so the wrong label was accurate by coincidence. When adding a fixture here,
  prefer a connector-sourced item over a clip — the two agree on this field only
  for clips, which is exactly what hid the bug.

## Page access is a different axis from network access

Recognition needs to see the URL of pages that are not the gateway. That is
**page access**, and it is opt-in at runtime (`optional_host_permissions` +
`src/browser/permissions.ts`), granted from the Options page.

Two scopes that are easy to conflate, and deliberately are not the same:

- **Recognition is configured per origin** — scheme + host + port, plus an
  optional path prefix. `https://corp.example/jira` and
  `https://corp.example/jenkins` are two independent entries.
- **The browser permission is granted per host** — `https://corp.example/*`.
  Match patterns carry neither a path constraint we'd want nor a port at all, so
  one grant covers every configured prefix on that host, and revoking it
  withdraws access from all of them. The Options UI says so when a host carries
  more than one entry (`sharedHostNote`). It is inert at install, and it never changes where the extension
can *send* anything — that remains loopback-only (**I6**). Grants are host-scoped
(`https://corp.example/*`) even when the configured origin carries a path prefix,
because the browser's permission warning is per-host either way.

Today the panel works without any grant at all: `Alt+Shift+O` and the popup
button are user gestures, which give `activeTab`. The grant buys gesture-free
recognition, which Phase C2 is the first to need.

## One panel, one page

An injected panel captures `window.location.href` at mount, and re-pins it only
on an explicit re-read — the notice's own **Re-read page** button, described
below. The pinned URL is sent with the messages that carry it, among them resolve,
fetch, `capture` (C3.2), `agent-run` and `agent-state`. Two messages
deliberately do not carry it: `related` carries no URL at all, and `recognise` — the watcher's own
probe, described next — deliberately carries the LIVE `window.location.href`,
because its whole job is comparing the pin against where the tab actually is.

The reason is that the header is painted from one resolve response while the
lanes are expanded later, and GitHub, GitLab and Jira are all SPAs: reading the
live URL per send let a lane answer about the tab's current page under a header
naming the page the panel was opened on. Pinning makes that divergence
unrepresentable rather than unlikely.

A 500 ms watcher (plus `popstate`, and skipped while `document.hidden`) compares
the tab's **item identity** against the pin — `(product, kind, ref)` from
`recognise()`, not the URL, because `resolveUrl` keeps sub-tab segments and the
query string on purpose, so a pull request's Files tab is a different URL and the
same item. On a real change the panel renders a notice naming the item it is
still about, and **Re-read page** re-pins and resets the page-scoped state. It
never re-resolves on its own: nothing in this panel reaches the gateway without
being asked.

Two rules hold the mechanism together. The watcher paints **only when the notice
appears or disappears**, never per tick, because `HeaderState.resolved`'s `nowMs`
is frozen at response time and timer-driven repaints would hide real staleness.
And every `recognise` send takes a `recogniseSeq` ticket: rapid navigation puts
several in flight, and a late answer about an earlier URL would otherwise clear a
notice that a newer answer had just raised.

The classification itself rides on a dedicated `recognise` message
(`handleRecognise`) that runs the pure recogniser and makes **no gateway call and
no token read** — the panel cannot classify a URL itself, because the configured
origins live in the worker, and shipping that list into a content script would
expose the user's internal hostnames to save a message that costs no network.

### What the related lane asks about

The lane sends `itemId` whenever the panel's header names an item — `resolved`,
or the candidate the user picked on an `ambiguous` page — read from the same
header state the panel renders, so the lane cannot describe a different item than
the header above it. The gateway then queries on that item's own title and drops
it from its own results.

Two rules are deliberately independent. **Precedence for the query text** is
`selection` → `itemId` → `title`, so *What's related to this?* keeps working on a
resolved page. **Self-exclusion** is keyed on the id being *present*, not on it
having won — otherwise selecting a phrase on a pull request would return that
pull request as its own top hit.

`title` is sent even alongside `itemId`: a gateway predating the `itemId` query
ignores the id and falls back to the title, and dropping it would leave that
gateway with an empty query, which it answers with zero hits. `canonicalUrl` is
the one field withheld once an id exists — the gateway uses it to exclude the
whole *host*, which on a working surface throws away exactly the items worth
showing.

**Grouping by service never reorders relevance.** The wire carries rank order
and no score, so `groupHits` (`src/panel/related-groups.ts`) orders the groups
by the position of each service's best hit and keeps hits in ranked order
inside a group. Per-service quotas — over-fetching and keeping the top few per
service, so one service cannot fill the list — were declined rather than
deferred: upstream clamps `limit` to 25, so the over-fetch would rest on a
number the server never honours, and swapping one service's fourth-best hit for
another's weaker one buys variety at the cost of the relevance this lane exists
for. `RELATED_LIMIT` stays 10, and each heading carries its count
(`service · n`), so a list that is all one service reads as that, not as a
truncation. Grouping itself is still on trial: if real data shows the hits
routinely landing one per group, the headings are noise and grouping should be
dropped rather than tuned — the
[related-lane manual pass](../manual-verification/panel.md#manual-verification--related-lane-richer-rows)
is where that gets decided.
