# Checklists: videos, hard pages and PDFs

How to read these steps: [Development](../development.md#how-to-read-the-checklists).

## Manual verification — Video transcripts

Prereq: paired. The YouTube steps (2–10) are **(not yet automated — CI cannot
reach youtube.com; a suite would need a recorded copy of YouTube's watch-page
markup, which goes stale as fast as the selectors do)**. When one fails because
YouTube changed its markup, the fix is the `YT_SELECTORS` table in
`src/capture/youtube-transcript/panel.ts`, with the new check date.

Before the steps below, and before every release, run `bun run check:youtube`
(`scripts/check-youtube-live.mjs`; add `-- --channel=chromium` for the other
headless mode, and run each a few times: YouTube serves more than one layout).
It runs the reader itself against a live watch page in a headless Chromium and
covers the default read of steps 2 and 5, a re-clip, and a research brief
reading an open panel. It does not load the extension, so the popup wording,
the preview and Firefox stay with the steps below. It found, on 2026-12-25,
that YouTube had moved the transcript to another panel and every YouTube clip
was a bookmark.

1. <!-- e2e:video-transcript --> On a page whose only content is a `<video>`
   with a same-origin captions `<track>` (no article text), clip the page: the
   clip is `article` mode and its body is the cue text, with no VTT markup
   (`<v Speaker>` and the like are gone); the wire body carries no `transcript`
   field; afterwards the track's `mode` is back to `disabled`. **[The e2e saves
   through the panel's Save a copy (Playwright cannot clip from the popup), on
   the mock gateway's `/sample-video` fixture, in Chromium only; the preview's
   and the popup's transcript wording are covered by unit tests.]**
2. On a YouTube video that has a transcript, with the description collapsed
   and the transcript panel closed, click **Clip page** in the popup: the
   buttons stay disabled while the status reads "Clipping…" (a few seconds at
   most); the transcript panel opens and closes again and the description
   collapses again by itself; the result reads "Saved the video's transcript to
   Nimbus." and the item's text in Nimbus is what is said in the video, in
   paragraphs, with no timestamps. Clip again: "Updated the video's transcript
   in Nimbus.", with no 5 s wait — a re-clip of the same video in the same tab
   accepts the panel's segments it read last time. With preview on, the preview says "This is the video's
   transcript." and the Mode row reads `article (transcript)`.
3. Collapsed description: before clipping, check in DevTools that
   `#description #expand` has a non-zero size; right after it is clicked, the
   **Show transcript** button (`ytd-video-description-transcript-section-renderer
   button`) is present and laid out. If the button only appears later, the
   capture finds none and saves a bookmark — that is a selector or timing fix.
4. Segment selector: in DevTools, inside the open transcript panel, check which
   of the two segment selectors matches — the newer layout's
   `transcript-segment-view-model .ytAttributedStringHost` (the one live on
   2026-12-25) or `ytd-transcript-segment-renderer .segment-text` (last seen
   live on 2026-12-15); if neither matches, update the table. Note the panel's
   `target-id` too: `PAmodern_transcript_view`, none ("In this video") or
   `engagement-panel-searchable-transcript`.
5. With the transcript panel already open before clipping: the clip reads it,
   and the panel stays open afterwards.
6. A video with no transcript (transcripts disabled, or captions only in the
   player): the clip is a bookmark — "Saved as a bookmark." — not the page's
   comments or recommendations, in both the Readable and the Full page shape.
7. A long video (an hour or more): the preview carries "Nimbus keeps the first
   16,384 characters (about the first 20 minutes)." and its excerpt line ends
   "All of it is sent; Nimbus keeps the first 16,384."
8. In the same tab, clip one video, then click through to another video and
   clip again: the second clip is the **second** video's transcript, not the
   first one's and not a bookmark. YouTube may reuse the panel's segment
   elements between videos; if it does, the capture sees no new segments and
   saves a bookmark. Check the address too: with preview on, the second clip's
   URL row is the second video's address (`?v=` its own id), and so is the
   Nimbus item's — never the first video's, even if YouTube left the first
   video's `<link rel=canonical>` or `og:url` in the head.
   With the panel left **open**: clip one video, reopen its panel by hand,
   click through to another video with the panel still showing the first
   video's segments, and clip: the first video's text is never saved as the
   second's (the clip waits for the second video's segments, or saves a
   bookmark). This holds only for segments a clip has read in this tab: a panel
   opened by hand on the first video, never clipped, and carried open to the
   second, cannot be told apart from the second's (a stated bound) — note what
   YouTube does to the open panel on that navigation.
9. Open a video's transcript panel by hand, close it, then clip (with no
   earlier clip of that video in the tab): this is a stated bound — the
   segments the panel still holds were not read by a clip, so they count as
   stale, and the clip may wait about 5 s and save a bookmark. Note whether it
   does; if YouTube re-renders the segments on reopening, the clip is the
   transcript.
