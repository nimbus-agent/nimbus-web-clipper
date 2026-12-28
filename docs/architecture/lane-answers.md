# How a lane's answer is checked and shown

Part of [Architecture](../architecture.md).

## The typed lane answer: projection, guard, renderer (Phase C8)

`GET /v1/agents/runs/{id}` has always sent two forms of an agent's answer on
the same response, and a run's `synthesis` alongside both: `brief`, the
flattened markdown paragraph `panel-view.ts` has rendered since C2, and
`findings`, the typed object that paragraph was flattened from. Both arrive
together regardless of whether this client can do anything with `findings` —
there is no separate opt-in and no version negotiation, so an older build of
this client and a newer one read the identical wire response and simply keep
different amounts of it. C8.1–C8.3 is the client learning to read the second
form, one lane's arm at a time; see the bullet on `brief` in [The agent
lanes](./agent-lanes.md) for how the two forms sit on `LaneState.done`.

Three layers turn that raw `findings: unknown` into a rendered fragment, and
each is deliberately narrower than the one before it:

1. **Projection** (`src/shared/findings.ts`) — one `<Lane>Findings` type per
   arm of the `LaneFindings` union, plus one `<lane>FindingsFrom(raw)` function
   per arm in `src/shared/findings-guards.ts`. A projection is not the wire
   type re-exported: it keeps only what this client persists and renders for
   that lane (dropping a request echo like `query`, which every lane's own
   answer already implies), and it copies a nested wire object through
   **verbatim** rather than rebuilding it field-by-field — see
   [the idempotence invariant](#the-sanitisestate-idempotence-invariant) for why
   that second rule exists.
2. **Guard** (`src/shared/findings-guards.ts`) — the SDK ships its own guards
   (`isWhyBrief` and friends), and they are dispatch-level only: `kind`,
   `agentVersion`, that `gaps` is an array, two numbers, and one bare
   `Array.isArray(b.findings)` — no element is ever validated, so `isWhyBrief`
   asserts `WhyBrief` over `{ findings: [42, null] }`. Rendering from that
   would be this codebase's most-repeated bug, "type narrow, runtime wide": a
   guard that licenses the renderer to trust fields nobody checked. So this
   client writes its own guard per lane, at element depth. **The rule a guard
   follows is not "validate what the renderer reads" — it is validate exactly
   what its projection declares**, to the depth the projection carries it, and
   no further: `isImpactFinding` validates `affectedItemId`, `isOwnershipOwner`
   validates `externalId`, and `isOwnershipCoverage` validates all ten of
   `OwnershipCoverage`'s counters, and no renderer touches any of the three —
   they are validated because the projection kept them, and a projection
   asserting a field no guard checked is exactly the bug this layering exists
   to rule out. The other half of that rule is what keeps the first half from
   over-reaching: an over-strict guard rejects briefs this client could have
   rendered, so a projection has no business declaring a field the lane has no
   use for in the first place. The two halves fit together — the guard is only
   ever as strict as the projection makes it, and the projection is kept
   exactly as wide as the lane needs, no wider.
3. **Renderer** (`src/panel/findings/<lane>-view.ts`) — a pure module taking a
   typed `<Lane>Findings`, a `Document` and `nowMs`, returning a fragment.
   `renderFindings` (`panel-view/lane.ts`) is the one place all eleven meet: a
   `switch` on `findings.kind` with a `return` in every arm and **no
   `default`** — exhaustiveness is enforced by the declared return type, so
   adding an arm to `LaneFindings` without a case here is a compile error, not
   a runtime fallthrough. It is deliberately not a `satisfies never` backstop
   either: that pattern adds a line no test can ever execute (the branch is
   unreachable by construction), and this repo's Sonar gate counts permanently
   uncovered lines — see that switch's own comment in `panel-view/lane.ts`.

A payload that fails its guard, or belongs to a lane whose arm does not exist
yet, is indistinguishable to `renderLaneBody`: both render the `brief`
paragraph, silently, exactly as every lane rendered before Phase C8. That
fallback is what let `LaneFindings` ship one arm at a time across C8.1–C8.3
without ever widening what a malformed payload could break.

## The SDK seam is type-only, and it is enforced, not just conventional

`@nimbus-dev/sdk` (bumped to 2.0.0 across C8.1–C8.3, as it started publishing
more of the lanes' own types) is a **type-only devDependency** — unlike
`@mozilla/readability`, which the ["bundled, no runtime dependencies" rule](../architecture.md#3-bundled-no-runtime-dependencies)
inlines as real running code into `capture.js`, the SDK contributes no code to
any bundle at all. Every import from it, across `src/`, is `import type`, and
`src/shared/findings.ts` re-exports its vocabulary with `export type … from` —
never a value import or re-export: either would pull SDK code into the shipped
bundle, and this extension ships with no `node_modules` for it to come from at
runtime instead. The SDK exists to give this client (and `nimbus-vscode`, and
eventually every other consumer) one shared, versioned vocabulary for the
shapes the gateway's agents answer with — a set of types to narrow against,
not code to execute.

This is not a convention resting on discipline; `scripts/check-build.mjs`
enforces it as a build gate. It does not grep the built JS for the package
name — `esbuild.mjs` builds with `bundle: true` and `format: "iife"`, which
inlines a dependency's code without necessarily preserving its specifier as a
string anywhere in the minified output, so a text search could miss a value
import once esbuild renamed or minified past it. Instead `check-build.mjs`
reads esbuild's own metafile (`metafile: true` in `esbuild.mjs`, written to
`dist/meta/<target>.json`, outside the folder that is zipped) and asserts none of its `inputs`
resolved to a path under `node_modules/@nimbus-dev` — that inspects what
esbuild actually pulled into the bundle, not the output text. A value import
anywhere in `src/` fails `bun run check-build` for both targets, not just
lints a warning.

## The `sanitiseState` idempotence invariant

`sanitiseState` (`agent-run-store.ts`) is what keeps a corrupted or
older-build `findings` payload in storage from evicting the whole run (see
"Runs outlive the panel" in [The agent lanes](./agent-lanes.md) for why `readGuarded`'s evict-on-guard-failure
rule would otherwise throw away a perfectly good `brief`): it re-parses a
stored run's `gaps`, `synthesis` and `findings` through the same
`<lane>FindingsFrom` guards described above and keeps only what survives.

**The critical fact about `sanitiseState` is *when* it runs: on every read,
not once on write.** `getRun` calls it through `toStoredRun` on every call,
and `getRun` is not only the first-expand path — it is also what
`handleAgentState` reads on the panel's ~1s open-panel repaint poll (see [The
agent lanes](./agent-lanes.md)). So a guard is not run once against the gateway's wire
object and then trusted forever; it is run again, against **its own previous
output**, on every single repaint of an open panel showing a `done` lane.

