# Video transcripts — design

Status: draft, 2026-12-15. Client only: no gateway change. ROADMAP § Capture · client only,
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

1. A page clip ("Clip page", the page-clip hotkey and menu item, the panel's Save) of a YouTube
   watch page saves the video's transcript.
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

Capture (`capture-in-page.ts`) gains one step, **before** Readability, for an `article`-mode
capture:

1. **YouTube watch page**: `location.hostname` is `www.youtube.com` or `m.youtube.com` and
   `location.pathname` is `/watch`. Try the YouTube transcript (below), whatever the shape
   (readable or full): a watch page's own text is never what the user means.
2. **Otherwise, readable shape only**: if the page has a "main video" with a usable track (below)
   **and Readability finds no article** (empty `textContent`), use the track's text. A page that
   is an article with a video in it keeps its article.
3. Anything else, or a transcript attempt that yields nothing: today's path unchanged.

**Main video**: the largest `<video>` element by rendered area (`getBoundingClientRect`) that has
at least one `<track>` child with `kind` `captions` or `subtitles` (an absent `kind` is
`subtitles`, per HTML). Ties: document order.

## The HTML5 track

- **Choose the track:** among the main video's `captions`/`subtitles` tracks, the first whose
  `srclang` primary subtag equals the document's `<html lang>` primary subtag; else the one with
  the `default` attribute; else the first.
- **Load it:** remember its `track.mode`. If `disabled`, set it to `hidden`. Wait until its
  element's `readyState` is `LOADED` (2) or `ERROR` (3), up to **5 s**.
- **Read:** `track.cues`, in order; each cue's `text` with VTT markup removed (tags like
  `<v Speaker>`, `<c.x>`, `<i>`, timestamps `<00:01.000>`) and HTML entities decoded through a
  detached `textarea`/DOMParser — never by inserting into the page.
- **Restore** the remembered `mode` on every exit, success or not.
- A track that errors (a cross-origin file without CORS fails this way), times out or has no cues
  yields nothing.

## The YouTube transcript

The selectors are YouTube's, not a contract, and live in one table in
`src/capture/youtube-transcript.ts` with the date they were checked, so a YouTube change is one
edit.

- **Panel already open with segments:** read them; do not click anything, do not close it.
- **Otherwise:** find the description's "Show transcript" button
  (`ytd-video-description-transcript-section-renderer button`). None → no transcript. Click it,
  then wait for at least one segment element to appear, up to **5 s**, polling every 100 ms.
  After the first segment appears, wait until the segment count is unchanged for 300 ms (the
  list renders in batches).
- **Read:** each segment's text element in document order (`ytd-transcript-segment-renderer
  .segment-text`, with a second selector for the newer `transcript-segment-view-model` layout),
  trimmed, empty ones dropped.
- **Close** the panel again if this capture opened it: click the panel's close button
  (`ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]
  #visibility-button button`); if that is missing, leave it.
- Nothing found → no transcript → today's path (on a watch page, usually the bookmark).

## The clip

- `mode: "article"`, `readableFound: true`.
- `title`: `document.title` (YouTube's is "<video title> - YouTube"; kept as is, like every other
  page).
- `body`: the transcript text — segments joined with single spaces into paragraphs, a paragraph
  break after a segment ending in `.`, `?` or `!` once the paragraph passes 600 characters —
  capped by the existing full-page cap (`MAX_FULL_PAGE_CHARS`, 200,000, same `…` rule).
- `source`: the page meta as today; plus, new in `CaptureResult` only (never sent), `transcript:
  "youtube" | "track"` so the preview and result lines can say so. It is stripped by
  `buildClipPayload`, like `canonicalRejected`, so the wire shape (`ClipPayload`) is unchanged.

## What the user sees

- **Preview (1.3 confirm):** a line above the excerpt: "This is the video's transcript." When the
  body is longer than the gateway keeps (16,384 characters for a web clip — `BODY_MAX_PROSE`
  upstream), add: "Nimbus keeps the first 16,384 characters (about the first 20 minutes)."
- **Popup and toast result:** "Saved the video's transcript to Nimbus." / "Updated the video's
  transcript in Nimbus." replace the generic lines when `transcript` is set.
- **Capture can now take up to ~5 s** on a video page. The popup already shows "Clipping…"; the
  hotkey shows its toast when done, as today.

## Mechanics

- `__nimbusCapture` becomes `async` (returns a `Promise<CaptureResult>`).
  `chrome.scripting.executeScript` resolves a returned promise in Chrome and Firefox MV3; the
  `runCapture` seam is unchanged otherwise. The 5 s waits are the only new latency.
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
  - YouTube: panel already open (read, no click, no close), button → segments appear → read →
    close; segments in batches (settles); no button; timeout; the newer segment layout;
  - track mode restored on success, error and timeout;
  - order: watch page with full shape → transcript; article page with captioned video → article;
    no article + captioned video → transcript; nothing → bookmark.
  jsdom has no `TextTrack` loading, so the track code reads through a small seam (mode, readyState,
  cues) that tests fake.
- `buildClipPayload` strips `transcript`; the preview lines; the result lines.
- **e2e (Chromium):** a fixture page with a `<video>` and a same-origin `.vtt` track, saved
  through the panel's Save (the path `capture-shape.e2e.ts` uses), asserting the wire body is the
  cue text and the track's mode is restored. A second fixture mimicking the YouTube DOM cannot
  run on `youtube.com`, so the YouTube path stays a `development.md` manual step, labelled with
  that reason.

## Docs

`docs/architecture.md` (a "Video transcripts" section: the owner's loading rule, detection order,
bounds), `CLAUDE.md` (`src/capture/` layout), `ROADMAP.md` (the transcripts bullet becomes the
remaining iframe-player work), `CHANGELOG.md`, `docs/development.md` (manual YouTube steps: a
video with a transcript, one without, the panel already open, the 16,384 notice),
`store/privacy-policy.md` if it describes what capture reads.

## Stated bounds

- YouTube's markup can change; the transcript then silently falls back to today's result until
  the selector table is updated.
- A YouTube video with transcripts disabled, or captions only in the player (no transcript
  button), gets no transcript.
- The gateway keeps the first 16,384 characters.
- Cross-origin caption files without CORS cannot be read.
