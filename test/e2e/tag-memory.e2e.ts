/**
 * Covers `docs/manual-verification/clipping.md` → "Manual verification — Tag memory", the
 * suggest-and-forget step (id tag-memory).
 *
 * COVERS `tag-memory`: a seeded tag history shows as chips under the popup's
 * Tags field, typing narrows them, a click fills the field, and Options'
 * "Forget tag history" empties the store so a reopened popup shows none.
 *
 * What this suite does NOT prove: recording from a real popup clip —
 * Playwright cannot clip from the popup (its active tab would be the popup
 * page itself), so the store is seeded from the worker instead.
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";

export const COVERS = ["tag-memory"] as const;

test("recent tags are suggested, narrowed, picked, and forgotten from Options", async () => {
  const h = await launchExtension();
  try {
    await h.sw.evaluate(async () => {
      await chrome.storage.local.set({
        "tag-history": { v: 1, tags: ["runbook", "Runway", "design"] },
      });
    });
    const popupUrl = `chrome-extension://${h.extId}/popup.html`;
    const popup = await h.context.newPage();
    await popup.goto(popupUrl);
    const chips = popup.locator("#tag-suggestions button");
    await expect(popup.locator("#tag-suggestions")).toBeVisible();
    await expect(chips).toHaveText(["runbook", "Runway", "design"]);

    await popup.locator("#tags").fill("Run");
    await expect(chips).toHaveText(["runbook", "Runway"]);

    await chips.filter({ hasText: "runbook" }).click();
    await expect(popup.locator("#tags")).toHaveValue("runbook, ");
    await popup.close();

    const fresh = await h.context.newPage();
    await fresh.goto(popupUrl);
    await expect(fresh.locator("#tag-suggestions button")).toHaveCount(3);
    await fresh.close();

    const options = await h.context.newPage();
    await options.goto(`chrome-extension://${h.extId}/options.html`);
    await options.locator("#forget-tags").click();
    await expect(options.locator("#forget-tags-status")).toHaveText("Tag history cleared.");
    expect(
      await h.sw.evaluate(
        async () => (await chrome.storage.local.get("tag-history"))["tag-history"],
      ),
    ).toBeUndefined();

    const reopened = await h.context.newPage();
    await reopened.goto(popupUrl);
    await expect(reopened.locator("#tags")).toBeVisible();
    // Storage calls complete in order, so once this read returns the popup's
    // own earlier read has resolved; the frame lets its render land.
    await reopened.evaluate(() => chrome.storage.local.get("tag-history"));
    await reopened.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    await expect(reopened.locator("#tag-suggestions")).toBeHidden();
    await expect(reopened.locator("#tag-suggestions button")).toHaveCount(0);
  } finally {
    await h.close();
  }
});