That makes idempotence a correctness requirement, not a nicety:
`laneFindingsFrom(lane, laneFindingsFrom(lane, wire))` must equal
`laneFindingsFrom(lane, wire)` for every arm. A guard that can parse the wire
shape but not the shape it itself projects will accept the finding on the
first read (when `state.findings` is still the raw wire object, fresh off
`terminalLaneState`) and reject it on the very next read (when
`state.findings` is now the stored projection) — silently falling back to the
`brief` paragraph with nothing logged and nothing failed. **The lane becomes
unreachable in production the moment the panel repaints, while every unit
test that only ever fed the guard wire-shaped input keeps passing.**

This is not hypothetical: C8.2 shipped exactly this bug. `decisions`' wire
object nests its truncated-source count as `stats.truncatedSources`, but the
`DecisionsFindings` projection flattens it onto a sibling field,
`truncatedSources`. The guard was written to read the wire's nested shape —
correct on the first parse — but the projection it returned no longer had
that shape, so parsing its own output back through the same guard failed.
`why` and `glossary` happened to survive C8.2 only because their projections
are already flat; nothing about the layering *guaranteed* that, which is why
C8.3 added an explicit idempotence test per new arm rather than trusting the
pattern to hold by inspection.

The fix, and the rule every arm's guard now follows: **when a projection
renames or nests a wire field differently than the wire sends it, the guard
accepts both the wire shape and the flat projection shape on read.** The more
durable version of the same fix, used by every arm added since — `expert`,
`impact`, `ownership`, `catchup` in C8.3 — is simpler still: copy a nested
wire object through the projection **verbatim**, never rebuilt field-by-field,
so there is no renaming or flattening step left for a guard to disagree with
itself about. `CatchupFindings.involvement` and `OwnershipFindings.target` /
`.parentDirectory` are kept as their SDK-shaped objects unchanged for exactly
this reason.

## What can be linked, and what cannot (§4.6)

Exhaustive inventory of every URL and every id across the eleven lanes'
findings, current as of N8.5:

