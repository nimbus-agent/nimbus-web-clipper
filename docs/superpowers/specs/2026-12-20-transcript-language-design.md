# Transcript language — design

Date: 2026-12-20. Status: approved by the owner 2026-12-20; revised after the
builder check and Antigravity's review (dispositions at the end). Client only: no
new gateway route, no new permission, no new network destination.

## Intent

A video clip's transcript comes out in the video's original language when the
owner wanted it in their own. The owner wants the transcript in their language
automatically, with no extra step at clip time, whenever the video offers it.

Chosen approach (owner, 2026-12-20): **a "Transcript language" setting in
Options**, starting at "Same as my browser".

## Goals

- A page clip of a YouTube watch page, or of a page whose main `<video>` has
  caption tracks, saves the transcript in the preferred language when the video
  has a caption track in it.
- The preference is one Options control, defaulting to the browser's language
  list.
- When the video has no track in the preferred language, or anything about
  getting it fails, the clip falls back to what it is today. A preference never
  makes a clip worse than no preference.

## Non-goals

- **Translation.** Only tracks the video already offers (uploaded or YouTube's
  auto-generated ones) can be chosen. YouTube's auto-translate lives in the
  player's caption settings, not the transcript panel, and reaching a translation
  any other way means fetching caption files. Out of scope.
- A language picker at clip time.
- Embedded players and mobile YouTube.

## Anti-goals

- The extension fetches a caption file, or any URL. "The page loads its own
  captions" (architecture.md § Video transcripts) stands unchanged.
- The page is left in a different state than it was found: a transcript panel
  showing another language, a menu left open, a track left switched.
- A non-interactive capture (a research brief) touches anything it does not
  touch today.

## The setting

- Its key, its closed value set and its guard live in a new pure module,
  `src/shared/transcript-lang.ts`, so `src/browser/` can read it without
  importing from `src/background/`.
