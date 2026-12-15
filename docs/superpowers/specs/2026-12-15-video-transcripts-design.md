# Video transcripts — design

Status: draft, 2026-12-15, revised after review. Client only: no gateway change. ROADMAP § Capture · client only,
"Video transcripts".

## Intent

Clipping a video page today saves the wrong thing. On a YouTube watch page, Readability finds
the comments, the recommendations or nothing, and the clip is noise or a bookmark. On a page
whose `<video>` carries a captions track, the words spoken in the video never reach Nimbus.

After this change, clipping a video page whose video has a transcript saves the transcript as
the clip's text, so the talk, demo or meeting recording becomes searchable in Nimbus. A video
with no transcript degrades to the bookmark fallback, as the roadmap promises.

## Owner decisions (2026-12-15)

1. **The page loads its own captions.** The extension never fetches a caption file itself. It
   asks the page to load what it already offers: it turns an HTML5 caption track on in
   `hidden` mode (the browser then loads the track's file, as it would if the user picked the
   track in the player), or it presses YouTube's own "Show transcript" button (YouTube's code
   then loads the transcript, as it would for the user's click). The extension's only network
   destination stays the loopback gateway.
2. **First version covers YouTube watch pages and HTML5 `<track>` captions.** Players inside
   another site's iframe (Vimeo, Loom, a YouTube embed) come later.

## Goals

1. A page clip ("Clip page", the page-clip hotkey and menu item, the panel's Save) of a desktop
   YouTube watch page saves the video's transcript.
2. A page clip of a page whose main content is a `<video>` with a captions or subtitles track
   saves that track's text.
3. No transcript → today's result for that page (Readability's article, else the bookmark).
4. The page is left as it was found: a track turned on is turned off again, a transcript panel
   opened is closed again.
5. The clip says what it is: the preview and the result line name a transcript, and say when the
   gateway will keep only the first part.

## Non-goals

- **Iframed players** (Vimeo, Loom, Wistia, YouTube embeds on other sites). Their DOM is another
  origin's; reaching it needs host access to that origin. ROADMAP keeps them.
- **Choosing the language.** The transcript is the one the page offers by default (YouTube's
  panel default; for `<track>`, the rules below).
- **Timestamps.** The body is plain text; cues are joined into paragraphs without times.
- **Selection clips.** "Clip selection" is unchanged.
- **Mobile YouTube** (`m.youtube.com`). It renders different (`ytm-*`) markup; a stated bound.
- **Interactive loading inside research briefs.** A brief captures tabs in the background, up to
  20 in a row; it must not click or switch anything in tabs the user is not looking at, nor wait
  5 s per tab. Briefs read only what is already loaded (see "Interactive or not").
- **The full-page shape** on a non-YouTube page: "full page" means the page's visible text, and
  stays that.

## Anti-goals

- **No extension-initiated request to any host but the gateway.** No `fetch`, no XHR, no
  `<track src>` the extension invents. Only switching a track the page declared, and clicking a
  button the page rendered.
- **No lasting change to the page.** If the user had captions showing, they still show; if the
  transcript panel was closed, it is closed again.
- **No hang.** Waiting for captions is bounded; a page that never delivers gets the fallback.

## Detection and order

`capture()` (`capture-in-page.ts`) changes at two points of an `article`-mode capture:

1. **First, before the shape branch — YouTube watch page**: `location.hostname` is
   `www.youtube.com` and `location.pathname` is `/watch`. Try the YouTube transcript (below),
   whatever the shape. Found → the transcript clip. Not found → the **bookmark**
   (`fallbackResult`) whatever the shape: a watch page's own text (comments, recommendations) is
   never what the user means, in either shape.
2. **After Readability, readable shape only — HTML5 track**: when Readability's text is empty and
   the page has a main video with a usable track (below), try the track. Found → the transcript
   clip. Not found → today's bookmark. A page that is an article with a video in it keeps its
   article; the full-page shape on a non-YouTube page is unchanged.

