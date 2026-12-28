# Video transcripts

Part of [Architecture](../architecture.md).

A page clip of a video page saves what is said in the video. Client only: the
gateway sees an ordinary `article` clip. The readers are
[`youtube-transcript.ts`](../../src/capture/youtube-transcript.ts) (YouTube's own
transcript panel), [`html5-track.ts`](../../src/capture/html5-track.ts) (a page's
`<track>` captions) and [`transcript-text.ts`](../../src/capture/transcript-text.ts)
(cue cleaning and paragraphs), all bundled into `capture.js`.

- **The page loads its own captions (owner's rule).** The extension never fetches
  a caption file: no `fetch`, no XHR, no `<track src>` it invents, so the loopback
  gateway stays its only network destination. It asks the page to load what the
  page already offers: it switches a page-declared caption track from `disabled`
  to `hidden` (the browser then loads the track's file, as if the user had picked
  it in the player), or it clicks YouTube's own *Show transcript* button (YouTube's
  code then loads the transcript, as for the user's click). The page is left as it
  was found, on every exit: the track's `mode` is put back (unless the user
  changed it during the wait: their choice stands), a panel this capture opened
  is closed, a description it expanded is collapsed.
- **Detection order, `article` mode only.** (1) Before the shape branch, a desktop
  YouTube watch page (`www.youtube.com`, path `/watch`) tries the transcript in
  **either** shape, and without one is the **bookmark**: a watch page's own text
  (comments, recommendations) is never what the user means. (2) After Readability,
  readable shape only: when neither an article nor a main section was found (see
  [Hard pages](./hard-pages.md)) and the page has a main video with a usable track, the
  track; no transcript → the rest of the hard-pages chain (main section, page text,
  bookmark), unless the page moved during the track wait. An article with a
  video in it keeps its article, and the full-page shape on any other page is
  unchanged. The main video is the largest laid-out `<video>` (area > 0) with a
  usable track (`kind` captions or subtitles, absent `kind` counting as subtitles,
  non-empty `src`), ties to document order. A preferred track (see *Transcript
  language*) is tried first; failing that, today's choice: the first track whose
  `srclang` primary subtag matches a non-empty `<html lang>`, else the `default`
  one, else the first.
- **Loading a track.** A `disabled` track is switched to `hidden`; unless the
  element is already settled, the capture waits for its `load` or `error` event,
  up to 5 s, re-checking `readyState` once the listeners are attached (it may
  have changed in between). Only a `LOADED` (2) track with non-null `cues` is
  read, and only cues with a string `text` (a `VTTCue`; `TextTrackCue` has none)
  count. An error, a timeout or no cues yields nothing for that track. On YouTube, the description's expander is clicked only when
  the *Show transcript* button is not rendered and the expander itself is — a
  hidden expander means the description is already open, and clicking it would
  collapse the user's own view on restore.
- **YouTube reads only an open panel's new segments.** YouTube keeps a closed
  transcript panel, with the previous video's segments, in the DOM, so the panel
  is open only when its `visibility` is `ENGAGEMENT_PANEL_VISIBILITY_EXPANDED`, and
  after the click only segments not present before it, in any panel, count. The
  wait watches what holds the page's engagement panels (their parents) with a
  `MutationObserver` (a background tab's timers are throttled, so no timer
  poll), so a transcript that opens in another panel than the one found before
  the click, and a panel YouTube swaps for a new element, are followed rather
  than waited out; it reads once the segment count has
  held for 300 ms. A panel that closes, or empties, mid-wait starts that settle
  over, so a replacement batch gets its own 300 ms; the 5 s deadline stands. The selectors are YouTube's, not a contract: they live in one
  table, `YT_SELECTORS`, with the date they were checked.
