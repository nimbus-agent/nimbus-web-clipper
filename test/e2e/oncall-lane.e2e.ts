/**
 * Covers `docs/manual-verification/agent-lanes.md` → "Manual verification — On-call brief (C11.2)".
 *
 * COVERS steps 1-3 (ids oncall-lane-1..3): on a PagerDuty incident page whose
 * paired gateway publishes `oncall` in its roster, the lane is offered under its
 * title; expanding it invokes `POST /v1/agents/oncall` and renders the
 * structured on-call brief — on call now, the last deploy under a heading that
 * says "timing, not a cause", and earlier incidents headed by the gateway's
 * pre-cap total with the "(+N more)" remainder — not the prose fallback; and on
 * a Jira issue the lane is absent even though the same roster publishes it,
 * because the surface gate (`LANE_RULES`, shared/types.ts) is incident-only.
 *
 * The incident page is a TEST-ONLY STAND-IN, not a real `*.pagerduty.com` host.
 * The extension holds no host permission there, so `executeScript` would be
 * refused, and permissions are not this suite's to change. Instead the mock's
 * loopback origin is seeded from the service worker as a configured origin of
 * product `pagerduty`. Storage accepts that (`isConfiguredOrigin` checks only
 * `isProduct`; it is the Options UI alone that restricts its picker to
 * self-hostable products, which PagerDuty is not), and `recognise()` matches
 * configured origins first — so the path under it is read by the real
 * PagerDuty rule. Same configured-origin recipe as `service-lanes.e2e.ts` and
 * `deploy-readiness.e2e.ts`.
 *
 * Steps 4 and 5 are human. Step 4 needs a LIVE gateway with PagerDuty synced:
 * this suite drives the mock, which answers whatever fixture it is handed
 * (`AGENT_RUN_DONE_ONCALL`, a hand-mirrored `OncallBrief`), so it proves the
 * guard and renderer accept that mirror — not that the real agent's payload
 * still matches it. Step 5 is the Firefox repeat, which the Chromium-only
 * Playwright launcher cannot drive.
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";
import {
  AGENT_RUN_DONE_ONCALL,
  ONCALL_INCIDENT_RESOLVE,
  type Scenario,
} from "../../scripts/screenshots/gateway-fixtures.ts";
import { GATEWAY_PATHS } from "../../src/shared/gateway.ts";
import { AGENT_LANES } from "../../src/shared/types.ts";
import { gotoRecognisedPage, togglePanel } from "./helpers.ts";

export const COVERS = ["oncall-lane-1", "oncall-lane-2", "oncall-lane-3"] as const;

/** A roster publishing every lane this build knows, `oncall` included, at a
 *  version past every floor — so nothing but the surface gate decides. */
const ROSTER = { agents: [...AGENT_LANES], version: "7.9.0" };

const INCIDENT_PATH = "/sample/incidents/PT4KHLK";

test("an incident page offers the on-call lane, and it renders the structured brief", async () => {
  const oncallInvoke = `${GATEWAY_PATHS.agents}/oncall`;
  const invokeCalls: string[] = [];
  const scenario: Scenario = {
    resolveDefault: ONCALL_INCIDENT_RESOLVE,
    agentRoster: ROSTER,
    agentRun: AGENT_RUN_DONE_ONCALL,
    onRequest: (pathname) => {
      if (pathname === oncallInvoke) {
        invokeCalls.push(pathname);
      }
    },
  };
  const h = await launchExtension({ scenario });
  try {
    // A `/sample` path prefix, so the mock's one servable page hosts the
    // incident path under it — see this file's header for why this stands in
    // for a real PagerDuty host.
    await h.sw.evaluate(async (origin) => {
      await chrome.storage.local.set({
        origins: [{ origin: `${origin}/sample`, product: "pagerduty" }],
      });
    }, h.origin);

    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, INCIDENT_PATH);
    await togglePanel(h.sw, url);

    // oncall-lane-1: the lane is offered, under its title.
    const lane = page.locator('[data-lane="oncall"]');
    await expect(lane).toHaveCount(1);
    await expect(lane.locator("summary")).toHaveText("Who’s on call and what changed");

    // oncall-lane-2: expanding it runs the agent and renders the structured
    // findings, not the prose fallback.
    await lane.locator("summary").click();
    const findings = lane.locator(".nimbus-findings");
    await expect(findings).toHaveCount(1);
    await expect(lane.locator("pre.nimbus-related__brief")).toHaveCount(0);
    expect(invokeCalls).toEqual([oncallInvoke]);

    const groups = findings.locator(".nimbus-findings__group");
    const titles = findings.locator(".nimbus-findings__group-title");

    // On call now: the one shift, named.
    await expect(titles.nth(0)).toHaveText("On call now");
    await expect(groups.nth(0)).toContainText("Dana Lee · Checkout primary · L1");

    // The deploy, worded as timing — never a cause — and timed against the
    // alert; its PR and CI run follow, each a link.
    await expect(titles.nth(1)).toHaveText("Last deploy before the alert — timing, not a cause");
    const deploy = groups.nth(1);
    await expect(deploy).toContainText("production · 12m before the alert · success");
    await expect(deploy.locator("a", { hasText: "Deploy checkout to production" })).toHaveAttribute(
      "href",
      "https://github.com/acme/checkout/deployments/9001",
    );
    await expect(
      deploy.locator("a", { hasText: "Raise the checkout connection pool" }),
    ).toHaveAttribute("href", "https://github.com/acme/checkout/pull/311");
    await expect(deploy).toContainText("CI: success");

    // Earlier incidents: headed by the gateway's count (5 — exact, since all
    // five are on the wire), three rows listed, and the remainder named.
    await expect(titles.nth(2)).toHaveText("Earlier incidents on this service · 5");
    const prior = groups.nth(2);
    await expect(prior.locator(".nimbus-findings__item")).toHaveCount(3);
    await expect(prior).toContainText("(+2 more)");
  } finally {
    await h.close();
  }
});

test("a Jira issue never offers the on-call lane, even when the roster publishes it", async () => {
  const scenario: Scenario = {
    resolveDefault: {
      found: true,
      matchKind: "exact",
      item: {
        id: "jira:PLAT-91",
        service: "jira",
        type: "issue",
        title: "Clipper is slow on large articles",
        url: "https://acme.atlassian.net/browse/PLAT-91",
        modified_at: 1_700_000_000_000,
      },
    },
    agentRoster: ROSTER,
  };
  const h = await launchExtension({ scenario });
  try {
    await h.sw.evaluate(async (origin) => {
      await chrome.storage.local.set({
        origins: [{ origin: `${origin}/sample`, product: "jira" }],
      });
    }, h.origin);

    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, "/sample/browse/PLAT-91");
    await togglePanel(h.sw, url);

    // oncall-lane-3: an issue's item lanes are here — proof the panel rendered
    // its lanes against this roster — and `oncall` is not.
    await expect(page.locator('[data-lane="why"]')).toHaveCount(1);
    await expect(page.locator('[data-lane="oncall"]')).toHaveCount(0);
  } finally {
    await h.close();
  }
});
