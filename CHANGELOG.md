# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Releases are tag-driven (`vX.Y.Z`); see [README](./README.md#releasing) and `publish.yml`.

## [Unreleased]

### Added

- **The popup has an Options button**, so a new user can get to pairing without looking for the
  extension's options page in the browser.

### Changed

- **Firefox 128 or later is required** (it was 121). Granting page access to a site, built-in or your
  own, never worked on an older one.
- **The privacy policy names three things it left out.** Where you switched on "Surface automatically",
  the address of a page the extension recognises goes to your gateway without a click. Two questions,
  "What has my team been doing?" and "Is this resource still used?", make your gateway ask your
  teammates' gateways. And the extension stores two marks for hints you closed. Nothing about how the
  extension works has changed.

### Fixed

- **A full offline queue now warns you when it removes the oldest clip.** The popup
  names the removed clip, including when Nimbus is busy or a PDF is saved as a bookmark.
- **Keyboard focus is visible again** on the panel Close, Send and Cancel buttons and the palette
  input, which previously showed no outline when tabbed to.

- **A service id your gateway does not know is called unknown again**, in the bind form, under Deploy
  readiness and on the delivery-metrics page. With gateway 11.23.2 or later it showed as a server
  error.
- **Deploy readiness shows a merge conflict or a failing run also when the check could only run in
  part.** With some pull requests in an unknown state, or one CI system Nimbus can't judge, the panel
  counted the problem in its first line and hid which one it was.
- **A service Nimbus could check nothing for is no longer called "Clear to deploy"**, for example one
  with only a Jenkins pipeline.
- **Deploy readiness and the delivery-metrics page explain four more reasons for missing data**
  instead of saying that this version doesn't know them.
- **The PDF downloads this browser asked for show as yours on the Activity page**, as "PDF download".
  Infrastructure cost estimates and AWS credential requests are named too, and so is each share your
  gateway uploads, downloads or replays (gateway 12.27.0 or later).
- **The panel points at the right Options section** ("Your sites") on a page it does not recognise.
- **Options says when a change to your sites was not saved.** When the browser refused to store it, the
  page looked as if the site was added, removed or switched on.
- **In Firefox the popup closes when it opens a page** (Options, or a brief from your open tabs). It
  stayed open and covered part of the page.
- **Options keeps the newest list of your sites.** After two quick clicks an older list could come back,
  so a site whose page access you had just granted showed "Grant" again.

## [0.15.1] - 2026-12-25

### Changed

- **Clipping a page again keeps its tags.** The popup shows the tags the saved copy has, so you can
  add to them; empty the box to remove them. Clips that never had a tag box (the shortcut, the
  panel) leave the tags alone. Needs gateway 12.20.0 or later; an older one still replaces them.

### Fixed

- **"Related" leaves out the page you are on.** A page you had clipped could be listed as related to
  itself, or show "No related items found" because everything from its site was left out. Needs
  gateway 12.20.0 or later.

- **A captioned video inside a web component or a same-origin frame** is saved
  with its transcript, like one placed directly in the page. It was saved as a
  bookmark.

## [0.15.0] - 2026-12-25

### Added

- **PDF text from the panel and the palette.** On a web PDF in Chrome, the
  panel's Save and the command palette's clip now save the PDF's text, as the
  toolbar button and shortcuts do.