- **Which panel is the transcript's.** A watch page holds several engagement
  panels, and on 2026-12-25 the live page showed a transcript in three: the
  older one (`engagement-panel-searchable-transcript`, in the page but closed
  and empty), the newer one (`PAmodern_transcript_view`) and one with no
  `target-id` at all ("In this video", with a Transcript tab). Which of the last
  two a click on *Show transcript* opens varied from one page load to the next.
  So `findPanel` chooses by what a panel holds before what it is called: an
  open panel holding segments; else an open panel that is the transcript's own
  by id (still loading); else a closed panel still holding segments; else the
  first of the transcript's own. A segment's text is read from the element
  beside its timestamp in both layouts. Because the panel is known only by
  what it comes to hold, the restore closes it only when no panel with that
  element or that `target-id` was open before the capture: a panel the user
  opened a moment ago, still loading, is read and left open. `bun run check:youtube`
  ([`scripts/check-youtube-live.mjs`](../../scripts/check-youtube-live.mjs)) runs
  the reader against the live page in a headless Chromium; it is not part of
  CI.
- **A re-clip of the same video is not stale.** Our own restore closes the panel,
  and YouTube keeps the closed panel's segment elements, so reopening it for the
  same video may show only elements that were there before the click. The
  isolated world's global remembers this document's last successful read — the
  video id (`v`) and a fingerprint of the segment texts (the first three and the
  count) — and the reader accepts the reopened panel's segments at once when the
  address bar's `v` and the texts match. Any other video's segments are still
  stale, as is a panel whose texts differ. The same memory guards a panel that
  is **already open** at the capture: when the address bar's `v` is not the
  remembered video's and the open panel's texts match the remembered
  fingerprint, those segments are the previous video's, so they are not read —
  an interactive capture clicks and waits for new segments as it would for a
  closed panel (and leaves the panel open, as it found it), a non-interactive
  one reads nothing.