| carries a URL | carries a resolvable item id, resolved | carries neither |
| --- | --- | --- |
| `why.findings[].url`, `why.changeSubject.url`, `why.itemSubject.url` | `catchup.sections[].items[].itemId` | `impact` |
| `decisions.entries[].evidence[].url` | `expert.ranked[].evidence[].itemId` | `ownership` |
| | | `huddle` (a teammate's federated items: no id, no URL) |
| | | `excellence` (service ids and counts: no id, no URL) |
| | | `janitor` (a recency verdict about a selected resource id) |
| `glossary.entries[].topSources[].url` | | |
| `oncall.deployment.url`, `.change.url`, `.ciRun.url`, `.messages[].url`, `.priorIncidents[].url` | | |

Six lanes now render a clickable link through the shared `findingLink`
builder and `safeHttpUrl`. **Three** (`why`, `decisions`, `glossary`) always
did — they carry a real URL straight off the wire, and `oncall` (C11.2) joined
them, with a nullable `url` on each of its rows. **Two more** (`catchup`,
`expert`) carry an item id rather than a URL, and C8.3 shipped them
link-less because this client had no reverse resolver: `GET /v1/items/resolve`
maps a URL *to* an item, not an item id back to a URL. 2026-09-08's phase
added exactly that missing direction — `GET /v1/items/resolve-ids`, a route
distinct from (and lighter than) `/v1/items/resolve` — and wired it end to
end: `resolveAndPersistItemUrls` (`service-worker/agent-polls.ts`) fires once a
poll lands `done` on either lane, `resolveItemUrls` (`item-urls.ts`) chunks
the ids against both of the route's bounds and tolerates a chunk — or every
chunk — failing, and the resulting `ItemUrlMap` is persisted as `itemUrls`,
a sibling of `findings` on the stored `done` state (same byte budget, see the
"Runs outlive the panel" bullet in [The agent lanes](./agent-lanes.md)).
`renderExpertFindings` and `renderCatchupFindings` take that map as a fourth, optional argument and pass each id's looked-up URL
straight into `findingLink` — a map miss (unresolved id, or no map at all on
an older/un-scoped gateway) needs no branch of its own, because `findingLink`
already renders plain text when its URL argument is absent or unsafe. The
other seven renderers keep their original signatures; only the two lanes that
gained a map take one.

**Resolved once, cached with the run — and no version floor.** Resolution
happens exactly once, in the background worker, the moment a poll lands a
`done` state with `findings`; the panel never triggers it and holds no token
to call `resolve-ids` itself even if it wanted to. The resulting map is
written through `putItemUrls` (`agent-run-store.ts`), which does its own
read-verify-write inside the store's single-writer lock rather than a plain
`getRun` followed by `putRun` — the race that fix closed. A link the reader
follows an hour later is therefore the URL the index held when the agent
answered, not a fresh lookup on every panel open: **it is cached with the run,
never re-fetched on repaint.** Size is bounded the same way `findings` already
is — `findingsAndUrlsBytes` measures `findings` and `itemUrls` TOGETHER against
the same `MAX_FINDINGS_BYTES` (16 KiB) `putRun` enforces, and over budget both
are dropped together, never `itemUrls` alone surviving without the elements it
annotates. And `GATEWAY_PATHS.resolveIds`'s **presence is the capability
signal**, exactly as `resolveFile`'s is: a 404 `resolve_disabled` means a
gateway older than the route (or one whose clips surface is unmounted), and
`resolveItemUrls` treats it as permanent for that token rather than retrying —
the run keeps its brief, the two lanes render exactly as C8.3 shipped them,
plain text, silently. There is no `RESOLVE_IDS_ARM_FLOOR`, by the same
reasoning `resolveFile` needed none: this route ships strictly after the data
it resolves exists to be resolved, so its own presence proves the capability
rather than a version number having to.

The remaining two (`impact`, `ownership`) carry no id or URL that names a
*result* at all; their only URLs are the queries they echo back.

**`impact` is the trap in that table, and it is worth stating plainly: the
field name lies, in a published SDK type.** `ImpactFinding.affectedItemId`
reads like an `item.id` — the kind of id `GET /v1/items/resolve-file` or a
future reverse resolver could turn into a link — but it is not one. It is a
`graph_entity.id`: every one of `impact`'s five sub-lanes selects `e.id FROM
graph_entity` on the gateway side, and `startEntityId` is the same kind of id
(or a synthetic `item:${id}` string on the topic arm). Feeding either into an
item resolver would not error — it would return empty for every row, because
`graph_entity.id` and `item.id` are two different id spaces that happen to
both be strings, and a resolver built for one accepts the other's shape
without complaint. `impact`'s renderer shows `affectedTitle` as plain text for
exactly this reason: not because no id is present, but because the id present
is the wrong kind, and treating it as the right kind would look correct in
review and fail silently in production. `ownership` carries no item id
either, by construction rather than by trap: `OwnershipOwner.externalId` is a
*person* id and `OwnershipTargetView.displayPath` is a path, so there was
never a candidate field to confuse for one.

None of the four lanes C8.3 added ever promised a link it could not deliver:
every title rendered as text at the time, and nothing in their copy implied a
link was one gateway release away. That is exactly what let the eventual
reverse resolver land as a wrap rather than a redesign — C8.3 deliberately
left `expert` and `catchup`'s renderers accepting the shapes they'd need
later. `impact` and `ownership` remain link-less on purpose and permanently:
neither carries an item id a resolver could ever answer for (see
`item-urls.ts`'s own comment on the trap in `ImpactFinding.affectedItemId`).
