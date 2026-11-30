# Phase 1.2 — The Activity page reads every ledger row — design

**Date:** 2026-11-30 · **Status:** draft for review · **Roadmap:** `ROADMAP.md`
§ 1.2 · **Gateway checked:** Nimbus `b8933dfbc`

## Intent

The Activity page (`src/ledger/`) reads the gateway's egress ledger back so the
user can see what was done on their behalf. The gateway now writes many more
kinds of row than the page was built for — outside agents, chat posts, model
calls, browser requests, generated tools, registry fetches, bookkeeping markers,
incident-linked and standing-rule-approved actions. Today all of them render as
"Other", and some render a **misleading** "client" name. A trust page that files
half its rows under "Other", or names a model as a client, stops explaining.

**Goal:** every row the gateway writes renders with a truthful name, and the page
never claims a row was caused by a client — ours or another — unless the row's
`sourceId` actually is a caller identity.

## What the gateway writes (verified in source at `b8933dfbc`)

`source_type` is a frozen 15-member union (`egress/egress-source-type.ts`).
What `source_id` holds depends on the type:

| `sourceType` | Writer | `sourceId` holds | Caller identity? |
|---|---|---|---|
| `http` | `agent-brief-egress.ts` | the caller's client label | **yes** |
| `mcp` | `agent-brief-egress.ts` | the caller's client id | **yes** |
| `sync` | `sync-egress.ts` | the caller's label, or `null` for the scheduler | **yes** (or null) |
| `task` | `egress-record.ts` | the request's session id; `agent:<captureId>` for an outside agent; a client id starting `agent:` is stored as `session:agent:…` | **yes** (session / outside agent) |
| `model` | `model-egress.ts` | the model name | no |
| `chatops` | `chatops-egress.ts` | a salted hash of the channel id | no |
| `browser` | `browser-egress.ts` | the computer-use session id | no |
| `tool` | `tool-egress.ts` | the generated tool's id | no |
| `registry` | `registry-egress.ts` | `null` | no |
| `boot` | `egress-boot-marker.ts` | the serialised coverage vector | no (marker) |
| `prune` | `egress-prune.ts` | the boundary hash | no (marker) |
| `degraded` | (union member; lost-append recovery marker) | — | no (marker) |
| `outcome` | `outcome-egress.ts` | the authorising row's hash | no (marker; already handled) |
| `peer`, `session` | no appender yet | — | treat as no |