- **A watch page's head can describe the previous video.** YouTube need not
  refresh `<link rel=canonical>` or `og:url` on an in-app navigation. When either
  names another `v` than the address bar's, the capture drops the canonical (the
  clip is filed under the address bar) and the video-specific page meta (author,
  date, lead image, the bookmark's description), keeping only the site name and
  language. Both the first page read and the re-read after a wait apply it.
- **Interactive or not.** `__nimbusCapture(mode, shape, opts)` takes
  `{ interactive }` (default `true`). **Only research briefs pass `false`**: a
  brief reads up to 20 tabs the user is not looking at, so it never clicks,
  switches a track or waits. It reads a transcript panel that is already open and
  a track already `showing` or `hidden` and fully loaded (`readyState` 2): one
  still loading holds only the cues parsed so far, and a partial transcript must
  not pass for the whole. The panel's *Ask about this
  page* is interactive (`panelBriefDeps.capture` overrides `briefDeps.capture`):
  the user asked from the tab they are viewing.
- **Transcript language.** An Options setting (stage 4, *Transcript language*;
  [`transcript-lang.ts`](../../src/shared/transcript-lang.ts), storage key
  `transcript-lang`) says which language a page clip's video transcript is saved
  in: `browser` (the default, and what any unrecognised value reads as),
  `page` (whatever the page shows) or one of 30 language codes. Nothing is
  translated: the clip is in the wanted language only when the video has
  captions in it.
  - **The wanted list.** `wantedLanguages(pref, navigator.languages)` is a list of
    primary subtags, most wanted first: `browser` maps the browser's languages
    (de-duplicated), a code is just itself, `page` is `[]` ("as the page shows").
    Aliases: `nb`/`nn` → `no`, `iw` → `he`, `in` → `id`, `ji` → `yi`.
  - **Who reads it.** `runCapture` ([`scripting.ts`](../../src/browser/scripting.ts))
    reads the setting from storage for an interactive `article` capture and
    passes it to the page as `transcriptLang`; the page computes the list. A
    selection and a non-interactive capture (a research brief) pass none, and the
    wanted list is `[]` there: a brief never touches a menu and never switches.
  - **A `<track>`.** `preferredTrack` takes the first usable track whose `srclang`
    primary subtag is a wanted language, trying the wanted languages in order. A
    preferred track that fails (error, timeout, no cues) is followed by today's
    choice, so a preference never makes a clip worse. Track modes are put back as
    found.
  - **YouTube, two phases.** Phase 1 is the default read described above. Phase 2
    (interactive, a non-empty wanted list and a non-empty default read) finds
    the panel's language menu, picks the best entry with
    [`youtube-language.ts`](../../src/capture/youtube-language.ts), clicks it and
    waits for the panel's texts to differ from a snapshot of the whole panel taken
    just before the click, and to hold unchanged for 300 ms (a text wait, not an
    element wait: YouTube may rewrite the same elements in place). Menu items are
    re-found after the menu is opened, since opening may re-render them, and
    labels are compared with their whitespace collapsed (an item may wrap its
    label in nested markup). If the menu already shows a non-auto entry in the
    first wanted language nothing is clicked. When the best entry is the selected
    one but that short-cut does not apply (it is auto-generated, say), nothing is
    chosen either, though a menu that renders its items only while open is opened
    to list them and closed again. Anything missing or failing (no menu, an unreadable selected label,
    no matching entry, a throw) gives the default read; so does a switch still
    unsettled at the 5 s deadline, never a mixed-language clip.
  - **The restore, in order.** The language (re-select the original entry, found
    by its saved label, and wait for the pre-click texts or the default read),
    then the menu (left open if and only if it was open on entry), then the panel
    and the description as before. When the address bar's `v` changed during the
    read, the language re-selection is skipped (the panel's language then belongs
    to another video), and so is re-opening a menu that was open on entry; a menu
    this capture opened is still closed, and the panel and description restore
    runs as ever.
  - **Label matching** (`youtube-language.ts`, pure). A label is normalised
    (format characters dropped, trailing parentheticals such as `(auto-generated)`
    or `（中国）` stripped; the auto marker matches "auto", 自動 and 自动). A wanted
    code's names are its `Intl.DisplayNames` name in the page's UI language
    (`<html lang>`), in English, and the code; `no` also covers `nb`/`nn`. A label
    matches a name exactly or as a prefix followed by a space or `-`. A non-auto
    entry beats an auto-generated one; with no marker to tell entries apart, menu
    order decides. Known limits: only the primary subtag is matched (`pt-BR` and
    `pt` are one language; `zh-Hans` and `zh-Hant` cannot be told apart), and a
    UI language whose name for a language differs from every name tried misses it
    and falls back to the default read.
  - **The menu selectors are a guess, and the live page has no such menu.**
    `YT_SELECTORS.languageMenu` and the three after it are inferred from
    YouTube's JSON names (dated 2026-12-20) for the older panel and were never
    seen live. The panels the live page showed on 2026-12-25 have no menu inside
    them: the newer panel's header has a *Transcript settings* button that opens
    a list in the page's popup container (a *Language* row, then one
    `menuitemradio` per language), and the id-less panel has none at all.
    Nothing drives that list, so on those panels phase 2 finds no menu and the
    clip is the default read: a YouTube transcript is in the language YouTube
    shows it in.
  - **Memory, two fingerprints.** The last-successful-read memory (see *A re-clip
    of the same video is not stale*) holds the default read's fingerprint and,
    after a switch, a second one (`alt`) for the chosen-language clip, so it
    matches whichever the panel is left showing (a restore that raced or failed
    leaves the chosen one).
  - **`source.lang`.** When the transcript's language is known to match a wanted
    one (a chosen `<track>`'s `srclang`; the menu entry's wanted code, also when
    it was already selected), the clip's `source.lang` is that language rather
    than the page's `<html lang>`. Otherwise it is the page's, as before.
  - **The control.** Options labels each code "English name — autonym"
    (`Intl.DisplayNames` pinned to `en` for the first, the code itself for the
    second, the code alone when either throws), so the labels do not follow the
    browser's UI language. A visible hint says it applies only when the video
    offers captions in that language and that nothing is translated. A read
    failure shows "Same as my browser"; a failed write re-reads and shows the
    stored value. YouTube's own auto-translate is not reachable: it lives in the
    player's caption settings, not the transcript panel, and any other route
    means fetching caption files.
- **Capture is asynchronous.** `__nimbusCapture` returns a promise, which
  `chrome.scripting.executeScript` resolves in Chrome and Firefox MV3. A video
  page can take up to 5 s per wait (a YouTube clip with a language switch has three bounded waits, so about 15 s in the worst case); the popup keeps its clip buttons disabled
  from the click until the capture (and, with no preview, the send) settles.