**Main video**: among `<video>` elements whose rendered area (`getBoundingClientRect` width ×
height) is **greater than 0** and that have at least one usable track, the largest; ties go to
document order. A **usable track** is a `<track>` child with a non-empty `src` attribute and `kind`
`captions` or `subtitles` (an absent `kind` is `subtitles`, per HTML).

**The URL after waiting.** `capture()` reads `location.href` at the start and again after every
wait. If it changed (a YouTube SPA navigation mid-capture), the transcript attempt is abandoned and
the result carries the **post-wait** `location.href`, so `captureTab`'s `url-changed` check (the
panel's pinned page) refuses it, and an unpinned caller files nothing under the wrong address:
the post-wait capture result is the bookmark of the new URL.

**One capture at a time per page.** `__nimbusCapture` keeps an in-flight promise on the page's
isolated-world global; a call that arrives while one is running awaits that one's result instead
of starting a second (a second run would see the first one's `hidden` track or open panel and
"restore" the wrong state). The popup also disables its clip buttons from the click until the
capture (and send, when there is no preview) finishes.

## Interactive or not

`__nimbusCapture(mode, shape, opts)` gains a third argument `{ interactive: boolean }`
(`runCapture` passes it; default `true`). Research briefs pass `false`. Non-interactive capture:

- YouTube: reads an **already open** transcript panel only; never clicks.
- Track: reads a track whose `mode` is already `showing` or `hidden` and has cues; never switches
  one.
- Never waits.

## The HTML5 track

- **Choose the track:** among the main video's usable tracks, the first whose `srclang` primary
  subtag equals the `<html lang>` primary subtag, compared ASCII case-insensitively, and only when
  `<html lang>` is non-empty; else the one with the `default` attribute; else the first. Only the
  chosen track is tried; a failure does not move on to the next.
- **Load it:** remember its `track.mode`. If `disabled`, set it to `hidden`. Then, if the
  element's `readyState` is already `LOADED` (2) and `track.cues` is non-null, read at once;
  otherwise wait for the element's `load` or `error` event, up to **5 s**, re-checking
  `readyState` after attaching the listeners (it may have changed in between).
- **Read:** `track.cues`, in order. A cue counts only if `"text" in cue && typeof cue.text ===
  "string"` (`TextTrackCue` has no `text` in `lib.dom.d.ts`; `VTTCue` does). Its text has VTT
  markup removed (tags like `<v Speaker>`, `<c.x>`, `<i>`, timestamps `<00:01.000>`), newlines
  inside a cue collapsed to spaces, and HTML entities decoded through a detached
  `DOMParser` document — never by inserting into the page.
- **Restore** the remembered `mode` on every exit, success or not.
- A track that errors (a cross-origin file without CORS fails this way), times out or has no cues
  yields nothing.

## The YouTube transcript

The selectors are YouTube's, not a contract, and live in one table in
`src/capture/youtube-transcript.ts` with the date they were checked, so a YouTube change is one
edit.

- **The panel** is `ytd-engagement-panel-section-list-renderer[target-id=
  "engagement-panel-searchable-transcript"]`. It is **open** only when its `visibility` attribute
  is `ENGAGEMENT_PANEL_VISIBILITY_EXPANDED`: YouTube keeps a closed panel — with the previous
  video's segments — in the DOM. Segments are always queried **inside** the panel.
- **Panel open with segments:** read them; do not click, do not close.
- **Otherwise (interactive only):**
  1. Find the "Show transcript" button
     (`ytd-video-description-transcript-section-renderer button`). If it is missing or not
     rendered (zero-size), click the description's expander (`#description #expand`) first,
     remember that, and look again. Still none → no transcript.
  2. Record the panel's current segment nodes (a stale set), click the button, then wait until
     the panel is `EXPANDED` and holds at least one segment **not in the stale set**, up to
     **5 s**, watching with a `MutationObserver` on the panel (not a timer poll: background-tab
     timers are throttled). After the first new segment, wait until the count has been unchanged
     for 300 ms (the list renders in batches), still within the 5 s.
