/**
 * Covers `docs/manual-verification/delivery.md` → "Manual verification — Pre-review on pull
 * requests (N8.1)".
 *
 * COVERS `prereview-brief`: on a recognised pull request, a gateway that
 * answers `POST /v1/prereview` with a brief renders a section headed
 * "Pre-review" carrying the size line and a co-change row whose example PR is
 * a link (through `findingLink`, the same path every typed answer uses).
 *
 * COVERS `prereview-scope-hint`: a 403 scope gap renders the quiet "needs a
 * separate grant" line, a disclosure holding the pasteable
 * `nimbus clip scopes … prereview` command, and a "Don't show this again"
 * button. Clicking it hides the section, and closing and reopening the panel
 * keeps it hidden — the dismissal was saved, not just painted away.
 *
 * COVERS `prereview-old-gateway`: a gateway without the route answers a bare
 * 404, and the section renders nothing at all — no heading, no error line.
 *
 * What this suite does NOT prove: a real gateway's brief, nor a real scope
 * refusal. It drives the mock, which answers whatever status and body a
 * scenario hands it — the caveat `deploy-readiness.e2e.ts` carries for its
 * own routes.
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";
import { PREREVIEW_BRIEF, type Scenario } from "../../scripts/screenshots/gateway-fixtures.ts";
import { GATEWAY_PATHS } from "../../src/shared/gateway.ts";
import { gotoRecognisedPage, togglePanel } from "./helpers.ts";

export const COVERS = ["prereview-brief", "prereview-scope-hint", "prereview-old-gateway"] as const;

/** githubRule's PR arm — the only recognition kind the section mounts on. */
const PR_PATH = "/acme/web/pull/482";

type Harness = Awaited<ReturnType<typeof launchExtension>>;

/** Declares the mock's bare loopback origin a self-hosted GitHub — the recipe
 *  `deploy-readiness.e2e.ts` gives the reason for. */
async function seedSelfHostedGithub(h: Harness): Promise<void> {
  await h.sw.evaluate(async (origin) => {
    await chrome.storage.local.set({ origins: [{ origin, product: "github" }] });
  }, h.origin);
}

/**
 * A harness whose mock counts `POST /v1/prereview` requests. A count is how a
 * test knows the section has mounted and asked before it asserts the section
 * is gone: the loading frame carries the heading, so "no heading" asserted
 * before the ask would pass without proving anything.
 */
async function launchCounting(scenario: Scenario): Promise<{ h: Harness; asks: () => number }> {
  let count = 0;
  const h = await launchExtension({
    scenario: {
      ...scenario,
      onRequest: (pathname) => {
        if (pathname === GATEWAY_PATHS.prereview) {
          count += 1;
        }
      },
    },
  });
  try {
    await seedSelfHostedGithub(h);
  } catch (err) {
    await h.close();
    throw err;
  }
  return { h, asks: () => count };
}

test("a brief renders under a Pre-review heading, with its size line and an example-PR link", async () => {
  const { h } = await launchCounting({
    prereview: { status: 200, body: { markdown: "", brief: PREREVIEW_BRIEF } },
  });
  try {
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, PR_PATH);
    await togglePanel(h.sw, url);

    await expect(page.locator(".nimbus-prereview__title")).toHaveText("Pre-review");
    await expect(page.locator(".nimbus-prereview__size")).toHaveText(
      "Changes 120 lines — larger than 70% of 30 comparable merged PRs (median 80 lines)",
    );
    const example = page.locator(".nimbus-prereview__cochange a", { hasText: "Rework docs" });
    await expect(example).toHaveAttribute("href", "https://github.com/acme/widgets/pull/9");
  } finally {
    await h.close();
  }
});

test("a scope gap shows the grant hint, and dismissing it keeps the section gone after reopening", async () => {
  const { h, asks } = await launchCounting({
    prereview: { status: 403, body: { required: "prereview", granted: ["clip", "briefs"] } },
  });
  try {
    // The harness pairs as "Mock Device", which `scopeCommand`'s SAFE_LABEL
    // refuses (the space) — so the hint would fall back to generic guidance.
    // A label it vouches for lets the pasteable command render.
    await h.sw.evaluate(async () => {
      const { connection } = await chrome.storage.local.get("connection");
      await chrome.storage.local.set({
        connection: { ...(connection as object), label: "mock-device" },
      });
    });
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, PR_PATH);
    await togglePanel(h.sw, url);

    const section = page.locator(".nimbus-prereview-section");
    await expect(section.locator(".nimbus-prereview__status")).toHaveText(
      "Pre-review needs a separate grant.",
    );
    const command = section.locator(".nimbus-prereview__grant code");
    await expect(command).toContainText("nimbus clip scopes");
    await expect(command).toContainText("mock-device");
    await expect(command).toContainText("prereview");

    await section.locator(".nimbus-prereview__dismiss").click();
    await expect(page.locator(".nimbus-prereview__title")).toHaveCount(0);

    // Close, then reopen fresh — NOT page.reload(): the mock answers that with
    // a 405 and it drops panel.js. The reopened panel asks again (the request
    // is always sent; only its rendering is suppressed), and once it has, the
    // section must clear rather than show the hint.
    const before = asks();
    await togglePanel(h.sw, url);
    await togglePanel(h.sw, url);
    await expect.poll(asks).toBeGreaterThan(before);
    await expect(page.locator(".nimbus-prereview__title")).toHaveCount(0);
    await expect(page.locator(".nimbus-prereview__dismiss")).toHaveCount(0);
  } finally {
    await h.close();
  }
});

test("a gateway without the route renders no Pre-review section at all", async () => {
  const { h, asks } = await launchCounting({});
  try {
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, PR_PATH);
    await togglePanel(h.sw, url);

    // The header has resolved, and the section has mounted and asked …
    await expect(page.locator(".nimbus-related__header-item")).toHaveText(
      "Cache the readability pass",
    );
    await expect.poll(asks).toBeGreaterThan(0);
    // … and the bare 404 clears it: no heading, no error line.
    await expect(page.locator(".nimbus-prereview__title")).toHaveCount(0);
    await expect(page.locator(".nimbus-prereview__status")).toHaveCount(0);
  } finally {
    await h.close();
  }
});
