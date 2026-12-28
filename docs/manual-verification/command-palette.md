# Checklists: the command palette

How to read these steps: [Development](../development.md#how-to-read-the-checklists).

## Manual verification — Command palette (3.1)

The palette opens on `Alt+Shift+K` (the `open_palette` command). The e2e suite
cannot fire `chrome.commands`, so it injects `palette.js` from the service
worker the way `showPalette` does, with the `PaletteInit` the worker would
build. Keys and clicks it sends are trusted input.

1. <!-- e2e:palette-1 --> On a recognised page, open the palette. The input has
   focus, the lane rows appear above *Related items*, *Clip page* and *Clip
   selection* once resolve lands, and typing filters them. A filter that
   matches nothing leaves one disabled *No matching actions* row.
2. <!-- e2e:palette-2 --> Arrow to a lane row and press Enter. The palette
   closes, the panel opens, and that lane is already asked and answers.
3. <!-- e2e:palette-3 --> With the panel already open and a word selected on
   the page, run the glossary row. The open panel gets the term; it is not
   re-injected (which would close it).
4. <!-- e2e:palette-4 --> On an ambiguous page, pick a candidate in the panel,
   then open the palette. Lane rows are offered (not *Pick the item in the
   panel*) and run against the picked item.
5. <!-- e2e:palette-5 --> With the panel and palette both open, press Esc. Only
   the palette closes.
6. <!-- e2e:palette-6 --> Click a row (for example *Related items*). It runs,
   and the click did not first take focus away and close the palette.
7. <!-- e2e:palette-7 --> Run *Clip page*. The palette closes and the page is
   ingested.
8. <!-- e2e:palette-8 --> Select text, open the palette and run *Clip
   selection*. The clip carries the selected text, not an empty selection.
9. <!-- e2e:palette-9 --> Press Tab: the palette closes. Reopen it and focus a
   page element: it closes and the page element keeps focus, with no error from
   the host being removed while focused.
10. **(human — a real shortcut binding)** On a fresh Chrome profile and a fresh
    Firefox profile, load the build and check `Alt+Shift+K` is bound (chrome
    ://extensions/shortcuts, `about:addons` Manage Extension Shortcuts) and
    opens the palette.
11. **(human — real sites with their own shortcuts)** On GitHub, Jira and
    Confluence, press `Alt+Shift+K`. It reaches the extension and not the
    site. If it collides, change the suggested key before release.
12. **(human — contenteditable selection behaviour)** Select text inside a
    contenteditable (a GitHub comment box, a Jira description editor), open
    the palette and run *Clip selection*. The selection survives and is
    clipped.
13. **(human — a real click into page text)** Select some text, open the
    palette, then click into plain page text elsewhere (or drag a new
    selection). The palette closes, and the new caret or selection is the one
    left on the page: the old selection is not restored over it. A real click
    on non-focusable text blurs the input with a null `relatedTarget`, the
    `dismiss` path that restores the saved selection, so this checks that the
    restore never undoes the user's own click.
14. **(covered by unit tests — not e2e)** Command routing (`open_palette` to
    the palette, not the panel) and the restricted-page badge: on a
    `chrome://` page the toolbar badge flashes and nothing is injected.
15. **(human — the activeTab grant from a real shortcut)** On a site you have
    NOT granted page access to, press `Alt+Shift+K` and choose *Ask about this
    page*. The brief page opens in a new tab with that page ticked and the
    question box open and focused. Type a question: the preview names the page.
    Switch to another tab and back: the box is still open and focused. Run the
    question: the page is captured although the site was never granted. Then
    navigate the original tab to a different site that ALSO has no page-access
    grant (a granted one keeps the tab readable) and reload the brief page:
    the page is no longer ticked and the "can't be read any more" notice shows.
    Do this in Chrome and in Firefox. (Playwright cannot press a `commands` key,
    and injection grants no `activeTab`.)
16. **(human — a real federation peer)** On a gateway with a teammate paired
    (`nimbus team pair`), open the palette on any page — a recognised one and
    one no recogniser knows — and choose *What has my team been doing?*. The
    panel opens with that lane expanded, listing each teammate by name (or "A
    paired teammate") with their pull requests, tickets and incidents, and no
    links; a busy group ends "and N more". (The gateway asks only the namespaces
    it has learned, so run one `--namespace` federation query at the terminal
    first.) On a gateway with no teammate paired, the lane shows "no paired peers
    — run `nimbus team pair`" exactly once, and no "No activity" line. On a
    gateway that does not serve `huddle`, the row is absent. (Federation needs a second, paired gateway, which neither the mock
    nor CI has.)
17. <!-- e2e:excellence-lane --> On a page no recogniser knows, open the palette
    on a gateway that publishes `excellence` and choose *How are my services
    doing?*. The panel opens with that lane expanded, showing Services, Recent
    change, DORA, Flags and Incidents sections (a section the gateway could not
    answer shows its one-line reason instead), and nothing was sent but an empty
    body. On a gateway that does not publish `excellence`, or whose roster
    cannot be read, the row is absent. The real payload needs a live gateway,
    which the mock stands in for.
18. **(human — a real federation peer)** With a teammate paired, select a resource
    id on any page — one their Nimbus mentions, and one it does not — right-click,
    and choose *Is this resource still used?*. The panel opens with *Is “<id>”
    still used?* expanded: "Still in use." with their name and how many days ago,
    or "No teammate has mentioned it lately." with the window and the "hint, not
    proof" line — and no button or link either way. Repeat from the palette
    (`Alt+Shift+K`; the row sits after the page's own lanes, hinted "Asks your
    paired teammates"). Select "my bucket": the lane refuses it and nothing is
    sent. With no teammate paired: "Can't tell." and "no paired peers — run
    `nimbus team pair`". With the panel closed, the right-click still opens it with
    only that lane (no Definition lane). Do this in Chrome and in Firefox.
