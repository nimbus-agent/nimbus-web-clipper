# Pre-review (N8.1)

Part of [Architecture](../architecture.md).

On a recognised `pr` page the panel shows a **Pre-review** section: files that
usually change together with this PR's files (each with its example PRs linked),
the owner's own past review notes on the repository and the terms those reviews
keep raising, how big this PR is in **lines** against comparable merged PRs, and
the brief's gaps. It reads `POST /v1/prereview { url }` (Nimbus#2260, gateway
v11.25.0), loads on its own when the panel mounts, like deploy readiness, and
renders the **typed** `brief`, never the gateway's `markdown` field — a markdown
→ HTML path in a page DOM is an XSS surface this client has never had, and it
would lose the links. Nothing is posted to the pull request. Where it lives:
`src/background/prereview-client.ts` / `prereview-handlers.ts` /
`prereview-pref.ts`, `src/shared/prereview.ts`, and `src/panel/prereview/`
(controller, pure view, CSS) mounted into the panel's `prereviewHost` (see
"The panel body is five permanent hosts" in [The command palette (3.1)](./command-palette.md)).

**A section, not a lane — for the same reasons deploy readiness is one.**
Pre-review is not an `agents.*` method, is not in the `GET /v1/agents` roster,
and answers synchronously with no run id. Making it a lane would need a roster
exemption and a fabricated run, exactly the cost
[Deploy readiness is a section, not a lane](./deploy-readiness.md#deploy-readiness-is-a-section-not-a-lane)
already declined.

**Its own scope, not `agents`.** The gateway puts the route under a `prereview`
scope because the brief quotes the owner's own past review text — more personal
than an agent's answer about a page. It is a read over POST like
`/v1/clips/related`, not an I13 write. `prereview` is not in the gateway's
`LEGACY_SCOPES`, so no browser holds it until the owner runs
`nimbus clip scopes <label> --set …,prereview`. The client never asks for it at
pairing time; it only explains the gap: a 403 goes through the shared
`scopeRefusal` + `withLabel` steps, and the section shows one quiet line,
"Pre-review needs a separate grant.", with the pasteable command behind a
disclosure. That hint is rendered by `src/panel/scope-hint.ts`, which the
Incident record section shares with its own lead line and dismiss message.

**A 404 is two different answers, told apart by the body.** A current gateway
answers a miss as JSON `{ error: "unresolved", reason, detail }` — `404
not_indexed`, `409 ambiguous`, `422 not_a_pr`, `400 unresolvable_url` — and the
section turns each into plain words (`not_indexed` names
`nimbus connector sync <service>`). A gateway older than v11.25.0 answers the
route with a plain 404 and no such body: `unsupported`, and the section renders
**nothing** — no heading, no error. There is no version floor; the route's
presence is the capability signal, as for `resolve-file` and `resolve-ids`. An
`unresolved` body whose `reason` is outside the four is `malformed`, never a
widened `string`. The client's route-specific arms (`unresolved`, 429) run before
the shared `scopedRouteFailure`, which is called last, and a body that stalls
past `PREREVIEW_TIMEOUT_MS` (10 s, like deploy readiness) is detected by
`signal.aborted` after `readJson` and reads `timeout`, not `malformed`.

**The worker re-recognises the page.** The panel's `prereview` message carries
only `pageUrl`. `handlePrereview` re-runs `recognise(pageUrl, origins)` and only
a `pr` recognition reaches the gateway — and what it sends is that recognition's
`resolveUrl`, never the content script's raw URL; anything else answers
`not_a_pr_page` with no request, and the section stays silent. This is the same
gate `handleResolve`, `handleFetch` and the agent lanes apply.

**The brief type is mirrored by hand.** `PrereviewBrief` is gateway-local
upstream (`packages/gateway/src/agents/_lib/prreview-types.ts`); the SDK carries
nothing for it. `src/shared/prereview.ts` copies it field for field and
`parsePrereviewBrief` validates every field the view reads, rebuilds the object
instead of passing the input through, and requires `kind: "pr_prereview"` and
`agentVersion: 1` — an unknown version is `malformed`, not best effort. `GapNote`
still comes type-only through `findings.ts`, validated with `gapNotesFrom`, so
the SDK keeps one import site. It is the second hand-mirrored type after
`oncall`'s (N8.2's `IncidentView` is the third). Taking them from the SDK is a
`ROADMAP.md` ecosystem item: the SDK publishes `OncallBrief` already, while this
type and the incident record have to move there first.

**Untrusted text, linked only through the link rule.** Review-note bodies are
set with `textContent`, whitespace-collapsed and capped at `PREREVIEW_NOTE_MAX`
(280 characters, ending in `…`). PR URLs go through `findingLink`
([What can be linked, and what cannot](./lane-answers.md#what-can-be-linked-and-what-cannot-46)):
`null` or a non-http(s) URL is plain text. A thin answer says it is thin: a PR
whose files are not indexed, or whose file list was truncated, never reads as
"no co-changes".

**Dismissal suppresses the rendering, never the request.** "Don't show this
again" on the scope line sends `prereview-dismiss`; the worker owns the flag
(`prereview-pref.ts`, default and fail-safe *not* dismissed, so an unreadable
value shows the hint) and the `insufficient_scope` reply carries `dismissed`, so
the panel never touches storage. The request is still sent on every mount, so a
scope granted later shows the brief with no extra step. Only the scope refusal
is suppressible — a granted pre-review that then misses, times out or comes back
malformed still says so. Options' trust stage has
`#prereview-hint-toggle` ("Explain when pre-review needs a separate grant") to
bring the hint back.
