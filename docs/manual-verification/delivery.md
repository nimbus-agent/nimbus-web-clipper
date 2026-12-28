# Checklists: deploys, pull requests and incidents

How to read these steps: [Development](../development.md#how-to-read-the-checklists).

## Manual verification — Deploy readiness (C10)

**Every numbered step except 4 and 6 runs on every PR**
(`test/e2e/deploy-readiness.e2e.ts`), so this pass is not outstanding for the
client half. What it cannot prove is a real `GET /v1/preflight/deploy` answer
— the mock returns exactly the fixture a scenario hands it, never a real
preflight computation over a real index.

Prereq: paired, gateway running, page access granted on a repo you have bound
or want to bind. The verdict's route (`preflight/deploy`) is on the gateway's
public read-only table — no scope, no re-pairing, no `nimbus clip scopes`.
The page's branch rides on the resolve answer the panel already has
(`item.branch`, gateway v10.13.0+, under `resolve`); without it the section names
the branch it fell back to, or says CI was not checked. Step 3's
seeding is the exception: `services/resolve` is
a bearer read under the `resolve` scope, so a browser paired before scopes
existed gets the pasteable `nimbus clip scopes` line there, and the bind form
keeps its guess until the owner grants it.

1. <!-- e2e:deploy-bind --> On a pull request or a build page whose repo has no
   service binding yet, the deploy-readiness section — headed **Deploy
   readiness**, below Related and below every agent lane, on `pr` and `build`
   surfaces only, never on a dashboard, an issue, a doc or a source file —
   renders an editable input seeded with a guess — the repo's last path
   segment — never a silent auto-bind. Typing a Nimbus service id and
   submitting saves the binding **only if the gateway recognises it**: an id
   the gateway calls unknown (a 400, or `unknown_service` on every check from a
   gateway older than v11.23.2) is refused, with the input
   left in place to retype. On success, the same section repaints in place
   with the verdict — no page refresh, no re-opening the panel.
2. <!-- e2e:deploy-verdict --> On a repo that already has a binding, the
   section renders the verdict directly. `verdict: "ok"` reads as clear to
   deploy; `verdict: "warn"` names how many things need a look, broken down
   per check (active P1 incidents, failing CI runs, merge conflicts) — **never**
   a bare count with no explanation when every check reports a gap instead
   (that combination means "could not evaluate", not "all clear", and the
   section says so in words, not a checkmark). Every finding that carries a
   `url` — an incident, a CI run, a pull request — renders its title as a
   clickable link; one that carries none renders as plain text, never a raw id.
3. <!-- e2e:c10-3-bind-seeded --> <!-- e2e:c10-3-bind-ambiguous --> On a repo
   `GET /v1/services/resolve` (C10.3) names, the bind form's seed comes from the
   gateway's own answer, not the slug guess: a repo one service claims is
   pre-filled with that service's id; a repo more than one service claims
   offers a candidate button per service, and clicking one rewrites the input
   before the user ever submits. A repo the route does not recognise, or a
   gateway too old to have it, falls back to the guess exactly as before — this
   route's absence changes nothing visible.
4. **(human — needs a real gateway with a real repo indexed.)** Confirm the
   `target_ref` ladder against a live checkout: on a gateway at v10.13.0 or
   later, open a PR or build page whose indexed item carries a branch and
   confirm the verdict checked that branch (no "doesn't know this page's branch"
   caveat); then one whose item has none (or a gateway older than v10.13.0) and
   confirm the section names the binding's `defaultBranch`, or says CI was not
   checked. The mock's resolve fixture carries `item.branch` whether or not a real
   index would, so only a real gateway can show which items have one.
5. <!-- e2e:deploy-risk --> <!-- e2e:deploy-risk-escalated --> (C11.1) On a
   gateway whose preflight answer carries the advisory `risk` block — there is
   no version floor; the block's presence is the signal, and an answer without
   it renders exactly as before — the section shows **Risk right now:**
   with the level, the gateway's reason verbatim, and one row per factor under
   the three checks. A factor the gateway could not evaluate reads "not enough
   data", never "low", and nothing in the block is a link. The verdict above it
   is unchanged by the risk, except when the gateway escalated it: a `warn` with
   every check clean then reads "No blockers found for `<id>`, but deploy risk
   is … right now — your gateway is set to warn at …", never "0 things to look
   at".
6. **(human — needs a real gateway.)** Set `[preflight.risk] fail_at = "elevated"`
   in the gateway's `nimbus.toml`, open a pull request on a bound repo, and
   confirm a real risk block renders with four factors; on a moment the gateway
   scores elevated or higher with clean checks, confirm the verdict names risk.
   The mock serves the fixture it is handed and never computes a risk.

## Manual verification — Pre-review on pull requests (N8.1)

**Steps 1–3 run on every PR** (`test/e2e/prereview.e2e.ts`). What they cannot
prove is a real `POST /v1/prereview` answer — the mock returns exactly the
status and body a scenario hands it, never a brief computed over a real index.

Prereq: paired, page access granted on a forge you have indexed. The route is a
bearer-authed read over POST under its own `prereview` scope — not `agents` — so a
browser paired before that scope existed gets the grant hint in step 2 until
the owner runs `nimbus clip scopes`. There is no version floor: the route's
presence is the capability signal.

1. <!-- e2e:prereview-brief --> On a pull request the index holds, open the
   panel. Once the header has resolved, a section headed **Pre-review** appears
   on `pr` pages only: a size line ("Changes N lines — larger than P% of …"),
   the areas that usually change together, each with its example pull requests
   as links, your past review notes on this code with the words that recur in
   them, and any gaps the gateway reported.
2. <!-- e2e:prereview-scope-hint --> [With a device label `scopeCommand`
   vouches for; a label it refuses gets the generic guidance instead of a
   command. The Options toggle that brings the hint back is not driven.] On a
   browser without the `prereview` grant, the section reads
   "Pre-review needs a separate grant.", with **How to grant it** disclosing the
   pasteable `nimbus clip scopes … prereview` command and a **Don't show this
   again** button. Pressing it hides the section, and closing and reopening the
   panel keeps it hidden. Options can bring the hint back.
3. <!-- e2e:prereview-old-gateway --> Against a gateway without the route (a
   plain 404), the panel shows no Pre-review section at all — no heading, no
   error line.
4. **(human — needs a real gateway with a pull request indexed and the
   `prereview` grant.)** Open a real pull request and confirm the brief renders
   as in step 1 — the proof that the real gateway's payload still passes the
   client's guard, which the e2e only proves against the mock's fixture.
5. **(human — needs a real gateway paired without the `prereview` grant.)**
   Confirm the real 403 body produces the hint and command of step 2; run the
   command, close and reopen the panel, and confirm the brief appears without
   re-pairing.

## Manual verification — Incident records (N8.2, N8.7, N8.8)

**Steps 1–6 run on every PR** (`test/e2e/incident-record.e2e.ts`). What they
cannot prove is a real `GET /v1/incidents` answer — the mock returns exactly the
status and body a scenario hands it, never a record assembled over a real index.

Prereq: paired, page access granted on your PagerDuty host (and, for steps 5
and 10, on `*.sentry.io` or your self-hosted Sentry, added in Options; for steps
6 and 11, on `getmontecarlo.com`). The route is a
bearer-authed read under its own `incidents` scope — not `data` — so a browser
paired before that scope existed gets the grant hint in step 2 until the owner
runs `nimbus clip scopes`. There is no version floor: the route's presence is
the capability signal. Monte Carlo pages are the exception that has a floor all
the same: the gateway stores a Monte Carlo alert's page only from v12.9.0, so
on v12.8.0 every Monte Carlo page reads as not indexed.

1. <!-- e2e:incident-record --> On a PagerDuty incident the index holds, open
   the panel. A section headed **Incident record** appears on incident pages
   (and Sentry issue and Monte Carlo alert pages, steps 5 and 6) only: the
   incident's headline, status and service, what changed before it
   (deployment, pull request and CI run as links), incidents open at the same
   time, earlier incidents on the service, and any gaps the gateway reported.
2. <!-- e2e:incident-scope-hint --> [With a device label `scopeCommand`
   vouches for; a label it refuses gets the generic guidance instead of a
   command.] On a browser without the `incidents` grant, the section reads
   "The incident record needs a separate grant.", with **How to grant it**
   disclosing the pasteable `nimbus clip scopes … incidents` command and a
   **Don't show this again** button. Pressing it hides the section, and closing
   and reopening the panel keeps it hidden.
3. <!-- e2e:incident-old-gateway --> Against a gateway without the route (a
   plain 404), the panel shows no Incident record section at all — no heading,
   no error line.
4. <!-- e2e:incident-data-gate --> Against a gateway older than the `incidents`
   scope, which refuses with `required: "data"`, the panel stays silent: no
   section and no prompt to grant `data`.
5. <!-- e2e:incident-sentry --> On a Sentry issue — or any page under it, such
   as one event at `…/issues/<id>/events/<eventId>/` — the header reads
   **Sentry issue · `<id>`**, the Incident record section appears as in
   step 1, and the lanes are an issue's: no "Who’s on call and what changed".
   The gateway is asked about the issue's own URL, never the event's.
6. <!-- e2e:incident-montecarlo --> On a Monte Carlo alert —
   `https://getmontecarlo.com/alerts/<uuid>`, or any page or query under it,
   such as the `?utm_source=webhook` link a Monte Carlo notification carries —
   the header reads **Monte Carlo alert · `<uuid>`** in lower case, the
   Incident record section appears as in step 1, and there is no "Who’s on call
   and what changed". The gateway is asked about the alert's own URL with its
   UUID in lower case, whatever case the address bar shows.
7. **(human — needs a real gateway with a PagerDuty incident indexed and the
   `incidents` grant.)** Add the grant with
   `nimbus clip scopes <label> --set clip,briefs,incidents` (keep the scopes the
   device already has), open a real incident and confirm the record renders as
   in step 1 — the proof the real payload passes the client's guard, which the
   e2e only proves against the mock's fixture.
8. **(human — needs a real gateway paired without the `incidents` grant.)**
   Confirm the real 403 body produces the hint and command of step 2; run the
   command, close and reopen the panel, and confirm the record appears without
   re-pairing.
9. **(human — needs a real gateway older than the `incidents` scope.)** Open an
   incident page and confirm the panel shows nothing for the section and never
   suggests granting `data`.
10. **(human — needs a real gateway with Sentry synced, an issue the gateway
    assembled a record for, and the `incidents` grant.)** Open that issue on
    `<org>.sentry.io` (and, if you run one, on a self-hosted Sentry added in
    Options) and confirm the record renders as in step 5 — the proof that the
    page URL ladders onto the permalink the connector stored. An issue below the
    gateway's qualifying severity reads as not assembled, which is correct.
11. **(human — needs a gateway at v12.9.0 or later with Monte Carlo synced, an
    alert the gateway assembled a record for, and the `incidents` grant.)**
    Open that alert from a Monte Carlo notification link and confirm the record
    renders as in step 6 — the proof that the page URL ladders onto the page the
    connector stored. On a v12.8.0 gateway the same page reads as not indexed,
    which is expected.

## Manual verification — Delivery metrics (C10.2)

Needs a gateway at v7.19.0 or later for steps 1–2, and an older one (or the
mock with `/v1/metrics/stats` returning 404) for step 3.

1. <!-- e2e:dora-from-options --> With one service bound, open Options and press
   **DORA metrics**. The page opens on that service: four Delivery rows with a
   figure, `n=` and a trend line each, and two Activity rows whose figure reads
   "total · N of 13 weeks reported". A metric the gateway cannot compute shows
   "—" and says why — never a 0.
2. <!-- e2e:dora-from-panel --> On a pull request whose repository is bound,
   open the panel. Under Deploy readiness's verdict, press **Delivery metrics
   for `<id>` →**; the page opens on that service.
3. <!-- e2e:dora-old-gateway --> Against a gateway without the trend route, the
   page shows "Trends need a newer Nimbus gateway." once, draws no trend lines,
   and still shows every headline figure.
4. Unpair the browser (Options → Unpair this browser) and open
   `dora.html?service=<id>` directly. The page says the browser isn't paired
   yet and offers **Open Options to pair** — never "Can't reach your Nimbus
   gateway."
