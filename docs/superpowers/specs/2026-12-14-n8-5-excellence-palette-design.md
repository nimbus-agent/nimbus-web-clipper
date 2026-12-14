# N8.5 — "How are my services doing?" from the palette

Status: design, 2026-12-14. Owner decision (2026-12-14): a **palette command**, not
a lane on bound PR/build pages — option 2 of three offered.

## Intent

The gateway's `excellence` agent (Nimbus#2274, Phase 8 S6, first released in
v11.25.0) answers "how are my services doing" in one brief: the services in scope
and their owners, the top three by recent change, a four-metric DORA snapshot for
those three, feature-flag staleness and open-incident counts. It is served over
HTTP (`POST /v1/agents/excellence`, `agents` scope — not in
`EXTERNAL_EXCLUDED_AGENT_METHODS`) and named in the `GET /v1/agents` roster as
`excellence`.

The owner wants it reachable from the browser. Its headline is a ranking across
services, so it belongs on the command palette — any page, no binding — not on
one service's page. It is the second **summoned** lane, after `huddle` ("What has
my team been doing?"), and reuses that machinery end to end.

## Goals

- A palette row **"How are my services doing?"** on any page, offered only when
  the paired gateway's roster names `excellence`.
- Choosing it opens the panel's `excellence` lane and posts `{}` — every declared
  service, the gateway's default 30-day window.
- The answer renders as typed sections, never only as prose: Services, Recent
  change, DORA, Flags, Incidents.
