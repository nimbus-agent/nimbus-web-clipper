# AMO Reviewer Notes — Building from Source

The Firefox add-on is bundled with esbuild (each entry point is compiled to a
single IIFE) and `@mozilla/readability` is inlined at build time. Per AMO policy,
here is how to reproduce the exact submitted build from the accompanying source.

## Toolchain

- Bun 1.4.5 (https://bun.sh) — the version CI uses to build the submitted add-on.
- No global tools required; all build dependencies are dev dependencies in
  `package.json` and are installed by `bun install`.

## Build steps

```bash
bun install --frozen-lockfile
bun run build        # esbuild → dist/chrome and dist/firefox
```

The Firefox artifact is the contents of `dist/firefox/` (this is what is packaged
into the submitted zip).

## What each output bundle is

- `background.js` — the MV3 background event page (`src/background/service-worker.ts`).
- `popup.js` — the toolbar popup (`src/popup/popup.ts`).
- `options.js` — the options / pairing page (`src/options/options.ts`).
- `capture.js` — the page-capture script injected on a Clip action, and into
  the tabs the user picks as sources for a research brief
  (`src/capture/capture-in-page.ts`); `@mozilla/readability` is inlined here.
  On a video page clipped by the user it may switch a caption `<track>` the
  page declares to `hidden`, or press YouTube's own "Show transcript" button,
  so the page loads its own captions; it fetches nothing itself and restores
  the track and the panel afterwards. For the owner's Transcript language
  setting it may also try a second caption track, or open the YouTube
  transcript panel's language menu and choose an entry; it then restores the
  tracks, the menu and the selected language as found.
- `panel.js` — the related-items and agent-lane panel injected on demand
  (`src/panel/panel-in-page.ts`).
- `toast.js` — the in-page confirmation toast shown after a context-menu /
  keyboard-shortcut clip (`src/capture/toast-in-page.ts`).
- `cue.js` — a small in-page cue naming the indexed item behind the page,
  injected only on sites the user has switched it on for
  (`src/panel/cue-in-page.ts`).
- `brief.js` — the research-briefs page (`src/brief/brief.ts`).
- `ledger.js` — the Activity page, which reads the local gateway's record of
  what it did (`src/ledger/ledger.ts`).
- `dora.js` — the delivery-metrics page, which reads a bound service's DORA
  metrics and trends from the local gateway (`src/dora/dora.ts`).
- `palette.js` — the command palette overlay, injected into the current tab
  when the user presses its keyboard shortcut (`src/palette/palette-in-page.ts`).

`manifest.json` is generated from `src/manifest/manifest.ts` at build time. The
`popup`, `options`, `brief`, `ledger` and `dora` pages' HTML and CSS, and the icons
under `src/icons/`, are copied verbatim. The build also writes esbuild's
metafile to `dist/meta/<target>.json`, read only by the repository's build
check (`scripts/check-build.mjs`); it is outside the add-on folder and is not
in the package.

## Network behaviour

The extension contacts `http://127.0.0.1` / `http://localhost` only (declared in
`host_permissions`). There are no remote hosts, analytics, or telemetry.
