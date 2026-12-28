/**
 * Covers `docs/manual-verification/panel.md` → "Manual verification — Capture as the last
 * resort (C3.2)", the full-page-vs-readable step (id capture-shape).
 *
 * The unit tests reach the page-side capture through jsdom; what only a real
 * Chromium gives is `innerText` (which skips `<script>` and `display:none`)
 * and a real Readability run that actually drops a sidebar. It asserts on the
 * wire: the clip is `mode: "article"` either way and the shape never travels.
 *
 * Playwright cannot clip from the popup (its active tab would be the popup
 * page itself), so the capture half goes through the panel's "Save a copy",
 * which reads the same stored default in the worker; the popup half checks
 * only that its choice is remembered.
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";
import type { FedClip } from "../../scripts/screenshots/gateway-fixtures.ts";
import { togglePanel } from "./helpers.ts";

export const COVERS = ["capture-shape"] as const;

test("the popup remembers the capture shape", async () => {
  const h = await launchExtension();
  try {
    const popupUrl = `chrome-extension://${h.extId}/popup.html`;
    const first = await h.context.newPage();
    await first.goto(popupUrl);
    await expect(first.locator('input[name="capture-shape"][value="readable"]')).toBeChecked();
    await first.locator('input[name="capture-shape"][value="full"]').check();
    await expect
      .poll(() =>
        h.sw.evaluate(
          async () => (await chrome.storage.local.get("capture-shape"))["capture-shape"],
        ),
      )
      .toBe("full");
    await first.close();

    const second = await h.context.newPage();
    await second.goto(popupUrl);
    await expect(second.locator('input[name="capture-shape"][value="full"]')).toBeChecked();
  } finally {
    await h.close();
  }
});

test("Save a copy sends the readable article or the whole page per the stored shape", async () => {
  const sent: FedClip[] = [];
  const h = await launchExtension({ scenario: { onClipIngest: (b) => sent.push(b) } });
  try {
    const page = await h.context.newPage();
    const url = `${h.origin}/sample-shape`;
    await page.goto(url);
    await page.bringToFront();

    const save = async () => {
      await togglePanel(h.sw, url);
      await page.locator(".nimbus-related__capture").click();
      await page.locator(".nimbus-related__fetch-send").click();
    };

    // Readable (the default): Readability drops the short sidebar.
    await save();
    await expect.poll(() => sent.length).toBe(1);
    const readable = String(sent[0]?.body);
    expect(sent[0]?.mode).toBe("article");
    expect(readable).toContain("Local-first software");
    expect(readable).not.toContain("SIDEBAR-MARK");
    expect(readable).not.toContain("SCRIPT-MARK");
    expect(readable).not.toContain("HIDDEN-MARK");

    // Full page: the sidebar is kept, script and hidden text are not.
    await h.sw.evaluate(() => chrome.storage.local.set({ "capture-shape": "full" }));
    await page.reload();
    await page.bringToFront();
    await save();
    await expect.poll(() => sent.length).toBe(2);
    const full = String(sent[1]?.body);
    expect(sent[1]?.mode).toBe("article");
    expect(sent[1]).not.toHaveProperty("shape");
    expect(full).toContain("Local-first software");
    expect(full).toContain("SIDEBAR-MARK");
    expect(full).not.toContain("SCRIPT-MARK");
    expect(full).not.toContain("HIDDEN-MARK");
  } finally {
    await h.close();
  }
});
