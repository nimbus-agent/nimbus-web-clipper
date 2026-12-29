# Checklists: clipping a page

How to read these steps: [Development](../development.md#how-to-read-the-checklists).

## Manual verification — Slice 1 (pair and clip)

Prereq: a Nimbus gateway running with `NIMBUS_HTTP_PORT` set; run `nimbus clip pair`
to get a code.

1. **Pair:** popup → **Options** (the page opens in a new tab and the popup is gone) →
   enter `http://127.0.0.1:<port>` + the code → "Paired as …".
   - Wrong code → "Code wrong or expired".
   - Non-loopback URL → "Enter a 127.0.0.1 / localhost URL".
2. **Clip article:** open a news/blog article → popup → add a tag → Clip page →
   "Saved to Nimbus". Re-clip → "Updated in Nimbus".
3. **Clip selection:** select text → Clip selection → "Saved to Nimbus".
4. **Bookmark fallback:** open an app page that has rendered no text at all (an
   empty shell) → Clip page (with *Readable* selected) → "Saved as a bookmark". An
   app page that does have text saves it instead — see
   [Hard pages](./clip-content.md#manual-verification--hard-pages).
5. **Restricted page:** on chrome://extensions → Clip page → "Nimbus can't clip
   browser system or store pages."
6. **Offline:** stop the gateway → Clip page → "Can't reach Nimbus".
7. **Search:** in Nimbus, `nimbus search` for a word in the clip → it appears.
8. Repeat 1–4 in Firefox.

### Never-clip-twice (1.1)

1. Clip an article from the popup, close the popup, and open it again on the
   same page. Under the title it says "You clipped this just now." and the
   first button reads **Update clip**; pressing it reports "Updated in Nimbus."
   **(not yet automated — a Playwright-opened popup is its own active tab, a `chrome-extension://` page, so the lookup never fires there)**
2. Open the popup on a page a connector indexed (for example a GitHub pull
   request on a gateway with GitHub configured). It says "Already in Nimbus
   from GitHub, updated …" and the button still reads **Clip page**.
   **(not yet automated — a Playwright-opened popup is its own active tab, a `chrome-extension://` page, so the lookup never fires there)**
3. Open it on a page Nimbus has never seen, on an unpaired browser, and with
   the gateway stopped. In all three the line is absent and clipping works as
   before. **(not yet automated — a Playwright-opened popup is its own active tab, a `chrome-extension://` page, so the lookup never fires there)**

## Manual verification — Slice 3 (offline retry queue)

Prereq: paired (Slice 1). To force the transient path, stop the gateway (or point
the Options origin at an unused port) so clips fail with "Can't reach Nimbus".

1. **Queue on failure:** with the gateway stopped, Clip page → status reads
   "Saved offline — will sync when Nimbus is back."; the popup shows a "Waiting to
   sync (1)" section and the toolbar badge shows `1`.
2. **Dedup:** re-clip the same page → still one entry (payload replaced), badge `1`.
   Clip a second page → badge `2`, two rows.
3. **Auto-drain:** start the gateway and wait ~1 min (or reopen the popup) → the
   queue drains, the section hides, the badge clears.
4. **Manual retry:** queue some clips offline, start the gateway, open the popup,
   press **Retry all** (and a per-row **Retry**) → those entries sync and disappear.
5. **Remove:** press a row's **Remove** → the entry is dropped; badge decrements.
6. **Unpaired backlog:** with entries queued, unpair (Options) → the badge still
   shows the backlog; entries don't drain until re-paired.
7. **Restart persistence:** queue offline, then disable+enable the extension (or
   restart the browser) → the queue and badge survive; it drains when the gateway
   returns.
8. **Not-queued errors:** while paired but mid-session token loss (or a 400) → the
   clip reports its error and is **not** queued.
9. Repeat 1–5 in Firefox.
10. While offline, queue 50 distinct URLs. Save one again → no warning. Save a
    new URL → the popup names the oldest clip removed. The panel and quick-clip
    toast report the removal without exposing another page's title.

## Manual verification — Quick clip (context menu + hotkeys)

Prereq: paired (Slice 1), gateway running. Reload the extension after building so
the context menus are re-registered.

1. **activeTab grant (do this first).** On a normal `https://` article, clip via the
   **context menu** (right-click → "Clip page to Nimbus") and then via the
   **hotkey** (`Alt+Shift+D`). Both must show the "Saved to Nimbus." toast. If
   either shows *"Nimbus can't clip browser system or store pages."* on an ordinary
   page, the `activeTab` grant did not apply for that entry point and `tab.url` came
   back empty — the manifest declares `activeTab` but deliberately not `tabs`, so
   this is the one thing unit tests (which fake `chrome.tabs.query`) cannot catch.
2. **Context menu — page:** right-click a page (no selection) → "Clip page to
   Nimbus" and "Show related in Nimbus" are offered → click
   the first → "Saved to Nimbus." toast; re-clip → "Updated
   in Nimbus.". Confirm it also lands in Nimbus (`nimbus search`).
3. **Context menu — selection:** select text → right-click → "Clip selection to
   Nimbus" → toast; the clipped body is the selection, not the whole article.
4. **Hotkeys:** `Alt+Shift+D` clips the page; with text selected, `Alt+Shift+S`
   clips the selection. Both show the same toasts.
5. **Nothing selected:** press `Alt+Shift+S` with no selection → "Select some text
   first." — nothing is sent to the gateway.
6. **Offline:** stop the gateway → quick-clip → "Saved offline — will sync when
   Nimbus is back." toast; the toolbar badge shows the pending count; restarting the
   gateway drains it (Slice 3 behaviour is unchanged).
7. **Unpaired:** unpair in Options → quick-clip → "Pair a browser first (Options)."
8. **Restricted page:** on `chrome://extensions` (no page script possible) →
   `Alt+Shift+D` → no toast; the toolbar badge flashes `!` for ~1.5s and then
   **returns to the queue count** (queue something offline first to see it restore
   to a number rather than blank).
9. **Toast lifecycle:** clip twice quickly → a single toast (not two stacked), its
   dismiss timer reset; the toast never appears in the page's own DOM tree
   (Shadow DOM) and does not shift page layout.
10. **No duplicate menus:** reload the extension a few times → each Nimbus
    item still appears only once in the context menu.
11. **Clicked tab wins:** open two windows; with window B focused, right-click a page
    in window A → the clip and its toast belong to the page in window A.
12. Repeat 1–10 in Firefox (`about:debugging` → reload the temporary add-on; check
    the shortcuts in about:addons → Manage Extension Shortcuts).

## Manual verification — Gateway rate limiting

Prereq: paired (Slice 1), gateway running. The gateway caps `POST /v1/clips` at
20 requests/min on a sliding window; the rate bucket is global across all
paired devices.

1. **Burst clip:** clip 25 distinct pages in under a minute.
2. **Queued responses:** the first ~20 save normally ("Saved to Nimbus"); the
   rest show "Nimbus is busy — queued, will retry shortly." in the popup
   status line and quick-clip toast; the popup queue section shows "Nimbus is
   busy" above those entries.
3. **Auto-drain:** the badge stops growing; the queue drains on its own within
   ~1–2 minutes, with no burst of failures in the gateway's audit log.
4. **Manual retry during pause:** with the queue paused (popup shows "Nimbus
   is busy"), press **Retry all** → it attempts immediately rather than
   waiting for the rate-limit pause to expire.

Note: When dev-loading the unpacked extension (not a store-shipped zip),
Chrome's 30-second minimum on alarm delays does not apply; retry timing
observed in dev mode will differ from the computed Retry-After. Verify pacing
with a shipped extension or configured interval for production accuracy.

## Manual verification — Show what leaves (1.3 / C4.2)

Prereq: paired, and a gateway you can watch the request log of (or a proxy) —
several steps assert that **nothing was sent**, which only the gateway side can
confirm.

The clip preview (popup):

1. On an article page, open the popup and press **Clip page**. The payload
   appears *before* anything is sent: Title, URL, Mode, Tags, and a body
   excerpt with a length. Confirm the gateway logged **no** request yet.
2. Press **Cancel** → still nothing sent, and the popup is usable again (you
   can immediately clip once more).
3. Press **Clip page** → **Send**. Exactly one clip lands, and the status
   reports it as before.
4. Type tags first, then clip → the preview lists those tags. With no tags it
   reads **none**, not a blank.
5. On a long article, check the excerpt is cut but the reported length is the
   **whole** body — the number is bigger than the text shown.
6. Repeat 1 and 3 with **Clip selection**: the preview says `selection` and
   shows the selected text.
7. Confirm the preview contains no token: DevTools → inspect the popup DOM.

The off switch:

8. Options stage 4 → uncheck **Show me the payload before sending…**. Reopen
   the popup and clip → it sends straight away, as it did before this slice.
9. Re-check it → the preview is back. Reload Options and confirm the checkbox
   still reflects the stored value.

The fetch preview (panel) — this one has **no** off switch:

10. On a fetchable-but-not-indexed item (see [Targeted fetch](./panel.md#manual-verification--targeted-fetch-c31)),
    open the panel and press **Fetch this from …**. The panel names Service,
    Type and Address. Confirm the gateway logged **no** `/v1/items/fetch`.
11. Press **Cancel** → nothing sent, **and the Fetch button still works**.
    Press it again → the preview reopens.
12. Press **Send** → exactly one fetch, then the re-resolve, as before.
13. Force a `rate_limited` outcome and press **Try again** → it opens a fresh
    preview rather than re-sending, and step 12's behaviour repeats.
14. Repeat 1, 3, 10 and 12 in Firefox.

## Manual verification — Tag memory

1. <!-- e2e:tag-memory --> After clipping a few pages with tags from the
   popup, open the popup again: the tags you used appear as chips under
   **Tags**, most recent first. Type a few letters: only matching chips stay.
   Click one: it fills the field. Then open Options, stage 4, click **Forget
   tag history**: the status reads "Tag history cleared." and a reopened popup
   shows no chips. **[The e2e seeds the history from the service worker rather
   than recording it from a clip.]**
2. Not yet automated: clip a page with tags from the real popup, then reopen
   it: those tags are suggested. A clip sent by the hotkey or right-click menu,
   or the panel's *Save a copy*, records nothing. Repeat in Firefox: a popup
   clip's tags are suggested, and *Forget tag history* reports cleared.
