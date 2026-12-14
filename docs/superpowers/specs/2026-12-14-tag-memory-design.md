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
  recently used first. Clicking one adds it to the field, and it stops being
  offered while it is in the field.
- While the user types, the chips narrow to tags that start with the fragment
  after the last comma, so the field doubles as completion.
- The history lives only in `chrome.storage.local`, and Options can clear it.

## Non-goals

- **Tags from related items.** The roadmap names them, but `POST /v1/clips/related`
  returns `{id, title, service, type, snippet, url, modified_at}` — no tags — and
  no other route the client may call exposes an item's tags. Deferred until the
  gateway carries them; the ROADMAP bullet keeps that half.
- No tags on the quick-clip hotkey, context menu, palette or panel "Save a copy":
  they send `tags: []` today and have no field. Unchanged.
- No tag renaming, merging or per-site defaults.

## Anti-goals

- A tag the user never sent appearing as a suggestion (no inferred tags, and no
  tag a content script supplied).
- History that grows without bound or holds a string the popup could not have
  produced.
- A suggestion click that changes a clip already shown in the preview.

## Design

### One tag predicate — `isRememberableTag(v: unknown): v is string`

In `src/shared/tag-history.ts` (pure, shared by the store and its tests):
`typeof v === "string"`, `1 ≤ length ≤ 64`, `v === v.trim()`, no `,`, and no
character in `[\p{Cc}\p{Cf}  ]` (control, format/bidi and line/paragraph
separators). Used on write AND on read. A longer or odd tag is still sent with
its clip — it just is not remembered.

### The store — `src/background/tag-history-store.ts` (the worker is the only writer)

Key `tag-history`, value `{ v: 1, tags: string[] }`, most recent first. Array
order is the recency; no timestamps.

- `recordTags(tags: readonly string[]): Promise<void>` — trims each, keeps those
  passing `isRememberableTag`, dedupes them case-sensitively (the gateway stores
  tags verbatim; "Runbook" and "runbook" are two tags), and puts them at the
  front **in the order sent** (`["a","b","c"]` → `a, b, c, …older`), removing
  their older copies; caps at **50**. No valid tag → no write. Writes go through
  one `createWriteChain()` (`keyed-store.ts`) so two quick clips cannot lose an
  update.
- `readTagHistory(): Promise<string[]>` — a missing, malformed or wrong-version
  value reads `[]` and never throws. Every entry is re-checked with
  `isRememberableTag`, deduped and cut to 50 (type narrow, runtime wide).
- `clearTagHistory(): Promise<void>` — `storageRemove("tag-history")` on the same
  chain (remove, not set, so it works even when storage is full).
- Unpair keeps the history (as `brief-log-store` keeps its log): it is the
  user's vocabulary, not the gateway's data. Only *Forget tag history* clears it.

Because the write chain is in-memory and per-context, **only the worker writes**.
Options clears via a message (below); the popup only reads (`chrome.storage.local`
directly, like `getCaptureShape`, never `sendMessage`).

### When tags are recorded

In `handleClip`, only after the clip has truly been accepted or queued:
after `postClip` returns `created`/`updated`, or after `await deps.updateQueue(…)`
resolves for a queued clip (any queued reason). Not on validation errors, 413,
other failures, or a queue write that throws. The record is **awaited** (so the
MV3 worker cannot suspend before it lands) inside `.catch(() => undefined)`, so
it never fails the clip.

Only extension pages may add to the history. `sender.tabId` cannot tell them
apart — Options opens in a tab (`open_in_tab: true`), so its messages carry a tab
id — so the message seam gains `isExtensionPage`: the sender's `url` starts with
`chrome.runtime.getURL("")` (Chrome `chrome-extension://…`, Firefox
`moz-extension://…`). The `clip` route passes `rememberTags =
sender.isExtensionPage`; a content-script `clip` (the panel, which sends
`tags: []` today) never records, whatever tags it sends. The quick-clip path
passes `false` (it sends no tags).

### Clearing from Options

A new message `{ kind: "tag-history-clear" }` (guarded in `messages.ts`),
handled by the worker, which refuses it unless `sender.isExtensionPage` and replies `{ ok: true }` / `{ ok: false }`.
Options' **Forget tag history** button sends it inside `try/catch` and shows
"Tag history cleared." only on `ok: true`, else "Couldn't clear the tag
history." The button lives in **Stage 4 (`#stage-trust`, "Where your data
goes")**, which is active even when unpaired; its copy says the history never
leaves the browser.

