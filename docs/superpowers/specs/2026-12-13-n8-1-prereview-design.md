# N8.1 — Pre-review brief on pull-request pages · design

**Date:** 2026-12-13 · **Roadmap item:** N8.1 (shipped with this work: removed from the
[roadmap](../../../ROADMAP.md), recorded in the [changelog](../../../CHANGELOG.md)) · **Gateway:** `POST /v1/prereview`,
Nimbus#2260, released in gateway **v11.25.0**.

## Intent

A review starts on the PR page. Today the gateway's pre-review brief — files that
usually change together with this PR's files, the owner's own past review notes on
the repository, the terms those reviews keep raising, and how big this PR is
against comparable ones — lives only in `nimbus pre-review` at the terminal. Put it
on the PR page, in the panel, with no trip to the terminal.

This is the first of a sequence the owner asked for in one go (N8.1 → N8.5
`excellence` lane → N8.2 incident records → capture items), each its own PR.

## Goals

- On a recognised `pr` page (GitHub, GitLab, Bitbucket — the gateway's
  `PR_SERVICES`), the panel shows a **Pre-review** section that loads on its own
  when the panel mounts, like deploy readiness.
- It renders the **typed brief**, not the gateway's markdown: co-changes with their
  example PRs linked, review notes, review terms, size, and the brief's gaps.
- Every gateway outcome reads as plain words the user can act on.
- The roadmap and coverage map are brought current with the gateway at the commit
  this ships against (N8.1, and also N8.2 / N8.5, which moved upstream in the same
  window — their rows change status here, their features ship in later PRs).

## Non-goals

- Posting anything to the pull request, or any action. The browser shows; it does
  not act.
- A lane. Pre-review is not an `agents.*` method, is not in the `GET /v1/agents`
  roster, and answers synchronously with no run id — see Approaches.
- Rendering the gateway's `markdown` field.
- Requesting the `prereview` scope at pairing time. Scopes are granted by the owner
  at the terminal; this client only explains the gap.
- N8.2 and N8.5 features (later PRs).

## Anti-goals

- Showing "no co-changes / no review notes" as if that were a finding when the
  brief says history was thin or uncovered. A thin answer must say it is thin
  (`gaps`, `counts.areasThinHistory`, `target.filesCovered === false`).
- A section that appears and shows an error on a gateway too old to serve the
  route. On an old gateway, the section is silent.
- Building a markdown → HTML path in the page.

## Constraints

- Locked contract, consumed as is. `POST /v1/prereview`, body `{ url }`, bearer
  token with the **`prereview`** scope (not in `LEGACY_SCOPES`, not `agents`).
  200 → `{ markdown, brief }`. Misses → JSON
  `{ error: "unresolved", reason, detail }` with
  `404 not_indexed`, `409 ambiguous`, `422 not_a_pr`, `400 unresolvable_url`.
  `400 invalid_json|invalid_request`, `405`, and a JSON `500 prereview_failed`.
  403 → the shared scope-gap body. Source of truth:
  `Nimbus/packages/gateway/src/ipc/http-server/prereview-read.ts`.
- **A 404 is two different things.** A gateway older than v11.25.0 (or with the
  scoped surface off) answers the plain `notFound` 404 — no JSON `unresolved` body.
  A current gateway answers `404 { error: "unresolved", reason: "not_indexed" }`.
  The client tells them apart by the body, never by a version floor: presence of
  the route is the capability signal, as for `resolve-file` and `resolve-ids`.
- `PrereviewBrief` is gateway-local
  (`packages/gateway/src/agents/_lib/prreview-types.ts`), not in
  `@nimbus-dev/sdk` (2.3.0 carries nothing for it). Mirror it by hand, exactly
  like `oncall` in `findings-guards.ts`, with a runtime guard; record it as a
  second local exception in CLAUDE.md § Direction and add it to the roadmap's
  "Move the answer type into the SDK" ecosystem item.
- Loopback only, no new permission, no new manifest key. The worker makes the
  call; the panel never fetches.
- No `any`, no `console`, token never logged. Review-note bodies are untrusted
  text: rendered with `textContent` only, capped (the gateway's renderer caps and
  hardens them for the markdown; the client caps its own copy).
- URLs from the brief (`PrereviewPrRef.url`, `target.url`) go through the same
  link rule as lane findings (`findingLink` / architecture.md § What can be
  linked) — `null` or a non-http(s) URL renders as plain text.

## Approaches