10. Watch whether YouTube **replaces** the transcript panel element while it
    loads (in DevTools, keep a reference to the panel and check `isConnected`
    after the segments appear). If it does, a clip must still finish well within
    5 s and save the transcript — the wait watches the panel's parent too, so a
    swapped panel is followed. Separately, click through to the next video
    while a clip waits: nothing is saved under the first video's address — the
    result is the new page's bookmark (or, from the panel's Save, "You've moved
    on — this panel is still about the page you opened it on.")
11. Open three YouTube videos in tabs, none with the transcript panel open, and
    ask a research brief over them from **Brief from open tabs…**: no tab's
    transcript panel opens and nothing in those tabs is clicked; a tab whose
    panel you had opened by hand before asking is read. **(not yet automated —
    CI cannot reach youtube.com)**
12. Repeat step 2 in Firefox. **(not yet automated — the e2e harness drives
    Chromium only)**
13. <!-- e2e:video-transcript-lang --> With Transcript language set to Hebrew,
    clip `/sample-video-multilang`: the clip is the Hebrew captions, its
    language is `he`, and each track's `mode` is back as found. **[The e2e
    sets the preference through extension storage and saves through the panel's
    Save a copy, in Chromium only.]**
14. **(human-only)** On a live YouTube video with a second caption language,
    and Transcript language set to that language: note which panel the
    transcript opens in. In the panels live on 2026-12-25 (the newer one and
    "In this video") there is no language menu inside the panel, so the clip
    is in the language YouTube shows, the panel is closed again, and nothing
    else on the page has moved: no settings list is left open. Only if YouTube
    shows the older panel, with a language menu in its footer: the clip is in
    the wanted language; the menu and the panel are back as found; a re-clip
    of the same video works; and with the panel already open, it stays open in
    its language.

## Manual verification — Hard pages

Prereq: paired. Default (Readable) capture shape.

1. <!-- e2e:hard-pages --> Clip each page of the hard-pages corpus: a plain
   article, and a blog post inside a `<main>` beside a related-posts sidebar,
   save the article, without the sidebar; an app shell with a long link sidebar,
   and an admin console whose only real paragraph is its legal footer, save their
   `<main>` — without the sidebar, without the footer — and the confirm step
   reads "No article found on this page. This is the page's main section." with
   the Mode row `article (main section)`; a dashboard with no marked section, a
   page whose `<main>` is thin, and one whose `<main>` is hidden each save the
   page's visible text ("… This is all of the page's visible text, menus
   included.", `article (whole page)`), never the hidden text; a page that
   renders its article a moment after the clip starts saves that article, and
   an app whose menu renders first and whose `<main>` fills in late saves the
   `<main>` once it has — in both, the content lands well after the capture was
   called, so only the settle wait saw it; an empty app shell saves the bookmark,
   whose body is the page's description. Three pages built from web components:
   a console whose `<main>` sits in an open shadow root saves that `<main>`,
   without its nav; an app with no `<main>` saves the page's visible text, its
   shadow text and the paragraph its slot places included and the light child no
   slot renders left out; a page with a widget in a closed shadow root saves its
   light text, never the closed root's. Three pages built from frames: a
   frameset console of a nav frame and a content frame saves both frames' text
   (the page's visible text), never its `<noframes>` fallback; an app whose
   `<main>` sits in a same-origin `srcdoc` iframe saves that `<main>`, without
   the top page's sidebar; a page embedding a frame from another origin (the mock
   gateway as `localhost`) saves its own text, never the frame's, once the frame
   is seen on screen. The wire body never carries `fallback`,
   and the run prints `capture success N/M`, naming any fixture that failed.
   **[The e2e saves through the panel's Save a copy (Playwright cannot clip from
   the popup) on the mock gateway's `/hard/<slug>` fixtures, in Chromium only;
   the popup's and the shortcut toast's wording are covered by unit tests.]**
2. On a real internal tool with no article — an admin console, a homegrown wiki
   page in an app shell, a dashboard — click **Clip page** in the popup: with
   preview on, the confirm step names the part it is about to send (main section
   or whole page) and the excerpt is the page's content, not its loading
   skeleton; the result reads "Saved the page's main section to Nimbus." or
   "Saved the page's text to Nimbus.", and clipping again reads "Updated …".
   Reload the page and clip at once, while it is still rendering: the clip waits
   (at most about 3 s) and saves the rendered content. Clip a real news article
   or blog post: it saves the article, with no notice and no wait, as before.
   Repeat in Firefox. **(human — needs a real internal tool, which CI cannot
   reach)**
