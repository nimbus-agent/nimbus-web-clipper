# Lanes on an issue, an incident and a file

Part of [Architecture](../architecture.md).

## Item lanes on an issue or an incident (Phase C6)

`why`, `expert` and `ownership` now also belong on `issue` and `incident` —
a Jira issue, a Linear issue, a PagerDuty incident — with the `item` scope,
answering about the one indexed item the page resolves to rather than about a
whole connector. Each sends the gateway's `itemUrl` arm, not the `prUrl` arm
`why` sends on a PR or the title-based `topicOrFile` arm `expert` still sends
there to a gateway below the version floor (see `agentParams` in
`handlers/agent-params.ts`). Because a lane can now answer the same question with different
wording depending on where it is asked, the item surfaces get their own lane
titles — "How did we get here", "Who should I talk to", "Who owns this"
(`ITEM_SURFACE_TITLES` in `lane-input.ts`) — rather than the PR-flavoured
"Why does this change exist" reused on a page that is not a change under
review.

**Capability discovery: the panel asks the gateway, rather than assuming.**
The lane list used to be a hardcoded assertion about a gateway the user might
not be running — an older one answered a lane by failing it, one request and
one visibly broken lane after the panel had already offered it. `resolve` now
also reads `GET /v1/agents` (`agents-capability.ts`'s `fetchAgentRoster`,
already under the `agents` scope every paired token needs for lanes at all)
and returns the published set as `offeredLanes` on the resolve response, and
the panel renders only what that set contains.

**The roster fetch must call the global `fetch` unbound.** The worker hands
`fetchAgentRoster` the global `fetch` itself, and calling it as
`deps.doFetch(...)` runs it with `this === deps`, which a WebExtension context
rejects ("Illegal invocation"). The surrounding `catch` reported that as an
unavailable roster, so for a while every read silently failed and the lanes it
gates were never offered (and `expert` on a pull request never learned the
version it needed to send `itemUrl`). The function destructures `doFetch`
first; any new client taking a fetch dependency should do the same.

**Absent means "filter nothing."** `offeredLanes` is an *optional* field on the
resolve response, deliberately distinct from an empty list: a roster read can
fail for the same reasons the connector-health read can (a 404 from a gateway
older than the route, an unreachable gateway, a timeout, a malformed body), and
the rule in every one of those cases is that the panel renders exactly what it
rendered before this feature existed. An empty `offeredLanes: []` would withhold
every lane on a gateway that simply could not be asked, which is the
connector-health gate's own lesson applied a second time: a gateway that cannot
answer a capability question is not a gateway with no capabilities. `offeredFor`
(`handlers/resolve.ts`) spreads the field in only when `offeredLanes` produced a set,
using `exactOptionalPropertyTypes` to keep an explicit `offeredLanes: undefined`
— a different type from an absent key — off the wire.

**"Exactly what it rendered before" is per surface, and that is why a failed
read is not simply unfiltered.** On `pr`, `home` and every other surface whose
lanes need no floored arm, a failed roster read sends no field and filters
nothing — those pages are byte-identical to what they were. On `issue` and
`incident` it sends a *present* list: this surface's lanes **minus** the three
item-arm ones. Which is the same thing said consistently, because what those
pages rendered before this feature is a header, freshness, Related and
`glossary` — not three item lanes (and, on `incident`, not `oncall` either; see
"The on-call lane" below). Returning "unfiltered" there would have made
the more ignorant state the more permissive one: a roster that answered *without*
a version withholds the three (the floor fails closed), while a roster that did
not answer *at all* would have offered them — to a gateway too old to serve
`GET /v1/agents`, which is precisely the population least likely to serve the
arm. `offeredLanes` (`agents-capability.ts`) makes that decision in one place;
`lanesFor` (`lane-input.ts`) only applies it.