`payloadSummary` is, for most types, the redacted payload as JSON, capped at
256 UTF-16 units with a `…[truncated]` suffix past the cap (so a truncated
summary is not valid JSON). It is **not** JSON for every type — a `browser` row's
is `"<resourceType>: <reason>"` — which is why the head is read only from `task`
rows and a parse failure is never an error.
For a `task` row the gateway writes a **head** first, in this order, before the
action's own payload keys: `incident: { id, version }` (an incident-linked
action), `agent: { label }` (an outside agent's action; label ≤ 48 UTF-16 units)
and `standingFire: { ruleId, fireId }` (an action a standing rule approved). A
payload cannot spell these keys itself — the gateway strips them.

`hitlStatus` may be `standing_approved` (parsed since #144).

## Design

### 1. Attribution: only identity-bearing rows can be "ours" or "another client's"

`partitionRows(rows, ourLabel)` keeps its three buckets and its shape, and gains
one rule, applied in this order:

1. `sourceType` is **not** caller-bearing (`http`, `mcp`, `sync`, `task`) →
   **others** — whatever `sourceId` holds, `null` included. A model named the
   same as this device's label is not this device, and a registry fetch (always
   `null`) had no caller to be unattributable *from*.
2. `sourceId === null` → **unattributable** (unchanged for every type that
   bears a caller: "the gateway could not say who asked").
3. **Only `http` and `sync` rows can be ours.** This browser reaches the gateway
   only over HTTP with its bearer token, so it originates exactly `http` (agent
   briefs) and `sync` (`items.fetch`) rows, whose `sourceId` is its token label.
   A `task` row's `sourceId` is a session id and an `mcp` row's is an MCP client
   id — a session or MCP client named the same as this browser's label is not
   this browser. So: `sourceType` ∈ {`http`, `sync`} and `ourLabel !== ""` and
   `sourceId === ourLabel` → **ours**.
4. otherwise → **others** (unchanged).

The `agent:` prefix is **not** an attribution rule: by rule 3 a `task` row can
never be ours, and the gateway writes `agent:<captureId>` only on `task` rows
(`egress-record.ts`). A browser whose own label starts `agent:` keeps its `http`
and `sync` rows (review finding: a prefix check ahead of the label match would
have hidden them).

For `http` and `sync` rows — the only types the page rendered meaningfully
before — nothing changes, so a ledger with none of the new rows partitions
exactly as today. `outcome` markers never reach `partitionRows`
(`splitOutcomes` removes them first).

### 2. Who the row is about: the attribution cell

Today the renderer prints `sourceId` as "another client" for any non-ours row.
New rule, by `sourceType`:

- `http`, `sync` not ours → the client label, as today.
- `mcp` → **"MCP client · <sourceId>"**.
- `task`:
  - `sourceId` starts `agent:` → **"Outside agent"**, followed by the agent's
    own label from the payload head when present (`Outside agent · <label>`).
    Never the raw capture id.
  - anything else (a session id, including the gateway's `session:agent:…`
    neutralised form) → **no attribution cell**: a session id is not a client
    label and means nothing to the reader.
- `model` → **"Model · <sourceId>"** (the model name is useful, and it is not a
  client).
- `tool` → **"Tool · <sourceId>"**.
- `chatops`, `browser`, markers, `peer`, `session`, unknown → **no attribution
  cell** (a hash or a session id means nothing to the reader, and is not a
  client).
- `sourceId === null` on an identity-bearing type → "Not attributable"
  (unchanged). On any other type (`registry`) there was never a caller, so no
  cell is shown.

All of it via `textContent`, like every other gateway string.

### 3. What the row is: the action label

`ActionClass` grows from four members to a closed set, and `ACTION_LABELS` stays
a `Record` (over every class but `other`, see below) so a member without a label fails the type check:

| `ActionClass` | from | label |
|---|---|---|
| `targeted-fetch` | `sync` + `items.fetch` | Targeted fetch (unchanged) |
| `background-sync` | `sync` otherwise | Background sync (unchanged) |
| `agent-run` | `http` | Agent run (unchanged) |
| `agent-brief-mcp` | `mcp` | Agent brief (MCP) |
| `connector-action` | `task` | Connector action |
| `chat-post` | `chatops` | Chat post |
| `model-call` | `model` | Model call |
| `browser-request` | `browser` | Browser request |
| `generated-tool` | `tool` | Generated tool request |
| `registry-fetch` | `registry` | Extension registry fetch |
| `federated-send` | `peer` | Federated send |
| `gateway-housekeeping` | `session` | Gateway housekeeping |
| `gateway-started` | `boot` | Gateway started |
| `recovery-marker` | `degraded` | Recovery marker |
| `retention-prune` | `prune` | Retention prune |
| `other` | anything else | `Other (<sourceType>)` — never a bare "Other" |

Because the `other` label interpolates the row, the renderer formats labels
through one helper, `actionLabel(row): string` — `ACTION_LABELS[cls]` for every
class except `other`, which returns `` `Other (${row.sourceType})` `` (set via
`textContent`). `ACTION_LABELS` stays `Record<Exclude<ActionClass, "other">, string>`.
**CSS modifier classes are derived only from the closed `ActionClass` value,
never from `sourceType`** — a gateway string must not reach a `class` attribute.

`outcome` rows stay removed from the list by `splitOutcomes` (unchanged).
Only `targeted-fetch` rows render an outcome cell (unchanged).

### 4. Tags read from the payload head

A new pure `parsePayloadHead(row): { incident?: { id: string; version: number }; agentLabel?: string; standingRule?: string }`
in `src/shared/egress.ts`:

- `JSON.parse(payloadSummary)`; any throw (truncated, not JSON) → `{}`; a parse
  result that is not a plain object → `{}`.
- `incident` ← `parsed.incident` when it is an object with a string `id` and a
  finite integer `version`.
- `agentLabel` ← `parsed.agent.label` when `parsed.agent` is an object and
  `label` is a string (the gateway may write `null` there: dropped).
- `standingRule` ← `parsed.standingFire.ruleId` when `parsed.standingFire` is an
  object and `ruleId` is a string. (The gateway writes `standingFire: { ruleId,
  fireId }`; only the rule id is shown.)
- Anything of another type is dropped, never coerced.
- Read only for `task` rows — the only type the gateway writes a head for.

The renderer adds, as plain text:

- **"Incident <id>"** when `incident` is present. Never a link: the id is
  gateway-supplied text and the client has no incident route to point at.
- **"Standing rule"** when `hitlStatus === "standing_approved"`, with the rule id
  when the head carries it (`Standing rule · <ruleId>`).
- The outside agent's label goes into the attribution cell (§2).

### 5. What does not change

**One count does change, deliberately:** the Options ledger summary
(`ledger-summary-view.ts`, fed from `options.ts`) says "at least N outbound
actions" and its own header says markers are not outbound actions — but today
`boot`, `prune` and `degraded` markers reach it through `partition.others` and
inflate N. Those three are excluded from that count (they still render on the
Activity page as "Gateway started", "Retention prune" and "Recovery marker").
The marker set mirrors the gateway's `MARKER_SOURCE_TYPES` (`prune`, `boot`,
`degraded`, `outcome`).

