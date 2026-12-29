# The activity ledger (Phase C4.1)

Part of [Architecture](../architecture.md).

The trust panel's first half answers "where does my data go?". The Activity page
(`src/ledger/`) answers the second half — "and what did it go and get?" — for a
client that can now cause the gateway to reach out.

Three decisions carry it.

**Nothing is stored.** `EgressDeps` (`src/background/egress-handlers.ts`) has no
writer, and a test pins its key set. Every row rendered comes from the gateway on
that read. A local copy is the one thing the design forbids, because it could
quietly disagree with the gateway's own `nimbus prove`.

**Attribution is exact label match, never inference — and only where `sourceId`
names a caller.** `partitionRows` (`src/shared/egress.ts`) splits a window into
*ours* / *other clients* / *not attributable*. What `sourceId` holds depends on
the row's `sourceType`: a client label (`http`, `sync`, `clip_fetch`), an MCP client id
(`mcp`), a session or an outside agent's `agent:<captureId>` (`task`) — or, for
every other type, something that is not a caller at all (a model name, a salted
chat-channel hash, a tool id, a share's content hash, a coverage vector, a
boundary hash). So: a row whose
type bears no caller is in *others*, even with a null `sourceId` (*not
attributable* presumes someone asked); and **only `http`, `sync` and `clip_fetch`
rows can be ours**, because those are the only transports this browser originates. A session,
MCP client or model that happens to share this browser's label is not this
browser, and a browser labelled `agent:…` keeps its own rows — the `agent:` prefix
is read only on `task` rows, the only ones the gateway writes it on. Timing,
destination and action class are deliberately ignored — any of them would let the
page claim a row the ledger does not attribute. The label comes from the stored `Connection`, never from the
requesting page. A current gateway writes the asking browser's label on a targeted fetch's
`sync` row. A fetch from an older gateway, with `sourceId: null`, is *not
attributable*; `actionClass` reads `method` (`items.fetch` versus `sync.run`),
which is how the page can still say a fetch was asked for by *someone* without
guessing who.

**Verification is claimed, never assumed.** "Chain verified." appears only after
`GET /v1/egress/verify` answers intact. A failed verify *request* stays distinct
from a broken chain — saying "did not verify" on a transport failure would claim
evidence we do not have. A broken chain names the first bad row when the gateway
gave one and omits the clause when it did not.

**An outcome is an annotation, not an action.** The gateway records how a fetch
ended in a SECOND row — a `source_type: "outcome"` marker naming its authorising
row by that row's `rowHash`. `splitOutcomes` takes those out of the displayed
list before `partitionRows` runs, so a marker is never listed as a row of its own
and never asked "who caused this". The marker carries a higher id than the row it
describes and the read is newest-first, so it arrives FIRST and the pair
routinely straddles a page boundary: an orphan marker is simply not rendered, and
an action whose marker is on another page reads as "Outcome not recorded" —
which, from that page's evidence, is the same thing. The page never says
"in flight"; the ledger cannot support that claim.

Counts are of ACTIONS, never rows. The gateway's `rowsTotal` includes markers —
boot markers and outcome markers alike — so the trust-panel summary counts the
partition through `countActions`, which also drops the `boot`, `prune` and
`degraded` markers that reach the partition (the gateway's own
`MARKER_SOURCE_TYPES`), and says "at least N" for both figures whenever the page
is a truncated view of the window.

**Every row is named, by what it is and who it is about.** `actionClass` maps
the gateway's source types it knows to a class (`Map`, not an object
literal, so a gateway string like `constructor` finds nothing); `actionLabel`
names it, and an unknown type is shown as `Other (<type>)`, never a bare "Other".
The page does not show `method`, so the two types whose rows differ in kind split
on it: `sync` (a targeted fetch or a background sync) and `share` (an upload, a
download or a replayed step).
The CSS modifier class comes only from the closed `ActionClass`, never from
`sourceType`. The attribution cell is chosen by type: another client's label
(`http`/`sync`/`clip_fetch`), `MCP client · id`, `Outside agent · <its own label>` (read from
the payload head, never the capture id), `Model · name`, `Tool · id`, or nothing
— a session id, a chat hash and a marker's id name nobody the reader knows.
`parsePayloadHead` reads the head the gateway writes first on `task` rows —
`incident`, `agent`, `standingFire`, stripped from the action's own payload so
none can be forged — and the page shows "Incident <id>" and "Standing rule ·
<rule>" as text. A summary cut at the gateway's 256-unit cap is invalid JSON and
yields no tag, never a guess.
