# Store Listing Copy — Nimbus Companion

Single source of truth for the Chrome Web Store and AMO listing fields. Paste
these verbatim into each dashboard; keep this file in sync with any dashboard edit.

## Name

Nimbus Companion

## Short summary

Bring your local-first Nimbus index to the page you're on — clip it, ask about it, see what Nimbus already knows. No cloud.

<!-- ≤132 chars (Chrome Web Store) — the line above is within budget; AMO summary reuses it (≤250). -->

## Category

Productivity

## Single purpose (Chrome Web Store)

Connect the page in the active tab to the user's local-first Nimbus index
running on 127.0.0.1 — clipping the readable article or selection into it, and
surfacing what that index already holds about the page.

## Full description

Save what you read into your private, local-first Nimbus index — straight from
the browser.

Nimbus Companion clips the readable article or your current text selection into
Nimbus, where it becomes searchable alongside your Drive files, email, and
bookmarks. It also works the other way round: on a page Nimbus already knows — a
pull request, a build, an issue — it recognises where you are, finds the matching
item in your index, and lets you ask your own agents about it without leaving the
tab.

Everything stays on your machine. The extension talks only to a Nimbus gateway
running on 127.0.0.1 — there are no remote servers, no telemetry, and no cloud
calls. Pairing is owner-consented: you run `nimbus clip pair` on the machine
running the gateway, it prints a one-time 6-digit code, and you enter that code
in the extension's options page to mint a long-lived bearer token. The token is
the only secret the extension holds; it lives in the browser's extension storage
and is revocable from the gateway with `nimbus clip revoke`.

Features:
- Clip an article — extract the readable content of the current page, with the byline, date and publication kept so a clip is a record you can cite. Switch to Full page when the readable view misses what you need; the choice is remembered.
- Pages that are not articles — an admin console, a homegrown wiki, a dashboard: the clip is the page's main section, or its visible text, never a bare bookmark, and the result says which part was saved. That includes apps drawn inside web components (open shadow DOM only: parts a page or another extension has sealed off are never read) and pages built from frames, whose text is read from the same origin only. A page still loading is given up to 3 seconds to finish.
- Video transcripts — clipping a YouTube video saves what is said in it, using YouTube's own transcript; another page's captioned video saves its captions when the page has no article, in your language when the video has captions in it. The page is put back as it was.
- PDF clips — clip a web PDF and your gateway downloads it and saves its text (gateway 12.8.0 or later). The extension still talks only to your gateway.
- Clip a selection — highlight text and clip just that. Page and selection clips both take optional tags, and the popup's Tags field suggests the ones you used before, kept only in your browser.
- Never clip twice — open the popup on a page you already saved and it says when you clipped it, and offers to update that copy instead of adding a second one.
- Quick clip — clip the page or a selection without opening the popup: right-click → "Clip page / Clip selection to Nimbus", or press Alt+Shift+D / Alt+Shift+S. A small in-page toast confirms the result.
- Command palette — press Alt+Shift+K on any page to see everything Nimbus can do there, filter by typing, and run it with Enter: ask one of your gateway's agents, check deploy readiness, see related items, define a selection, or clip. The answer opens in the Nimbus panel.
- Ask about this page — from the palette or the panel, ask a question about the page you are on, starting from two questions that fit it (a pull request, an issue, a build) or your own. The panel answers in place; it reads only that page, and searches your index only if you tick the box for that question.
- What has my team been doing? — from the palette, on any page, ask your paired teammates' gateways for their recent pull requests, tickets and incidents.
- How are my services doing? — from the palette, on any page, see the services and owners your gateway knows, what changed recently, their DORA metrics, and the flags and incidents across the services you have declared. It is a local read on your gateway: nothing leaves your machine.
- Is this resource still used? — select a resource id or ARN on any page and ask whether your paired teammates have mentioned it lately: who, and when. A hint, never a verdict, and nothing is cleaned up from the browser.
- Knows where you are — on a pull request, a build, an issue, an incident, a wiki page or a single source file, the panel names the item your index already holds for that page. GitHub, GitLab, Bitbucket, Jenkins, Jira, Linear, CircleCI, Confluence, PagerDuty, Sentry and Monte Carlo are recognised. Self-hosted instances are configurable, and page access is granted per site, off by default.
- Ask your own agents — on a resolved pull request, issue, incident or source file, ask why a change exists, what breaks if it changes, or who to talk to, answered by the agents already running on your gateway. On a product's own dashboard, ask what happened while you were away.
- Answers with structure, not a wall of text — "why does this change exist" comes back as a timeline of what led to the change, each entry linking to the pull request, ticket or discussion it came from. Every answer also says whether a model wrote it and whether that model was running on your machine, and when an answer is empty it says why rather than looking like there is nothing.
- Is it safe to ship? — on a pull request or a build, the panel answers with a deploy verdict over three checks your gateway already computes: active P1 incidents, failing CI runs and open merge conflicts, and any finding that carries a URL links straight to it. When your gateway rates it, the section also shows how risky the moment is to deploy, with the reason and the factors behind it; a factor it could not judge says "not enough data", never "low". The first time it sees a repository it asks which Nimbus service that is, seeded with your gateway's own answer (or a guess it labels as one, when the gateway has none), and checks the id against your gateway before saving it. Options can re-check saved bindings against the gateway whenever you ask.
- Pre-review — on a pull request, the panel shows the files that usually change together with the ones this pull request touches, your own past review notes on that repository and the points they keep raising, and how big the change is next to comparable merged pull requests. It needs a separate grant on your gateway; until you give it, the panel says so and shows the one command that does, and you can hide that note. Nothing is posted to the pull request.
- Incident record — on a PagerDuty incident, a Sentry issue or a Monte Carlo alert, the panel shows the record your gateway assembled for it: status, severity and when it opened, the service it belongs to, the last deployment before it opened with its pull request and CI run, incidents open at the same time, earlier incidents on the same service, and what the record could not see. It needs a gateway that offers the incidents scope, and a separate grant on it; until you give it, the panel says so and shows the one command that does, and you can hide that note. The extension never asks for broader access to your index to show it, and nothing on the page acknowledges or resolves the incident.
- Who is on call — on a PagerDuty incident, ask who is on call now, what deployed just before the alert (labelled as timing, not a cause) with its pull request and CI run, whether this service has had incidents like it before, and what the team has said about it. A section your gateway did not look up says so, and why.
- Delivery metrics — for a bound service, a page shows deployment frequency, lead time, change failure rate and time to restore, plus pull requests merged and incidents opened, each with a trend over 4, 13 or 26 weeks. Where your gateway can't give a figure, the page shows a dash and the reason your gateway gives for it, never a made-up zero.
- Research briefs — ask one question across several tabs you have open, or across passages you highlighted, and get an answer with citations back to the sources.
- Related items — an on-demand panel of related items already in your index, with what each one is and how fresh it is.
- See what leaves, before it leaves — clipping from the toolbar shows the whole payload and sends nothing until you confirm.
- Activity — what your gateway did on your behalf: what it fetched, posted or asked a model, when, and how each one ended, with every kind of entry named — read from the gateway's own tamper-evident record.
- Offline retry queue — clips made while the gateway is down are saved and retried automatically.