| | Approach | Trade-off |
| --- | --- | --- |
| **A (picked)** | A panel **section** on `pr` surfaces, modelled on deploy readiness: mounted by `panel-in-page.ts` into its own permanent host, controller + pure view, worker handler + client. | Matches the one existing pattern for a synchronous, non-agent read. No lane special-casing. |
| B | Present it as a lane beside the agent lanes. | Lanes are run-based and gated on the agents roster; pre-review is neither, so every lane path would grow a special case. Rejected. |
| C | Render the gateway's `markdown`. | Least code, but needs markdown → HTML in a page DOM (an XSS surface this client has avoided) and loses the links. Rejected. |

The owner picked **A**. Load-on-mount (vs. on click) was my call, matching deploy
readiness: the read is local-index only — no model, no egress row — so loading it
costs the user nothing but a request on loopback.

## Design

### Worker side

- `GATEWAY_PATHS.prereview = "/v1/prereview"` in `src/shared/gateway.ts`, with a
  doc comment naming the scope and why it is not `agents`.
- `src/background/prereview-client.ts` — `postPrereview(origin, token, url, doFetch)`
  built from `http-json.ts`'s exported pieces: `withTimeout` + `readJson` +
  `scopedRouteFailure` (review #5: `postJsonAt` is private to `gateway-client.ts`
  and is not reused). A timeout is detected explicitly — `signal.aborted` after
  `readJson`, as `deploy-client.ts` does — because `readJson` folds an abort into
  `null` and would otherwise read as `malformed`. Timeout **10 s**, the same as
  `DEPLOY_TIMEOUT_MS` (my call: the brief is built from SQLite and can be slow on
  a large index; a timeout gets its own "the gateway took too long" line, not the
  offline copy). Status ladder — the route-specific arms run **before**
  `scopedRouteFailure`, as that helper's doc comment requires ("call it LAST");
  the shared helper is not changed:
  - 200 → parse `brief` with the guard → `{ ok: true, brief }`; a body that fails
    the guard → `{ ok: false, reason: "malformed" }`.
  - 404 / 409 / 422 / 400 with a JSON `{ error: "unresolved", reason }` where
    `reason` is one of the four → `{ ok: false, reason: "unresolved", miss }`.
    The reason is narrowed against the closed union at runtime — never accept
    `string` for it. An `unresolved` body whose reason is outside the union →
    `malformed`.
  - 404 without that body → `unsupported` (old gateway; section stays silent).
  - 403 → the shared `scopeRefusal`, then `withLabel`, so the panel can show the
    pasteable `nimbus clip scopes <label> --set …,prereview` command.
  - 429 → `rate_limited` (an explicit arm; `scopedRouteFailure` has none).
  - 401 → `unauthorized`; unpaired → `unpaired`; fetch rejection → `unreachable`;
    abort → `timeout`; anything else (500 `prereview_failed`, 400
    `invalid_request`, 405) → `server_error`. The full outcome union is closed
    and the panel's copy table is a `Record` over it, so a new arm fails the
    typecheck (memory: exhaustiveness via `Record`, not a switch).
- `src/background/prereview-handlers.ts` — pure handler with injected deps, routed
  from `service-worker.ts` like `handleDeployPreflight`. New message pair in
  `src/shared/messages.ts` with guards.
