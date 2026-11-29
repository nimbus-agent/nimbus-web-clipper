# C11.2 — On-call brief on PagerDuty incident pages · design

Status: approach approved in conversation 2026-11-29 ("Focused"); this document
awaits approval. Roadmap brief: `ROADMAP.md` § C11.2. This spec is pruned once
the feature ships; anything still true afterwards moves into
`docs/architecture.md` first.

## Intent

Someone lands on a PagerDuty incident page, often while being paged. The panel
already says what this incident is in the index and offers the three item lanes
(`why`, `expert`, `ownership`). It cannot yet answer the first questions an
on-call engineer asks: **who is on call for this, what shipped just before it,
has this happened before, and what is the team saying**. The gateway's `oncall`
agent answers exactly those from the local index. C11.2 adds it as a panel lane
on incident pages, rendered as a short structured answer, without leaving the
page and without the CLI.

## Goals

- An `oncall` lane on the `incident` surface (PagerDuty), offered only when the
  paired gateway publishes the `oncall` agent.
- A typed renderer for the brief, showing what the incident page itself does
  not: on call now, the last deploy before the alert (with its PR and CI run),
  recurrence on the same service, recent chat, and the gateway's gaps.
- Every empty or unknown case said in words, never rendered as an empty list
  that reads as "nothing" (see § Honesty rules).

## Non-goals

- No write, no approval, no acknowledge/resolve button. Read-only brief, as
  every C11 item (`ROADMAP.md` § Phase C11 "Limits that do not move").
- Not offered on any surface but `incident`. Not on Jira/Linear issues, not on
  a PagerDuty service page (the recogniser has no PagerDuty `home` surface, and
  the zero-parameter "my incidents" shape is not served over HTTP anyway).
- No `sinceMs` knob; the gateway's 24 h chat default stands (same rule as every
  other lane: the gateway owns defaults).
- Moving `OncallBrief` into `@nimbus-dev/sdk`. Decided: local type + guard now,
  SDK move is a recorded follow-up (see § Approaches).

## Anti-goals (would be a failure even if it "works")

- Implying causation: the deploy section must read as timing, never as "the
  cause". The gateway's own type comment insists on this.
- Showing an empty "On call now" as if nobody is on call when the real answer
  is "no shift data indexed" or "shifts are indexed but none covers this
  service".
- Hiding totals: a capped list without the gateway's pre-cap count.
- A malformed payload rendering a half-structured answer. It falls back to the
  prose brief, as every lane does.

## Constraints

- Loopback only; no new destination, no permission change.
- Scope: `agents`, already requested. No re-pairing. The route is the existing
  `POST /v1/agents/{agent}` + `GET /v1/agents/runs/{id}`; `GATEWAY_PATHS`
  does not change.
- HTTP callers MUST name the incident: `requireOncallParams`
  (Nimbus `packages/gateway/src/ipc/agent-param-kinds.ts`) rejects a body with
  neither `incidentId` nor `service` from a non-owner surface (-32602), and
  rejects both at once (the function lives in
  `packages/gateway/src/ipc/agents-rpc/params-people.ts`). We send
  `{ incidentId }` only.
- `incidentId` is an **index item id**, not a PagerDuty incident number — which
  is exactly what the panel's resolve already yields (`ResolvedItem.id`, or the
  picked candidate on an ambiguous header).
- The answer arrives as the run's `findings`, and is the whole `OncallBrief`
  (`emit-brief.ts` sets `findings: brief`), so `kind === "oncall"` and the
  existing `laneFindingsFrom(lane, raw)` kind check applies unchanged.