- Every line the gateway marks as a disclosure (I31, `excellence-disclosures.ts`)
  renders — no unknown shown as 0, no failed lane shown as empty. The projection
  is bounded (below); a bound keeps disclosure rows before clean ones. A cut
  counted in `omitted` ends its section in "N more not shown — run `nimbus
  excellence` for the full brief."; a per-row list cut ends in "…" (`cut: true`);
  `top` and DORA cuts are uncounted because the gateway never reaches their caps.

## Non-goals

- **No per-service or per-team scoping.** The gateway accepts `service` (a
  declared id), `team` or `windowDays`; this client sends none of them. A lane on
  bound PR/build pages (option 1) or both (option 3) were offered and not chosen.
- No new token scope, permission, route constant or version floor: the roster
  naming `excellence` is the capability signal, as for every lane.
- No links: the brief carries service ids and counts, no item ids and no URLs.
- No `@nimbus-dev/sdk` change: the SDK (2.3.0, and Nimbus `packages/sdk` on main)
  has no `ExcellenceBrief`; this client mirrors it locally, as it does `OncallBrief`.

## Anti-goals

- A gap rendered as a zero, or a lane that could not be computed rendered as an
  empty section ("0 open incidents" when incident sources are unsynced).
- Four copies of the same "no declared service is in scope" line on a gateway with
  nothing declared.
- A summoned run large enough to evict other lanes' answers from the run store.

## The wire (source of truth: Nimbus `packages/gateway/src/agents/_lib/excellence-types.ts`)

The run poll (`GET /v1/agents/runs/{id}`) wraps it exactly as it wraps `huddle`:
`{ status, brief (markdown), findings: ExcellenceBrief, synthesis? }`.

```ts
type Lane<T> = { ok: true; value: T } | { ok: false; reason: string };
type ExcellenceBrief = {
  kind: "excellence"; agentVersion: 1; generatedAt: number; latencyMs: number;
  gaps: GapNote[];                                    // always [] today
  query: { service: string | null; team: string | null; windowDays: number };
  services: { id: string; declared: boolean; owners: { value: string; source: string }[] }[];
  change: Lane<{ rows: ChangeRow[]; top: string[] }>; // top: up to 3 active ids, ranked
  dora: Lane<{ id: string; metrics: { name: string; value: number | null; unit: string; gap: string | null }[] }[]>;
  flags: Lane<FlagsSummary>;
  incidents: Lane<IncidentRow[]>;
};
```

`ChangeRow` (`active` with `prs`/`prGap`/`deploys`/`deployGap`/`total`, `quiet`,
`not_measurable` with `gaps`), `FlagsSummary` (`unbound`, or `counts` with
`stale`/`fresh`/`notJudged`/`archived`/`notApplicable`, `staleKeys` ≤ 10,
`unsynced`, `zeroRows`, `emptyBindings`, `unboundServices`) and `IncidentRow`
(`count` with `open`/`capped`/`unknown`/`unsynced`, `no_bindings`, `no_data` with
`unsynced`, `unsynced` with `sources`) are mirrored field for field.

With nothing declared, the run is `done` and all four lanes are
`{ ok: false, reason: "declared services only: no declared service is in scope" }`.
`{}` has no `invalid_params` case.

## Design

### Lane registration

- `AGENT_LANES` gains `"excellence"` **directly after `"huddle"`**;
  `LANE_RULES.excellence = { input: "summoned" }`. The slot is visible: the
  palette passes every summonable lane as `summoned` up front and lists rows in
  `AGENT_LANES` order (only `janitor` is moved last), so `huddle` already sits
  above the page lanes and is the default Enter row on most pages. Placing
  `excellence` right after it groups the two whole-scope questions, keeps
  `huddle` the default row, and changes no palette code. Reordering summoned rows
  below page lanes is a palette policy change for both lanes and out of scope.
- `LANE_TITLES.excellence = "How are my services doing?"` — the palette row and
  the lane heading.
- Everything else is input-driven and needs no edit: the palette's `SUMMONABLE`,
  `isIntentLane`, `resolveSummonedLane` (pairing only, no recognition),
  `agentParams` → `{}`, the run cache key (`summoned`/`""`/lane, so no collision
  with `huddle`), the poll, roster gating (`failsClosed` withholds it when the
  roster is unavailable), and the 64 KB summoned findings budget. The forced
  edits are the `Record<AgentLane, …>` tables (`LANE_RULES`, `LANE_PARSERS`,
  `LANE_TITLES`, the panel's `laneState`/`laneOpen`) and the exhaustive switches
  (`renderFindings`, `itemIdsOf` → `[]`, `agentParams`' unreachable group).

### The local mirror and its projection

`ExcellenceFindings` (a projection of the gateway type, wire nesting kept so the
guard is idempotent) and `excellenceFindingsFrom` both live in
`src/shared/excellence.ts`, whose header names the gateway source file; the
`LaneFindings` union in `src/shared/findings.ts` imports the type. The guard rebuilds every object field by field, validates
enums with `isOneOf`, and requires each `Lane` to be exactly one of its two arms.

Dropped by the projection: `agentVersion`, `latencyMs`, `gaps` (always empty; if a
future gateway fills it, the shared gap rendering still reads it from the raw
findings via `gapsOfBrief`), `query.service`/`query.team` (always null here).
Kept: `generatedAt`, `query.windowDays`, the five content fields, and an
`omitted` record (below).

**Bounds.** The gateway bounds only `staleKeys` (10) and `top` (3); DORA covers
only the ranked services (≤ 3). Everything else is unbounded on the wire, so the
guard bounds it:

| List | Keep | Order kept |
| --- | --- | --- |
| `services` | 50 | wire order |
| `services[i].owners` | 10 | wire order |
| `change.rows` | 50 | the `top` rows first (in `top` order), then disclosure rows (`not_measurable`, or `active` with a gap), then the rest, each group in wire order |
| `change.top` | 3 | wire order |
| `dora` services | 10 | wire order |
| `dora[i].metrics` | 8 | wire order |
| `incidents` | 50 | disclosure rows (any row but a clean `count`) first, then clean counts |
| `flags.staleKeys` | 10 | wire order |
| `flags.unsynced` / `zeroRows` / `emptyBindings` / `unboundServices` | 20 each | wire order |
| per-row `gaps` / `sources` / `unsynced` | 10 each | wire order |

The view re-sorts nothing: after the guard, `change.rows` is rendered top first,
then the rest, as the CLI does.

**Dropped counts** live in one record on the projection, modelled on
`huddleOmittedFrom`: `omitted: { services, changeRows, incidents, staleKeys,
flagLines }` — each a count, **absent on the wire (→ 0)** and validated with
`isCount` on a projection, the guard adding what it drops this pass to what the
input already carried, so re-running it over its own output is a no-op. Per-row
lists cut at 10 carry no count: the row (a service, change row or incident row)
gains `cut: true` — absent when nothing was cut, so wire input defaults to
uncut and a re-run over a projection keeps it — and the view writes "…" after
the row's last kept item.

**Strings.** Two classes, never mixed:
- *Identifiers and tokens* — service ids, `top` entries, metric `name`, `unit`,
  gap codes, owner `source`, provider names: kept exactly; one over 256
  characters rejects the whole answer (prose fallback), because a cut id would
  break the `top`↔row join and a cut unit would mis-format a value.
- *Free text* — lane failure `reason`, `emptyBindings` lines, owner names, stale
  flag keys: cut at **280** characters with "…", so a multi-provider reason or an
  empty-binding line keeps its meaning.

Measured: a typical large scope (30 services, two owners each, 30 change and
incident rows) is about 12 KB, well inside the 64 KB summoned budget; a fully
max-bounded answer (every list at its cap, every free text at 280) is about
680 KB, so an extreme catalog falls back to the prose brief, as any over-budget
lane does. A malformed answer (any guard rejection) falls back to
the prose `brief`, like every lane.

### The view (`src/panel/findings/excellence-view.ts`)

Wording follows the CLI renderer (`render/excellence.ts`) and the disclosure
builder (`excellence-disclosures.ts`) so a user comparing the two sees the same
lines. Sections, in order:

1. **Header line**: "All declared services · last N days", with the answer's age
   (`formatAge` on `generatedAt`).
2. **Services**: always rendered, as the CLI does: `id` (with "catalog only" when
   `declared` is false), owners as `name (source)`. Empty → "No services in
   scope." With nothing declared, catalog-only services (e.g. from Backstage) are
   still listed here.
3. **One shared failure.** When all four metric lanes (`change`, `dora`, `flags`,
   `incidents`) failed with the *same* reason, one line replaces their four
   sections: "Recent change, DORA, flags and incidents could not be computed:
   <reason>", then — only when the reason is the no-declared-service one —
   "Declare a service in the gateway's `nimbus.toml` (`[ci.service.<id>]` or
   `[metrics.dora.<id>]`) to see it here." The collapse keys on equality of the
   four reasons; only the extra sentence keys on the reason text.
4. **Recent change**: the ranked `top` first, numbered, then the other rows;
   `changeLine` wording (`3 merged PRs, deploys not measured (no_repos)`, `quiet`
   → "no merged PRs or deploys recorded in the window", `not_measurable` →
   "change not measurable (…)"). Fewer than three ranked → "N service(s) with
   recorded change." when fewer than three are ranked **and** there is at least
   one row.
5. **DORA**: per ranked service, its four metrics, values formatted as the
   gateway's `valueText` does, with its `num()` rounding (two decimals at most,
   trailing zeros dropped, integers bare): `seconds_median` → "N h median",
   `ratio` → "N%", `deploys_per_day` → "N per day", otherwise "N unit"; a null value is "not
   measured (gap)"; a measured value with a gap keeps "(gap)". Empty → "No ranked
   service to measure."
6. **Flags**: `unbound` → the gateway's `FLAGS_UNBOUND_LINE` verbatim, "no feature
   flags are bound to these services" (every disclosure line keeps the gateway's
   exact text, case and punctuation included, so it can be matched against the CLI); else the
   CLI's head line (`N stale, N fresh, N not judged`, or its two special cases),
   the stale keys, then every disclosure family (`<provider> not synced`,
   `0 bound <provider> flags indexed`, each empty binding, `<id> binds no feature
   flags`).
7. **Incidents**: one line per row, `incidentLine` wording; capped renders
   "200+ open"; `unknown` > 0 renders ", N of unknown status"; a `no_data` row is
   never "0 open".

A failed lane renders "<label> could not be computed: <reason>" in its own
section, `<label>` being the gateway's `LANE_LABEL` (`recent change`, `DORA`,
`flags`, `incidents`) set in a `<strong>` element; the others still render. Gap codes render as sent (`no_repos`), as the
CLI does — a humanised dictionary is a follow-up, not this change. A list cut counted
in `omitted` ends with "N more not shown — run `nimbus excellence` for the full
brief."; a per-row cut ends in "…"; `top`/DORA cuts are uncounted (unreachable
caps). All text
goes in through `textContent`.

### Store and prose

- `agent-run-store.ts`'s summoned-budget comment assumes one summoned run (48 KB
  over the 256 KB worst case); with two it is 96 KB. Update the arithmetic; no
  constant changes.
- Stale counts: "ten lanes" → eleven (`glossary-view.ts`, `architecture.md`),
  "the other eight" → nine (`item-urls.ts`, `panel-view.ts`); `huddle`-only prose
  that says "the summoned lane" names both.
- `CLAUDE.md`'s local-mirror list (today three: `OncallBrief`, `PrereviewBrief`,
  `IncidentView`) gains `ExcellenceBrief`, and so does `ROADMAP.md` § Ecosystem's
  copy of the same list.
- Comments that describe a summoned lane as one that asks paired teammates
  (`failsClosed` in `types.ts`, `visibleLanes` in `lane-input.ts`, the summoned
  `RunSubject` in `agent-run-store.ts`, `architecture.md` § Summoned lanes) are
  reworded: a summoned lane is one that needs nothing from the page; `huddle`
  fans out to teammates, `excellence` is a local read. `findings.ts`' list of
  `LaneFindings` arms gains `excellence`.
- `architecture.md` § Summoned lanes generalises to both lanes, with an
  `excellence` subsection: what it sends, why no scoping, the projection bounds.
- `ROADMAP.md`: the N8.5 section goes (shipped work leaves the roadmap); its
  coverage-map row becomes "✅ palette" like `huddle`'s; the two sentences that
  call N8.5 "the one open item" are rewritten. A per-service variant is **not**
  filed: the owner chose against it, and the roadmap lists only what is planned.
- `CHANGELOG.md` `[Unreleased]` → Added.

## Testing

- Unit: guard round-trip (idempotence table row), every arm of every union, a
  malformed lane (both `ok` arms mixed) rejected, bounds and their "N more"
  counts (a `top` row past position 50 survives; disclosure rows outlast clean
  ones; the `omitted` record is wire-absent → 0 and idempotent on re-run), an
  over-long id rejecting the answer while an over-long reason is cut at 280; view tests for each section, the shared-failure collapse
  (and its absence when reasons differ; Services still listed beside it), a single failed lane beside three good
  ones, capped/unknown/no_data incidents never reading as 0, DORA formatting per
  unit; lane-rule, lane-input, palette and agents-capability tests extended for a
  second summoned lane (withheld when the roster is unavailable or omits it,
  offered with no version floor).
- E2E (mock gateway, no federation needed): `test/e2e/excellence-lane.e2e.ts`,
  `COVERS` `excellence-lane` — the palette row appears when the roster names
  `excellence`, is absent when it does not, and choosing it posts `{}` and renders
  the sections from an `AGENT_RUN_DONE_EXCELLENCE` fixture; with a matching
  `<!-- e2e:excellence-lane -->` step in `development.md`.

## Left to the builder

Exact CSS (reuse `findings-css.ts` classes where they fit), test file split, and
the fixture's contents beyond covering every arm once.

## Review dispositions

Antigravity, round 1 (2026-12-14) — nine findings, all accepted:
1. The shared-failure collapse hid catalog-only services → Services always renders.
2. A naive 50-row cut could drop ranked rows and disclosures → priority order per list.
3. The lane's slot is visible in the palette → after `huddle`, rationale corrected.
4. Dropped counts had no schema → the `omitted` record, huddle-style.
5. Several lists unbounded, budget arithmetic wrong → full bounds table, honest worst case.
6. Cutting every string would break ids and units → two string classes.
7. `CLAUDE.md` already lists three mirrors; `ROADMAP.md` § Ecosystem missed → both updated.
8. "Summoned = asks teammates" comments go false → reworded.
9. Wording drift from the CLI (`rows.length > 0`, `num()`/"h median", `LANE_LABEL`) → aligned.

Antigravity, plan round (2026-12-14) — two findings landed in the spec: per-row
cuts needed a representation (`cut: true`), and the unbound-flags line keeps the
gateway's exact text.