- **Read:** each segment's text element in document order (`ytd-transcript-segment-renderer
  .segment-text`, with a second selector for the newer `transcript-segment-view-model` layout),
  trimmed, empty ones dropped.
- **Restore** on every exit: close the panel if this capture opened it (the panel's
  `#visibility-button button`; missing → leave it), and collapse the description
  (`#description #collapse`) if this capture expanded it.
- Nothing found → no transcript → the bookmark (see Detection).

## The clip

- `mode: "article"`, `readableFound: true`.
- `title`: `document.title` (YouTube's is "<video title> - YouTube"; kept as is, like every other
  page).
- `body`: the transcript text. One paragrapher for both sources: segments (or cues) joined with
  single spaces; a paragraph break (`\n\n`) after a piece ending in `.`, `?` or `!` once the
  paragraph is **at least 600** characters, and unconditionally once it reaches **1,200** (so
  unpunctuated auto-captions still break). The result goes through the full-page normaliser
  (`normaliseFullPageText`'s control-character and lone-surrogate cleaning and its `cutAtCap` at
  `MAX_FULL_PAGE_CHARS`, 200,000, with the `…` rule), exported from `full-page.ts` for reuse, so
  the 1 MiB JSON guarantee in `types.ts` still holds.
- `source`: the page meta as today.
- `transcript?: "youtube" | "track"` — new on `CaptureResult` only (never sent), so the preview
  and result lines can say so. `isCaptureResult` accepts it only as one of those two values;
  `runCapture` drops it from a `selection` result (as it drops `shape`); `buildClipPayload` never
  copies it (it builds the payload field by field), so `ClipPayload` is unchanged.

## What the user sees

- **Preview (1.3 confirm), popup and panel:** `ClipPreview` gains an optional `notices?:
  string[]`, validated in `isClipPreview` (an array of strings) and rendered by
  `preview-view.ts` as one paragraph each, above the excerpt. `buildClipPreview` takes the capture's
  `transcript` (both callers, `popup.ts` and `handlers.ts`, pass it) and adds:
  - always: "This is the video's transcript.";
  - when the body is over 16,384 characters (`BODY_MAX_PROSE` upstream, the web-clip cap): "Nimbus
    keeps the first 16,384 characters (about the first 20 minutes)."
  The mode row reads "article (transcript)" instead of "article" / "article (full page)". The
  excerpt line under a body over 16,384 says "Showing the first 300 characters of N. All of it is
  sent; Nimbus keeps the first 16,384." instead of "All of it is sent."
- **Popup result:** "Saved the video's transcript to Nimbus." / "Updated the video's transcript in
  Nimbus." replace the generic lines when `transcript` is set.
- **Hotkey toast:** the same two lines; `toToastState` takes the transcript and never appends
  " (full page)" to them.
- **Panel Save:** "Saved the video's transcript for “<title>” to Nimbus." replaces
  "Saved a copy of “<title>” to Nimbus." when the capture carries `transcript`.
- **Capture can now take up to ~5 s** on a video page. The popup's status stays "Clipping…" with
  its buttons disabled. **Stated bound:** closing the popup during the wait drops that clip, as
  closing it mid-capture always has; the page-side restore still runs, since it lives in the page.

## Mechanics

- `__nimbusCapture` becomes `async` (returns a `Promise<CaptureResult>`).
  `chrome.scripting.executeScript` resolves a returned promise in Chrome and Firefox MV3; the
  `runCapture` passes the third `opts` argument. The 5 s waits are the only new latency.
- The click and the track switch run in the page's DOM from the content script (isolated world),
  which can read `TextTrack.cues` and dispatch clicks on page elements.