- Values: `"browser"` (default, and what any unrecognised stored value reads
  as), `"page"` (today's behaviour: no preference), or one primary language
  subtag from a fixed list (ar, bn, cs, da, de, el, en, es, fa, fi, fr, he, hi,
  hu, id, it, ja, ko, nl, no, pl, pt, ro, ru, sv, th, tr, uk, vi, zh). The guard
  accepts exactly that set, never any string.
- **Options placement: stage 4**, beside the preview toggle and the tag
  history, which are clipping settings already. That stage is never locked, so
  `setup-view.ts` and its stage tests do not change. A labelled `<select>`:
  "Same as my browser", "The video's own default", then each listed language
  as "English name — autonym" (`Intl.DisplayNames` pinned to `"en"` for the
  first, the code itself for the second; the code alone if either throws),
  so the labels are deterministic in tests and match the page's English prose.
  One visible hint line, never a tooltip: it applies only when the video offers
  captions in that language, and nothing is translated.
- Options reads it on load inside `try/catch` (a failure shows "Same as my
  browser"), saves on change, and on a failed write re-reads and shows the stored
  value, as the pre-review hint toggle does.

## Getting the preference to the page

- **`runCapture` reads it**, via `storageGet` from `src/browser/storage.ts`, only
  when `mode === "article"` and the capture is interactive, with any read failure
  meaning `"browser"`. It goes to the page inside the existing options object, as
  `transcriptLang`. No caller changes, so all six surfaces that clip a page get it:
  the popup, the hotkey and context menu, the panel's Save, the palette, the
  research brief (non-interactive, so it never reads it) and the panel's "Ask
  about this page" (interactive).
- In the page, the value becomes an ordered **wanted list** of primary subtags.
  - `"browser"` → `navigator.languages`, each reduced to its primary subtag and
    normalised (`nb`/`nn` → `no`, `iw` → `he`, `in` → `id`, `ji` → `yi`),
    deduplicated, in order.
  - A code → `[code]`.
  - `"page"`, or a non-interactive capture → `[]`.
  - A missing or invalid `transcriptLang` reads as `"browser"`, and
    `isInteractive`'s reading of `interactive` is unchanged.
  - The content script's `navigator.languages` reports the browser's list, in
    both browsers.
- Matching is on the primary subtag only: `zh-TW` and `zh-CN` both match `zh`.
  A known limit, accepted.

## Page `<video>` captions (`html5-track.ts`)

- `chooseTrack` takes the wanted list. The preferred track is the first usable
  track whose `srclang` primary subtag (normalised as above) matches a wanted
  language, trying the wanted languages in order. Without one, today's order
  applies (`<html lang>` match, `default`, first).
- **Fallback:** a preferred track that errors, times out or gives no cues is
  followed by today's choice, if that is a different `<track>` element and the
  page has not moved. Each tried track's `mode` is put back by `readTrack` as
  today. This keeps the "never worse" goal: a broken Hebrew track never costs
  the English transcript today's clip would save.

## YouTube (`youtube-transcript.ts`)

`readYoutubeTranscript` runs in two phases, inside one `try/finally` so restore
always runs.

**Phase 1, the default read** (today's logic, unchanged in effect): an open
panel's segments when usable, else (interactive only) open the panel and wait.
A non-interactive capture returns here, as today, without touching any menu.

**Phase 2, the switch:** this runs only when the capture is interactive, the
wanted list is not empty and the default read is not empty. It runs whether the
panel was open already or this capture opened it.

1. Find the panel's language menu. Read the selected entry's label from the
   closed menu. If it cannot be read, stop: the default read is the result.
2. List the entries. If they are not present until the menu is opened, open it
   (`menuOpened = true`).
3. Pick the **best entry**: the first wanted language, in order, that has a
   matching entry. Within that language, prefer an entry that is not
   auto-generated (the marker below). If the best entry is the selected one,
   stop: the default read is the result, and the language is known.
4. Choose the best entry (opening the menu first if needed) and wait for the
   panel's segment **texts** to differ from the default read, then hold steady
   for 300 ms, within a 5 s deadline. The test is on text, not on element
   identity: YouTube may reuse the segment elements in place (development.md
   already records this between videos). The observer also watches
   `characterData`. The result is **all** the panel's segments once settled. If
   the deadline passes with the texts unchanged, the default read is the result.
5. **Restore, in `finally`:** check that the address bar's `v` is still the
   capture's video (an SPA navigation means the panel now belongs to another
   video, so touch nothing). If the selection was changed, re-open the menu,
   re-query the original entry by its saved label (never a saved element), and
   choose it. Then wait, with the same text-change wait, for the panel to show
   the default read's texts again (bounded by the 5 s deadline). Close the menu
   whenever this capture opened it, whether or not anything was clicked or a
   click threw. Then the existing restore runs (close a panel this capture
   opened, collapse a description it expanded). An already-open panel stays open.
6. Any failure (no menu, no matching entry, a click that throws, a timeout)
   gives the default read.

**Matching an entry to a language.** The menu shows language *names* in
YouTube's interface language, not codes.
- **Normalise the label:** strip formatting characters (`\p{Cf}`, which
  includes BiDi marks), then strip repeated trailing parentheticals in ASCII or
  fullwidth form (`(…)`, `（…）`), then trim and lowercase.
- **Names tried for code `c`:** its name in the page's `<html lang>`, in
  English, and in `c` itself, from `Intl.DisplayNames`. Each construction is
  wrapped in `try/catch`, since a malformed `<html lang>` throws. The `no`
  variants `nb` and `nn` are also tried. An entry matches when its normalised
  label equals one of those names, or starts with one followed by a space or a
  hyphen (as in "English - CC").
- **The auto-generated marker:** a stripped parenthetical whose text contains
  "auto" (in any script YouTube uses, the live check confirms) marks an entry
  auto-generated. A region parenthetical ("English (United Kingdom)") does not.
  When the marker cannot tell two entries apart, menu order wins. That is a
  known limit.

**The menu's selectors are not verified.** No source documents YouTube's
transcript language menu as DOM. The API JSON names
(`transcriptFooterRenderer` → `languageMenu` → `sortFilterSubMenuRenderer`) hint
at elements like `ytd-transcript-footer-renderer` and
`yt-sort-filter-sub-menu-renderer`, but they are a guess. They go in
`YT_SELECTORS` beside the others, dated and marked "NOT live-verified". A new
human-only manual step in `docs/development.md` checks them on a live video with
a second caption language: the clip is in the preferred language, the panel and
menu are back as found, and a re-clip of the same video works. Until that step
passes, the worst case is step 6's fallback: today's clip.

**The re-clip memory.** `TranscriptMemory` lets a re-clip accept segments it
read before. After a switch, it holds the fingerprints of **both** the default
read and the chosen-language read for that video. Then `reusable` and
`isOtherVideos` keep working whichever of the two the panel holds, including
when a restore raced or failed. Without a switch, it holds one, as today.

**Concurrency.** The `watch` in-flight slot already serialises captures on a
watch page. A capture's switch and restore happen inside it. A capture that
joins a running one gets that one's result, preference included. A preference
changed between two overlapping clips is not designed around.

## The payload

- No `CaptureResult` shape change: `source.lang` already passes the guard, the
  worker and the preview.
- When the transcript's language is known to match a wanted language, its
  `source.lang` is set:
  - on a `<track>`, to the track's trimmed `srclang`, which keeps a region;
  - on YouTube, to the matched code, including when the selected entry already
    matched.
- Otherwise, `source.lang` is as it is today.
- `afterTranscriptWait` merges the language into the page meta **before**
  `pageOnly`, so `source: { lang }` is sent even on a page with no `<html lang>`
  or `<meta>`. It is set even when the watch page's head is stale and its
  video-specific meta was dropped: the language describes the transcript, not
  the head.

## Docs and tests

- architecture.md § Video transcripts: the wanted list, the track order and
  fallback, the two-phase YouTube reader, matching, restore, the two-fingerprint
  memory, the non-interactive rule. Options section: the new control in stage 4.
- CHANGELOG `### Added`: transcripts in your language, when the video offers it.
- ROADMAP: drop "choosing the transcript's language" from Video transcripts, the
  rest.
- `store/listing.md` line 49 (Video transcripts): add "in your language when the
  video has captions in it". No permission change.
- **E2E:** a second mock-gateway route beside `/sample-video`, with two
  same-origin tracks (`en` default, and `he`). A new step in
  `test/e2e/video-transcript.e2e.ts` (or a sibling suite) sets the preference
  to `he` and asserts three things: the sent body is the `he` track's text,
  `source.lang` is `he`, and both tracks' modes are back to `disabled`. Add a
  matching `<!-- e2e:<id> -->` marker in development.md.
- **Unit tests (jsdom):**
  - The guard, and the wanted list from each value, including normalisation.
  - `runCapture`: it sends `transcriptLang` on an interactive article, not on a
    selection and not on a non-interactive capture, and a storage read failure
    means `"browser"`.
  - Options: render, save, read failure, write failure.
  - `chooseTrack`'s order and the fallback to today's track.
  - Label normalisation and matching: BiDi marks, fullwidth and repeated
    parentheticals, a malformed `<html lang>`, nb/no.
  - Each YouTube branch:
    - the best entry is already selected;
    - a bilingual `["he","en"]` list where English is selected and Hebrew is
      offered (it switches);
    - a switch succeeds with new elements;
    - a switch succeeds with elements reused in place;
    - no menu; no entry; an unreadable selected label;
    - a timeout; a click that throws (the menu still closes);
    - an SPA navigation before restore (nothing touched);
    - an already-open panel;
    - the non-interactive capture never touching the menu.
  - The memory after a switch: a re-clip accepts either fingerprint.
  - `source.lang` with empty page meta and with a stale head.

## Left to the builder

- The exact Options markup and CSS, following the existing controls.
- The menu selectors' first guess, kept in `YT_SELECTORS`.
- Whether the e2e step joins `video-transcript.e2e.ts` or a sibling suite.

## Review dispositions

Builder check:
- Open panel switches too: taken.
- Readers report their language: taken.
- `source.lang`: taken.
- Default-read cost accepted: taken.
- Unreadable label is a failure: taken.
- Names tried: taken.
- In-flight slot unchanged: taken.
- `navigator.languages` world: taken.
- e2e scope: taken.

Antigravity, all 12 checked against the code and taken:
1. **Best entry, not any match:** step 3.
2. **Text-based wait and `characterData`:** step 4.
3. **Restore re-queries by label, waits, and is skipped on navigation; the
   memory holds two fingerprints:** step 5 and the memory section.
4. **Track fallback:** the `<video>` captions section.
5. **Label normalisation, subtag aliases and the `try/catch`:** matching.
6. **`menuOpened` closes the menu whatever happened:** step 5.
7. **`runCapture` reads the preference, with the shared module and a failure
   meaning "browser"; six surfaces:** getting the preference to the page.
8. **Two phases, non-interactive untouched:** the YouTube section.
9. **Stage 4 rather than a new stage; read and write failures:** the setting.
10. **The existing `/sample-video` fixture, the e2e marker, the listing line
    and the extra tests:** docs and tests.
11. **The merge before `pageOnly`, and `srclang` kept as written:** the payload.
12. **Option labels pinned to English plus the autonym:** the setting.
