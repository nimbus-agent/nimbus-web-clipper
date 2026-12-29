# Contributing

Thanks for helping improve the Nimbus Companion!

## Where to start

The [roadmap](./ROADMAP.md) maps what the Nimbus gateway can do against what the
browser reaches today, and turns each gap into a self-contained brief — what it
is, the files it touches, and how you know it's done. New contributors: start with
[**Good first contributions**](#good-first-contributions) (small, needs nothing
from another repo), and read the non-negotiable
[**guardrails**](#contributor-guardrails) before you open a PR. For how the code
fits together, see [`docs/architecture.md`](./docs/architecture.md).

## Good first contributions

Small, self-contained, and needing nothing from another repo:

- **Add a surface recogniser** — a new product module under
  `src/shared/recognise/`, its entry in `RULE_BY_PRODUCT` in `registry.ts`, its
  id in `PRODUCT_IDS` in `src/shared/types/recognition.ts`, and fixtures. The module's own
  `ProductRule` carries its display name, its dashboard-scope noun (`corpus`) and
  its self-hosted-picker eligibility (`selfHostable`). For an `origin`-kind host
  (a SaaS product recognised on a fixed hostname — every shipped product except
  Jira, Confluence, PagerDuty and Sentry, which are `suffix`-kind, and Jenkins, which has
  no built-in host at all), that is not the whole cost: it also forces a conscious
  edit to **seven literal test lists**, pinned on purpose so a product cannot land
  silently under-tested: `BUILT_IN_ORIGINS`, `BUILT_IN_SURFACES`, its
  built-in-row count, and `PRODUCT_SERVICE_ID` (all in
  `recognise-registry.test.ts`); the per-product `pages` fixture in
  `recognise/identity-and-files.test.ts`'s "every surface pattern matches a real page URL" case;
  and, for a self-hostable product, `SELF_HOSTABLE_PRODUCTS`
  (`recognise-registry.test.ts`) and the rendered `<option>` list in
  `options/surfaces.test.ts`.
- **A roadmap item tagged `client only` or `reachable`** — each brief's
  **Touches** line says where to start.

Read [`docs/architecture.md`](./docs/architecture.md) and
[`docs/development.md`](./docs/development.md) first, then pick one.

## Contributor guardrails

These boundaries are not negotiable. A change that breaks one will not be
accepted, however good the feature.

- **Loopback only.** The one network destination is the gateway on `127.0.0.1` /
  `localhost`. Never add `<all_urls>` or a remote origin. Origin validation lives
  in `src/shared/gateway.ts` (**I6**).
- **Page access is a separate axis from network access, and it is opt-in.**
  Recognition needs to see the URL of pages that aren't the gateway; that is
  granted per origin at runtime, never as a static broad host permission, and it
  never changes where the client can *send* anything.
- **The browser shows, asks and saves; it does not act.** No approve, remediate
  or connector-write control. The gateway refuses those over HTTP anyway.
- **The token is the only secret, and it stays invisible.** Never in a page DOM,
  never logged, never displayed. The pairing code is treated the same. `noConsole`
  in `src/` is enforced by Biome.
- **Don't redesign the wire contract here.** It's owned and versioned by the
  gateway repo. A feature needing a new route is proposed there (below).
- **Bundled, no runtime deps.** The shipped extension has no `node_modules`. New
  capability = bundle it or inject it; heavy deps are a smell.
- **Keep pure logic out of the `chrome.*` seam** so it stays unit-testable. New
  decision logic goes in a pure module with injected deps + a Vitest test.
- **Strict TypeScript, no `any`.** Cross-boundary data is `unknown`, narrowed by a
  guard.

Every PR runs `typecheck`, `lint`, `test`, `build`, `check-build` and
`web-ext lint` on the Firefox build, and the
Playwright suite (`test:e2e`) in a second job (see
[`CLAUDE.md`](./CLAUDE.md#commands)). Green is the bar.

## Proposing a gateway-dependent feature

A roadmap item tagged `needs a route` or `needs a scope` waits on the Nimbus
gateway. The client work can be *designed* and even *stubbed* here, but the
contract is decided upstream:

1. Write the client-side brief (in the roadmap, or a `docs/superpowers/specs/`
   design — a workspace for work in flight whose contents are pruned once the
   feature ships, so anything still true afterwards belongs in
   `docs/architecture.md`), including the **shape** of the route you'd need
   (request/response), marked *proposed, not yet contracted*.
2. Open the contract proposal in the
   [Nimbus gateway repo](https://github.com/nimbus-agent/Nimbus). The gateway is
   the authority; it decides the versioned shape.
3. Once the route ships, the item's tag flips to `reachable` and the client
   consumes it. Never fork or fake the contract client-side.

## Questions

Wondering how something works, or whether a change would be welcome before you build
it? Ask in [Nimbus Discussions](https://github.com/nimbus-agent/Nimbus/discussions) —
one board for Nimbus and all its clients, this extension included. A bug in the
extension, or a concrete change to the code here, is still an
[issue in this repo](https://github.com/nimbus-agent/nimbus-web-clipper/issues).
Anything that looks like a security problem goes to [SECURITY.md](./SECURITY.md)
instead — please don't post it publicly.

## Prerequisites

- [Bun](https://bun.sh) 1.4 (CI pins 1.4.5)
- Chrome 110+ and/or Firefox 128+ (for loading the extension)
- A running [Nimbus gateway](https://nimbus-agent.dev/user-guide/install/) with the
  web-clipper surface, for manual testing

## Setup

```bash
bun install
```

## Develop

```bash
bun run typecheck   # tsc --noEmit (strict)
bun run lint        # biome check . (src + test + scripts)
bun run test        # vitest run
bun run build       # esbuild → dist/chrome + dist/firefox
bun run watch       # rebuild on save
bun run test:e2e    # playwright test — run `bun run build` and
                    # `bunx playwright install chromium` first
```

### Loading the built extension

- **Chrome:** `chrome://extensions` → Developer mode → **Load unpacked** →
  `dist/chrome`.
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary
  Add-on** → `dist/firefox/manifest.json`.

After `bun run watch`, reload the extension from the browser's extensions page to
pick up a rebuild.

## Architecture notes

- **Loopback only.** The extension talks only to the Nimbus gateway on
  `127.0.0.1` / `localhost`. Do not add network calls or `host_permissions` for
  any other origin. Page access is a separate axis: `optional_host_permissions`
  carries broad patterns so recognition can read the URL of a self-hosted
  Jira/Jenkins/Bitbucket tab, but it is inert at install, granted per host from
  Options, and never a place the extension sends anything.
- **The bearer token is the only secret.** It lives in extension storage and is
  held by the background service worker. Never log the token or the pairing code,
  and never write either into the page DOM.
- **No `any`; TypeScript strict.** Use `unknown` for data crossing a boundary
  (messages, gateway responses) and narrow with a type guard. Biome enforces the
  rules in `biome.json`, including `noConsole` in `src/` — the extension ships to
  users, so there are no stray `console.*` calls in `src/`.
- The HTTP wire contract is owned by the Nimbus gateway repo — treat it as fixed
  here. Every route this client calls is listed once, in `GATEWAY_PATHS`
  (`src/shared/gateway.ts`): the three clip routes plus the `/v1/items/*` reads
  and targeted fetch, `/v1/agents/*`, `/v1/briefs*`, `/v1/egress*`,
  `/v1/services/resolve`, `/v1/preflight/deploy`, `/v1/connectors` and
  `/v1/health`, `/v1/metrics/dora` and `/v1/metrics/stats` (the DORA page),
  `/v1/prereview`, `/v1/incidents` and `/v1/clips/pdf`. Most sit behind their own gateway token
  scope; `/v1/health`, `/v1/connectors`, `/v1/preflight/deploy` and the two
  metrics routes are on the gateway's public read-only table and carry no token.

## Pull requests

- Keep PRs focused; include tests for behavior changes.
- `bun run typecheck && bun run lint && bun run test && bun run build && bun run check-build && bunx web-ext lint --source-dir dist/firefox`
  must pass (CI's `build-test` job runs exactly that on Ubuntu). CI also runs a
  second `e2e` job — `bun run test:e2e` — which those do not cover.

## Updating dependencies

No bot updates dependencies here. A maintainer does it in periodic bulk PRs:
`bun outdated`, edit the ranges in `package.json`, `bun install`, then run the full
checks — the commands under [Pull requests](#pull-requests) plus
`bun run test:e2e`.

- **Commit `bun.lock` with `package.json`.** CI installs with
  `bun install --frozen-lockfile`, so a range changed without regenerating the
  lockfile fails with `error: lockfile had changes, but lockfile is frozen`.
- **`bun audit` is the vulnerability check — run it on every bulk update.**
  Nothing opens a fix PR for a vulnerable package, and the Security tab is no
  substitute: Dependabot alerts are still enabled, but when Dependabot was retired
  this repo's dependency graph resolved no manifests, and not one alert had ever
  been raised while `bun audit` reported dozens of advisories against the same
  lockfile. That every package here is a devDependency does not make an advisory
  moot — `publish.yml` runs `web-ext` with the AMO credentials in its environment.
- **A transitive fix does not arrive on its own.** `bun install` with `bun.lock`
  present keeps each transitive version the lockfile pins for as long as it
  satisfies its range, even after a newer release inside that range fixes an
  advisory. So when `bun audit` still names a transitive package and
  `bun why <package>` shows a range that already admits the patched release:
  - **On Bun 1.4 or later**, run
    `bun audit fix --dry-run` to see the change, then `bun audit fix`. It moves
    each vulnerable package to the lowest safe version every dependent's range
    still allows, in `bun.lock` and `node_modules`, and leaves everything else
    alone. Then run `bun audit` and the full checks.
  - **On Bun 1.3, which has no `bun audit fix`,** or if it leaves an admissible
    fix unapplied, delete `bun.lock`, run `bun install` to resolve the whole tree
    afresh, and run `bun audit` again. On 1.3 the `bun update` that `bun audit`
    suggests does not move a transitive version either. This moves every
    transitive package to the newest release its range admits, not only the
    flagged one, so expect a large `bun.lock` diff and run the full checks on it.
- **Held advisories** — ones `bun audit` still reports after a bulk update, each
  with the date it was last checked. Delete an entry once `bun audit` drops it.
  Held on 2026-12-29, all in packages of `web-ext`, whose own ranges do not admit
  the repaired version yet: `css-what` 6.2.2, `domutils` 3.2.2 and `parse5` 7.3.0
  (`addons-linter` > `cheerio`), and `minimatch` 10.2.6 (`multimatch`). They can be
  slowed down or crashed by hostile HTML, selectors or patterns; `web-ext` reads
  only our own built extension here.
  - **Biome 2.6 formats Markdown and YAML.** `biome.json` excludes `**/*.md`, `**/*.yml` and `**/*.yaml` to keep the lint scope it had; do not reformat the docs to satisfy it.
- **Read `bun outdated`'s Latest column, not just Update.** Update stays inside
  your range, and a caret range on a `0.x` package stops at the next minor
  (`^0.3.4` never reaches `0.4.0`). For those packages the minor *is* the breaking
  change: move the range by hand and expect type fixes. `@types/chrome` is one.
- **These move together:**
  - The Bun version — `bun-version` in every workflow, the image in
    `.gitlab-ci.yml` and `store/amo-reviewer-notes.md` name one exact version.
  - `vitest` and `@vitest/coverage-v8` — the coverage provider peer-depends on
    exactly its own version of `vitest`.
  - `playwright` and `@playwright/test` — the latter depends on exactly its own
    version of the former; keep both ranges equal so one copy is installed.
  - `@biomejs/biome` and the `$schema` URL in `biome.json`, which names the Biome
    version. `bunx biome migrate --write` updates it; a stale one only adds an
    info diagnostic to `bun run lint`, which still passes.
  - `github/codeql-action/init` and `github/codeql-action/analyze` in
    `codeql.yml` — one commit for both: `init` writes a config file that `analyze`
    reads back, and `analyze` refuses one written by a different release.
- **Update the pinned GitHub Actions in the same pass.**
  `gh api repos/<owner>/<repo>/releases/latest --jq .tag_name` names an action's
  newest release — except for `github/codeql-action`, whose latest release is a
  CodeQL bundle; take its newest `vN.x.y` tag instead. Each action is pinned to a
  full commit SHA (`workflow-hygiene.test.ts` fails a floating tag) with its
  version in a trailing comment; change both together. Resolve a tag with
  `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`, which returns the commit
  even for an annotated tag — whose own object SHA, the one
  `git ls-remote --tags <url> <tag>` prints, is not a commit.
- **The store uploads first run on a release.** `web-ext sign` and
  `chrome-webstore-upload` run only in `publish.yml`, on a `v*` tag, so a changed
  flag passes PR CI unnoticed. Read their changelogs against what `publish.yml`
  passes. CI runs only `web-ext lint`.
- **Turning Dependabot back on takes more than a `dependabot.yml`.** Its runs get
  no Actions secrets, even under `pull_request_target`, so `cla.yml`'s token mint
  fails and the required `cla` check blocks every Dependabot PR — the guard that
  skipped those steps was removed with the config. The config must also declare
  the `bun` ecosystem: `npm` does not understand `bun.lock`, so its PRs fail
  `--frozen-lockfile`. Both files' git history holds the previous versions.

## Releases

Releases are tag-driven: pushing a `vX.Y.Z` tag runs `.github/workflows/publish.yml`,
which builds, zips each browser target, and attaches them to a GitHub Release. The
tag version is stamped into the manifest at build time.