- **One interactive article capture per shape at a time per page.** The
  in-flight runs live on the isolated world's global (it outlives each
  re-injection of `capture.js`), in a `Map` keyed by shape: `readable` (an absent
  shape counts as readable) or `full`, and `watch` on a YouTube watch page, where
  both shapes take the same transcript path and share one run. An `article` call
  that arrives during a run with its key gets **that run's result**: a second run
  would find the first one's opened panel or switched track and "restore" the
  wrong state. A call in the other shape off a watch page runs on its own, so it
  never gets a result made in a shape it did not ask for (the panel's *Ask*,
  readable, beside its *Save*, full page). Only an interactive `article` call
  uses the slot. A non-interactive one (a research brief) neither joins nor sets
  it: it only reads, so it cannot disturb a run, and joining one would make it
  wait out that run's click. The consequence: during an interactive capture's
  language switch a brief's read may see the panel as it stands (the chosen
  language, or mid-rewrite) with no `lang`; the memory stays correct because the
  interactive run writes it last. A `selection` never waits, never touches the page
  and never coalesces; `runCapture` refuses a result whose `mode` differs from
  the one it asked for. A run clears only its own entry when it settles; a
  non-`Map` value left by an older build is replaced.
- **The address after the wait.** The capture re-reads `location.href` after
  every wait. If it moved (a YouTube SPA navigation to the next video), the
  attempt is dropped and the result is the **new** page's bookmark, so
  `captureTab`'s `url-changed` check refuses it for the panel's pinned page and
  nothing is filed under the old address. The comparison ignores the fragment —
  a `#t=` rewrite is not navigation — and the returned `url` is still exact.
- **The clip.** `mode: "article"`, `readableFound: true`, the page's own
  `document.title`, `source` from the page meta. The body joins segments or cues
  with spaces, breaking a paragraph after a `.`, `?` or `!` once it reaches 600
  characters and unconditionally at 1,200 (unpunctuated auto-captions), then goes
  through the full-page normaliser and the 200,000-character `MAX_FULL_PAGE_CHARS`
  cap. Cue markup (`<v Speaker>`, `<c.x>`, inline timestamps) is stripped and
  entities decoded through a detached `DOMParser` document, never rendered.
  Transcript text is page-controlled exactly as article text is: a hostile page
  can fake a panel or a track, which only spoils its own clip.
- **`transcript` never travels.** `CaptureResult.transcript` is
  `"youtube" | "track"`; `isCaptureResult` accepts only those, `runCapture` drops
  it from a selection, and `buildClipPayload` never copies it. It exists so the
  preview ("This is the video's transcript.", the mode row `article
  (transcript)`), the popup, the shortcut toast and the panel's Save line can say
  what was saved, from one wording module,
  [`transcript-wording.ts`](../../src/shared/transcript-wording.ts).
- **Stated bounds.** The gateway keeps the first **16,384** characters of a web
  clip (`BODY_MAX_PROSE` upstream); the preview says so over that length.
  Players in another site's iframe (Vimeo, Loom, a YouTube embed) and mobile
  YouTube (`m.youtube.com`, `ytm-*` markup) are not covered; the language is
  chosen only among the captions the video already has (nothing is translated). A
  YouTube markup change silently falls back to the bookmark until the table is
  updated. A video with transcripts disabled, or captions only in the player,
  gets no transcript; a cross-origin caption file served without CORS cannot be
  read — the track is in ERROR (`readyState` 3), which re-hiding it does not
  retry, so the capture treats it as settled and saves the bookmark at once
  rather than waiting out the 5 s. A transcript panel the user opened and closed by hand before any clip of
  that video in this document holds segments nothing remembers, so they stay
  stale: the clip waits out the 5 s and saves the bookmark. The converse: a
  panel opened by hand on one video, never clipped, and still open after an
  in-app navigation to the next holds segments nothing can tie to their video,
  so the first clip there may save them as the new video's transcript. Closing the popup
  during the wait drops that clip, as closing it
  mid-capture always has; the page-side restore still runs.
