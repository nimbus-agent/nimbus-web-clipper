# Development

## How to read the checklists

Every step in the [manual-verification checklists](#the-checklists) carries one of three
labels:

- A step marked `<!-- e2e:<id> -->` is covered by an automated suite in
  `test/e2e/` and runs in CI on every pull request (the `e2e` job in
  `.github/workflows/ci.yml`). Run the suite locally with `bun run test:e2e`.
- A step marked **(human — reason)** can never be automated; the reason says
  why (it asserts against real browser eviction, a real gateway index, a
  gesture the harness cannot drive, and so on).
- A step marked **(not yet automated — reason)** is automatable in principle
  but has no suite covering it yet; the reason names what would close the gap.
- An unmarked step has not been triaged into one of the labels above yet.

`test/unit/e2e-coverage.test.ts` keeps the markers and the suites honest: it
fails if a checklist step claims `e2e:` coverage no suite declares, or if a
suite declares coverage no checklist step names.

A `e2e:` marker means a test asserts *something* about that step — not
necessarily the step's whole claim. When the e2e narrows what it actually
proves (only part of the step, a substituted mechanism, a different page than
the step describes), that narrowing is stated as a bracketed note right after
the step's own marker; a marker with no bracket covers the step's full claim.
`test/unit/e2e-coverage.test.ts` only compares marker **ids** against
declared `COVERS` ids — it has no way to check that a step's prose matches
what its test actually asserts, so this convention is not machine-enforced.
Read the bracket, not just the marker.

## Build & load

```bash
bun install
bun run build          # → dist/chrome and dist/firefox
```

- **Chrome:** chrome://extensions → Developer mode → Load unpacked → `dist/chrome`.
- **Firefox:** about:debugging#/runtime/this-firefox → Load Temporary Add-on → `dist/firefox/manifest.json`.

Reload the extension from the browser's extensions page after each `bun run build`.

**Shortcuts.** The checklists name the manifest's *suggested* keys: `Alt+Shift+O`
(panel), `Alt+Shift+D` (clip page), `Alt+Shift+S` (clip selection) and
`Alt+Shift+K` (palette). A browser keeps whatever a profile already bound, so a
profile that loaded a build from before 0.13.0 may still hold the old
`Alt+Shift+R` / `Alt+Shift+C`, or nothing. Before a pass, open Options →
Shortcuts: it lists what the browser actually bound. Bind the suggested keys
there (or at the browser's shortcuts page it names), or press what it shows.

## The checklists

| Page | What it checks |
| --- | --- |
| [Clipping a page](./manual-verification/clipping.md) | Pair and clip, never-clip-twice, the offline queue, quick clip, rate limiting, the preview, tag memory |
| [Videos, hard pages and PDFs](./manual-verification/clip-content.md) | What a clip of each saves |
| [Options and pairing](./manual-verification/options.md) | Connection management, and "Setup that works" |
| [The panel](./manual-verification/panel.md) | The related panel, page recognition, targeted fetch, ambient surfacing, the entry points, capture as the last resort |
| [The agent lanes](./manual-verification/agent-lanes.md) | Every lane, the version floor, the eviction check |
| [Deploys, pull requests and incidents](./manual-verification/delivery.md) | Deploy readiness, pre-review, incident records, delivery metrics |
| [Research briefs, questions and the activity page](./manual-verification/briefs.md) | Briefs, searching the index too, passages, asking about one page, the activity page |
| [The command palette](./manual-verification/command-palette.md) | The overlay and what each row does |

## Security check

- The bearer token never appears in the page DOM, the popup/options DOM, or any
  log. Confirm via DevTools that no `console` output or DOM node contains it.
- A brief's citation links point only at `http(s)` addresses. A citation whose
  url is `javascript:` or `data:` must render as plain text, never as a link
  (`safeHttpUrl`, `src/shared/safe-url.ts`).
