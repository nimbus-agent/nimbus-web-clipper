# Transcript language — design

Date: 2026-12-20. Status: draft for the owner's approval. Client only: no new
gateway route, no new permission, no new network destination.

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
- When the video has no track in the preferred language, or anything about the
  switch fails, the clip is exactly what it is today. A preference can never make
  a clip worse than no preference.

## Non-goals

- **Translation.** Only tracks the video already offers (uploaded or YouTube's
  auto-generated ones) can be chosen. YouTube's auto-translate lives in the
  player's caption settings, not the transcript panel, and reaching a translation
  any other way means fetching caption files. Out of scope.
- A language picker at clip time.
- Embedded players and mobile YouTube (queue items 5 and dropped).

## Anti-goals

- The extension fetches a caption file, or any URL. "The page loads its own
  captions" (architecture.md § Video transcripts) stands unchanged.
- The page is left in a different state than it was found: a transcript panel
  showing another language, a menu left open, a track left switched.
- A research brief (non-interactive capture) clicks anything it does not click
  today.

## The setting

- Stored under one `chrome.storage.local` key, read the way `capture-shape-pref.ts`
  reads its value. It carries no secret.
- Values, a closed set: `"browser"` (default, and what any unrecognised stored
  value reads as), `"page"` (today's behaviour: no preference), or one primary
  language subtag from a fixed list in `src/shared/` (about thirty common ones:
  ar, bn, cs, da, de, el, en, es, fa, fi, fr, he, hi, hu, id, it, ja, ko, nl, no,
  pl, pt, ro, ru, sv, th, tr, uk, vi, zh). The guard accepts exactly that set,
  never any string.
- Options shows a labelled `<select>`: "Same as my browser", "The video's own
  default", then each listed language by its name (`Intl.DisplayNames` in the
  Options page's UI language, the code as fallback). One visible hint line says
  it applies only when the video offers captions in that language and that
  nothing is translated.
- Placement (my call): a new Options section, "5 Clipping", after "4 Where your
  data goes", holding just this control. Stage 4 is about where data goes; this
  is not.

## Getting the preference to the page

- `runCapture` already sends the page an options object (`{ interactive }`) on an
  article capture. It gains `transcriptLang`, the stored value. Every surface that
  clips a page (popup, hotkey, context menu, panel, palette, brief) goes through
  it, so the preference is read in one place for all of them. The builder decides
  whether `runCapture` reads it or every caller passes it; the rule is that no
  surface is left out.
- In the page, the stored value becomes an ordered **wanted list** of primary
  subtags: `"browser"` → `navigator.languages`, each reduced to its primary
  subtag, deduplicated, in order; a code → `[code]`; `"page"` → `[]`. A missing
  or invalid value in the options object reads as `"browser"`; `isInteractive`'s
  reading of `interactive` is unchanged.
- Matching is on the primary subtag only: `zh-TW` and `zh-CN` both match `zh`,
  `pt-BR` matches `pt-PT`. A known limit, accepted.
- A **non-interactive** capture ignores the wanted list on both readers. It reads
  only what the page already shows, as today.

## Page `<video>` captions (`html5-track.ts`)

`chooseTrack` takes the wanted list. The order becomes: the first usable track
whose `srclang` primary subtag matches a wanted language, trying the wanted
languages in order; then today's order (`<html lang>` match, `default`, first).
Only the chosen track is tried, as today: if it errors or times out, the clip
goes on as it does today without a transcript.

## YouTube (`youtube-transcript.ts`)

Today the reader opens the transcript panel (or uses an open one), waits for the
segments and reads them. With a non-empty wanted list, in an interactive capture:

1. Open the panel and read the segments as today. Call this the **default read**.
2. Find the panel's language menu. Read which entry is selected. If the selected
   entry already matches a wanted language, the default read is the result.
3. Otherwise, take the first wanted language that has a menu entry. Open the
   menu and choose that entry. Wait for segments that were not in the panel before
   the choice, with the same observer, 5 s deadline and 300 ms settle as the open.
   If they come, they are the result.
4. **Restore, on every exit:** if the menu's selection was changed, choose the
   originally selected entry again, and close the menu if it was left open. Then
   restore as today (close a panel this capture opened, collapse a description it
   expanded). An already-open panel is left open, showing the language it showed.
5. Any failure (no menu, no matching entry, a click that throws, the wait running
   out with nothing new) gives the default read. Never fewer segments than today.

**Matching a menu entry to a language.** The menu lists language *names* in
YouTube's interface language, not codes ("English (auto-generated)", "Hebrew").
An entry matches code `c` when its text, with a trailing parenthetical removed,
equals `c`'s name from `Intl.DisplayNames` in the page's `<html lang>` (YouTube's
interface language), case-insensitively; English names are tried as well.
Between two matching entries, prefer one without a parenthetical (an uploaded
track over an auto-generated one).

**The menu's selectors are not verified.** No source documents YouTube's
transcript language menu as DOM. The names seen in YouTube's API JSON
(`transcriptFooterRenderer` → `languageMenu` → `sortFilterSubMenuRenderer`) hint
at elements like `ytd-transcript-footer-renderer` and
`yt-sort-filter-sub-menu-renderer`, but they are a guess. They go in
`YT_SELECTORS` beside the others, dated and marked "NOT live-verified", and a
new human-only manual step in `docs/development.md` checks them on a live video
with a second caption language. Until that step passes, the code's worst case is
step 5's fallback: today's clip.

**The re-clip memory.** `TranscriptMemory` exists because a reopened panel can
show segment elements that were there before the click. After step 4's restore,
the closed panel holds the **default-language** segments. So the memory must
fingerprint the default read, not the chosen-language result. Otherwise a re-clip
of the same video would wait out the 5 s deadline on segments it no longer
recognises. The "already-open panel shows another video's transcript" check uses
the same memory and keeps working.

**Concurrency.** The `watch` in-flight slot already serialises captures on a
watch page. A capture's language switch and restore happen inside that slot.

## The payload

When the result came from a track or menu entry chosen by the wanted list, the
clip's `source.lang` is that language code. Otherwise it is whatever it is today.
Builder: check where `source.lang` comes from on a transcript clip today before
changing it.

## Docs and tests

- architecture.md § Video transcripts: the wanted list, the track order, the menu
  switch and restore, the memory rule, and the non-interactive rule.
- CHANGELOG `### Added`: transcripts in your language, when the video offers it.
- ROADMAP: drop "choosing the transcript's language" from Video transcripts, the
  rest.
- `store/listing.md` only if it describes transcript behaviour. No permission
  changes.
- Unit tests (jsdom) for: the guard; the wanted list from each value; the
  `chooseTrack` order; each YouTube branch above (already in language, switch
  succeeds, no menu, no entry, timeout, restore after a throw, already-open
  panel); the memory fingerprint after a switch; and the non-interactive
  capture ignoring the list.
- An e2e case on a new fixture page (none has a `<track>` today) whose
  `<video>` has two caption tracks, run with a stored preference: the clip holds
  the preferred track's text, and the track modes are back as found.

## Calls made after the builder check

- **An already-open panel gets the switch too** (interactive only). The early
  return for an open panel becomes the default read, and steps 2–5 run on it; the
  restore puts back the language it showed and leaves it open. Otherwise someone
  who keeps the panel open never gets their language.
- **The readers report what they read.** Both readers return the pieces plus the
  language code they matched (or none); the YouTube reader also returns the
  default read, for the memory. This is an internal return-type change inside
  `capture.js`, allowed.
- **`source.lang`** is the matched code whenever the transcript's language is
  known to match a wanted language: a chosen track, a switched entry, or an
  entry already selected that matches. Otherwise as today (`<html lang>` from
  `page-meta.ts`).
- **Cost of the default read.** Opening the panel already waits for segments
  today; a switch adds a second wait (up to 5 s) only when the switch happens.
  Accepted: that wait is the price of the language.
- **An unreadable selected entry is a failure**, not a reason to click: if the
  closed menu's selected label cannot be read, the result is the default read.
- **Names tried for a code:** its name in the page's `<html lang>`, in English,
  and in the language itself (`Intl.DisplayNames` with `c` as the locale), so a
  menu in any of those matches.
- **The `watch` in-flight slot** is not changed: a capture that joins a running
  one gets that one's result, preference included. A preference changed between
  two overlapping clips is not designed around.
- **`navigator.languages`** is read in the content script's world, which reports
  the browser's language list, in both browsers.

## Left to the builder

- Whether `runCapture` reads the preference or callers pass it.
- The exact Options markup and CSS, following the existing toggles.
- The menu selectors' first guess, kept in `YT_SELECTORS`.
- How the Options `<select>` saves (on change, as the other toggles do).
