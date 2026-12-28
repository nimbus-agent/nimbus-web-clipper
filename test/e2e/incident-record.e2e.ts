/**
 * Covers `docs/manual-verification/delivery.md` → "Manual verification — Incident records (N8.2, N8.7, N8.8)".
 *
 * COVERS `incident-record`: on a PagerDuty incident page, a gateway that
 * answers `GET /v1/incidents` with a record renders a section headed "Incident
 * record" carrying the incident's headline and a change lane whose deployment
 * row is a link.
 *
 * COVERS `incident-scope-hint`: a 403 `required: "incidents"` renders the quiet
 * "needs a separate grant" line, the pasteable `nimbus clip scopes …
 * incidents` command and a "Don't show this again" button. Clicking it hides
 * the section, and closing and reopening the panel keeps it hidden.
 *
 * COVERS `incident-old-gateway`: a gateway without the route answers a bare
 * 404, and the section renders nothing at all — no heading, no error line.
 *
 * COVERS `incident-data-gate`: a 403 `required: "data"` is a gateway older than
 * the `incidents` scope; the section stays silent and never prompts for `data`.
 *
 * COVERS `incident-sentry` (N8.7): on a Sentry issue sub-page (an event under
 * the issue, with a query), the header reads "Sentry issue · <id>", the
 * gateway is asked with the issue's root URL plus the query (never the event
 * path), the record renders, and the `oncall` lane is not offered even though
 * the roster publishes it — a Sentry issue is an `issue`, not a PagerDuty
 * incident.
 *
 * COVERS `incident-montecarlo` (N8.8): on a Monte Carlo alert sub-page whose
 * UUID is upper-case, with the webhook's tracking query, the header reads
 * "Monte Carlo alert · <uuid>" in lower case, the gateway is asked with the
 * LOWER-CASED alert root plus the query (the ladder is case-sensitive and the
 * gateway stores lower case), the record renders, and no `oncall` lane is
 * offered.
 *
 * What this suite does NOT prove: a real gateway's record, nor a real scope
 * refusal. It drives the mock, which answers whatever status and body a
 * scenario hands it. The incident page is the same test-only stand-in
 * `oncall-lane.e2e.ts` documents: the mock's loopback origin, seeded as a
 * configured `pagerduty` origin — and, for the Sentry test, the same origin
 * seeded as a self-hosted `sentry` instance, and for the Monte Carlo test as a
 * `montecarlo` origin (the real one is `https://getmontecarlo.com`, which the
 * extension cannot be pointed at offline).
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";
import {
  INCIDENT_RESPONSE,
  ONCALL_INCIDENT_RESOLVE,
  type Scenario,
} from "../../scripts/screenshots/gateway-fixtures.ts";
import { GATEWAY_PATHS } from "../../src/shared/gateway.ts";
import { AGENT_LANES } from "../../src/shared/types.ts";
import { gotoRecognisedPage, togglePanel } from "./helpers.ts";

export const COVERS = [
  "incident-record",
  "incident-scope-hint",
  "incident-old-gateway",
  "incident-data-gate",
  "incident-sentry",
  "incident-montecarlo",
] as const;

const INCIDENT_PATH = "/sample/incidents/PT4KHLK";

type Harness = Awaited<ReturnType<typeof launchExtension>>;

/**
 * A harness whose mock counts `GET /v1/incidents` requests. A count is how a
 * test knows the section has mounted and asked before it asserts the section
 * is gone: the loading frame carries the heading, so "no heading" asserted
 * before the ask would pass without proving anything.
 */
async function launchCounting(scenario: Scenario): Promise<{ h: Harness; asks: () => number }> {
  let count = 0;
  const h = await launchExtension({
    scenario: {
      resolveDefault: ONCALL_INCIDENT_RESOLVE,
      ...scenario,
      onRequest: (pathname) => {
        if (pathname === GATEWAY_PATHS.incidents) {
          count += 1;
        }
      },
    },
  });
  try {
    await h.sw.evaluate(async (origin) => {
      await chrome.storage.local.set({
        origins: [{ origin: `${origin}/sample`, product: "pagerduty" }],
      });
    }, h.origin);
  } catch (err) {
    await h.close();
    throw err;
  }
  return { h, asks: () => count };
}