3. On a page that keeps changing (a live clock or a ticker) with little text,
   clip with the hotkey: the toast arrives about 3 s later, once, with the page's
   text; on a page with an article, the toast arrives at once, as before.
   **(not yet automated — a suite would need a fixture that mutates without end
   and a timing assertion loose enough not to flake on a shared runner)**
4. **(human — the e2e harness is Chromium only)** In Firefox, with the mock
   gateway running (`bun run mock-gateway`), open `/hard/frameset-console` and
   `/hard/iframe-app` on it and click **Clip page** with preview on: the confirm
   step reads "whole page" (`article (whole page)`) for the frameset, with
   `CONTENT-MARK` and `NAV-MARK` in the excerpt, and "main section"
   (`article (main section)`) for the iframe app, with `MAIN-MARK` in the excerpt
   and no `SIDEBAR-MARK`. Then open `/hard/cross-origin-frame` and clip it the
   same way once its embedded widget shows `FOREIGN-MARK`: the excerpt has
   `PAGE-MARK` and never `FOREIGN-MARK`. That frame is the mock gateway as
   `localhost`, a host the extension holds permission for, so Firefox can hand
   the content script its document; only the origin check keeps it out. Firefox
   reads a frame's document through Xray wrappers, which this step is the only
   check of.

## Manual verification — PDF capture

Needs gateway v12.8.0 or later (Nimbus#2432) and a browser with the `pdf`
scope (`nimbus clip scopes`). Steps 1–8 are "not yet automated — Playwright cannot
clip from the popup or press a hotkey"; steps 9–12 are human-only, because no e2e
can drive a PDF viewer.

1. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   open a public PDF in Chrome and click **Clip page**: the status reads "Saved
   PDF text to Nimbus (N pages)." and the button becomes **Update clip**. Clip it
   again: "Updated PDF text…". With the preview on, a confirm shows the URL first.
   With the hotkey, the toast says the same.
2. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   open an arXiv `/pdf/<id>` URL in Chrome and in Firefox. Chrome clips as above.
   In Firefox Clip page shows the old error and a **Clip as PDF** button (click it
   and the clip proceeds); Clip selection shows the old error only. The Firefox hotkey shows only the toolbar badge.
3. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   a PDF behind a sign-in: "This PDF needs a sign-in." followed by "Saved as a
   bookmark."
4. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   a scanned PDF: "This PDF has no text to read (it may be a scan)." plus the
   bookmark line.
5. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   against an older gateway (no route): "Your Nimbus doesn't read PDFs yet —
   updating it adds PDF text." and a bookmark.
6. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   without the `pdf` scope: the line says Nimbus needs the pdf permission and the
   popup shows the `nimbus clip scopes` command; the hotkey toast tells you to use
   the toolbar button. A bookmark is saved either way.
7. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   open a local `file:` PDF and clip: "Nimbus can only clip PDFs from the web, not
   ones saved on this computer." Nothing is saved. **Clip selection** on a web PDF
   says to use Clip page.
8. Not yet automated — Playwright cannot clip from the popup or press a hotkey:
   clip a slow PDF (one that takes over 25 s to download) in Chrome and in
   Firefox. Expect the timeout line ("Nimbus didn't answer in time — the PDF may
   still be saved; check again in a minute.") and the item to appear in Nimbus
   shortly after. Chrome stops a service worker whose `fetch()` takes over 30 s,
   so the client gives up at 25 s; Firefox event pages have their own idle rules,
   so record what happens there.
9. **(human — no e2e can drive a PDF viewer)** In Chrome, open a public PDF and
   open the panel (the panel hotkey or the ambient cue). Click **Save**: a
   confirm shows the PDF's URL; click **Send** and the header re-resolves to a
   saved copy ("Update this copy" from then on). Check the item in Nimbus holds
   the PDF's text, not the URL.
10. **(human — no e2e can drive a PDF viewer)** In Chrome on a PDF tab, open the
    command palette and run the clip: the toast says the PDF text was saved, as
    the hotkey does. On a local `file:` PDF the palette's clip says only web PDFs
    can be clipped and saves nothing.
11. **(human — no e2e can drive a PDF viewer)** On a PDF behind a sign-in, Save
    from the panel: the panel says the PDF needs a sign-in and that it saved a
    bookmark, and stays on that line. Without the `pdf` scope, Save shows the
    `nimbus clip scopes` command.
12. **(human — no e2e can drive a PDF viewer)** The `isTrusted` check. With the
    panel open on a PDF tab, run a synthetic `.click()` from DevTools on the
    panel's Save, then on the confirm's Send: nothing happens and nothing is
    sent. A real click works. This is the one condition of the content-script
    exception only a real Chrome PDF viewer can prove. In Firefox the panel and
    the palette do not open on its PDF viewer; that is unchanged.