Requires a running Nimbus gateway with the web-clipper surface, version 12.9.0 or later to get all of the features listed above (12.8.0 has every one but Monte Carlo incident records). An older gateway still works with most of them: most surfaces tell you what that gateway cannot do rather than failing silently. See https://nimbus-agent.dev/user-guide/install/.

## URLs

- Homepage: https://nimbus-agent.dev/user-guide/web-clipper/
- Support: https://github.com/nimbus-agent/nimbus-web-clipper/issues
- Privacy policy: https://nimbus-agent.dev/user-guide/web-clipper-privacy/

## Permission justifications

- `activeTab`: Read the current tab's content only in response to a user action on that tab — opening the popup (which reads only the page's address, to ask the local gateway whether it already holds this page), clicking Clip in the popup, choosing a "Clip to Nimbus" right-click menu item, or pressing one of the extension's keyboard shortcuts — so the page can be captured without broad host access.
- `scripting`: Inject the extension's own bundled scripts, never remote code. On a user action: the page-capture script (into the tab being clipped, or into the tabs the user picked for a research brief, on sites they have granted), the related-items and agent panel, the command palette overlay opened with its keyboard shortcut, and the small confirmation toast shown after a right-click/shortcut clip. Without a click, and only on sites the user has granted access to and switched it on for: a small cue naming the indexed item behind the page.
- `storage`: Keep the extension's state in local extension storage: the paired gateway origin and bearer token, the offline clip-retry queue, passages the user collects for a brief, cached answers from the local gateway, a local log of the research briefs the user ran, the tags the user recently used (so the popup can suggest them; cleared from Options), and the user's settings.
- `alarms`: Wake the background worker to drain the offline retry queue while it is non-empty, and to resume checking on an agent answer or research brief still in progress if the browser suspended the worker meanwhile.
- `contextMenus`: Add right-click entries — "Clip page to Nimbus", "Clip selection to Nimbus", "Show related in Nimbus", "Define in Nimbus", "What's related to this?", "Is this resource still used?" and "Add to brief" — so each action is one right-click away rather than needing the popup or a shortcut.
- `host_permissions`: Talk to the local Nimbus gateway on http://127.0.0.1 and http://localhost only — the extension never contacts any other origin.
- `optional_host_permissions`: **Nothing is granted at install.** These are optional, per-site permissions the user grants one origin at a time from the Options page, and can revoke there. They let the extension recognise which page you are on (for example, "this is a pull request in repo X") without you having to open the panel first. The pattern is broad because self-hosted Bitbucket, Jenkins and Jira instances live on company hostnames that cannot be known in advance — there is no fixed list to declare. Chrome displays this as "Read your data on all websites"; it is listed as optional, and until a user explicitly grants a specific site the extension has access to none of them. Granting a site never changes where data can be sent: the only network destination remains the local gateway on 127.0.0.1 / localhost.