test("a record renders under an Incident record heading, with its change lane linked", async () => {
  const { h } = await launchCounting({ incident: { status: 200, body: INCIDENT_RESPONSE } });
  try {
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, INCIDENT_PATH);
    await togglePanel(h.sw, url);

    await expect(page.locator(".nimbus-incident__title")).toHaveText("Incident record");
    await expect(page.locator(".nimbus-incident__headline")).toContainText(
      "checkout latency above SLO",
    );
    const deploy = page.locator(".nimbus-incident__change a", { hasText: "Deploy checkout 1.4.2" });
    await expect(deploy).toHaveAttribute("href", "https://github.com/acme/checkout/deployments/1");
  } finally {
    await h.close();
  }
});

test("a scope gap shows the grant hint, and dismissing it keeps the section gone after reopening", async () => {
  const { h, asks } = await launchCounting({
    incident: { status: 403, body: { required: "incidents", granted: ["clip", "briefs"] } },
  });
  try {
    // The harness pairs as "Mock Device", which `scopeCommand`'s SAFE_LABEL
    // refuses (the space); a label it vouches for lets the command render.
    await h.sw.evaluate(async () => {
      const { connection } = await chrome.storage.local.get("connection");
      await chrome.storage.local.set({
        connection: { ...(connection as object), label: "mock-device" },
      });
    });
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, INCIDENT_PATH);
    await togglePanel(h.sw, url);

    const section = page.locator(".nimbus-incident-section");
    await expect(section.locator(".nimbus-prereview__status")).toHaveText(
      "The incident record needs a separate grant.",
    );
    const command = section.locator(".nimbus-prereview__grant code");
    await expect(command).toContainText("nimbus clip scopes");
    await expect(command).toContainText("mock-device");
    await expect(command).toContainText("incidents");

    await section.locator(".nimbus-prereview__dismiss").click();
    await expect(page.locator(".nimbus-incident__title")).toHaveCount(0);

    // Close, then reopen fresh — NOT page.reload() (the mock answers it 405).
    // The reopened panel asks again; once it has, the section must clear.
    const before = asks();
    await togglePanel(h.sw, url);
    await togglePanel(h.sw, url);
    await expect.poll(asks).toBeGreaterThan(before);
    await expect(page.locator(".nimbus-incident__title")).toHaveCount(0);
    await expect(page.locator(".nimbus-prereview__dismiss")).toHaveCount(0);
  } finally {
    await h.close();
  }
});

test("a gateway without the route renders no Incident record section at all", async () => {
  const { h, asks } = await launchCounting({});
  try {
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, INCIDENT_PATH);
    await togglePanel(h.sw, url);

    await expect.poll(asks).toBeGreaterThan(0);
    await expect(page.locator(".nimbus-incident__title")).toHaveCount(0);
    await expect(page.locator(".nimbus-incident__status")).toHaveCount(0);
  } finally {
    await h.close();
  }
});

test("a gateway older than the incidents scope (403 required data) stays silent", async () => {
  const { h, asks } = await launchCounting({
    incident: { status: 403, body: { required: "data", granted: ["clip", "briefs"] } },
  });
  try {
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, INCIDENT_PATH);
    await togglePanel(h.sw, url);

    await expect.poll(asks).toBeGreaterThan(0);
    await expect(page.locator(".nimbus-incident__title")).toHaveCount(0);
    await expect(page.locator(".nimbus-prereview__refusal")).toHaveCount(0);
    await expect(page.locator(".nimbus-incident__status")).toHaveCount(0);
  } finally {
    await h.close();
  }
});

