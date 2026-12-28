# Checklists: research briefs, questions and the activity page

How to read these steps: [Development](../development.md#how-to-read-the-checklists).

## Manual verification — Research briefs

**Needs a REAL gateway, and this checklist is mostly unverifiable without one.**
`scripts/screenshots/mock-gateway.ts` now forwards the real POST body to its five
`/v1/briefs` routes and echoes back real `expected`/`received`/`accepted` counts
(see "Manual verification — Passages as brief sources" below for what that lets
an e2e prove), but it enforces none of the gateway's own business rules — no
caps, no `413` refusals, no `briefs_busy`, no disabled-seam distinction beyond a
fixed 404. A pass against the mock is still not evidence for any of the four
caps, the two `413` details, `briefs_busy`, or the disabled-seam 404. Enable the
gateway's briefs seam first for those.

1. Open three tabs on a host you have granted page access to, open the brief page
   from the popup's **Brief from open tabs…**, tick all three.
2. Pick a suggested question. Confirm the preview names **all three** sources
   individually and states that synthesis may be local or remote — it must not
   claim the run stays on your machine.
3. Send. Confirm progress counts up (`n of 3`), then the report renders with a
   summary, findings, and — if your sources disagree — a conflicts section.
4. Confirm the banner says local or remote, that the model is named on its own
   line, and that a remote disclosure appears **exactly once** (not repeated in
   *Not covered*).
5. Open a fourth tab on a host you have **not** granted. Reopen the brief page:
   it must be **counted, not named** ("1 open tab is on a site you haven't
   granted page access to").
6. Grant that host in Options stage 3, switch back to the brief tab. The new tab
   must appear **without a manual reload** (`permissions.onAdded` + focus).
7. Start a brief, then navigate one source tab away before it finishes. The brief
   must still complete and name the skipped page under *Pages that couldn't be
   read*.
8. With 17+ large tabs selected, confirm feeding stops on `run_capacity` and the
   brief still answers, with the shortfall named in the gateway's own gaps.
9. Turn the gateway's briefs seam **off**; confirm the page reports it using the
   gateway's own hint rather than a generic error.
10. Start a fourth concurrent brief; confirm `briefs_busy` reads as "already
    writing three briefs" and does **not** auto-retry (there is no `Retry-After`).
11. Save a finished brief. Confirm Options stage 4 lists the run, marks it saved,
    and that a report over the 64 KB metadata ceiling says its quotes were
    dropped from the saved copy.
12. Leave a finished brief open for 30+ minutes, then Save. It must say "no
    longer available to save" **with the report still on screen** — not replace
    it with an error panel.
13. Unpair. Confirm stored briefs are gone and the **disclosure log survives**.
14. Repeat 1–4 in Firefox.

**Service-worker eviction (Chrome only, and unverifiable by construction):** start
a brief, then force-stop the service worker from `chrome://extensions` while it is
running. Within a minute the alarm should resume the poll and the result should
still land. Whether Chrome preserves a registered alarm across a genuine eviction
is Chrome's behaviour, not ours.

## Manual verification — Also search what Nimbus has indexed (C5.4)

Prereq: paired. `test/e2e/index-brief.e2e.ts` drives every step below against
the mock gateway, whose `POST /v1/briefs` now records the `useIndex` a create
body actually carried and answers the poll route with clip citations only for
a run that asked for them — the composer, the preview and the citation
rendering are all client-side, so none of this needs a real gateway index to
prove. If you do run this by hand against a real gateway rather than the mock,
it must have a **non-empty** index: a `useIndex: true` brief against an empty
index only exercises the "nothing matched" gap and proves nothing about
citations.

1. <!-- e2e:index-brief-1 --> Open the brief composer, pick a page, and type a
   question. Before ticking anything, the preview says nothing about the
   index.
2. <!-- e2e:index-brief-2 --> Tick **Also search what Nimbus has indexed**.
   The preview now names the bound (up to 8 items), says those items cannot
   be listed in advance, and says the question itself is the text that gets
   searched.
3. <!-- e2e:index-brief-3 --> Send. The request the gateway receives carries
   `useIndex: true`.
4. <!-- e2e:index-brief-4 --> The finished report marks every indexed
   citation "from your index" with a readable type label — including one
   from a connector type this client's code has never heard of — and no raw
   item id appears anywhere on the page.
5. <!-- e2e:index-brief-5 --> Reopen the brief composer: the checkbox is
   still ticked. The preference is sticky.
6. Untick the box and send a second brief: the finished report carries no
   clip citations at all. **(not yet automated by the e2e above — it proves
   the `useIndex: true` path end to end; the `false` path is covered instead
   by `test/unit/brief.test.ts` and the mock's own default fixture.)**

## Manual verification — Passages as brief sources

Prereq: paired. `test/e2e/passages.e2e.ts` seeds the collection through the
service worker rather than the context-menu gesture — see that file's own
header comment for why.

1. On a normal article page, select a paragraph, right-click → **Add to
   brief**. Confirm the toast reads *"Added — 1 passage from this page."*
   Select a second paragraph and repeat; the toast now says *2 passages*.
   Right-click the same text a third time: *"Already collected."*
2. <!-- e2e:passages-2 --> Open the brief page. The page appears as **one**
   row saying *2 passages*, not two rows and not a whole page.
3. <!-- e2e:passages-3 --> Pick it, choose a question, and read the preview:
   it names the source as passages and shows both, with `[...]` between them.
4. <!-- e2e:passages-4 --> Send. The finished brief cites that page.
5. <!-- e2e:passages-5 --> Reopen the brief page: the sent page is gone from
   the collection.
6. With that page still open in a tab, collect a passage, then use *use the
   whole page instead* and send. Reopen: the passages are still there.

## Manual verification — Activity: what the gateway did for you (C4.1)

Needs a gateway offering `GET /v1/egress` and a token holding the `egress`
scope. Against the mock, both are given. Against a real gateway, grant the
scope in place with `nimbus clip scopes <device> --set <scopes>` — there is no
re-pairing step, and `--set` REPLACES the set, so name every scope the device
should keep.

1. <!-- e2e:ledger-summary --> Open Options and read stage 4. Under "Where your
   data goes", the line *"and what did it go and get?"* states how many
   outbound actions were recorded and how many were this browser's. It says
   nothing about verification.
2. <!-- e2e:ledger-page --> Press **Open Activity**. The page lists the actions
   newest first with a time, a service and a kind. In **Yours** it shows only
   rows carrying this browser's label, and — because a targeted fetch carries
   no caller identity yet — a notice naming how many fetches in the window
   cannot be attributed. Switch to **All**: the other client's rows and the
   background syncs appear, the unattributable ones marked as such.
3. <!-- e2e:ledger-verify --> Press **Verify chain**. Only now does the page
   claim *"Chain verified."* Before pressing it, no such claim appears
   anywhere.
4. <!-- e2e:ledger-old-gateway --> Point the extension at a gateway without the
   route (or force a 404). The page says your gateway does not offer the
   activity ledger yet — never an empty list, which would read as "nothing
   happened".
5. Press **Export proof**. A `nimbus-egress-proof.json` downloads carrying the
   digest, the signature and the public key. It is the only action that spends
   the gateway's signing budget, so it must never fire on page load.

## Manual verification — Ask about this page in the panel (1.1)

The panel's *Ask about this page* section, below the lanes. It appears once
the header has loaded, collapsed, and never runs on its own.

1. <!-- e2e:ask-panel-1 --> With the brief page open in another tab, open the
   panel on a page, expand *Ask about this page*, click a suggested question
   (it fills the box and sends nothing), then *Ask*. The panel shows "Reading
   this page…", then "Your gateway is writing the answer.", then the report —
   with no *Save* button — and *Ask another*. One brief is created declaring
   exactly that page, with index search off, and its text is fed. The brief
   page shows what it showed before: a panel run is never broadcast to it.
2. **(human — a site with no page-access grant)** On a site you have NOT
   granted page access to, open the panel from the toolbar button and ask a
   question. It answers: the toolbar click's `activeTab` grant is what lets the
   worker read the tab. Do this in Chrome and in Firefox.
   (Playwright cannot click the toolbar button, so no e2e run holds a real
   `activeTab` grant.)
3. **(covered by unit tests — not e2e)** A page script cannot turn on index
   search, fill the question or send (untrusted events are ignored and the
   checkbox reverts); typing a question never fires the page's single-key
   shortcuts; a lane poll never disturbs a half-typed question; a re-read
   resets the section; closing the panel stops its poll; and reopening the
   panel on the same page picks a running or finished answer back up.