The verdict line, the Activity page's counts (`rowsTotal`, truncation notice), the
unattributed-fetch notice (it keys on `targeted-fetch`, which is unchanged), the
outcome markers, scopes and paging. No link is built from any gateway text. No
new filter.

## Approaches considered

- **A — extend the existing three buckets and the `ActionClass` union (picked).**
  Smallest change; the partition shape and every consumer stay.
- **B — a fourth bucket for non-client rows ("gateway's own").** Clearer in the
  model, but it changes `EgressPartition`, every consumer of it, and the Options
  ledger summary's counts — more surface for the same rendered result.
- **C — render `sourceType` raw everywhere.** Cheapest, but it shows `chatops` and
  `degraded` to a reader who should not need the gateway's vocabulary.

## Tests

- `egress.test.ts`: `partitionRows` — a `model` row, a `task` row and an `mcp`
  row whose `sourceId` equals `ourLabel` are each **not** ours; an `http` row from
  a browser labelled `agent:work` **is** ours; a `registry` row with `null`
  `sourceId` is in others, not unattributable; an `http`/`sync` ledger
  partitions exactly as before. `actionClass` — one
  case per `sourceType` in the table, and an unknown type. `parsePayloadHead` —
  incident + agent + standing fire; a truncated summary; wrong-typed fields
  dropped; a non-`task` row ignored.
- `ledger-view.test.ts`: one rendered fixture per new row shape (outside agent
  with label, model, tool, chat post, registry with null `sourceId`, boot marker,
  incident-linked task, standing-approved task, unknown type), asserting the
  action label, the attribution cell (or its absence) and the tags; and a test that
  a ledger with only `http`/`sync` rows renders identically to before.
- The Options ledger summary: its count excludes `boot`/`prune`/`degraded`
  rows, and is unchanged for an `http`/`sync`-only ledger.
- No rendered `class` attribute contains a `sourceType` string (an unknown-type
  fixture with a hostile-looking type such as `x" onclick="y` renders it only as
  text).

*Review: Antigravity read this spec against the gateway source (2026-11-30);
its two critical findings (session/MCP ids counted as ours; an `agent:` device
label hiding the browser's own rows) and six others are folded in above.*

## Left to the builder

CSS class names for the new cells; exact wording of labels beyond the table if a
reviewer finds a clearer word; where `parsePayloadHead` is called (once per row
in the renderer is fine).