- **What URL is sent, and where it is decided** (review #4): the panel's message
  carries `pageUrl`, exactly like `resolve`. The worker re-runs
  `recognise(req.pageUrl, await deps.getOrigins())`, requires
  `recognition.ok && recognition.kind === "pr"`, and only then POSTs
  `recognition.resolveUrl` — the same gate `handleResolve`, `handleFetch` and
  `resolveForAgent` apply. A content-script URL never reaches the gateway
  unrecognised; anything else answers `{ ok: false, reason: "not_a_pr_page" }`
  and the section renders nothing.

### The type mirror

`src/shared/prereview.ts`: the `PrereviewBrief` shape and its subtypes copied
from the gateway file above, plus `parsePrereviewBrief(v: unknown)`. `GapNote` is
imported type-only from `./findings.ts` — the repo's single SDK import site — and
gaps are validated with the existing `gapNotesFrom` (review #9). The guard
requires `target.filesTruncated` as well as `filesCovered`. The guard validates every field the view reads
and builds a fresh object (no pass-through of the caller's object). `kind` must be
`"pr_prereview"` and `agentVersion` must be `1`; an unknown version is
`malformed`, not best-effort.

### Panel side

- `src/panel/prereview/` — `prereview-section.ts` (controller: asks the worker on
  mount, renders loading → result | miss | refusal | silent), `prereview-view.ts`
  (pure DOM builders, jsdom-tested), `prereview-css.ts`.
- `panel-in-page.ts` gains a permanent `prereviewHost`, appended between
  `deployHost` and `askHost`, and a `syncPrereviewSection(shown)` beside
  `syncDeploySection`, mounted when `pinnedRecognition.ok && kind === "pr"`,
  unmounted otherwise. **Identity key** (my call, from the builder check):
  `origin:product:ref` — `Recognition.ref` names the PR ("acme/web #482") and is
  stable across sub-tabs, so Conversation → Files does not re-ask; the section
  mounts as soon as `pinnedRecognition` is set — i.e. when the first resolve
  RESPONSE lands, on either arm, exactly like `syncDeploySection` (review #3:
  `pinnedRecognition` is null until then; there is no earlier recognition in the
  panel). It does not wait for a resolved *item*, and it guards
  `pinnedRecognition.origin !== undefined` as deploy does. Note
  `Recognition.scope` is the *repo*-level binding key and is not enough on its
  own. One deliberate re-ask: when the section's last answer was
  `not_indexed` and a later repaint shows a resolved item id (the user synced
  the item from the header's fetch control), it asks again once. The
  host carries a one-shot latch: set when the re-ask is sent, so repaints (ambient
  ticks, lane toggles) never send another, and a re-ask that still answers
  `not_indexed` stays put.
- Rendering, in this order:
  1. **Size** — in **lines** (`additions + deletions`, review #1): "Changes X
     lines — larger than N% of M comparable merged PRs (median Y lines)", or
     nothing when `size` is null.
  2. **Usually changes together** — checked in this order, matching the gateway's
     own renderer: `filesCovered === false` → "this PR's changed files are not in
     your index, so co-changes could not be computed"; `filesTruncated === true`
     → "this PR's changed-file list is incomplete, so a missing companion cannot
     be established" (review #2: the gateway emits no co-changes then, so an
     empty list there is not "none"); empty with a thin-history signal → say
     history was thin; empty otherwise → "no co-change pattern met the
     threshold"; else one row per co-change: "In *count* of *cohort* merged PRs
     that changed `area/`, `companion` also changed", with its examples linked.
     `area === "."` reads "the repository root"; a `directory` companion gets a
     trailing `/` (review #7.4).
  3. **Your past reviews here** — review notes (state, date, linked PR, capped body),
     then "N more not shown" when `counts.reviewsMatched > reviewNotes.length`
     (the gateway caps the list), then review terms as a compact list. `reviewNotes === null` → one line saying
     this service indexes no reviews (anything but GitHub). Empty array → "no past
     reviews of yours matched".
  4. **Gaps** — the shared `renderGaps`.
- Miss copy (plain words, no raw reason codes):
  - `not_indexed` → this PR is not in your index yet; static copy naming
    `nimbus connector sync <service>`, and mentioning the panel's sync control
    without inspecting header state (my call: no coupling to `panel-in-page.ts`
    internals; the section never adds a second sync control). The re-ask rule
    above picks up a successful sync.
  - `ambiguous` → the page matches more than one indexed item.
  - `not_a_pr` → the indexed item for this page is not a pull request.
  - `unresolvable_url` → should not happen from a recognised page; generic
    "couldn't ask about this page".
- Refusal: missing scope → **one quiet line** ("Pre-review needs a separate
  grant") with the pasteable command behind a disclosure, and a **"Don't show
  this again"** link (my call — the owner asked for my pick, 2026-12-13). Dismissing stores a local
  preference — a new `*-pref.ts` beside the existing three, same pattern — and
  from then on a scope refusal renders nothing. Options gets a
  toggle to bring it back (see Dismissal mechanics). Only the scope refusal is suppressible: a pre-review
  that *is* granted and then fails (miss, timeout, malformed) still shows.
  Offline / unpaired / unauthorized → the panel's existing phrasing for those;
  `timeout` → "the gateway took too long"; `rate_limited` → "the gateway is busy,
  try again shortly"; `server_error` → "the gateway couldn't build a pre-review".
- **Dismissal mechanics** (review #6): the worker owns the preference. A
  `prereview-dismiss` message sets it; the `prereview` response's
  `insufficient_scope` arm carries `dismissed: boolean`, read by the handler, so
  the panel never touches storage. Dismissal suppresses only the **rendering** of
  the scope refusal — the request is still sent every time, so a scope granted
  later shows up with no extra step. The re-enable toggle lives on the Options
  page's trust stage beside `#preview-toggle` / `#index-toggle` (not
  `surfaces-view.ts`, which lists recognised origins).
- `unsupported` / `malformed` → render nothing (unsupported) or one quiet
  "couldn't read the gateway's answer" line (malformed).

### Docs and gates

- `ROADMAP.md`: re-check against the gateway's current `main` (bump the
  "Checked against" commit/date). Remove N8.1 (shipped → CHANGELOG). Tag N8.2
  **`needs a scope`** — the route exists under `data`, which the 2026-11-30
  non-goal declines; whether to revisit that is the owner's call when N8.2 comes
  up (review #8). Tag N8.5 `reachable` (its own PR). Grep every doc for
  `ROADMAP.md#n81` before removing the heading (`doc-references.test.ts`). Update the coverage-map rows and the upstream-asks
  table for prereview and the incident read. Keep `doc-references.test.ts` green.
- `docs/architecture.md`: a "Pre-review" section — why a section and not a lane,
  why its own scope, the two-404s rule, the type mirror.
- `CLAUDE.md`: add `POST /v1/prereview` (`prereview` scope) to the contract
  paragraph; add `src/panel/prereview/` and the two worker files to Layout; the
  second hand-mirrored type in § Direction.
- `CHANGELOG.md` `[Unreleased]` → Added.
- `docs/development.md`: a manual-verification checklist for the section, with
  each step labelled e2e / human-only / not yet automated per the existing
  convention; `e2e-coverage.test.ts` keeps markers in step.
- `mock-gateway.ts` (screenshots/verify tooling) answers `POST /v1/prereview` so
  the panel can be driven locally.

- This spec ships in the feature PR and is pruned in a follow-up once the feature
  is released, after its durable decisions are in `architecture.md`.

### Tests

- Unit: client status ladder (each arm, both 404 kinds, a reason outside the
  union, 429, a body that stalls past the timeout → `timeout`), handler
  (re-recognition gate: an unrecognised or non-`pr` URL never reaches the fetch;
  dismissed flag on the scope arm), guard (accepts the gateway fixture, rejects wrong `kind`/version and
  each missing field), handler, view (each block, null vs empty review notes, thin
  history, link rule, body cap), section controller (state transitions, no re-ask
  on same-item sub-tab move).
- e2e: one Playwright suite against the mock gateway — PR page → section renders a
  brief; a scope-gap mock → command shown. Covered ids added to `development.md`.

## Left to the builder

- Exact file split between `src/shared/prereview.ts` and `findings-guards.ts`.
- Exact copy wording within the meanings above.
- The body cap length (pick one consistent with existing caps in the panel);
  truncation ends in an ellipsis (my call).
- Mock-gateway modes: success, scope gap, and a plain 404 for the "silent"
  assertion (my call: all three, so the old-gateway rule is tested end to end).
- Whether the section is collapsible.

## Review dispositions

Builder check (subagent, 2026-12-13): identity key, sync-control copy, timeout,
404 discrimination, odd reason codes, body cap and mock modes settled as my
calls above; the scope-hint suppression went to the owner, who asked for my pick.

Antigravity (2026-12-13), every finding verified against source:

| # | Finding | Disposition |
| --- | --- | --- |
| 1 | Size is lines, not files | **Fixed** — verified in `prreview-render.ts` `sizeSection` |
| 2 | `filesTruncated` unhandled | **Fixed** — verified in `coChangeSection`'s branch order |
| 3 | `pinnedRecognition` is null until resolve lands | **Fixed** — mount follows `syncDeploySection`'s gate; my "mounts at once" was wrong |
| 4 | Worker must re-recognise the page URL | **Fixed** — verified `handleResolve` re-runs `recognise`; the spec now does the same |
| 5 | `postJsonAt` is private; abort reads as malformed | **Fixed** — built from `withTimeout`/`readJson`/`scopedRouteFailure` with an explicit abort check |
| 6 | Dismiss: wrong Options view, no message path, request vs render | **Fixed** — trust stage; worker-owned pref; request always sent |
| 7 | Missing states, re-ask loop, formatting edges | **Fixed** — full outcome union, one-shot latch, root area / directory / more-not-shown |
| 8 | N8.2 tag and anchor/prune gates | **Fixed** — `needs a scope`; anchor grep and prune follow-up noted |
| 9 | Reuse `findings.ts` / `gapNotesFrom` | **Fixed** |
