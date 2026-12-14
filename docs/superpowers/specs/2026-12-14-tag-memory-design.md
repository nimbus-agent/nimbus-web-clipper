# Tag memory — suggest the tags you have used

Status: design, 2026-12-14. Roadmap: § Not tied to a gateway phase → Capture →
"Tag memory — suggest recently used tags and tags from related items as you clip.
Upgrades to the gateway's suggestions when the ingest ask above lands." Client
only; no gateway change.

## Intent

The popup's Tags field is a blank comma-separated text box. People who tag at all
reuse a small vocabulary ("runbook", "oncall", "q3-planning"), and retyping it —
and misspelling it, so the index ends up with "runbook" and "runbooks" — is the
friction. Remember the tags the user actually sends and offer them back as
one-click suggestions.

## Goals

- Under the Tags field, up to **8** suggestion chips: the user's own tags, most
  recently used first. Clicking one appends it to the field (comma-joined), and
  it stops being offered while it is in the field.
- While the user types, the chips narrow to tags that start with the fragment
  after the last comma (case-insensitive), so the field doubles as completion.
- The history lives only in `chrome.storage.local`, and Options can clear it.

## Non-goals

- **Tags from related items.** The roadmap names them, but `POST /v1/clips/related`
  returns `{id, title, service, type, snippet, url, modified_at}` — no tags — and
  no other route the client may call exposes an item's tags. Deferred until the
  gateway carries them (the existing ingest-suggestions ask in ROADMAP's coverage
  map covers the gateway side); the ROADMAP bullet keeps that half.
- No tags on the quick-clip hotkey, context menu, palette or panel "Save a copy":
  they send `tags: []` today and have no field. Unchanged.
- No tag renaming, merging or per-site defaults.

## Anti-goals

- A tag the user never sent appearing as a suggestion (no inferred tags).
- History that grows without bound or keeps a page-controlled string.
- A suggestion click that silently changes a clip already shown in the preview.

## Design

### The store — `src/background/tag-history-store.ts`

Key `tag-history` in `chrome.storage.local`, value
`{ v: 1, tags: { tag: string, lastUsed: number }[] }`, most recent first.

- `recordTags(tags: readonly string[], nowMs: number): Promise<void>` — moves
  each sent tag to the front (dedupe **case-sensitively**, as the gateway stores
  tags verbatim; "Runbook" and "runbook" are two tags), caps the list at **50**,
  drops any tag over **64** characters or containing a comma or a control
  character (the popup's parser can never produce a comma; a longer tag is kept
  in the clip but not remembered). Writes go through a single write chain (the
  `keyed-store.ts` pattern), so two quick clips cannot lose an update.
- `readTagHistory(): Promise<string[]>` — the tags, most recent first. A missing,
  malformed or wrong-version value reads as `[]` and is not thrown; each entry is
  re-validated on read (type-narrow, runtime-wide: never trust the stored shape).
- `clearTagHistory(): Promise<void>`.

### When tags are recorded

In the worker's `handleClip`, after the payload is built, when the request
carried at least one tag and the outcome is `created`, `updated` or `queued`
(offline — the user did send them). Not on a validation error, 413 or other
failure. Recording never fails the clip: a storage error is swallowed.

The popup is the only sender of non-empty tags, so in practice this records the
popup's clips; recording in the worker keeps one write path.

### The popup

- Below `#tags`, a `<div id="tag-suggestions" role="group" aria-label="Recent
  tags">` of `<button type="button">` chips, rendered with `textContent` only.
- Pure view `src/popup/tag-suggestions.ts`:
  `suggestTags(history: readonly string[], input: string, max = 8): string[]` —
  drops tags already in `parseTags(input)` (case-sensitive, matching how the tag
  is sent), filters by the fragment after the last comma (trimmed,
  case-insensitive prefix; empty fragment → no filter), keeps history order,
  returns at most `max`; and `appendTag(input: string, tag: string): string` —
  replaces the trailing fragment with the tag when the fragment is a prefix of
  it, else appends; always ends `", "`-joined with a trailing `", "` so the next
  tag can be typed.
- History is read once on load; chips re-render on `input`. Clicking a chip
  updates the field, re-renders and returns focus to `#tags`.
- `setComposerEnabled(false)` (preview open) disables the chips with the field,
  so the preview and the pending clip cannot disagree.
- No history → no chips, no label, no empty box.

### Options

One button in the existing clip/privacy stage: **Forget tag history**, which
calls `clearTagHistory` and confirms with a one-line status ("Tag history
cleared."). Its copy says the history never leaves the browser.

## Testing

- Unit: the store — record order and dedupe, the 50 cap, 64-char/comma/control
  rejection, malformed/wrong-version reads as `[]`, entries re-validated,
  concurrent records both land, clear. `suggestTags` / `appendTag` tables
  (fragment filtering, case rules, already-present tags, max, trailing
  separator). `handleClip` records on created/updated/queued with tags, not on
  failure or empty tags, and a recording error does not fail the clip. Popup
  (jsdom): chips render from history, narrow on input, click appends and
  refocuses, disabled while preview open, absent with no history. Options: the
  button clears and confirms.
- E2E: `test/e2e/tag-memory.e2e.ts`, `COVERS` `tag-memory` — seed the history
  from the service worker, open the popup, see the chips, type a prefix and see
  them narrow, click one and see the field. (Sending from the popup is not
  automatable — the popup tab would be its own active tab — so recording is
  covered by the unit tests.) A matching `<!-- e2e:tag-memory -->` step in
  `development.md`.

## Docs

`architecture.md` (the store, when it records, why related-item tags wait),
`ROADMAP.md` (the bullet narrows to the related-items half), `CHANGELOG.md`,
`CLAUDE.md` Layout (new store and popup view), `store/listing.md` only if it
lists popup features.

## Left to the builder

Chip CSS (follow `popup.css`), the Options button's exact placement within the
stage, test fixtures.