- **Video transcripts in your language.** A page's captioned video is saved in
  your language when the video has captions in it: choose Transcript language
  in Options (default: your browser's languages). Nothing is translated. On
  YouTube this does not apply yet: the transcript panel YouTube shows now
  (checked 2026-12-25) chooses its language from a settings list the clipper
  does not drive, so a YouTube transcript is saved in the language YouTube
  shows it in.
- **Pages built from web components.** Apps that draw their screens inside
  shadow DOM — ServiceNow's Next Experience, Salesforce Lightning in orgs that
  use native shadow DOM, Home
  Assistant, many in-house design systems — used to clip as a bookmark or as
  their outer frame only, because their content was invisible to the clipper.
  Now a page clip of such an app saves its main section, or all of its visible
  text, as it does on any other page that is not an article, and the full-page
  shape saves the same text in the order you see it. A page still drawing its
  content when you clip is given its moment to finish there too. Parts another
  extension or the page has deliberately sealed off (a password manager's
  inline menu) are never read, and neither is the clipper's own panel.

- **Pages built from frames.** Clipping a page built from frames — a frameset
  console, or an app that shows its content in an iframe — saves the frames'
  text, from the same origin only.

### Changed

- **The panel's buttons ignore scripted clicks.** Save a copy, Update this copy
  and every confirmation's Send respond only to a real click or key press, not
  to a click synthesized by a page's script.

### Fixed

- **YouTube transcripts with YouTube's current page.** YouTube now opens a
  video's transcript in a different panel from the one the clipper read. A clip
  of a YouTube video waited five seconds, saved a bookmark and left the
  transcript panel open. The clip is the transcript again, read from whichever
  panel YouTube opens it in, and the panel is closed again afterwards (checked
  against the live page on 2026-12-25).

- **Options says what happened.** "Add surface" now says whether the address
  was added, was already listed, or changed what it is, and points to the
  built-in row instead of storing a built-in site a second time. A gateway URL
  with a path after the address gets the address to type instead of "Nimbus had
  an error during pairing." "Unpair this browser" is offered only while the
  browser is paired, and the shortcuts list names the toolbar button's shortcut
  "Open the Nimbus popup" instead of `_execute_action`.
- **The research brief no longer sends you to grant a blank tab.** The count of
  tabs that are not listed says they may be browser pages such as a new tab.
- **Delivery metrics with the gateway stopped.** With no service to show, the
  page says the gateway cannot be reached, or that the browser is not paired,
  instead of asking you to bind a service.
- **Smaller packages.** The build's own record (`meta.json`, 80 KB) is no
  longer inside the extension packages.
- **A revoked pairing is said when the popup opens.** After `nimbus clip revoke`
  the popup opened as usual and said "Pairing expired" only after the preview
  and "Send to Nimbus". It now says so under the page title as soon as it
  opens, and Options shows "Needs re-pairing" from then on. The clip itself is
  still not kept: a clip the gateway refuses for a revoked pairing is not put
  in the offline queue.
- **A page with no title can be clipped.** A page without a `<title>` (plain
  text, many generated pages, a server's bare "not found") ended in "Couldn't
  save this page." The clip now takes the page's first heading as its title,
  or the address when there is none.
- **A very long page is no longer refused after the preview.** A long readable
  article, selection or transcript was previewed as "All of it is sent" and
  then refused as "Too large for Nimbus to save." Every clip's text is now cut
  at 200,000 characters, as a full-page clip's already was, and the preview's
  "Cut" row says so. Nimbus keeps the first 16,384 characters of a clip, so
  nothing it would have kept is lost.
- **Settings switches that could not be saved.** If the browser refused to save
  the clip preview or the index search switch, it stayed in the position you
  chose although nothing was stored. It now returns to the stored setting.

## [0.14.0] - 2026-12-15

### Added

- **Incident records on Monte Carlo alert pages.** On a Monte Carlo alert —
  `getmontecarlo.com/alerts/<id>`, including the link a Monte Carlo
  notification carries — the panel names the alert and shows the same Incident
  record section it shows on a PagerDuty incident or a Sentry issue: the last
  deployment before the data broke with its pull request and CI run, incidents
  open at the same time, earlier ones on the same service, and what the record
  could not see. It reads under the same `incidents` grant, and needs gateway
  v12.9.0 or later, the first release that stores a Monte Carlo alert's page;
  on v12.8.0 every Monte Carlo page reads as not indexed. Like a Sentry issue, a
  Monte Carlo alert offers the issue questions, not *who's on call*.
- **Incident records on Sentry issue pages.** On a Sentry issue your gateway
  indexed — on `<org>.sentry.io`, or on a self-hosted Sentry you add in Options —
  the panel names the issue and shows the same Incident record section it shows
  on a PagerDuty incident: the last deployment before the error with its pull
  request and CI run, incidents open at the same time, earlier ones on the same
  service, and what the record could not see. Any page under the issue works,
  such as one event; the gateway is asked about the issue itself, never the
  event. It reads under the same `incidents` grant (gateway v12.8.0 or later),
  so a browser that already shows PagerDuty records needs nothing new. A Sentry
  issue offers the issue questions (*how did we get here*, *who should I talk
  to*, *who owns this*), not *who's on call*, which needs a PagerDuty incident.
- **Hard pages.** A page that is not an article — an admin console, a
  homegrown wiki, a dashboard, a runbook in an app shell — used to be saved as
  whatever the readable view guessed: often the menus and sidebar run together
  with the content, sometimes just a footer or a cookie banner, and a bookmark
  when it found nothing. Now the clip is the page's main section when the page
  marks one, else the readable text when there is enough of it, else all of the
  page's visible text; only a page with no text at all is a bookmark. Whether a
  page is an article is the readable view's own test, the one Firefox uses to
  offer Reader View; news, blogs and docs are clipped exactly as before. The
  preview, the popup, the shortcut toast and the panel say which part was
  saved. A page still rendering when you clip — nothing found yet, or a menu
  drawn while the main content loads — is given a moment to finish (at most 3
  seconds) and read again; a page with content is captured as fast as before.
  Nothing on the page is clicked or changed. Research briefs never wait. Two
  changes you may notice: an article written in short paragraphs inside a
  page's main section is saved as that main section, with whatever else it holds
  (comments, breadcrumbs); and a short post on a page that is not an article (an
  outage notice, a status update) is saved as the main section or the page's
  text, menus included, where it used to be saved as the article. Not yet:
  content that loads as you scroll, sits behind a click, or lives in shadow DOM
  or an iframe.

- **Video transcripts.** Clipping a YouTube watch page, in either the readable
  or the full-page shape, saves what is said in the video instead of the page's
  comments or a bare bookmark. On any other page, a readable clip of a page that
  has no readable article but whose video carries a captions track saves that
  track's text; a page with an article keeps its article, and a full-page clip
  never reads the track. The extension never downloads captions itself: it
  presses YouTube's own *Show transcript* button, or turns the page's caption
  track on out of sight, reads the text, and puts the page back as it was. The preview, the popup, the shortcut toast and the panel say the
  clip is the video's transcript, and a transcript longer than the 16,384
  characters Nimbus keeps is flagged before you send it. A YouTube video with
  no transcript saves a bookmark, as before; another page's video with none
  saves the page's text, as for any page with no article (below). Research briefs read a transcript
  only when it is already open on the page; they never click in a tab you are
  not looking at. Not yet: videos embedded from another site (Vimeo, Loom, a
  YouTube embed), mobile YouTube, and choosing the language.

- **PDF clips.** Clipping a tab that shows a web PDF (popup, hotkeys, right-click
  menu) now asks your gateway to download the PDF and save its text, and reports
  the page count. When it cannot (a sign-in wall, a scanned PDF, a gateway that
  does not read PDFs yet, a missing permission) the page is saved as a bookmark
  and the line says why. On a page the browser did not identify as a PDF (Firefox's
  viewer on a URL without `.pdf`) the popup offers *Clip as PDF*. Local `file:`
  PDFs and selections inside a PDF are not clipped. It needs gateway v12.8.0 or
  later, and the browser needs the `pdf` scope:
  run `nimbus clip scopes` to add it. Nothing about where the extension sends data
  changes: your gateway does the download, the extension still talks only to it.

- **Tag memory.** The popup's Tags field offers the tags you have used before as
  chips, most recent first, narrowing as you type. Click one to add it. The
  history is the last 50 tags you sent from the popup, kept only in this browser
  (unpairing keeps it), and Options has a *Forget tag history* button under
  *Where your data goes*.

- **How are my services doing?** A new command in the palette asks your gateway
  for its whole-scope services overview and shows it in the panel on any page:
  the services it knows with their owners, recent change, DORA metrics, flags and
  incidents, each section saying so in one line when the gateway could not answer
  it. It is a local read on your own gateway: nothing is sent to teammates, and
  nothing from the page goes along. It is offered only when your gateway
  publishes the `excellence` agent (released in gateway 11.25.0).

- **Full page vs. readable clips.** The popup has a *Readable* / *Full page*
  control under *Clip page*, remembered as your default. *Full page* clips the
  page's visible text (no scripts, styles or hidden elements) instead of what
  Readability keeps, for dashboards, runbooks and wiki tables it handles badly.
  The shortcut, the context-menu entry, the palette row and the panel's *Save a
  copy* use your default too; selection clips, briefs and *Ask* are unchanged.
  A full-page body is capped at 200,000 characters (the preview says when it was
  cut), and re-clipping a page in the other shape updates the same item.

- **Pre-review on pull requests.** On a GitHub, GitLab or Bitbucket pull request
  your index holds, the panel has a *Pre-review* section that loads on its own:
  the files that usually change together with the ones this pull request touches
  (with example pull requests linked), your own past review notes on that
  repository and the terms they keep raising, and how big this change is in lines
  next to comparable merged pull requests. When the history is too thin to say,
  the section says so instead of showing an empty list. Nothing is posted to the
  pull request. It needs gateway 11.25.0 or later — an older gateway shows no
  section at all — and a separate grant on the gateway:
  `nimbus clip scopes <label> --set …,prereview`. Until you give it, the section
  says so in one line with that command ready to copy; *Don't show this again*
  hides the line, and *Explain when pre-review needs a separate grant* in Options
  brings it back.

- **Incident records on PagerDuty incident pages.** On a PagerDuty incident your
  index holds, the panel has an *Incident record* section that loads on its own:
  the incident's status, severity and open time, the service it belongs to, the
  last deployment before it opened (marked as timing only, not a proven cause)
  with the pull request and CI run behind it,
  incidents open at the same time, earlier incidents on the same service, and
  what the record could not see — including sources too stale to trust. Every
  part the gateway skipped says why rather than showing an empty list. Nothing on
  the page acknowledges or resolves the incident. It needs a gateway that offers
  the narrow `incidents` scope (gateway v12.8.0 or later) and a separate grant:
  `nimbus clip scopes <label> --set …,incidents`. Until you give it, the section
  says so in one line with that command ready to copy; *Don't show this again*
  hides the line, and *Explain when the incident record needs a separate grant*
  in Options brings it back. A gateway without that scope shows no section at
  all — the extension never asks for the broader `data` scope.

### Fixed

- **A full offline queue no longer loses the newest clip.** When the browser's
  storage is full, the offline queue now drops its oldest clips until the new
  one fits, instead of dropping one and giving up — which matters now that a
  full-page clip can be hundreds of kilobytes.

- **The deploy-readiness verdict checks the page's own branch again.** Since
  gateway 10.0.0 the verdict had been falling back to the service's default
  branch (or saying CI was not checked) on almost every page, because the read it
  took the branch from moved behind a scope the extension does not ask for. It
  now takes the branch from the page lookup the panel already makes — gateway
  10.13.0 or later — with no new request and no new grant. An older gateway falls
  back as before.

## [0.13.1] - 2026-12-07

Firefox users get the 0.13.0 features with this release: Mozilla's add-on
store refused the 0.13.0 upload, so 0.13.0 reached the Chrome Web Store only.

### Fixed

- **A gateway that answers and then stalls its body stream no longer hangs a
  panel past the route's timeout.** `getJsonAt`/`postJsonAt` now bound the
  whole exchange — headers and body alike — so every `readJson` caller falls
  back the same way it already does on a dead connection, with no call-site
  changes.

## [0.13.0] - 2026-12-02

### Added

- **Ask about this page, in the panel.** The panel has an *Ask about this page*
  section below its lanes: two questions the page earns (a PR's, an issue's, a
  failed build's, or general ones), or your own, answered by your gateway right
  there in the panel — no tab switch. It reads only the page the panel is open on,
  searches your index only if you tick the box for that question, and picks a
  running or finished answer back up when you reopen the panel on the same page.

- **Is this resource still used?** Select a resource id or ARN on any page —
  a cloud console, a ticket, a cost report — and right-click *Is this resource
  still used?*, or pick it in the command palette. The panel asks your paired
  teammates' gateways whether they have mentioned it lately and says who, and
  when — or that none has, as a hint rather than a verdict. Nothing is cleaned up
  from the browser. Something that isn't a resource id is refused before anything
  is sent.

- **What has my team been doing?** In the command palette (`Alt+Shift+K`), asks
  your paired teammates' gateways for their recent pull requests, tickets and
  incidents, and shows them in the panel — on any page, whenever your gateway
  serves it. With no teammates paired, it says so and how to pair. It needs one
  federation query run with `--namespace` at the terminal first; until then it
  says no namespace is known.

- **The Activity page names every kind of row your gateway records.** Chat posts,
  model calls, connector actions, browser and generated-tool requests, extension
  registry fetches and the gateway's own restarts and retention prunes each have
  their own name, instead of "Other". An outside agent acting through your
  gateway is shown by the name it gave, and an action linked to an incident or
  approved by a standing rule says so.

- **Ask about this page.** In the command palette (`Alt+Shift+K`), *Ask about
  this page* opens a research brief with the page you are on already picked —
  even on a site you have not granted page access to — and the cursor in the
  question box. On a dashboard page, where there is no *Related items* row, it
  is the palette's first row, so `Alt+Shift+K` then Enter now asks rather than
  clips.

### Changed

- **New default shortcuts for the panel and for clipping a page: `Alt+Shift+O`
  and `Alt+Shift+D`.** Current Chrome refuses `Alt+Shift+R` and `Alt+Shift+C`
  for extensions, so on a new install neither shortcut did anything. A shortcut
  you already set yourself is kept; Options → Shortcuts shows what your browser
  bound.

### Fixed

- **The palette no longer undoes your click.** Clicking into page text while
  the palette was open closed it, then put your earlier selection back over
  the click (or under the start of a new drag). The click now wins.
- **The panel always opens on the first press.** A page could put an element
  with the panel's id on itself; the shortcut then only removed that element
  and opened nothing, and the right-click entries could close an open panel
  instead of using it. Every one is now removed or looked past.
- **The command palette stays on screen in a narrow window.** With the panel
  open in a window under 572px wide, the palette ran off the left edge; it now
  centres instead.
- Unpairing while a research brief is starting now stops it there: no further
  page text is sent, and no run of the old pairing is kept or polled.
- Research briefs explain a failure in plain words — "pair this browser in
  Options", "your gateway is already writing three briefs" — instead of a raw code, and say
  why each unread page could not be read.
- A brief's "shortened to fit" note no longer disappears when the answer
  arrives after you switched away from the brief page.
- Pressing Escape to cancel an input method's candidate list no longer closes the
  panel.

- **The Activity page no longer calls things clients that are not.** A model, a
  terminal session or a chat channel used to be shown as "another client", and
  one that happened to share this browser's name could be counted as this
  browser's own activity. Now only this browser's own requests count as yours.
- **The activity summary in Options no longer counts gateway restarts and
  retention prunes as outbound actions.**

- **The Activity page no longer goes blank once a standing approval rule fires.**
  Gateways that can approve an action through a standing rule record it in the
  ledger with a status this extension did not recognise, and one such row made
  the whole Activity page, and the activity summary in Options, fail to load.
  Those rows are now read like any other.

## [0.12.0] - 2026-11-29

### Added

- **Deploy risk in Deploy readiness.** When your gateway sends it, the section now
  shows how risky the moment is — a level, the gateway's reason, and its four
  factors — under the checks. A factor the gateway couldn't evaluate says "not
  enough data", never "low".
- **Who is on call, on a PagerDuty incident page.** The panel offers "Who’s on
  call and what changed" when your gateway runs the on-call agent: who is on call
  now, the last deploy before the alert (labelled as timing, not a cause) with its
  pull request and CI run, earlier incidents on the same service, and recent chat.
  Anything the gateway could not find is said in words rather than shown as an
  empty list, and a section it never looked up says so, and why.
- **A command palette.** `Alt+Shift+K` opens a small keyboard overlay on any page
  listing what Nimbus can do there: the same agent lanes the panel offers, deploy
  readiness, related items, defining a selection, and clipping the page or a
  selection. Type to filter, arrows to move, Enter to run, Esc to close. Choosing a
  lane opens the panel with that lane asked. On a page the browser will not let
  extensions touch, the toolbar badge flashes instead.

### Fixed

- **Issue and incident pages offer their agent lanes.** The extension never
  managed to ask your gateway which agents it runs, so on a Jira, Linear or
  PagerDuty page it held back "How did we get here", "Who should I talk to" and
  "Who owns this" as if your gateway were too old to answer them. It now reads
  the list and offers what your gateway can serve. The same fault meant "Who
  should I talk to" on a pull request always used the older, less precise
  question even on gateways new enough for the sharper one; that is fixed too.
- **An escalated verdict no longer reads "0 things to look at".** If your gateway
  is set to warn on deploy risk, the verdict now says that risk is the reason.
- **Deploy readiness no longer reads "clear" when it didn't check CI.** Nimbus
  usually doesn't know a pull request's branch, so the failing-CI check could look
  for a branch that doesn't exist and report zero. The section now says when CI was
  not checked, or names the branch it checked instead of this page's.

- **"What's related to this?" keeps its answer when it opens the panel.** On a
  panel the menu entry had just opened, the panel's own first lookup could land
  second and replace the results about your selection with results about the
  page.

- **"Define in Nimbus" opens the definition when the panel already shows one.**
  If you had collapsed the definition lane, defining a new term asked the
  question but left the lane closed. It now opens on the new answer.
- **"Define in Nimbus" and "What's related to this?" follow you to the next
  item.** After a single-page app moved you to a different pull request or
  issue, both entries answered about the page the panel had first opened on.
  They now re-read the page you are on. (Shipped in this release; this line was
  added afterwards.)

## [0.11.0] - 2026-10-08

### Added

- **The popup tells you when a page is already in Nimbus.** Open it on a page
  you clipped before and it says "You clipped this 3 days ago." with **Clip
  page** relabelled **Update clip** — clipping again updates that copy rather
  than adding a second one. On a page a connector already indexed, such as a
  GitHub pull request, it says "Already in Nimbus from GitHub". If the check
  can't be made (not paired yet, an older gateway, or one that isn't running)
  the popup simply says nothing and clips as before.

- **Delivery metrics for a bound service.** A new page shows the four DORA
  metrics — deployment frequency, lead time for changes, change failure rate
  and time to restore — plus pull requests merged and incidents opened, each
  with a trend over the last 4, 13 or 26 weeks. Open it from Options ("DORA
  metrics") or from a pull request's Deploy readiness verdict. Every figure is
  read from your local Nimbus gateway; where Nimbus can't vouch for a number,
  the page shows "—" and says why rather than showing a zero. Trends need
  gateway 7.19.0 or later; an older gateway still shows the figures. A
  browser that isn't paired yet is told so, with a button to Options, rather
  than being told the gateway is unreachable.

### Changed

- **The privacy policy names the two things it still left out.** Since 0.6.0
  the extension has stored your gateway's latest report on which of its
  connectors are working — reused for a minute, then replaced by the next one —
  and since 0.9.0 the repositories you bind to a Nimbus service for deploy
  readiness. Both stay on your machine like everything else the policy lists,
  and both are now named in it.

### Fixed

- **A clip sent from the popup or the in-page panel could be reported as an
  error after it had already been saved or queued.** Once a clip settles, the
  extension updates the toolbar badge and the alarm that retries queued clips;
  if either of those writes failed, the clip was answered as a server error —
  "Nimbus had an error saving this." in the popup, "Couldn't save this copy to
  Nimbus." in the panel — even though the gateway had stored the page, or, on a
  rate limit or an unreachable gateway, even though the clip sat in the offline
  queue the popup lists under "Waiting to sync". Both now report what actually
  happened to the clip, and a queued clip still gets its retry alarm — from the
  context menu and keyboard shortcut too, which already reported the right
  outcome but could be left without that alarm.

## [0.10.0] - 2026-09-21

### Changed

- **Renamed to Nimbus Companion.** The extension was "Nimbus Web Clipper", which
  collided in every store search with Nimbus Web Inc's unrelated "Web Clipper
  (Nimbus)". The new name also says what the extension became: it recognises the
  page you are on and runs your gateway's agents against it, and clipping is one
  capability among several. Nothing else moves — the Firefox add-on id, the
  Chrome item id, your pairing and your settings are all unchanged, so an
  installed copy simply updates under the new name.

### Added

- **The deploy-readiness bind form stops guessing.** It now asks the gateway
  (`GET /v1/services/resolve`) which Nimbus service claims the repo, and seeds
  the form with the gateway's own answer instead of a slug guessed from the
  repo name. When more than one service claims a repo, the form offers a
  button per candidate so picking one is a click, not a retype. A token
  missing the `resolve` scope names the gap and gives the pasteable `nimbus
  clip scopes` command to fix it, same as every other scoped read. Against a
  gateway too old for the route, or one that answers nothing for a repo, the
  form falls back to the guess exactly as before — this needed no re-pairing
  and changes nothing for a gateway that predates it.
- **Options can now check stored bindings against the gateway.** A binding
  goes stale silently when the owner edits `nimbus.toml` — a repository bound
  to one service keeps pointing at it even after the config moves on. A
  "Check with Nimbus" button in Options asks the gateway (never on page load
  — it is one request per binding), and marks every row as matching, pointing
  elsewhere now, claimed by more than one service, named by none, or simply
  uncheckable this time — and when it is uncheckable it says which of a scope
  gap, an older gateway or a busy one stopped the check, never that the
  binding is wrong. A row the gateway now maps elsewhere offers a
  one-click correction that goes through the same validated `service-bind`
  path as binding it the first time, so an id the gateway does not recognise
  is still refused.

## [0.9.0] - 2026-09-11

### Added

- **A deploy-readiness section, on pull request and build pages.** Answers the
  question every other lane sidesteps — is this safe to ship right now? —
  over three checks the gateway already computes: active P1 incidents,
  failing CI runs, open merge conflicts. Each finding that carries a URL
  renders as a clickable link, the same path C8.1 and C9 established. The
  first time a repo is seen, the section shows an editable bind form seeded
  with a guess rather than guessing silently, and validates whatever service
  id you type by asking the gateway — an id it does not recognise is refused,
  not saved; Options gains a table to review and correct bindings afterward.
  Both routes this reads (`GET /v1/preflight/deploy`, `GET /v1/items/{id}`)
  sit on the gateway's public read-only table, so this needed no new token
  scope and no re-pairing to start using.

## [0.8.0] - 2026-09-08

### Added

- **`expert` and `catchup` gain the links the last release said were still
  ahead.** *Who should review it* and *What happened while I was away* now
  show each evidence title as a clickable link wherever `GET
  /v1/items/resolve-ids` — the read the 0.7.0 notes named as available but not
  yet spent — resolves its item id to a URL the index holds. Adopting it
  needed no new pairing: the route sits under the same `resolve` scope
  `resolve` and `resolve-file` already use. *What breaks if it lands* and
  *Who owns what* still render every title as plain text, and permanently so
  — `impact`'s ids are graph-entity ids despite the field's name, and
  `ownership` names people and paths, so neither ever had an item id a
  resolver could answer for. As with every earlier read this client has
  adopted, an older gateway is not an error: one without the route simply
  keeps showing plain titles on both lanes, silently, with no re-pairing
  needed.

## [0.7.0] - 2026-09-08

### Added

- **Two more lanes answer with structure instead of a paragraph.** *Define in
  Nimbus* now shows the term, where its definition came from, how widely it is
  used, and the indexed items it was drawn from — each one a link you can
  follow when the gateway supplied a URL. On an unknown term it offers the near
  matches your index does hold, rather than an empty answer. *What got decided*
  now lists the decisions themselves, each with its rationale, the alternatives
  that were considered, and the pull requests, commits and ADRs it was extracted
  from, plus a count of how many sources in the window were indexed with a
  truncated body. As in the first slice, a gateway that sends nothing new is unaffected
  and no re-pairing is needed — this is the client reading more of what it was
  already sent.
- **The last four lanes gain their structure too, closing out the seven-lane
  set.** *Who should review it* now ranks reviewers with the evidence behind
  each one, rather than naming a single person in prose. *What breaks if it
  lands* groups the impacted items by category — service, pipeline, dashboard,
  on-call rotation, downstream repo — each with the number of hops from the
  change and the path summary that explains why it is reachable. *What
  happened while I was away* lists the window's items by service, headed by a
  line saying what filtered that window down to you — the services you own,
  the repos you are active in, any incidents on your services, and your
  collaborator count — a line the paragraph never printed at all. *Who owns
  what* shows an owner table per target and, when a count was never recorded,
  says so plainly rather than showing it as zero or leaving it blank. None of
  the four renders a link, unlike the three earlier lanes, so every title on
  all four shows as plain text. For two of them that is permanent: *what
  breaks if it lands* identifies things by graph-entity id rather than by
  indexed item, and *who owns what* names people and paths, so neither has an
  item to link to at all. For the other two it is temporary — the reviewer
  evidence and the window entries do carry real item ids, and a recent gateway
  release added the read that turns those into URLs; this client has not
  adopted it yet. As with the earlier slices, a gateway that sends nothing new
  is unaffected and no re-pairing is needed.

## [0.6.0] - 2026-09-07

### Changed

- **The three source-file lanes now actually run.** *What breaks if this
  changes*, *Who knows this file* and *Who owns this* shipped unreleased, after
  v0.5.0, against
  `GET /v1/items/resolve-file`, a gateway route that did not exist anywhere —
  so on every gateway in the world the panel probed, got a 404, withheld the
  lanes and said nothing. The route landed upstream in Nimbus#1447 and ships in
  the release after gateway 7.9.0. **Nothing in the extension changed and no
  re-pairing is needed** — pair with a gateway carrying that release and the
  lanes appear on a GitHub, GitLab or Bitbucket file page.
  Your paired token does need the `resolve` scope. A browser paired before
  scopes existed carries only `clip` and `briefs`, and gets a scope refusal
  naming the fix: run `nimbus clip scopes` on the gateway to add `resolve` in
  place. That is still not a re-pairing.
  One bound worth knowing: the gateway can only resolve a checkout cloned from
  `github.com`, `gitlab.com` or `bitbucket.org` with an `owner/name` path. A
  self-hosted forge (GitHub Enterprise and friends) or a GitLab **subgroup**
  project answers "Nimbus has no local checkout of this repository" however the
  checkout is configured.

### Fixed

- **Linear's dashboard match keyed only on the second path segment, so any
  first segment satisfied it — including Linear's own published documentation
  pages.** `linear.app/docs/inbox` and `linear.app/docs/my-issues` are real
  Linear docs articles, not a workspace called "docs", but both were
  recognised as a workspace dashboard and shown the three connector-scoped
  agent lanes. The matcher now declines a fixed set of reserved first
  segments (`docs`, `settings`, `login`, and others no workspace can be
  named) before treating one as a workspace slug.
- **A dashboard for a connector Nimbus had no credential for still offered three
  agent lanes — and answered all three with nothing, which read as "you have no
  work" rather than "Nimbus isn't connected to this".** On a recognised product
  dashboard (a GitHub home page, Jira's "Your work"), *catch me up*, *what
  changed while I was away* and *what's mine* ran unconditionally, scoped to the
  whole connector, with no check that the connector could answer at all. The
  panel now reads the gateway's per-connector health before offering them: a
  healthy connector still gets its three lanes; a degraded, rate-limited or
  paused one keeps them with a caveat, and a sync time when the gateway
  supplied one; a connector that has never synced, whose credential was
  rejected, or whose last sync failed gets one honest sentence instead — and no
  lanes to answer nothing from. This needs a gateway that serves
  `GET /v1/connectors`; one that does not — a 404, or unreachable — leaves the
  panel exactly as it rendered before this change, silently, with no lanes
  withheld and nothing said about it.

### Added

- **The *why does this change exist* lane is now a timeline you can follow, and
  every lane says why it is empty.** The gateway has always sent two forms of
  an agent's answer on the same response — the markdown paragraph the panel
  rendered, and the typed object that paragraph was flattened from — and the
  client read only the paragraph. It now reads both. *Why* renders as findings
  grouped by kind, each with its date and, where the gateway supplied one,
  **a link you can click** — the first clickable references inside an agent
  lane's own answer, and they come from your index rather than from parsing
  model output. All seven lanes additionally render two things that were always
  on the wire and never shown: the **gaps** that explain an empty answer, with
  the remediation the gateway supplied, and a line saying whether a **model**
  wrote the answer and whether it was local or remote. **No gateway change and no
  re-pairing** — this is the client reading what it was already being sent. A
  lane whose structure this build does not model yet, or whose payload does not
  survive validation, renders exactly the paragraph it rendered before, silently.
- **Linear and CircleCI are now recognised.** Nimbus had nothing to say on
  either — a Linear issue or a CircleCI pipeline was just a tab, and their
  dashboards offered none of the three connector-scoped lanes GitHub's or
  Jira's already did. Both now resolve: an issue or a pipeline page gets its
  indexed item and Related, the same as any other recognised item page.
  Neither offers a targeted fetch on a miss — the gateway's fetch boundary
  covers GitHub, GitLab, Bitbucket, Jenkins and Jira only, so a miss on these
  products stays a miss. Open the connector's own dashboard instead —
  CircleCI's `/pipelines` or `/home`, a Linear workspace's Inbox or My Issues —
  and the panel offers *catch me up*, *what changed while I was away* and
  *what's mine*, gated on the connector's health exactly as every other
  dashboard's lanes are. An issue or pipeline page itself gets none of the
  three: they answer about the whole connector, not one item, so they stay
  where that scope is honest. CircleCI can be added as a self-hosted origin —
  CircleCI Server exists; Linear has no self-hosted edition, so it is not
  offered there.

- **Confluence pages and PagerDuty incidents are now recognised.** A Confluence
  page and a PagerDuty incident were each just a tab; both now get the panel's
  header, freshness, Related and the glossary lane, and a Confluence site's
  home or a PagerDuty incidents list gets *catch me up*, *what changed while I
  was away* and *what's mine*, gated on the connector's health like every other
  dashboard. Neither offers a targeted fetch on a miss: the gateway's fetch
  boundary covers GitHub, GitLab, Bitbucket, Jenkins and Jira only. The three
  connector-scoped lanes above do not run on the item page itself — they
  answer about a whole connector, not one document or one incident, and stay
  that way for both. (A PagerDuty incident later gained its own, item-scoped
  lanes — client-side; see the entry below for the gateway they wait on.)

  Confluence shares `*.atlassian.net` with Jira and is told apart by its `/wiki`
  path, so no new page-access grant is involved: granting either grants both,
  because a browser permission is per host — and revoking from either row now
  names the other on screen, rather than silently withdrawing page access from
  a product you did not touch. A self-hosted Confluence Data Center instance can
  be added from Options like any other self-hosted product.

  **A known gap, and it is the gateway's to close:** the gateway indexes a
  Confluence page under `…/wiki/pages/viewpage.action?pageId=<id>`, which is not
  a URL a browser is ever on, so a Confluence page reports *not indexed* even
  when Nimbus has it. Related still answers, because it matches on the title.
  Fixed upstream in [Nimbus#1364](https://github.com/nimbus-agent/Nimbus/pull/1364),
  which indexes the page under the `_links.webui` URL Confluence itself links
  to; this client deliberately does not work around it, because canonicalisation
  is the gateway's job.

- **A Jira issue, a Linear issue and a PagerDuty incident can now get agent
  lanes.** Recognition reached these products in the last two releases and
  then had nothing to run on them: an issue got a header, a freshness line,
  Related and the glossary box, and no lane at all. *How did we get here*,
  *who should I talk to* and *who owns this* now run there too, answered
  about the indexed item the page resolves to.

  **Needs gateway 7.7.0 or later.** Offering one of these three lanes needs
  the gateway to accept an item URL, and its agent list alone cannot say
  whether it does: all three agent *names* have been published since 7.5.0,
  their item *arms* since that same release — but nothing said which gateway
  you were running until 7.7.0 added a version to `GET /v1/agents`. Below
  7.7.0 (7.5.0 and 7.6.0 included) the gateway has the arm and cannot say what
  it is, so it fails closed and the three lanes stay withheld — a locally
  built gateway included, since a local build reports no version at all
  rather than `0.0.0`. At 7.7.0 or later they run, with no change to this
  extension and no re-pairing.

- **The panel no longer offers a lane the paired gateway cannot serve.** The
  lane list was a hardcoded assertion about a gateway you might not be
  running; an older one answered a lane by failing it. The panel now reads
  what the gateway publishes and offers that — which does work today, on every
  gateway serving `GET /v1/agents`. A gateway too old to answer the capability
  question at all is not second-guessed, and what that means depends on the
  page: on a pull request or a product dashboard nothing is withheld and the
  panel renders exactly as it did before. On an issue or an incident the three
  lanes above are withheld, because their arm is the one thing an unanswered
  capability read leaves unconfirmed — and withholding them puts those pages
  back to exactly what they showed before this release. Not offered and failing
  are different things, and only one of them is honest.

- **A source file on GitHub, GitLab or Bitbucket now gets three agent lanes.**
  A file page — `.../blob/<ref>/<path>`, or Bitbucket's `/src/` equivalent —
  was previously just a tab; opening the panel there now offers *what breaks
  if this changes*, *who knows this file* and *who owns this*, answered about
  the file resolved against the reader's own checkout. Branch names can
  contain slashes, so the client sends the ref and path together, unsplit, and
  the gateway disambiguates it against the repo's own file list.

  **A file Nimbus cannot place says which of two things is true, not one
  vague miss.** Either Nimbus has no local checkout of the repo at all, or it
  has the repo but not that file — different facts with different fixes, and
  the panel names the one that applies instead of a lane's worth of "not
  found" repeated three times.

  **This shipped ahead of the gateway.** Offering these lanes needs the
  gateway to resolve a forge file coordinate to a path, and that route —
  `GET /v1/items/resolve-file` — had not shipped anywhere upstream as of this
  release: opening a file page rendered exactly as it did before it —
  recognised, no lanes, no banner — for every user, silently, with nothing on
  screen to say the gateway was the reason. This entry described a client
  that was finished and waiting. The route has since landed (Nimbus#1447) and
  ships in the release after gateway 7.9.0 — see the entry near the top of
  [Unreleased] above for the current state.

- **`Who should review it` on a pull request now answers about the pull
  request itself, on a gateway that can take it.** It has always sent the
  PR's *title* to an agent that answers about topics — "who has touched things
  whose titles look like this" — which is not the question the lane's label
  promises, and was never switched because doing so unconditionally would
  have silently turned the lane off on every gateway that could not yet accept
  a PR address. It now sends the PR itself when the paired gateway is new
  enough to serve it, and falls back to the old title-based question when it
  is not — so the lane sharpens for gateways that can answer it and keeps
  working, exactly as it always has, for the ones that cannot.

## [0.5.0] - 2026-08-24

The release in which the clipper became a client. Alongside capture, the
extension now recognises the page you are on, resolves it to an item your
gateway has already indexed, runs your agents against it without a context
switch, answers questions across several open tabs, and shows you what your
gateway did on your behalf.

**Requires gateway 2.18.0 or later for everything here.** Older gateways are
supported and say so: each surface names what it cannot do rather than failing
silently or showing an empty result.

### Fixed

- **Two refusals of a page's canonical address said the wrong thing, and one
  put credentials in front of you.** When a page declared an insecure `http`
  address as the canonical form of its own `https` page, Nimbus refused it —
  correctly — but told you the page "asked to be saved under another site's
  address", when the site was identical. That refusal now says what actually
  happened. And a canonical address carrying a username and password
  (`https://user:pass@example.com/...`) was accepted as-is: the credentials
  went into the address the clip was filed under and were shown back to you in
  the pre-send preview. Such an address is now refused, and the clip is filed
  under the address bar instead.

- **The Activity page said every fetch was authorised, and never how it ended.**
  Your gateway records a fetch before it makes it — deliberately, so a fetch it
  cannot record is a fetch it does not make — which meant the page could only
  ever report that a fetch was *allowed*, not whether it found anything. It now
  shows the outcome beside each one: what was indexed, what was not found and
  why, what the provider rate-limited. Where no outcome was recorded it says
  exactly that, and never that a fetch is still running — a gateway older than
  the change leaves rows indistinguishable from ones whose outcome was lost.
  Requires **gateway 2.18.0** or later (Nimbus#1325).

- **The trust panel counted the gateway's bookkeeping as things it had done.**
  "N outbound actions recorded" was counting every row in your gateway's record,
  including the entries it writes about itself — a marker at each startup, and
  now one per completed fetch. The line now counts only actions, so the number
  matches what the Activity page lists.

- **A page could decide which of your clips it overwrote.** The address a page
  declares as its canonical one was forwarded to Nimbus exactly as written, and
  Nimbus files a clip under that address — so a page declaring a relative
  address (`/blog`) could collide with an unrelated site that declared the same
  one, and a site declaring its homepage as the canonical address for every page
  made each clip from that site overwrite the last. Both silently destroyed the
  earlier clip. A declared address is now resolved against the page and refused
  when it would file the clip somewhere it does not belong, and the pre-send
  preview says when that happened and why.
- **Related items showed you the title twice.** Every related result's preview
  line was an extract of its own title, printed directly beneath that title, so
  the lane repeated itself instead of telling you anything about the item. It now
  previews the item's actual content.
- **Related hid the results most likely to help.** On a page whose site Nimbus
  recognised — a GitHub pull request, say — every other item from that same site
  was filtered out of Related, which on a working surface is exactly where all
  your context lives. Related now excludes only the page you are on.
- **The built-in sites could not be granted page access at all.** Options listed
  only the self-hosted instances you had added, and the Grant button lives on a
  row — so `github.com`, `gitlab.com`, `bitbucket.org` and Jira Cloud, which
  Nimbus recognises without any setup, had no row and no way to be granted. They
  are now listed alongside your own entries, each with its own page-access
  control (and no Remove — they are not yours to delete).
- **The panel's freshness line said "Indexed" when it meant "Updated".** The time
  shown is the item's own last-modified time as its source reports it — GitHub's
  `updated_at` for a pull request — not when Nimbus indexed it. So a PR fetched
  seconds ago could read "Indexed 3 days ago", which was simply untrue. The line
  now reads "Updated 3 days ago". The value is unchanged and is the more useful
  one: how stale the underlying item is, rather than when a row was written.
- **The panel could describe one page and answer about another.** On sites that
  navigate without reloading — GitHub, GitLab and Jira all do — moving to a
  different pull request while the panel was open left the header naming the page
  you started on, while expanding a lane answered about the page you had moved to.
  The panel now sticks to the page you opened it on, says so when you navigate
  away — *"You've moved on. This panel is still about acme/web #482."* — and
  offers one button to re-read the page you are on now. Its lanes keep working on
  the item the header names the whole time, and the notice disappears by itself if
  you navigate back.
- **Agent lanes appeared on pages they could not answer about.** A Jira issue or a
  Jenkins build that Nimbus had indexed offered *What breaks if it lands* and *Who
  should review it*, which are questions about a change under review. Both lanes
  now appear on pull requests only.
- Unpairing, and a confirmed re-pair, now both clear cached agent answers, so a
  brief can no longer outlive the gateway that produced it.

### Added

- **You can now see what your gateway went and got for you.** Nimbus could
  already show you everything that left the browser before it left; what it
  could not show you was the other direction — the fetches and agent runs it
  asked your gateway to make on your behalf. A new **Activity** page lists them:
  when, which service, what kind of action, and whether it was authorised or
  blocked. It is read from your gateway's own append-only record every time you
  open it, and Nimbus keeps no copy of its own, so the page cannot quietly
  disagree with `nimbus prove`. You can check the record's tamper-evident chain
  on demand — the page never claims it is verified until you ask — and export
  the signed result. The "Where your data goes" panel gains the matching
  one-line summary and a way in. Requires **gateway 2.16.0** or later
  (Nimbus#1319); an older one is named as such rather than shown an empty list.
  The scope it needs is granted to an existing pairing with
  `nimbus clip scopes <device> --set <scopes>` — no re-pairing.

- **A clip is now a record you can cite.** Every clip carried the page's text
  and its address and nothing else — the byline, the publication date, the
  publication's name, the language and the article's lead image were all sitting
  in the page and all thrown away, so a saved article could not be attributed or
  dated without opening the original again. Nimbus now keeps them, taking
  Readability's reading where it has one and the page's own tags where it does
  not, on selections and hard pages too. Everything kept appears in the pre-send
  preview before anything leaves; a lead image hosted on a CDN is kept, while one
  declared as a `data:` or `javascript:` address is refused. Requires **gateway
  2.12.0** or later (Nimbus#1288) — an older gateway accepts the clip and stores
  no metadata, with no error to tell you so.
- **Why does this change exist — the third review question.** A resolved pull
  request offered *what breaks if it lands* and *who should review it*; the
  question that comes before both was missing, because answering it needed a
  local checkout of the repo. It no longer does. The lane appears on pull
  requests alongside the other two and answers from what Nimbus has indexed —
  the pull request itself, the ticket it references, the discussion around it,
  and what was happening when it was opened. Two of the answer's parts stay
  silent on a pull request — line-level authorship, and downstream impact, which
  the impact lane already answers — and the answer says so itself rather than
  quietly coming back shorter. Requires a gateway with the `{ prUrl }` arm of
  `agents.why` — **gateway 2.8.0** or later (Nimbus#1260); on an older gateway
  the lane fails with a generic error.
- **Ask a brief to draw on what you already know.** A research brief was built
  only from the tabs you picked and the passages you highlighted; everything
  Nimbus had already indexed sat one process away and was never consulted. Tick
  **Also search what Nimbus has indexed** in the composer and the gateway
  searches it with your question and may draw on up to 8 matching items, cited
  in the finished
  brief and marked as coming from your index rather than from a tab you chose.
  Off unless you turn it on, and your choice is remembered — it is also in
  Options, with the same one-line description beside it. Because the client
  cannot know which items the gateway will find, the pre-send preview names the
  bound rather than pretending to list them, and says plainly that your question
  is the text being searched — and that searching may send it to whichever
  embedding provider your gateway is configured to use. Today the gateway's
  brief search covers your saved web clips only; the wording will widen when the
  search does.
- **Highlight the parts that matter, not the whole page.** Select text on any
  page and right-click → **Add to brief**. The text is captured the moment you
  highlight it, so it's still there even if you close the tab. Highlight
  several passages, on one page or several, and they show up in the brief
  composer as sources you can pick — a page you highlighted three times counts
  as one source holding all three, in the order you collected them. The
  pre-send preview shows the exact text that will be sent, and sending a brief
  removes the passages it used from your collection (a run that fails, or a
  source you switch back to the whole page, keeps them).
- **Ask one question across several tabs you have open.** A new research-brief
  page lets you pick the pages you have open, choose a question Nimbus suggests
  from what those pages are, and get back a brief with findings, the places your
  sources disagree, and an honest list of what it could not cover. Every finding
  cites the page it came from. Open it from the toolbar popup or from Options.
  It works on the sites you have granted page access to; other tabs are counted,
  never named, because Nimbus cannot read them. A page that can't be read doesn't
  sink the brief — it finishes and tells you which one was missing.
- **A record of what left.** Options now lists every research brief you have run:
  when, how many pages, whether any were shortened to fit, and whether the answer
  came from a model on your own machine or a remote one. Nimbus's own audit trail
  does not cover model calls, so this list is kept in your browser — and it
  survives unpairing, because a past send does not un-happen.
- **Save a copy when Nimbus can't reach a page itself.** On a site Nimbus has no
  connector for — an internal wiki, a vendor console — the panel now offers to
  save a copy of the page so your agents have something to work with. It appears
  only where nothing better is available: if Nimbus can fetch the page properly,
  it still offers that instead.
- **A saved copy says it is one.** On a site Nimbus recognises, a page you
  captured is labelled as your own copy rather than connector data, whether you
  saved it a minute ago or a month ago, and can be refreshed with **Update this
  copy**. On a site Nimbus has no connector for at all — the case above — that
  label isn't reachable again after you close the panel; the confirmation that
  your copy was saved is shown once, right after you save it.
- **Related is about the item, not the tab title.** On a page Nimbus has resolved,
  Related now asks about that indexed item rather than searching for whatever the
  browser tab happens to be called — so a Jenkins page stops searching for
  "build #42 [Jenkins]".
- **Related results say what they are and how fresh they are.** Each result now
  carries its kind — pull request, issue, CI run — and when it was last updated,
  and results are grouped under the service they came from with a count.
- **See exactly what leaves, before it leaves.** Clipping from the toolbar now
  shows you the whole payload first — title, URL, tags, and the body it will
  send — and sends nothing until you say so. The hotkey and right-click stay one
  gesture and tell you afterwards, as before. You can switch the preview off in
  Options if you'd rather not be asked.
- **Asking Nimbus to fetch an item tells you which item.** The panel's fetch
  button now names the service, the type and the address before your gateway
  reaches out for it.
- **Ask Nimbus what a word means, on any page.** Select a term, right-click →
  **Define in Nimbus**, and the panel answers from your own glossary. It works
  wherever the panel opens — including pages Nimbus does not recognise, because
  this question is about the word, not the page; the term is all that is sent, no
  URL. Select a passage instead of a phrase and it says so rather than answering
  about the first few words of it.
- **See what's related to a phrase, not just to the page.** Select text →
  **What's related to this?** and the Related lane re-runs against exactly that.
  Both new entries reach an already-open panel without closing it.
- **Picking which item a page is now gets you the answers.** When Nimbus cannot
  tell which indexed item an ambiguous page is, it asks — and until now, choosing
  one left you looking at a header with no lanes under it. The two pull-request
  lanes now appear on the item you picked, and answer about that item.
- **The related panel no longer depends on a keyboard shortcut that may not
  exist.** Right-click any page → **Show related in Nimbus** opens the same
  panel the hotkey does. And Options now lists each Nimbus shortcut with the
  keys your browser *actually* bound — `Alt+Shift+R` is only a suggestion, and
  when another extension already claims it your browser silently leaves it
  unset. A shortcut that never bound now reads **Not set** instead of looking
  like a broken feature.
- **Nimbus can find itself.** Setting up no longer starts with typing a URL:
  press **Find my gateway** and the extension checks the two places a local
  Nimbus listens. It checks exactly those two — it does not scan your ports.
  The URL field is still there for a gateway on a different port.
- **Options tells you the truth about the connection.** One line now says where
  you are connected, when the last clip landed, and how many are waiting to sync
  — and when your gateway has rejected this browser, it says *"Needs
  re-pairing"* instead of leaving you to guess whether Nimbus is even running.
- **One page that answers "where does my data go?"** Options now states the one
  destination Nimbus talks to, which sites you have granted page access to, what
  gets sent and when, and what happens to your pairing token — driven by your
  real settings, not by a fixed blurb.
- The panel now recognises a product's own dashboard — GitHub, GitLab, Bitbucket,
  Jira and Jenkins — and offers three lanes there: *What happened while I was
  away*, *What got decided* and *Who owns what*. They answer across the whole
  connector, which is what the header says, and they need no indexed item.
- **Nimbus can now tell you it knows this page, before you ask.** On a site you
  have granted page access to and switched **Surface automatically** on for,
  landing on a pull request, build or issue that Nimbus has already indexed puts
  a small cue in the corner naming it. Click it and the panel opens on that item;
  dismiss it and it stays quiet for that item in that tab. Nothing runs until you
  click — no agent, no lane. And the cue only appears when there is a real answer
  behind it: a page Nimbus has not indexed, a page it cannot pin to one item, or
  a gateway that is not running all produce silence rather than a cue that leads
  nowhere.
- **Ask an agent about the pull request you are looking at.** When the panel has
  resolved a PR to a single indexed item, it now offers two lanes — *what breaks
  if it lands*, and *who should review it*. Expanding one runs the agent behind
  it; nothing runs until you ask. Answers survive closing the panel: reopening it
  and expanding the lane shows the same brief again without running the agent a
  second time. If a lane can't answer it says why, and offers a re-run wherever
  retrying could actually help — where it can't, it names the thing to fix
  instead, such as granting the `agents` scope. On a page that matches several indexed items the lanes
  are not offered, even after you pick one — the run would resolve the page again
  and hit the same ambiguity, so a lane there could only ever fail.
- **On a resolve miss, fetch that one item.** On a page Nimbus recognises but has
  not yet indexed, the panel now offers to fetch that item through the connector
  that owns it — a GitHub PR, a Jira issue, a Jenkins build. Nothing is fetched
  until you ask: the button names exactly what it will fetch and from where (e.g.
  *"Fetch this from GitHub"*), and only ever fires once per panel. An unconfigured
  connector says so plainly instead of inviting a retry that can't work, and if the
  gateway is just slow to answer, the panel says it's still working rather than
  reporting a failure.
- **The panel knows what page you're on.** On a Bitbucket, GitHub or GitLab pull
  request, a Jenkins build or a Jira issue, the related-items panel now leads with
  what the page is — *"GitHub PR · acme/web #482"* — and, where the gateway
  supports it, the exact indexed item it resolves to. Resolution is at most one
  item: on a miss the panel says "Not indexed" rather than passing loose search
  hits off as the page. Related items move into a collapsible lane below the
  header, which is where the planned agent lanes will join them. The panel is
  still opened by you (`Alt+Shift+R` or the popup button) — nothing appears on its
  own, and the Related lane keeps working in every header state.
- **Self-hosted instances are configurable.** Bitbucket Cloud, GitHub, GitLab and
  Jira Cloud are recognised with no setup. Self-hosted Bitbucket, Jenkins and Jira
  are added under **Recognised surfaces** in Options as a URL plus which product it
  is — including instances behind a reverse proxy on a sub-path, e.g.
  `https://corp.example/jira`, and several products on one host. The product is
  never guessed from the URL shape, so the panel cannot be confidently wrong about
  where you are.
- **Opt-in page access, per host.** Options can grant Nimbus permission to
  recognise pages on a site without you opening the panel first, and revoke it
  again. Nothing is granted at install. This is page access only — it does not
  change where Nimbus can send data, which remains your local gateway on
  `127.0.0.1` and nothing else.

### Changed

- **The privacy policy now lists everything the extension keeps on your device,
  not just two of the things.** It described the pairing token and the offline
  clip queue, and said nothing about the passages you collect, the answers the
  gateway sends back, the local disclosure log, or the sites you configured for
  recognition — all added by the phases since, and all of which stay on your
  machine. It now also states plainly that the broad page-access patterns are
  opt-in per site and are not somewhere the extension sends anything, and that a
  brief answered by a remote model is your gateway reaching out, not this
  extension.

- The panel now resolves pages against the gateway's shipped
  `GET /v1/items/resolve` route instead of the guessed shape Phase C1 was built
  against. It shows when the item was last updated, marks a closest-match result
  as weaker than an exact one, and lets you pick when several indexed items match
  the page. The not-paired, pairing-rejected and can't-reach-Nimbus messages for
  resolve are reworded to match the new contract, and a malformed resolve
  response now says "Couldn't read Nimbus's answer." instead of a generic error.
- **Scope guidance is a command you can paste, and one that's safe to run.**
  When a pairing predates a scope the panel needs (`resolve`, and now `fetch`),
  the fix-it text names your actual device and the exact resulting set, built
  from the gateway's own 403 response — not a guessed list. That matters
  because `nimbus clip scopes … --set` *replaces* the device's scope set
  rather than adding to it, so a guessed list could silently drop a scope you
  already held (e.g. `agents`).

## [0.2.0] - 2026-07-28

### Added

- **Quick-clip entry points.** Clip the current page or selection without opening
  the popup — via a right-click context menu ("Clip page / selection to Nimbus")
  or the `Alt+Shift+C` / `Alt+Shift+S` shortcuts (rebindable). The result is
  confirmed by an in-page toast (saved / offline-queued / error, worded exactly
  like the popup's status line), with a toolbar-badge flash on pages a script
  can't be injected into. A right-click always clips the tab that was clicked,
  even when it isn't the focused window's active tab. Adds the `contextMenus`
  permission; loopback-only and the locked clip contract are unchanged.

### Fixed

- **Oversized clips no longer retry forever.** The gateway rejects clip bodies
  over its size cap with `413 payload_too_large`; this was previously mapped to
  the generic `server_error` and treated as a transient/offline failure, so the
  clip was queued and silently retried on every flush — a retry that can never
  succeed. It's now a distinct, terminal `payload_too_large` reason: the popup
  and quick-clip toast report "Too large for Nimbus to save.", the item is not
  queued, and any already-queued entry that hits this on its next attempt stops
  auto-retrying (manual retry from the queue is still available).
- **The offline queue could stop draining for frequent clippers.** The flush alarm
  was re-created on every queue change, and `chrome.alarms.create` replaces a
  same-named alarm and restarts its countdown — so clipping more often than once a
  minute pushed the next flush out indefinitely and queued clips drained only when
  the service worker restarted. The alarm is now created once and left alone,
  except when it is deliberately re-paced for a rate-limit pause.
- **Clips are no longer hammered when the gateway rate-limits.** The
  gateway caps `POST /v1/clips` at 20/min and answers `429` with a `Retry-After`;
  this was previously mapped to the generic `server_error`, so the popup reported a
  server failure and the offline queue re-POSTed every entry on the next tick. A
  `429` is now a distinct `rate_limited` reason: the clip is queued (it is
  transient, not terminal), the popup and quick-clip toast both say "Nimbus is busy
  — queued, will retry shortly.", the flush stops the round on the first `429`
  instead of draining into a closed window, and the next flush is paced off the
  gateway's `Retry-After` rather than the fixed one-minute alarm. A successful clip
  clears the pause early.
- **Duplicate "Clip to Nimbus" context-menu entries after an extension reload.**
  `removeAllMenus()` awaited `chrome.contextMenus.removeAll()`, which is not
  thenable per the pinned `@types/chrome`, so teardown resolved before the removal
  actually completed and a following create could race it into duplicate menu ids.
  The removal is now promisified via its callback (which also works on Firefox
  MV3). (#19)

## [0.1.0] - 2026-07-19

### Added

- **Slice 1 — the end-to-end clip core.**
  - **Pairing:** the Options page redeems a 6-digit gateway code
    (`POST /v1/clips/pair/confirm`) to mint a long-lived bearer token, stored in
    `chrome.storage.local` and held by the background service worker.
  - **Capture:** readable-article extraction (Mozilla Readability, bundled) or
    the current selection, with a meta-description/URL bookmark fallback when no
    article is found.
  - **Clip ingest:** the toolbar popup clips the page or selection via
    `POST /v1/clips` with `Authorization: Bearer`, with per-reason status and
    error messaging.
- Thin typed `chrome.*` seam (`src/browser/`) that keeps pair/clip
  orchestration, payload building, tag parsing, origin validation, and status
  mapping pure and unit-tested.
- `docs/development.md` — dev-load steps and a manual verification checklist for
  the surfaces that are not unit-tested (capture-in-page, popup/options DOM,
  service-worker glue).
- **Slice 2 — related-items sidecar.** An on-demand Shadow-DOM panel (opened from a
  "Show related" popup button or the `Alt+Shift+R` hotkey) that queries
  `POST /v1/clips/related` and lists related indexed items for the current page
  (title, service badge, snippet, link). Query-once-on-open; toggle / X / Esc to
  close. Renders via `textContent` only (DOM-XSS backstop); honors
  `prefers-color-scheme`. No new permissions.
- **Slice 3 — offline retry queue.** Clips that fail because the gateway is
  unreachable (or errors) are saved to a local queue and retried automatically — a
  `chrome.alarms` flush (live only while the queue is non-empty) plus drains on
  service-worker startup and on demand. A toolbar **badge** shows the pending count
  and the popup gains a **queue manager** (per-item Retry/Remove + Retry all). The
  bearer token is never stored in the queue (re-read at flush time); queue writes are
  serialized to prevent lost updates; the manager renders `textContent`-only and no
  links. Adds only the `alarms` permission; still loopback-only.
- **Connection management (Options).** The Options page now shows the current
  pairing — *"Paired as "<label>" to <origin>, since <date>."* — and adds an
  **Unpair** button (inline two-step confirm) that clears the stored connection. The
  state is fetched from the service worker as a **token-free** projection (the bearer
  token never enters the Options page). Unpair is local-only (the gateway contract has
  no revoke endpoint); queued offline clips survive an unpair and drain after
  re-pairing. No new permission.
- **Extension icons.** Real 16/48/128px toolbar and store icons (a Nimbus cloud
  with a clip/bookmark tag on a brand-blue tile), replacing the placeholder
  squares. Generated reproducibly by `scripts/gen-icons.py` (Python stdlib only,
  not part of the extension build).
- **Automated store publishing.** On a `vX.Y.Z` tag, `publish.yml` now uploads the
  built extension to the Chrome Web Store and Firefox AMO and submits each for
  review, in addition to attaching the zips to the GitHub Release. Firefox
  submissions include a `git archive` source bundle for AMO's source-code policy.
  Store steps run only when the store credentials are configured (see
  `store/publishing.md`); until then a tag still cuts a GitHub Release. The store
  CLIs (`chrome-webstore-upload-cli`, `web-ext`) are pinned devDependencies.

### Security

- **Loopback-only** network surface (`127.0.0.1` / `localhost`); origin
  validation uses the URL parser and rejects lookalike hosts such as
  `127.0.0.1.attacker.com`. HTTPS is excluded by design.
- The **bearer token is the only secret** — confined to the service worker and
  extension storage; never logged, never placed in the page or popup/options
  DOM, and never returned to the UI. The pairing code is likewise never logged.

[Unreleased]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.15.1...HEAD
[0.15.1]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.2.0...v0.5.0
[0.2.0]: https://github.com/nimbus-agent/nimbus-web-clipper/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/nimbus-agent/nimbus-web-clipper/releases/tag/v0.1.0