- TypeScript strict, no `any`, guards narrow `unknown`; closed unions are
  checked against their literal sets at runtime (memory: "type narrow, runtime
  wide" is this repo's recurring bug).

## The wire shape

Source of truth: Nimbus `packages/gateway/src/agents/_lib/oncall-types.ts`,
read at `origin/main` `da990e850` (2026-11-29). No HTTP integration test exists
upstream for this agent, so a live-gateway check is a human step in
`development.md` (as the roadmap asks). The fields this client READS:

```ts
OncallBrief {
  kind: "oncall"; agentVersion: 1;
  gaps: GapNote[];                       // rendered by the shared renderGaps
  selection: "explicit" | "auto_assigned" | "auto_service";   // always "explicit" for us
  syncFreshness: { lastSyncMs: number|null; ageMs: number|null;
                   reason: "no_sync_record" | "never_synced" | null };
  onCallNow: null | {                    // null: incident has no PagerDuty service id
    status: "ok" | "none_on_call" | "no_match" | "no_data";
    asOfMs: number;
    shifts: OncallNowShift[]; next: OncallNowShift[];   // next ≤ 3
    sources: { source: "pagerduty"|"jsm"; oldestFetchedMs: number|null; stale: boolean }[];
    gaps: string[];
  };
  binding: { nimbusServiceId: string|null; pagerdutyServiceId: string|null };
  deployment: null | { title; url|null; environment; startedAtMs; conclusion; provider; ... };
  change:     null | { title; url|null; additions|null; deletions|null; changedFiles|null; ... };
  ciRun:      null | { title; url|null; conclusion|null; atMs; ... };
  messages: { title; url|null; atMs; service; id }[];       // capped at 50 upstream
  priorIncidents: { title; url|null; openedAtMs|null; resolvedAtMs|null;
                    closed: boolean; resolvedByEmail|null; id }[];  // capped at 10
  counts: { messages: number; priorIncidents: number };     // PRE-cap totals
  truncatedCount: number;
  incident: { id: string; title: string; openedAtMs: number|null; ... };
                                         // ONLY openedAtMs is read: the "before the alert" gap
  // also present, NOT rendered: the rest of incident, otherActiveIncidents
  // (empty when explicit), query, generatedAt, latencyMs
}
OncallNowShift { userName; scheduleName|null; policyName|null; level|null;
                 endMs|null; isMe: boolean; source: "pagerduty"|"jsm" }
```

The guard validates what the renderer reads, with closed unions checked against
literal sets. Of `incident` it requires only an object whose `openedAtMs` is a
number or `null` (it anchors "N before the alert"); `id`, `title` and its other
fields are not validated, since they are not rendered. `binding` keeps both
`nimbusServiceId` and `pagerdutyServiceId` (each a string or `null` — each
`null` says a different section was never looked up), and `syncFreshness`
keeps `lastSyncMs` and `reason`, not `ageMs`. Unknown extra members are ignored (additive gateway growth must
not break the lane).

## Approaches considered

1. **Focused renderer (chosen).** Render the sections the incident page itself
   lacks, cap lists at ~3 with the gateway's total beside them, drop the
   incident block (it repeats the page). Scannable in a narrow panel; every
   empty state named.
2. **Render everything.** Every field, every list item (50 messages, 10 prior
   incidents, the incident block). Complete, but by far the longest lane, and
   "who is on call" ends up below the fold of the page's own header.
3. **The gateway's prose only.** No typed renderer. Cheapest, but skips the
   findings-guard pattern the roadmap requires and links would not go through
   the shared safe-URL path.

**Where the type lives:** local in this repo (chosen) vs. add
`OncallBrief`/`isOncallBrief` to `@nimbus-dev/sdk` first. Every other lane
takes its brief type from the SDK; `oncall` is not there (SDK 2.3.0 and SDK
`main` both lack it). Going local avoids a three-repo chain blocking C11.2; the
cost is a copy that can drift, mitigated by the guard falling back to prose on
any mismatch. The SDK move is recorded as a follow-up in `ROADMAP.md`.

## Design

### Lane plumbing (`src/shared/types.ts`, `src/background/handlers.ts`)

- `AGENT_LANES` gains `"oncall"`. The `Record<AgentLane, …>` tables then fail to
  compile until each gets an entry — that is the checklist:
  `LANE_RULES`, `LANE_TITLES` (`lane-input.ts`), `LANE_PARSERS`
  (`findings-guards.ts`), the panel's `laneState`/`laneOpen`, and whatever else
  the compiler names.
- `LANE_RULES.oncall = { input: "page", surfaces: { incident: "item" } }`.
- `agentParams` item-scope switch: `oncall` → `{ incidentId: resolved.item.id }`
  (the resolved or picked item's id). Add `{ incidentId: string }` to the
  `AgentParams` union.
- Lane order: `oncall` goes SECOND in `AGENT_LANES`, directly after `glossary`.
  `glossary` stays first by a standing rule (`types.ts` comment, asserted by
  `lane-rules.test.ts`): a term the user summoned by name leads the answer. With
  no term selected — the normal case — `glossary` does not render, so `oncall`
  is the first lane on an incident page. Order is global (`lanesFor`,
  `visibleLanes` and the panel loops iterate `AGENT_LANES`), and since `oncall`
  appears only on `incident`, every other surface's order is unchanged. No
  per-surface ordering hook. *(Revised after the Antigravity review.)*
- Not a `Record<AgentLane>` table but still exhaustive over `LaneFindings.kind`:
  `itemIdsOf` (`src/background/item-urls.ts`) gets `case "oncall": return [];`
  — on-call findings carry their own URLs, never item ids to resolve.
- Not indexed / ambiguous: `oncall` follows item scope exactly as `why`,
  `expert` and `ownership` do on an incident today — gated on `pageSubject`, so
  it is not offered on a miss or error, and on an ambiguous header it waits for
  a pick, then sends the picked id. No new UI state.
- Title: `"Who’s on call and what changed"` (incident is the only surface, so
  `LANE_TITLES` holds it directly; no surface override needed).

### Capability gate (`src/background/agents-capability.ts`)

Offered only when the roster publishes `oncall`. When the roster read FAILS
(`offered === null` today means "filter nothing"), `oncall` must still be
withheld: it is a lane no older gateway serves, and offering it blind turns
into an error under a lane header. This is NOT the `itemUrl` arm mechanism
(`required(lane)` in `offeredLanes`), because that one also demands
`meetsFloor(roster.version, ITEM_ARM_FLOOR)` on a good roster and would hide
`oncall` from a gateway that publishes it but reports no version. Add a
separate existence-required set, keyed per (lane, surface) like
`ITEM_ARM_POLICY` — `oncall:incident` is its only entry. On an unavailable
roster a surface's existence-required lanes are withheld; on a good roster they
are offered iff published, with no floor. It MUST be surface-scoped: on `pr`,
`home` and every surface with neither kind of required lane, an unavailable
roster must still return `null` (the "renders byte-identically, wire field
absent" invariant in `offeredLanes`' comment), so a global "some lane is
existence-required" check is wrong. The
roster's presence is the signal (same rule as `resolve-file`). *(Spec author's
call, after the builder check.)*

### Guard (`src/shared/findings.ts`, `src/shared/findings-guards.ts`)

- `OncallFindings` type added to `LaneFindings` — a PROJECTION of only the
  fields the renderer reads (per `findings-guards.ts`' rule that a projection
  declares nothing the lane does not use). `selection`, `truncatedCount`,
  `otherActiveIncidents`, `query`, `generatedAt`, `latencyMs` and every
  `incident` field but `openedAtMs` are not in it.
- `oncallFindingsFrom(raw)` registered in `LANE_PARSERS`. Returns `undefined`
  (→ prose fallback) on any structural mismatch, an unknown `status`/`reason`/
  `source`, or a non-finite number where a time is required.
- `gaps` follows the existing pattern: stored on `LaneState` as a sibling, not
  inside the findings.

### Renderer (`src/panel/findings/oncall-view.ts`, wired in `renderFindings`)

Section order and wording (copy is the builder's to polish; the rules are not):

```
Who’s on call and what changed                         ▾
 PagerDuty synced 4 min ago
 ON CALL NOW   Dana Levi · Primary · L1 · until 18:00   (you)
               Omer K · Secondary · L2 · until 18:00
 LAST DEPLOY BEFORE THE ALERT — timing, not a cause
               prod · 2h 10m before the alert · success
               PR "Retry budget" · +120 −34 · 6 files    CI: success
 EARLIER INCIDENTS ON THIS SERVICE   4
               "5xx spike" · closed 3 days ago by omer@…
               (+3 more)
 CHAT (24h)    7 messages
               3 titles, linked · (+4 more)
 Gaps: … (renderGaps, verbatim)
```

1. **Sync freshness line.** `lastSyncMs` → "PagerDuty synced N ago" (aged
   against the render clock, so it stays true under cache replay — the wire's
   `ageMs` is frozen at generation time). `reason`
   `no_sync_record` → "PagerDuty has never been set up to sync, so this may not
   be current."; `never_synced` → "PagerDuty has not finished a sync yet, so
   this may not be current." All three null (allowed by the type) → "When
   PagerDuty last synced is unknown." Always shown — it qualifies everything
   below. It names PagerDuty only, because `syncFreshness` is PagerDuty's sync
   row; Jira Service Management shift staleness is covered by
   `onCallNow.sources[].stale` in section 2. *(Spec author's call.)*
2. **On call now.** `onCallNow === null` → "This incident names no PagerDuty
   service, so on-call could not be looked up." `status`:
   - `ok` → one row per shift: name, schedule or policy, `L<level>` if present,
     "until <time>" if `endMs` present, "(you)" if `isMe`.
   - `none_on_call` → "Nobody is on call for this service right now." then the
     `next` shifts (≤3) as "Next: …".
   - `no_match` → "Shift data is indexed, but none covers this service."
   - `no_data` → "No on-call shifts are indexed." (Never shown as "nobody".)
   - any source with `stale: true` → "(<source> shift data is stale)".
   - `onCallNow.gaps` (strings) listed beneath, verbatim.
3. **Last deploy before the alert.** Heading always carries "timing, not a
   cause". A lookup the gateway never made is said before any "none", as one
   line with no sub-rows: `binding.pagerdutyServiceId === null` → "This
   incident names no PagerDuty service, so deploys, changes and CI were not
   looked up."; else `binding.nimbusServiceId === null` → "This PagerDuty
   service is not mapped to a Nimbus service, so deploys, changes and CI were
   not looked up."; else `incident.openedAtMs === null` → "This incident has no
   recorded open time, so no deploy could be placed before it." (the gateway
   forces `deployment` to `null` then). Else `deployment === null` → "No deploy
   before the alert is indexed for this service." Else the deploy row
   (environment, "N before the alert" from `incident.openedAtMs -
   deployment.startedAtMs` when the deploy started before the alert, else the
   deploy's own start time; conclusion), then the change row (title linked; `+a −d · n files` from
   whichever counts are non-null — absent counts are omitted, not zero) or "No
   pull request matched this deploy.", then CI (`conclusion`, linked) when
   `ciRun` is present — a `null` conclusion reads "no result yet", never
   "null" or a pass.
4. **Earlier incidents on this service.** Not looked up, said first and with
   no count in the heading: `binding.pagerdutyServiceId === null` → "This
   incident names no PagerDuty service, so earlier incidents were not looked
   up."; else `incident.openedAtMs === null` → "This incident has no recorded
   open time, so earlier incidents could not be placed before it." Otherwise
   the heading shows `counts.priorIncidents` (the pre-cap total). That count
   **saturates**: the gateway fetches one past its list cap of 10, so a count
   above the wire list's length (11 with 10 listed) means "at least" — the
   heading reads "· at least 11" and the remainder "(+8 or more)". Up to 3
   entries: title (linked),
   "closed <when> by <email>" / "closed" / "still open" from
   `closed`/`resolvedAtMs`/`resolvedByEmail`. `(+N more)` where N =
   `counts.priorIncidents - shown`. Zero → "No earlier incidents on this
   service."
5. **Chat (24 h).** `binding.nimbusServiceId === null` → "This PagerDuty
   service is not mapped to a Nimbus service, so chat was not searched." and no
   count in the heading (the gateway keys chat on the Nimbus name). Otherwise
   `counts.messages` total ("1 message" / "N messages" — exact, never
   saturating); up to 3 titles linked; `(+N more)` from the count. Zero → "No chat mentioning this service in the last 24
   hours."
6. **Gaps** via `renderGaps`, then provenance via `renderProvenance` if the run
   carries synthesis, exactly as other lanes.

**Links:** every `url` goes through `findingLink` (`shared-view.ts`), the safe-URL
path; a null or unsafe URL renders the title as plain text.

**Times:** reuse, don't add. `formatAge` (`src/shared/freshness.ts`) for "N ago";
`formatDuration` (`src/dora/dora-format.ts`, seconds in) for "2h 10m before the
alert". If importing a `src/dora/` module into the panel is awkward, move
`formatDuration` to `src/shared/` rather than writing a second one.

### Palette

Nothing specific: the palette builds its rows from `visibleLanes`, so `oncall`
appears on an incident page automatically. Verify with a unit test.

## Testing

- Guard: valid brief → findings; each closed union with a bad literal →
  `undefined`; missing `counts` → `undefined`; extra members ignored;
  `onCallNow: null` accepted.
- `agentParams`: `oncall` on an item-scope incident → exactly `{ incidentId }`
  (and the picked-candidate id on an ambiguous header).
- Lane rules: `oncall` offered on `incident` only; withheld when the roster
  lacks it AND when the roster read failed.
- Renderer (jsdom): each `onCallNow.status`, `null` onCallNow, unmapped
  binding, null deployment, counts > shown → "+N more", zero counts, unsafe URL
  → plain text, the "timing, not a cause" wording present.
- Existing tests that MUST change (they encode the old lane set):
  `lane-input.test.ts` (incident `lanesFor` list), `agents-capability.test.ts`
  (hard-coded rosters / pr results), `panel-in-page.test.ts`'s `ITEM_TITLES`
  map (its `it.each` over item-scope pairs now includes `oncall:incident`),
  `item-urls.test.ts` (the empty-ids cases). The rule: update an expectation
  only where `oncall` is genuinely new in it, never to make an unrelated
  assertion pass.
- e2e: extend the mock gateway to publish `oncall` and answer a run with a
  fixture brief; one Playwright case on a PagerDuty incident URL rendering the
  lane (add its `COVERS` id and the matching `development.md` marker).
- Manual (`development.md`): against a live gateway with PagerDuty synced,
  open a real incident page, run the lane, confirm the payload matched the
  guard (structured render, not prose fallback).

## Docs and bookkeeping

- `CHANGELOG.md` `## [Unreleased]`: the lane.
- `ROADMAP.md` § C11.2: mark shipped; correct "Nothing upstream" to note the
  type is local; add the SDK follow-up.
- `docs/architecture.md` § The agent lanes: the `oncall` lane, its `incidentId`
  param, the existence-gated capability rule, the local-type exception.
- `store/listing.md` only if it enumerates lanes (check).

## Left to the builder

Exact copy polish within the rules above; the time formatter; how the
existence gate is expressed in `agents-capability.ts`; file split inside
`findings/`.
