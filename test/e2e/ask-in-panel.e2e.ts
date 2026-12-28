/**
 * Covers `docs/manual-verification/briefs.md` → "Manual verification — Ask about this page in
 * the panel (1.1)", step 1 (id ask-panel-1).
 *
 * The whole chain against the mock: the panel's suggestion and Ask (real,
 * trusted clicks), the worker capturing the panel's own tab, the create and
 * the feed on the wire, the worker's poll loop (the mock answers `running`
 * once first), the panel's local poll, and the report in the panel. And the
 * one property no unit test can see across two surfaces: an open brief page
 * is not touched by a panel run — nothing is broadcast to it.
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";
import type { FedBriefCreate, FedBriefSource } from "../../scripts/screenshots/gateway-fixtures.ts";
import { togglePanel } from "./helpers.ts";

export const COVERS = ["ask-panel-1"] as const;

test("asks about the panel's page and answers in the panel, leaving the brief page alone", async () => {
  const created: FedBriefCreate[] = [];
  const fed: FedBriefSource[] = [];
  const h = await launchExtension({
    scenario: {
      onBriefCreate: (b) => created.push(b),
      onBriefSource: (s) => fed.push(s),
      briefRunningPolls: 1,
    },
  });
  try {
    // An open brief page, to prove the panel's run never lands on it.
    const briefPage = await h.context.newPage();
    await briefPage.goto(`chrome-extension://${h.extId}/brief.html`);
    const briefState = await briefPage.locator("#state").textContent();

    const page = await h.context.newPage();
    const url = `${h.origin}/sample`;
    await page.goto(url);
    await page.bringToFront();
    const title = await page.title();
    await togglePanel(h.sw, url);

    const section = page.locator("details.nimbus-ask");
    await expect(section).toHaveCount(1);
    await section.locator("summary").click();
    const suggestion = section.locator('[data-ask="suggest"]').first();
    const question = (await suggestion.textContent()) ?? "";
    await suggestion.click();
    await expect(section.locator('[data-ask="question"]')).toHaveValue(question);
    await section.locator('[data-ask="ask"]').click();

    // The report arrives in the panel after the worker's and the panel's polls.
    await expect(section.locator(".brief__banner")).toBeVisible({ timeout: 15_000 });
    await expect(section.locator('[data-ask="again"]')).toHaveText("Ask another");

    // On the wire: one create declaring exactly this page, index search off,
    // and one feed carrying the page's text.
    expect(created).toHaveLength(1);
    expect(created[0]?.useIndex).toBe(false);
    expect(created[0]?.sources).toEqual([{ url, title }]);
    expect(fed).toHaveLength(1);
    expect(fed[0]?.url).toBe(url);
    expect(fed[0]?.body).toContain("Local-first software keeps your data on your own machine");

    // The brief page shows exactly what it showed before.
    await expect(briefPage.locator("#state")).toHaveText(briefState ?? "");
  } finally {
    await h.close();
  }
});
