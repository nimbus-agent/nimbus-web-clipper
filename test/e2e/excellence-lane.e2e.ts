/**
 * Covers `docs/manual-verification/command-palette.md` → "Manual verification — Command palette (3.1)",
 * the *How are my services doing?* step (palette step 17, the
 * `<!-- e2e:excellence-lane -->` step).
 *
 * COVERS step 1 (id excellence-lane): on an UNRECOGNISED page (no binding, no
 * recognition needed — the lane is summoned) whose paired gateway publishes
 * `excellence` in its roster, the palette offers the lane under its title;
 * choosing it invokes `POST /v1/agents/excellence` with an empty `{}` body —
 * never a service, team or window — and the panel renders the five typed
 * sections, asserting their titles (Services, Recent change, DORA, Flags,
 * Incidents). A roster that omits the lane, and a roster the gateway does not
 * serve, offer no such row.
 *
 * The fixture is the gateway WIRE shape (`AGENT_RUN_DONE_EXCELLENCE`, hand-mirrored),
 * so this proves the guard and view accept that mirror, not that the real
 * agent's payload still matches it. Playwright cannot fire `chrome.commands`,
 * so the palette opens through `openPalette` (helpers.ts).
 */
import { expect, type Page, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";
import {
  AGENT_RUN_DONE_EXCELLENCE,
  type Scenario,
} from "../../scripts/screenshots/gateway-fixtures.ts";
import { AGENT_LANES } from "../../src/shared/types.ts";
import { openPalette } from "./helpers.ts";

export const COVERS = ["excellence-lane"] as const;

const TITLE = "How are my services doing?";
const UNKNOWN_HOST = { recognition: { ok: false, reason: "unknown-host" } } as const;

const row = (page: Page, id: string) => page.locator(`#nimbus-palette-host [data-row-id="${id}"]`);

/** Loads the sample page and opens the palette on it, as the worker would for an unrecognised page. */
async function openOnSample(h: Awaited<ReturnType<typeof launchExtension>>): Promise<Page> {
  const page = await h.context.newPage();
  const url = `${h.origin}/sample`;
  await page.goto(url);
  await openPalette(h.sw, url, UNKNOWN_HOST);
  await expect(page.locator("#nimbus-palette-host")).toHaveCount(1);
  return page;
}

test("the palette offers the lane when the roster names it, and it renders the five sections", async () => {
  const invokes: { agent: string; body: unknown }[] = [];
  const scenario: Scenario = {
    agentRoster: { agents: [...AGENT_LANES], version: "11.30.0" },
    agentRun: AGENT_RUN_DONE_EXCELLENCE,
    onAgentInvoke: (agent, body) => {
      invokes.push({ agent, body });
    },
  };
  const h = await launchExtension({ scenario });
  try {
    const page = await openOnSample(h);
    const laneRow = row(page, "lane:excellence");
    await expect(laneRow).toHaveCount(1);
    await expect(laneRow).toContainText(TITLE);
    await laneRow.click();

    // excellence-lane: the palette is gone, the lane answered with typed sections.
    await expect(page.locator("#nimbus-palette-host")).toHaveCount(0);
    const lane = page.locator('[data-lane="excellence"]');
    await expect(lane).toHaveCount(1);
    const findings = lane.locator(".nimbus-findings");
    await expect(findings).toHaveCount(1);
    await expect(lane.locator("pre.nimbus-related__brief")).toHaveCount(0);
    const titles = findings.locator(".nimbus-findings__group-title");
    await expect(titles).toHaveText(["Services", "Recent change", "DORA", "Flags", "Incidents"]);
    await expect(findings).toContainText("checkout");
    await expect(findings).toContainText("new-checkout-flow");
    await expect(findings).toContainText("1.5 h median");

    expect(invokes).toEqual([{ agent: "excellence", body: {} }]);
  } finally {
    await h.close();
  }
});

test("a roster that omits the lane offers no row for it", async () => {
  const scenario: Scenario = {
    agentRoster: { agents: AGENT_LANES.filter((l) => l !== "excellence"), version: "11.30.0" },
  };
  const h = await launchExtension({ scenario });
  try {
    const page = await openOnSample(h);
    // Another summoned lane is offered, proving the roster was read.
    await expect(row(page, "lane:huddle")).toHaveCount(1);
    await expect(row(page, "lane:excellence")).toHaveCount(0);
    await expect(page.locator("#nimbus-palette-host")).not.toContainText(TITLE);
  } finally {
    await h.close();
  }
});

test("an unavailable roster offers no row for it", async () => {
  const h = await launchExtension();
  try {
    const page = await openOnSample(h);
    await expect(row(page, "clip-page")).toHaveCount(1);
    await expect(row(page, "lane:excellence")).toHaveCount(0);
    await expect(page.locator("#nimbus-palette-host")).not.toContainText(TITLE);
  } finally {
    await h.close();
  }
});