### The popup

- Below `#tags`, `<fieldset id="tag-suggestions" aria-label="Recent tags">` of
  `<button type="button">` chips, rendered with `textContent` only. It is
  `hidden` whenever there is nothing to suggest (empty history or no match).
  Chips wrap and each truncates with an ellipsis, so a 64-character tag cannot
  widen the popup.
- Pure view `src/popup/tag-suggestions.ts`, both functions sharing one matcher
  (`fragment.trim().toLowerCase()` is empty or a prefix of `tag.toLowerCase()`;
  `toLowerCase`, never the locale variant):
  - `suggestTags(history, input, max = 8)` — drops tags already in
    `parseTags(input)` (case-sensitive, as sent), keeps those the trailing
    fragment matches, in history order, at most `max`.
  - `appendTag(input, tag)` — the segments before the last comma are re-parsed
    (`parseTags`: trimmed, empties dropped, deduped); the trailing fragment is
    replaced by `tag` when it matches it, else kept as a tag before `tag`; the
    result is the segments joined `", "` with a trailing `", "`.
- `fieldset.disabled` follows `setComposerEnabled`, so a chip rendered late (the
  history read resolving after a preview opened) is still disabled.
- Rendering always uses the live `#tags` value. History is read once per
  `DOMContentLoaded`: module state is reset synchronously there, a load
  generation counter discards a stale read, and a failed read is `[]`.
- Clicking a chip updates the field, re-renders, and returns focus to `#tags`.

## Testing

- Unit:
  - `isRememberableTag` table (lengths, trim, comma, `\u0000`, `‎`,
    ` `, non-strings).
  - Store: batch order, dedupe and move-to-front, the 50 cap, invalid tags
    skipped, no write for none, malformed/wrong-version/oversized/hand-edited
    reads, concurrent records both land, clear removes the key.
  - `suggestTags` / `appendTag` tables: case and whitespace of the fragment,
    empty segments, tags already present, max, trailing separator.
  - `handleClip`: records after created/updated and after a successful queue
    write; not on failure, on a throwing queue write, on empty tags, or when
    `rememberTags` is false; a recording error does not fail the clip. Existing
    `handleClip` fixtures gain the new deps.
  - Worker: a content-script `clip` with tags does not record; the clear message
    clears and is refused from a content script.
  - Popup (jsdom): chips from history, narrowing on input, click appends and
    refocuses, hidden with nothing to show, disabled while a preview is open
    including a history read that resolves after the preview opened, typing
    before the read resolves filters by the live value, a rejected read shows no
    chips, state reset across reboots.
  - Options: clears and confirms; failure shows the error line; the partial-DOM
    test tolerates the missing button.
- E2E: `test/e2e/tag-memory.e2e.ts`, `COVERS` `tag-memory` — seed the history
  from the service worker, open the popup: chips shown, a typed prefix narrows
  them, a click fills the field; then *Forget tag history* in Options, reopen
  the popup: no chips. The `<!-- e2e:tag-memory -->` step in `development.md`
  carries the bracketed narrowing note (the history is seeded — sending from the
  popup is not automatable, since its own tab would be the active one), and the
  recording half is a separate "not yet automated" step.

## Docs

`architecture.md` (the store, the worker-only writer, when it records, why
related-item tags wait), `ROADMAP.md` (the bullet narrows to the related-items
half), `CHANGELOG.md`, `CLAUDE.md` Layout (new store, shared predicate, popup
view; the store count), `store/listing.md` (the `storage` permission
justification names recently used tags; a Features clause).

## Left to the builder

Chip CSS (follow `popup.css`), the button's exact placement within Stage 4, test
fixtures.

## Review dispositions

Antigravity, round 1 (2026-12-14) — 7 findings, all accepted: the worker is the
only writer (Options clears by message); popup load races and a disable-able
fieldset; one shared matcher for `suggestTags`/`appendTag`; one tag predicate on
write and read, batch order defined; recording only after the queue write lands,
awaited, and never from a content script; e2e narrowing note and the Options →
popup clear check; Stage 4 named, unpair keeps the history, `lastUsed` dropped,
chip overflow, the storage justification.

Antigravity, plan round (2026-12-14) — `sender.tabId` cannot identify an
extension page (Options opens in a tab): the seam gains `isExtensionPage` from
the sender URL.