**The version floor gates *arms*, not *names*.** `GET /v1/agents` lists agent
names, and `why`, `expert` and `ownership` have all been published for
releases — so the roster alone cannot say whether *this* gateway accepts an
`itemUrl` for them, only that the agent exists at all. `ITEM_ARM_FLOOR`
(`agents-capability.ts`) is `"7.5.0"`, the first release to carry the upstream
change (Nimbus#1421) that serves that arm, and it rides on the same roster
response rather than a second request: `GET /v1/agents` answers
`{ agents, version }`, so the fact and the check arrive together, evaluated
fresh on every resolve rather than cached with the pairing (a version cached at
pairing time would go stale the moment a user upgrades their gateway without
re-pairing, with nothing on screen to explain why the lanes stayed off). A
gateway that does not report a version at all — including 7.5.0 itself, which
has the arm but predates the version field — fails **closed** and is offered
none of the three item lanes; that costs one release of lag for anyone sitting
exactly on 7.5.0 and is the honest trade, because a gateway that cannot say
what it is has not told the panel it can answer. A development build (`0.0.0`,
or any prerelease of the floor or later) is treated as satisfying any floor, so
a gateway built locally from a feature branch — the ordinary way to run one on
`127.0.0.1` while developing this extension — is not punished for not being a
numbered release. `itemArmPolicy`
(`agents-capability.ts`) is the single table both `offeredLanes` (deciding
whether to WITHHOLD the lane) and `agentParams` (`handlers/agent-params.ts`, deciding which
arm to actually send) read, so a pair required in one place can never be sent
the wrong params in the other. It is a table of `"item-required" |
"item-preferred"`, not a boolean, because those two callers ask genuinely
different questions for one pair: `expert` on a pull request has shipped on
`topicOrFile` for releases, so it is `item-preferred` — `agentParams` sends the
sharper `itemUrl` once the roster proves the gateway meets the floor, but
`offeredLanes` never withholds it, at any version, because a gateway below the
floor still serves it on the arm it always has. Every other item pair (`why`,
`expert` and `ownership` on `issue`/`incident`) is `item-required`: `agentParams`
may send the item arm there unconditionally, because the lane was only offered
in the first place once `offeredLanes` confirmed the floor. A gateway too old to
answer `GET /v1/agents` at all is not second-guessed about the lanes it *did*
serve before: on a pull request or a dashboard the panel renders exactly as it
did, with nothing withheld — and on an issue or an incident the required lanes
are withheld, which is also exactly as it did.

**Live status: the floor now has gateways that clear it.** Upstream `GET
/v1/agents` answers `json({ agents, version }, 200)`
(`packages/gateway/src/ipc/http-server.ts`) since Nimbus#1428 shipped the
version **field** in **v7.7.0** — Nimbus#1421 had already shipped the item
**arm** itself, in v7.5.0. A 7.7.0-or-later gateway therefore reports a version
`meetsFloor` accepts, and the three item lanes run with no client change,
exactly as designed: the client side was written against this day and needed
nothing further when it arrived. 7.5.0 and 7.6.0 sit in between: they have the
arm but predate the field, so they still report no version and still fail
closed — that is not a gap to close, it is the same honest trade the paragraph
above describes, and it costs those two releases the lanes until their owner
upgrades. Do not "fix" that by loosening the floor.

**`agentParams` is now keyed by lane *and* surface, not by lane alone.** Before
this generalisation, `impact`'s render sent one param shape per lane; `why` on
an issue and `why` on a PR now need different arms for the same lane, and
`ownership` on `home` and `ownership` on `issue` already did. See [Which lanes
appear where](./agent-lanes.md#which-lanes-appear-where) for the `LaneSurfaceMap` table this is built on.

## The on-call lane (Phase C11.2)

`oncall` is offered on `incident` only — a PagerDuty incident page — as
"Who’s on call and what changed", and is second in `AGENT_LANES`, directly after
`glossary` (which keeps first place by its standing rule and does not render
without a selected term, so `oncall` is usually the first lane on an incident
page). Its request body is exactly `{ incidentId: <item id> }` — the resolved
item's id, or the picked candidate's on an ambiguous header — never a PagerDuty
incident number, never `service` or `sinceMs`: the gateway rejects a body
naming both `incidentId` and `service`, and owns the defaults. It uses the
`agents` scope already requested, so no re-pairing and no change to
`GATEWAY_PATHS`.

**An existence-required gate, with no version floor.** `oncall` is a lane no
older gateway serves, so offering it blind would turn into an error under a
lane header. `EXISTENCE_REQUIRED` (`agents-capability.ts`), keyed per
(lane, surface) like `itemArmPolicy`, makes `offeredLanes` withhold it when the
roster read FAILED and offer it on a good roster iff the roster publishes it —
whether or not that roster reports a version. It is deliberately not the
`itemUrl` arm mechanism: that one also demands `meetsFloor`, which would hide
`oncall` from a gateway that publishes it but reports no version, and the
roster's presence is the capability signal (as `resolve-file`'s route is). It is
per surface because on `pr`, `home` and every surface with neither kind of
required lane, an unavailable roster must still answer `null` ("filter
nothing"); a global "some lane is existence-required" test would break that.
`offeredLanes` itself never applies `LANE_RULES`, so on `issue` an unavailable
roster still lists `oncall`; `lanesFor` drops it there.

**The brief type is local: `oncall` and `excellence` are exceptions to the SDK seam.**
The other lanes take their answer types from `@nimbus-dev/sdk`; these two do not
yet, although the SDK publishes `OncallBrief` and `ExcellenceBrief`. (The Pre-review section's `PrereviewBrief` is the other
hand-mirrored type, and the Incident record's `IncidentView` the third; neither is
a lane — see [Pre-review (N8.1)](./pre-review.md) and
[Incident records](./incident-records.md).)
`OncallFindings` (`src/shared/findings.ts`) is therefore a *projection* of only
what the renderer reads, validated by a guard in `findings-guards.ts` that
checks closed unions (`status`, `reason`, `source`) against literal arrays and
is idempotent over its own projection, since state sanitising re-runs it on the
stored one. The cost is a copy that can drift; the mitigation is the usual one —
any mismatch falls back to the prose `brief`. Taking `OncallBrief` from the SDK
is a recorded follow-up (`ROADMAP.md` § Not tied to a gateway phase). `itemIdsOf` returns `[]` for it:
its findings carry their own URLs, never item ids to resolve.

**The renderer is focused on purpose** (`src/panel/findings/oncall-view.ts`). It
shows only what the incident page itself lacks. Deliberately not shown: the
incident block (the page repeats it; only `openedAtMs` is kept, to time the
deploy against the alert), the other active incidents, `selection`, the query
and the gateway's timing fields. The rules it keeps: every empty or unknown
case is said in words (no shifts indexed, none covering this service and
nobody on call are three different sentences, never an empty list); the deploy
section's heading says "timing, not a cause", because a deploy shortly before
an alert is a coincidence of the clock until someone shows otherwise; a
lookup the gateway never made is said as such, before any "none" — no
PagerDuty service on the incident (no deploy or earlier-incident lookup), a
PagerDuty service not mapped to a Nimbus service (no deploy or chat lookup),
or no recorded open time (nothing to place a deploy or earlier incident
before), which is why the projection keeps both `binding` ids; a `null` CI
conclusion reads "no result yet", never a pass. Lists show at most three rows
with `(+N more)` computed from the gateway's *pre-cap* `counts`, so a capped
list never hides its total. `counts.priorIncidents` saturates — the gateway
fetches one past its list cap of ten — so a count above the wire list's length
renders "at least N" and "(+M or more)"; `counts.messages` is exact. Every URL goes through `findingLink`; durations reuse
`formatAge` and `formatDuration`. The sync line ("PagerDuty synced N ago") is aged against the render clock from
`lastSyncMs`, not read from the wire's `ageMs`, which is frozen at generation and
would lie under a cache replay; it names PagerDuty only, because `syncFreshness`
is PagerDuty's sync row (JSM shift staleness is `onCallNow.sources[].stale`).
Gaps and provenance belong to the panel shell,
as for every lane. It is read-only — no acknowledge or resolve.

## The file surface (Phase C7)

A GitHub, GitLab or Bitbucket **file** page — `/{owner}/{repo}/blob/{ref}/{path}`,
and Bitbucket's `/src/` equivalent — is its own `SurfaceKind`, `file`. It gains
three lanes, phrased for a file rather than an item: *What breaks if this
changes* (`impact`), *Who knows this file* (`expert`), *Who owns this*
(`ownership`). `SURFACE_LANE_TITLES.file` is a separate object from the item
titles precisely so the two can diverge; do not collapse them because they
happen to share `ownership` today.

**The coordinate crosses the wire unsplit, deliberately.** The recogniser emits
`{ repo, refAndPath }` where `refAndPath` is everything after `/blob/` — ref and
path still joined. A branch name may contain slashes, so `feat/auth-v2/src/a.ts`
is ambiguous without the repository's branch list, and a browser could only learn
that by calling the forge. The gateway holds the file list and tries the splits.
The client must never attempt that split.

**The probe is the capability gate — there is no version floor.** The panel calls
`GET /v1/items/resolve-file` once per page (`resolve` scope, not `agents` — it
resolves and runs nothing). Its four outcomes must never collapse into fewer:

| Outcome | Panel |
| --- | --- |
| `found` | the three lanes, answered about the file |
| `remote_not_tracked` | one sentence: no local checkout of this repo. No lanes |
| `file_not_indexed` | one sentence: checkout exists, file is not in it. No lanes |
| `unsupported` (404) | recognised, named, **no lanes and no banner** — silently |

A `FILE_ARM_FLOOR` mirroring `ITEM_ARM_FLOOR` would be wrong here. `ITEM_ARM_FLOOR`
exists because `GET /v1/agents` lists agent *names*, not their *arms*. This route
ships strictly after the forge arm it needs, so its **presence** proves that arm
exists — a direct capability probe that cannot drift the way a floor constant
needs raising.

The 404 arm is load-bearing and easy to break. It is what every gateway older
than the route does, and it must stay a silent, correct degradation rather than
an error state. `test/e2e/file-lanes.e2e.ts` pins it.

**Related is still offered on a file.** The Related lane is withheld on `home`
alone; a file takes the same arm as every other recognised surface. Whether a
blob page's title is a good `/v1/clips/related` key is an open product question —
the answer today is "it is offered", and the e2e records that rather than
asserting it away.

**Two lanes are permanently excluded, not deferred.** `ghost` and `conflicts` are
federation-only and the gateway's forge arm refuses namespaces, so both would
answer nothing on every gateway forever.

**The bound worth knowing before filing a bug.** The gateway walks a
`tracks_remote` edge that only `parseRemoteUrl` writes, and that accepts exactly
three hosts — `github.com`, `gitlab.com`, `bitbucket.org` — with an `owner/name`
path of exactly two segments. So a **self-hosted** forge (GitHub Enterprise and
friends) and any **GitLab subgroup** project answer `remote_not_tracked` however
the reader's checkout is configured, because no `repo` entity can exist for them.
The client recognises self-hosted forges and sends `service: "github"` regardless
of host, so it reaches the route and gets that answer. That is upstream's bound,
not a defect here; widening it is a separate feature with its own config surface.