- No new permission, entry, or file in the build list: the code is bundled into `capture.js`.

## Security

- The extension sends nothing new anywhere; the clip goes to the gateway through the existing
  `/v1/clips` path.
- The page is untrusted: transcript text is page-controlled exactly as article text is, and goes
  through the same `buildClipPayload` and caps. VTT/HTML in cue text is stripped to text, never
  rendered.
- A hostile page can fake a "transcript" (a fake panel, a fake track). That only spoils its own
  clip, as a hostile article can today.

## Testing

- Unit (jsdom):
  - main-video choice (area, track kinds, absent `kind`, ties);
  - track choice (lang match, `default`, first);
  - VTT text cleaning (voice/class/italic tags, inline timestamps, entities);
  - paragraphing and the 200,000 cap;
  - YouTube: panel open (read, no click, no close); a **closed panel holding stale segments**
    (not read as open; the stale segments are not returned); button → new segments → read →
    close; collapsed description (expand → read → collapse); batches (settles); no button;
    timeout; the newer layout; non-interactive (no click, open panel only); URL changed during the
    wait (no transcript, post-wait URL);
  - concurrency: a second call during the first returns the first's result and restores once;
  - track: a `src`-less track is not usable; already-loaded track read without waiting; mode
    restored on success, error and timeout; non-interactive (a `disabled` track is not switched);
    a cue without `text` is skipped; a zero-area video is ignored; an empty `<html lang>` does not
    match an empty `srclang`;
  - order: watch page with full shape → transcript; article page with captioned video → article;
    no article + captioned video → transcript; nothing → bookmark.
  jsdom has no `TextTrack` loading, so the track code reads through a small seam (mode, readyState,
  cues) that tests fake.
- `isCaptureResult` accepts the two values and rejects others; `runCapture` drops `transcript` on a
  selection; the payload never carries it; the preview notices, mode row and excerpt line; the
  popup, toast and panel lines; briefs pass `interactive: false`.
- **e2e (Chromium):** a fixture page with a `<video>` and a same-origin `.vtt` track, saved
  through the panel's Save (the path `capture-shape.e2e.ts` uses), asserting the wire body is the
  cue text and the track's mode is restored. The fixture `<video>` has explicit `width`/`height`;
  the mock gateway serves the page and a `text/vtt` route. The suite exports `COVERS` matching a
  `<!-- e2e:<id> -->` marker in `development.md` (`e2e-coverage.test.ts`). The YouTube path cannot
  run on `youtube.com` in CI, so it stays a `development.md` manual step, labelled with that
  reason.

## Docs

`docs/architecture.md` (a "Video transcripts" section: the owner's loading rule, detection order,
bounds), `CLAUDE.md` (`src/capture/` layout), `ROADMAP.md` (the transcripts bullet becomes the
remaining iframe-player work), `CHANGELOG.md`, `docs/development.md` (manual YouTube steps: a
video with a transcript, one without, the panel already open, the 16,384 notice),
`store/privacy-policy.md` if it describes what capture reads.

## Stated bounds

- Mobile YouTube is not covered.
- YouTube's markup can change; the transcript then silently falls back to today's result until
  the selector table is updated.
- A YouTube video with transcripts disabled, or captions only in the player (no transcript
  button), gets no transcript.
- The gateway keeps the first 16,384 characters.
- Cross-origin caption files without CORS cannot be read.

## Review log

Antigravity reviewed the first draft (12 findings, all accepted): the closed transcript panel
keeps stale segments; SPA navigation during the wait; mobile YouTube markup and the collapsed
description; concurrent captures; the preview contract; the `isCaptureResult` guard; `src`-less
and already-loaded tracks and cue typing; the popup closing during the wait (now a stated bound);
research briefs capturing background tabs (now non-interactive); the detection order and the
full shape on YouTube; the panel's Save line; body normalisation and several edge cases.
