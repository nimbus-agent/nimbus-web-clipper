# Roadmap rewrite: the browser as the gateway's front door — design

**Date:** 2026-11-30 · **Status:** approved by the owner 2026-11-30

## Intent

Nimbus Companion exists so that someone working in the browser can use the
Nimbus gateway without switching to the terminal: ask about what they are
looking at, save it, run an agent on it, and see what Nimbus suggests, in one
click from the page. The vision, in the owner's words: *how do I make the use of
the Nimbus gateway easier, more comfortable and more intuitive from inside the
browser.* So the extension's roadmap should **reflect the gateway's
functionality** rather than carry an agenda of its own.

Today's `ROADMAP.md` (2,250 lines) is mostly a record of shipped work (C1–C11,
Foundation, most of Phases 1–4). Its ordering came from what the gateway made
reachable at the time, and nothing in it shows, at a glance, which gateway
capabilities the browser still cannot reach.

## Goals

1. A new `ROADMAP.md`, written from scratch, that holds **only what is not yet
   built**.
2. **Phase 1 — close the gaps with today's gateway:** every gateway capability a
   person would reach for while looking at a page, that the gateway **already
   serves over HTTP**, and that the browser does not yet reach.
3. **Later phases mirror the open phases of the Nimbus roadmap**
   (`Nimbus/docs/roadmap.md` § Build order), in the same order, each holding the
   browser side of that gateway phase.
4. Nothing durable is lost: what is still true and load-bearing in the old
   roadmap moves to `README.md`, `docs/architecture.md`, or `CONTRIBUTING.md`
   before the old text is deleted.

## Non-goals

- No product code changes. This is a documentation change; any build work it
  plans happens in later PRs, one per roadmap item.
- No edits to the Nimbus repo in this change. (Its *Client surfaces* row for this
  repo is stale — it says v0.11.0 and lists deploy risk and the on-call brief as
  "next", both shipped in 0.12.0 — and the new roadmap's upstream asks need rows
  there. Both are a follow-up PR in Nimbus, listed in § Follow-ups.)
- Not re-deciding shipped design. Shipped decisions are moved, not re-argued.

## Anti-goals (a failure even if the document looks finished)

- **The browser acts.** For now the browser **shows, asks and saves — it never
  acts.** It shows Nimbus's suggestions of what to do; carrying one out (approve,
  remediate, write to a connector) stays at the terminal or desktop. The roadmap
  must not plan an approve/act button. Acting may come later and would be a
  gateway decision first. (Consistent with the gateway: HTTP callers cannot claim
  the `cli`/`ui` connection kinds that approvals need, and the write surface is
  the fixed I13 allowlist.)
- **A shipped decision that existed only in the old roadmap is deleted.** E.g.
  the "Shipped with it" notes, "Reframe" reasoning that still governs, the name
  decision, the read-only limits paragraph of C11.