test("a Sentry issue page asks with the issue root, renders the record, and offers no on-call lane", async () => {
  const searches: string[] = [];
  const h = await launchExtension({
    scenario: {
      resolveDefault: {
        found: true,
        matchKind: "query_stripped",
        item: {
          id: "sentry:4711",
          service: "sentry",
          type: "error_issue",
          title: "TypeError: cannot read property 'total' of undefined",
          url: "https://acme.sentry.io/issues/4711/",
          modified_at: 1_760_000_000_000,
        },
      },
      // Every lane this build knows, `oncall` included, past every floor — so
      // only the surface gate can keep `oncall` off this page.
      agentRoster: { agents: [...AGENT_LANES], version: "7.9.0" },
      incident: { status: 200, body: INCIDENT_RESPONSE },
      onRequest: (pathname, search) => {
        if (pathname === GATEWAY_PATHS.incidents) {
          searches.push(search);
        }
      },
    },
  });
  try {
    await h.sw.evaluate(async (origin) => {
      await chrome.storage.local.set({
        origins: [{ origin: `${origin}/sample`, product: "sentry" }],
      });
    }, h.origin);
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(
      page,
      h.origin,
      "/sample/organizations/acme/issues/4711/events/abc123/?project=1",
    );
    await togglePanel(h.sw, url);

    await expect(page.locator(".nimbus-related__surface")).toHaveText("Sentry issue · 4711");
    await expect(page.locator(".nimbus-incident__title")).toHaveText("Incident record");
    await expect(page.locator(".nimbus-incident__headline")).toContainText(
      "checkout latency above SLO",
    );
    const sent = new URLSearchParams(searches[0] ?? "").get("url");
    expect(sent).toBe(`${h.origin}/sample/organizations/acme/issues/4711/?project=1`);

    await expect(page.locator('[data-lane="why"]')).toHaveCount(1);
    await expect(page.locator('[data-lane="oncall"]')).toHaveCount(0);
  } finally {
    await h.close();
  }
});

test("a Monte Carlo alert page asks with the lower-cased alert root, renders the record, and offers no on-call lane", async () => {
  const uuid = "f83867b6-8f25-428b-807c-08518f63384c";
  const searches: string[] = [];
  const h = await launchExtension({
    scenario: {
      resolveDefault: {
        found: true,
        matchKind: "query_stripped",
        item: {
          id: `montecarlo:${uuid}`,
          service: "montecarlo",
          type: "data_quality_test",
          title: `Monte Carlo incident ${uuid} [open]`,
          url: `https://getmontecarlo.com/alerts/${uuid}`,
          modified_at: 1_760_000_000_000,
        },
      },
      // Every lane this build knows, `oncall` included, past every floor — so
      // only the surface gate can keep `oncall` off this page.
      agentRoster: { agents: [...AGENT_LANES], version: "7.9.0" },
      incident: { status: 200, body: INCIDENT_RESPONSE },
      onRequest: (pathname, search) => {
        if (pathname === GATEWAY_PATHS.incidents) {
          searches.push(search);
        }
      },
    },
  });
  try {
    await h.sw.evaluate(async (origin) => {
      await chrome.storage.local.set({
        origins: [{ origin: `${origin}/mc`, product: "montecarlo" }],
      });
    }, h.origin);
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(
      page,
      h.origin,
      `/mc/alerts/${uuid.toUpperCase()}/details?utm_source=webhook`,
    );
    await togglePanel(h.sw, url);

    await expect(page.locator(".nimbus-related__surface")).toHaveText(
      `Monte Carlo alert · ${uuid}`,
    );
    await expect(page.locator(".nimbus-incident__title")).toHaveText("Incident record");
    await expect(page.locator(".nimbus-incident__headline")).toContainText(
      "checkout latency above SLO",
    );
    const sent = new URLSearchParams(searches[0] ?? "").get("url");
    expect(sent).toBe(`${h.origin}/mc/alerts/${uuid}?utm_source=webhook`);

    await expect(page.locator('[data-lane="why"]')).toHaveCount(1);
    await expect(page.locator('[data-lane="oncall"]')).toHaveCount(0);
  } finally {
    await h.close();
  }
});
