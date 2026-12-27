# Nimbus Companion

[![CI](https://github.com/nimbus-agent/nimbus-web-clipper/actions/workflows/ci.yml/badge.svg)](https://github.com/nimbus-agent/nimbus-web-clipper/actions/workflows/ci.yml)
[![CodeQL](https://github.com/nimbus-agent/nimbus-web-clipper/actions/workflows/codeql.yml/badge.svg)](https://github.com/nimbus-agent/nimbus-web-clipper/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/kkfdgphcalcdbnpgknplfbflffalbcnk?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/nimbus-web-clipper/kkfdgphcalcdbnpgknplfbflffalbcnk)
[![Firefox Add-on](https://img.shields.io/amo/v/nimbus-web-clipper?label=Firefox%20Add-on&logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/nimbus-web-clipper/)

Save what you read into your private, local-first [Nimbus](https://github.com/nimbus-agent/Nimbus)
index — straight from the browser. A Chrome + Firefox (MV3) extension that clips
the readable article or your current selection into Nimbus, where it becomes
searchable alongside your Drive files, email, and bookmarks.

- **Clip an article** — extract the readable content of the current page and send
  it to your local index. Switch to Full page when the readable view misses what
  you need; the choice is remembered. On a YouTube video the clip is the video's
  transcript. A readable clip of a page with no readable article but a captioned
  video saves the captions (a full-page clip does not). The page loads both
  itself. On a page with no article — an admin console, a dashboard, an app
  shell — the clip is the page's main section or its visible text, and says
  which.
- **Clip a selection** — highlight text and clip just that.
- **Related items** — an on-demand panel surfaces related things already in your
  index, without leaving the tab.
- **Know where you are** — the panel recognises a pull request, a build, an
  issue, an incident, a Confluence page, a product dashboard or a **source
  file** (GitHub / GitLab / Bitbucket / Jenkins / Jira / Linear / Confluence /
  PagerDuty / Sentry / Monte Carlo / CircleCI, self-hosted included) and names the indexed item behind
  the page you are on.
- **Run the agents from the page** — the gateway's own agents answer
  about that item as panel lanes (impact, expert, why, catchup, decisions,
  ownership, on-call), and glossary defines a selected term.
- **Ask about the file you are reading** — on a source file, *what breaks if this
  changes*, *who knows this file* and *who owns this*, answered against your own
  checkout. Needs a gateway that serves the file-resolve route.
- **Ask across your open tabs** — pick a set of tabs, ask one question, get a
  research brief with its sources named.
- **Is it safe to ship?** — on a pull request or a build, a deploy-readiness
  section shows the gateway's verdict over active P1 incidents, failing CI runs
  and merge conflicts, once you bind the repo to a Nimbus service.
- **Pre-review a pull request** — on a pull request, a pre-review section shows
  how its size compares with merged PRs, the files that usually change alongside
  the ones it touches but are missing from it, and your own past review notes on
  that code.
- **What changed before this alert?** — on a PagerDuty incident, a Sentry
  issue or a Monte Carlo alert, an incident record section shows the gateway's
  assembled record: the last deployment before it opened with its PR and CI
  run, incidents open at the same time and earlier ones on the same service.
  Needs a gateway that offers the narrow `incidents` scope (v12.8.0 or later;
  Monte Carlo alerts need v12.9.0, the first that stores their page).
- **See what was done for you** — an Activity page reads the gateway's
  append-only egress ledger back, so nothing happens on your behalf unseen.

Everything stays on your machine: the extension talks **only** to a Nimbus
gateway running on `127.0.0.1`. There are no remote servers, no telemetry, and
no cloud calls.

> **Status:** available on the
> [Chrome Web Store](https://chromewebstore.google.com/detail/nimbus-web-clipper/kkfdgphcalcdbnpgknplfbflffalbcnk)
> and [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/nimbus-web-clipper/),
> and dev-loadable from source. Pairing, article/selection capture and clip ingest
> (`POST /v1/clips`), the related-items panel (`POST /v1/clips/related`), the
> offline retry queue, connection management (pairing status + unpair), quick-clip
> entry points (right-click context menu + `Alt+Shift+D` / `Alt+Shift+S`, confirmed
> by an in-page toast), the `Alt+Shift+K` command palette, and terminal-413 / rate-limited-429 handling are all
> implemented — as are the later phases: page recognition and per-origin page
> access (C1), the agent lanes (C2), targeted fetch and capture-as-last-resort
> (C3), the Activity page over the gateway's egress ledger (C4.1), research
> briefs over your open tabs and your index (C5), item lanes on an issue or an
> incident (C6), the source-file lanes (C7 — these need a gateway carrying the
> file-resolve route; on an older one the page simply renders without them),
> structured lane answers (C8), evidence titles that link to the item they name
> (C9), the deploy-readiness section (C10.1 and C10.3), the DORA metrics page
> (C10.2), the pre-review section (N8.1), and the incident-record section (N8.2 —
> its `incidents` scope needs gateway v12.8.0 or later, and its Monte Carlo pages
> v12.9.0). Tagging `vX.Y.Z` builds, signs and submits to both stores
> ([store/publishing.md](./store/publishing.md)); each store's own review then
> gates the public rollout. See the
> [changelog](./CHANGELOG.md) for the per-slice breakdown.

## Vision

**The browser is a front door to your Nimbus gateway.** Nimbus is one local
gateway reached through several surfaces — the terminal, the editor, chat, and
this browser. The agents are the product; a surface is only how you reach them
without leaving where you already are. When you are in the browser and want
Nimbus to do something — ask about what you are looking at, save it, run an agent
on it, see what Nimbus suggests — you should not have to switch to a terminal.
This extension's job is to make the gateway easier, more comfortable and more
intuitive to use from inside the browser, so what it offers follows what the
gateway can do. The [roadmap](./ROADMAP.md) tracks that as a map of gateway
capabilities and whether the browser reaches each one yet.

**It shows, asks and saves — it does not act.** The extension shows what Nimbus
suggests doing; approving or carrying out an action stays at the terminal or the
desktop app. That is the gateway's own line too: an HTTP caller cannot approve,
and the HTTP write surface is a fixed allowlist.

**Local-first, provably.** Pocket sunset; Omnivore was acquired and shut down;
every library clipped into them went with them. Each was a cloud service that
owned your reading. Local-first is the durable answer, and the only one that can
make privacy something you can *see* rather than a promise: the extension talks
to one origin on `127.0.0.1`, keeps its one secret out of every page, previews
what a toolbar clip (unless you turn
that off) or a targeted fetch will send before it sends it (automatic page
recognition, on the hosts you opt into, sends its lookup without one), and
reads back the gateway's own ledger
of what it went and fetched on your behalf — the fetch-and-index route is
deliberately an audited **write** upstream (invariant I13), not a read.

### The name

The extension publishes as **Nimbus Companion** (decided 2026-09-21); until then
it was "Nimbus Web Clipper". "Web Clipper (Nimbus)", by Nimbus Web Inc, holds
that name in the store category, and the clash was *Nimbus* next to *Clipper*, so
the new name keeps the tie to the gateway and leaves the clipper category.
(Considered and not taken: "Nimbus — Change Impact Agent", "PR & Build Context
Agent", "Merge Readiness Agent", "Blast Radius".)

The rename covers the `name`, UI headings and store copy — nothing deeper:

- **"Clip" survives as a verb** ("Clip to Nimbus", `nimbus clip pair`,
  `/v1/clips`): it names an action, not the product.
- **`FIREFOX_ADDON_ID` must never change.** `src/manifest/manifest.ts` pins it to
  `web-clipper@nimbus-agent.dev`, and Firefox keys every install to that gecko id;
  changing it orphans existing installs. The Chrome item id derives from the
  publisher key, not the name.
- **The repo slug, package name, Sonar key and zip names stay
  `nimbus-web-clipper`.** They are identifiers, not branding, and none is visible
  on a store page.

## How it works

```text
┌──────────────────────────┐        HTTP (bearer)        ┌────────────────────────────┐
│  Browser extension (MV3)  │  ───────────────────────►  │  Nimbus gateway (127.0.0.1) │
│  popup · options · SW     │                            │  POST /v1/clips             │
│                           │  ◄───────────────────────  │  POST /v1/clips/pair/confirm│
│                           │            JSON            │  POST /v1/clips/related     │
└──────────────────────────┘                            └────────────────────────────┘
```

Those three are the clip path. The later phases added more loopback routes —
item resolve and targeted fetch, the agent runs, briefs, the egress-ledger
reads and the deploy-readiness reads. Most sit behind their own gateway token
scope; liveness, connector health, the deploy verdict and the DORA metrics are on
the gateway's public read-only table and carry no token. `GATEWAY_PATHS` in
[`src/shared/gateway.ts`](./src/shared/gateway.ts) is the complete list.

Pairing is owner-consented: you run `nimbus clip pair` on the machine running the
gateway, it prints a one-time 6-digit code, and you enter that code in the
extension's options page to mint a long-lived bearer token. The token is the only
secret the extension holds; it lives in the browser's extension storage and is
revocable from the gateway with `nimbus clip revoke`.

## Requires

A running Nimbus gateway with the web-clipper surface (shipped in the Nimbus
monorepo). See <https://nimbus-agent.dev/user-guide/install/>.

## Install

**From the stores** (recommended):

- **Chrome / Edge / Brave** — [Chrome Web Store](https://chromewebstore.google.com/detail/nimbus-web-clipper/kkfdgphcalcdbnpgknplfbflffalbcnk)
- **Firefox** — [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/nimbus-web-clipper/)

The extension is a thin client — you also need a running
[Nimbus gateway](https://nimbus-agent.dev/user-guide/install/) with the web-clipper
surface. After installing, open the extension's **Options** page and pair it with your
local gateway (run `nimbus clip pair`, enter the 6-digit code). See the
[web clipper guide](https://nimbus-agent.dev/user-guide/web-clipper/) for the full flow.

### From source (developer / sideload)

```bash
bun install
bun run build      # → dist/chrome and dist/firefox
```

- **Chrome:** `chrome://extensions` → enable Developer mode → **Load unpacked** →
  pick `dist/chrome`.
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary
  Add-on** → pick `dist/firefox/manifest.json`.

## Releasing

Releases are tag-driven. Push a semver tag and CI does the rest:

```bash
# replace X.Y.Z with the next version (the latest release is on the Releases page)
git tag vX.Y.Z
git push origin vX.Y.Z
```

`publish.yml` stamps the tag version into the manifest, builds and packages a zip
per browser target, and attaches them to a GitHub Release. Once store credentials
are configured it also uploads to the Chrome Web Store and Firefox AMO and submits
each for review. See [store/publishing.md](./store/publishing.md) for the one-time
store bootstrap (accounts, first manual submission, and the `release` environment
secrets the automated upload needs).

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). The HTTP wire contract is owned by the
Nimbus gateway repository; this repo builds against that stable surface.

## See also

- [Roadmap](./ROADMAP.md) — which gateway capabilities the browser does not reach
  yet, and in what order it will
- [Architecture](./docs/architecture.md) — how it's built today
- [Documentation](./docs/) — the architecture reference and the manual-verification checklist
- [Store assets](./store/) — listing copy, privacy policy, screenshots, and the
  [publishing guide](./store/publishing.md)
- [Changelog](./CHANGELOG.md) — notable changes per release
- [Nimbus](https://github.com/nimbus-agent/Nimbus) — the gateway this extension talks to
- [nimbus-vscode](https://github.com/nimbus-agent/nimbus-vscode) — the sibling editor client
- [Discussions](https://github.com/nimbus-agent/Nimbus/discussions) — ask a question
  about the clipper or Nimbus; bugs in the extension belong in this repo's issues

## License

[MIT](./LICENSE)