- **The coverage map lies.** A capability marked "reachable over HTTP" must be
  checked against the gateway source on the day of writing (`http-route-auth.ts`
  route keys, `agents-rpc.ts`'s `EXTERNAL_EXCLUDED_AGENT_METHODS`), with the
  gateway commit recorded — not copied from memory or from the old roadmap.

## Constraints

- **Loopback-only and the locked contract** (CLAUDE.md) are unchanged; the
  roadmap may plan *asking the gateway* for a route, never a new network
  destination.
- **Unit tests read prose.** `doc-references.test.ts` walks `ROADMAP.md` for
  spec paths and keeps an `INTENTIONALLY_PRUNED` entry that exists only because
  the old roadmap cites the browser-gateway-client spec; if the new roadmap does
  not, remove the entry. Run the full `bun run test` after the change.
- **Inbound links to the roadmap** must be updated in the same change:
  `CLAUDE.md` (line 7 "§ The name", the `ROADMAP.md` bullet in Layout),
  `CONTRIBUTING.md` (anchors `#good-first-clips`, `#contributor-guardrails`),
  `README.md`, `docs/README.md`, `docs/architecture.md` (pointers to C1.4, C2.2
  and C11.2 in `ROADMAP.md`), `src/panel/panel-in-page.ts` (comment "ROADMAP
  C2.2"), `test/unit/panel-in-page.test.ts` (comment), and
  `.claude/commands/clipper-mv3-client.md`. Grep for `ROADMAP` before finishing.
- **Phase IDs C1–C11 keep meaning** in `architecture.md`, `CHANGELOG.md`, commit
  history and code comments. They stay as historical labels; a comment that
  *points the reader to the roadmap* for detail must point to
  `architecture.md` (or git history) instead.
- Plans for this work live outside the repo (a test forbids `.md` files in
  `docs/superpowers/plans/`).

## Approaches considered

- **A. The coverage map leads, the phases follow.** Rebuild the roadmap around a
  table of gateway capabilities and their browser state; phases fall out of the
  gaps. Large one-time rewrite; every future gateway feature becomes a row with
  an obvious next step.
- **B. Keep the structure, add a "close the gaps" phase** with the table as an
  appendix. Least churn, but the shipped C-phase sequence still frames the
  document and the appendix goes stale.
- **C. One phase per gateway phase.** Tracks the gateway's order automatically
  but misses gaps that exist today (`ask`, search, three unoffered agents) and
  belong to no upcoming gateway phase.

**Picked: A, with C's mirroring for the future** — the owner's instruction:
remove what was done, write a new roadmap from scratch, Phase 1 closes today's
gaps, later phases match the Nimbus phases.

## The new `ROADMAP.md` — shape

1. **Vision** (short, ~1 screen): the front-door statement above; the
   show/ask/save, never-act line; local-first and loopback-only in one
   paragraph each, linking to `architecture.md` for the how.
2. **How this roadmap is built:** the coverage-map rule; how phases map to
   Nimbus phases; tags — **reachable** (the route exists and a token scope this
   client already requests covers it: client work only), **needs a scope** (the
   route exists but behind a scope the client does not request — today only
   `data`), **needs a route** (names the Nimbus phase/row it waits on),
   **client only** (no gateway involvement); the brief shape (What · Why · Touches · Approach ·
   Done when · Depends), kept from the old roadmap.
3. **The coverage map:** one table, grouped by capability —
   **Ask · Save · Agents · Suggestions · Deploy & metrics · Trust & activity ·
   Connection**. Columns: gateway capability · CLI command · HTTP route (or
   "none") · browser state (✅ / Phase 1 item / needs route → Nimbus phase).
   Shipped rows appear here as ✅ one-liners — this table is the *only* place
   shipped work is mentioned in the roadmap. Header records the gateway commit
   it was checked against.
4. **Phase 1 — Today's gateway, fully reachable.** One brief per gap that has a
   route. Ordered by value to the browser user.
5. **Phases N7, N8, N9, N11, … — one per open Nimbus phase, in Nimbus's build
   order**, numbered with Nimbus's own phase number (prefix `N`) so the pairing
   is unambiguous and does not collide with Phase 1. *(Builder's call, settled:
   the N-number is the number in the **current** `Nimbus/docs/roadmap.md` §
   Build order table — "formerly" numbers are ignored. Nimbus renumbered on
   2026-11-26 and 2026-11-30, so re-read the table at write time and record the
   Nimbus commit. Every phase reference in this spec uses the 2026-11-30
   numbering: Phase 8 = Engineering Excellence, Phase 9 = Desktop Distribution.)* Each holds the browser side
   of that gateway phase: new page subjects to recognise, new agents to offer,
   new reads to show, and the routes this client asks that phase to add. A Nimbus
   phase with nothing for the browser gets one line saying so and why (e.g.
   Phase 9 Desktop Distribution).
6. **Not tied to a gateway phase:** capture quality (PDF, video transcripts,
   highlight-stitching, full-page toggle, hard pages, one-press undo, tag
   memory) and ecosystem items (SDK client migration, more browsers). Kept as
   short briefs, honest that they serve saving and reach, not a gateway gap.
7. **Upstream asks:** every route this roadmap needs that the gateway does not
   serve, each with the Nimbus phase it belongs in and whether a Nimbus row
   already exists (e.g. pre-review and incident records: rows exist in Phase 8
   Wave 7; `ask` and search: no row yet).
8. **Contributor guardrails, proposing a gateway-dependent feature, measures of
   success, non-goals** — kept if still true, rewritten to the new vision; or
   moved to `CONTRIBUTING.md` (see below).

## Phase 1 — the gap inventory (starting list; the builder verifies each)

*(Builder's call, settled: the list may shrink or grow on verification without
asking; every difference from this list is reported in the PR description.
Already checked on 2026-11-30: old C11.5 is not built — `partitionRows` matches
on device label only and `actionClass` returns a bare `"other"`.)*

Checked against Nimbus `b8933dfbc` (2026-11-30). Reachable over HTTP and not yet
offered by the browser:

- **`ghost`** — teammates touching a file, across the federation (`FILE_SUBJECT`).
  Fits the source-file and PR surfaces.
- **`janitor`** — is a cloud resource idle (`resourceRef`). Needs a recogniser for
  cloud-console resource pages.
- **`huddle`** — teammates' recent work (`since`, namespaces). No page subject:
  a palette entry, not a lane.
- **The Activity page reads the new ledger rows** (old C11.5): outside-agent
  `agent:` rows, named source types, incident link shown as text.
- **`/v1/egress/prove`**, **`/v1/openapi.json`**, **`/v1/admin/status`** — the
  builder confirms whether the client already uses `prove`, and decides whether
  either of the other two is a user capability or plumbing (likely: not a gap).
- **`data`-scoped reads** — `/v1/items` (browse by service/type/since, no text
  search), `/v1/people`, `/v1/people/{id}`, `/v1/audit`, and `/v1/items/{id}`
  (whose loss broke the verdict's branch read in gateway v10.0.0). Reachable,
  but only with a `data` token scope this client has so far declined to request
  as "too broad for one field". Tagged **needs a scope**. **Decided: keep
  declining `data`** — these go to Upstream asks, not Phase 1 (see Decided). Whichever way it goes, requesting a new scope
  is a feature (pairing, the scope-gap message, store-listing prose checked by
  `store-listing.test.ts`), planned as its own item, never done in this PR.

Not reachable — go to **Upstream asks** and the matching N-phase, not Phase 1:
`nimbus ask` (no HTTP route — the largest gap), search (7.1), resurfacing
(7.2), PR pre-review (old C11.3 → N8), incident records (old C11.4 → N8),
pending suggestions/approvals as a read (no route), auto-tags/summary on clip
(old 6.1), topic signal (old 4.3).

## Moving what is durable out of the old roadmap

The builder reads every section of the old `ROADMAP.md` and classifies each
paragraph as one of: **already in `architecture.md`/README** (delete), **durable
and missing** (move), **still-open work** (rewrite into the new roadmap), or
**history** (delete; git keeps it). Destinations:

| Old content | Goes to |
|---|---|
| North star, the reframe, "why this is credible", local-first bet, four pillars | `README.md` (a short *Vision* section) — only what a reader of the product needs; the rest is history |
| The name decision (§ The name) and its identifier rule | `README.md` or `architecture.md`; `CLAUDE.md`'s pointer updated |
| Per-feature "Shipped with it", "Approach" constraints, C5.2 corrections, C11's read-only limits | `architecture.md`, in the section for that feature, **only if not already there** |
| Good first clips, contributor guardrails, proposing a gateway-dependent feature | `CONTRIBUTING.md` (anchors updated) or the new roadmap's guardrails section |
| Measures of success, non-goals | the new roadmap, rewritten to the vision |
| Any open item that fits no section above | section 6 ("Not tied to a gateway phase"), flagged — **never dropped** |

**Builder's calls, settled:**

- **One PR, ordered commits:** (1) the moves into README / architecture /
  CONTRIBUTING, (2) the new roadmap, (3) inbound links + test entry, (4) the old
  text deleted last. A reviewer can check commit 1 against the old file before
  anything is removed.
- **The acceptance artefact for "nothing durable lost"** is a disposition
  ledger: every `##`/`###` section of the old roadmap with its verdict (deleted
  as already-covered → where; moved → where; rewritten → which new item;
  history). It lives outside the repo (the plans path) and its summary goes in
  the PR description for the owner to review.
- **The new roadmap cites no `docs/superpowers/` spec paths**, so pruning a spec
  can never break `doc-references.test.ts` through it.

## Follow-ups (not in this change)

- Nimbus PR: refresh the *Client surfaces* row for this repo, and add rows for
  this roadmap's upstream asks (`ask` over HTTP, search) where the owner wants
  them in the gateway's order.
- Prune this spec, the C11.2 spec, and the 3.1 palette spec + review once their
  content is confirmed in `architecture.md`.

## Decided (owner, 2026-11-30)

1. **The `data` scope: keep declining it.** The `data`-scoped reads are tagged
   **needs a scope** in the coverage map and go to **Upstream asks** as requests
   for narrower scopes or fields (e.g. a `people` read, a branch field on
   `resolve`), never Phase 1 items. The question as it was put:
   **The `data` scope.** Requesting it would let the browser browse items, show
   people and read the audit trail, and restore the verdict's branch read. The
   earlier decision was "too broad to request for one field". Under the new
   vision, does the browser ask for `data` (Phase 1 items), or do those reads
   stay upstream asks for narrower scopes? Either way they are tagged **needs a
   scope** in the map; the answer decides whether they are Phase 1 items or
   Upstream asks.

## Left to the builder

- Exact wording, the order of Phase 1 items, and which Nimbus phases have
  browser work (read each open Nimbus phase to decide).
- Whether a moved section fits better in README or architecture.
- Verifying every coverage-map cell against the gateway source and recording the
  commit.
