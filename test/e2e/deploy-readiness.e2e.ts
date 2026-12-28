/**
 * Covers `docs/manual-verification/delivery.md` → "Manual verification — Deploy readiness
 * (C10)".
 *
 * COVERS `deploy-bind`: on a repo with no service binding, the deploy-readiness
 * section renders the bind form pre-filled with a guess — the scope's last path
 * segment (`guessServiceId`, src/shared/services.ts) — and submitting it both
 * saves the binding (`POST`-shaped `service-bind` message, validated by asking
 * the gateway per design spec §3.2) and reveals the verdict in place, with no
 * page refresh: `mountDeploySection` re-asks (`ask()` after a successful bind,
 * deploy-section.ts) rather than the test reloading anything.
 *
 * COVERS `deploy-verdict`: a repo that already has a binding renders the verdict
 * directly — no bind form — and a `failing_ci_runs` finding carrying a `url`
 * renders as a clickable link through the same `findingLink` path C8.1/C9
 * established (design spec §4.5), not as inert text. The preflight is asked
 * about the page's own branch — `item.branch` on the resolve answer — so the
 * verdict carries no "doesn't know this page's branch" caveat.
 *
 * COVERS `c10-3-bind-seeded`: a repo the mock gateway's `GET
 * /v1/services/resolve` (C10.3) names to exactly one service seeds the bind
 * form's input with THAT service's id, not the slug guess `guessServiceId`
 * would produce — proving the seed came from the gateway's own answer.
 *
 * COVERS `c10-3-bind-ambiguous`: a repo the same route names to more than one
 * service renders a candidate button per service, and clicking one rewrites
 * the input to that candidate.
 *
 * COVERS `deploy-risk` (C11.1): a preflight carrying the advisory `risk` block
 * renders it under the checks — the head line, one row per factor, an
 * unevaluated factor as "not enough data" — with the verdict still clear (the
 * risk is advisory; `fail_at: null` means it cannot change the verdict), and
 * no link anywhere in the block.
 *
 * COVERS `deploy-risk-escalated` (C11.1): a `warn` the risk escalated, with
 * every check clean, names risk as the reason — never "0 things to look at".
 *
 * What this suite does NOT prove: a real gateway's preflight answer, nor a
 * real `services/resolve` answer. It drives the mock, which answers whatever
 * fixture a scenario hands it — same caveat `item-links.e2e.ts` and
 * `file-lanes.e2e.ts` both carry for their own routes.
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";
import {
  PREFLIGHT_ESCALATED,
  PREFLIGHT_OK_RISK,
  PREFLIGHT_WARN_CI,
  type Scenario,
} from "../../scripts/screenshots/gateway-fixtures.ts";
import { gotoRecognisedPage, togglePanel } from "./helpers.ts";

export const COVERS = [
  "deploy-bind",
  "deploy-verdict",
  "c10-3-bind-seeded",
  "c10-3-bind-ambiguous",
  "deploy-risk",
  "deploy-risk-escalated",
] as const;

/** `/{owner}/{repo}/pull/{num}` — githubRule's PR arm, which is what supplies
 *  `Match.scope` ("acme/web") the deploy-readiness section keys a binding by. */
const PR_PATH = "/acme/web/pull/482";

/**
 * The mock's `github:acme/payments-service` fixture resolves to `"payments"`
 * (`test/unit/mock-gateway.test.ts` pins the shape). `guessServiceId` would
 * instead offer `"payments-service"` — the scope's own last segment — so the
 * two visibly differ and a seed of `"payments"` can only have come from the
 * gateway's answer, never the guess.
 */
const RESOLVED_PR_PATH = "/acme/payments-service/pull/7";

/**
 * The mock's `github:acme/monorepo` fixture answers ambiguous, seeded
 * `"checkout"` with candidates `["checkout", "cart"]` — again distinct from
 * the guess (`"monorepo"`, the scope's last segment).
 */
const AMBIGUOUS_PR_PATH = "/acme/monorepo/pull/3";

/** Declares the mock's loopback origin a self-hosted GitHub, same recipe
 *  `file-lanes.e2e.ts` uses: the BARE origin, not `${origin}/sample` — `recognise()`
 *  strips the matched prefix before reading segments, and the PR arm needs all
 *  four of them (owner, repo, "pull", number). */
async function seedSelfHostedGithub(h: Awaited<ReturnType<typeof launchExtension>>): Promise<void> {
  await h.sw.evaluate(async (origin) => {
    await chrome.storage.local.set({ origins: [{ origin, product: "github" }] });
  }, h.origin);
}

test("an unbound repo shows a seeded bind form, and binding reveals the verdict with no refresh", async () => {
  const h = await launchExtension();
  try {
    await seedSelfHostedGithub(h);
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, PR_PATH);
    await togglePanel(h.sw, url);

    // The section is a SIBLING of the shell, so nothing above it names it: it
    // carries its own heading, and that heading is the string Options and
    // docs/manual-verification/delivery.md both send the user looking for.
    await expect(page.locator(".nimbus-deploy__title")).toHaveText("Deploy readiness");

    // deploy-bind: the unbound state renders the bind form, its input seeded
    // with the guess — the scope's last segment ("acme/web" -> "web") — not
    // left blank and not a silent auto-bind.
    const bindForm = page.locator(".nimbus-deploy__bind");
    const input = bindForm.locator('input[name="serviceId"]');
    await expect(input).toHaveValue("web");

    // deploy-bind: submitting the seeded guess binds it (the mock's default
    // preflight answer is not the all-unknown_service envelope, so the
    // validate-by-asking probe succeeds) and the SAME section repaints with the
    // verdict — no `page.reload()` anywhere in this test.
    await bindForm.locator('button[type="submit"]').click();

    await expect(page.locator(".nimbus-deploy__verdict")).toBeVisible();
    await expect(page.locator(".nimbus-deploy__bind")).toHaveCount(0);
    await expect(page.locator(".nimbus-deploy__verdict")).toContainText("Clear to deploy");
  } finally {
    await h.close();
  }
});

test("a bound repo with a failing CI run shows that finding as a link", async () => {
  // Every preflight's query string, so the test can say which branch was asked.
  const preflightQueries: string[] = [];
  const scenario: Scenario = {
    preflight: { "web-ci": PREFLIGHT_WARN_CI },
    onRequest: (pathname, search) => {
      if (pathname === "/v1/preflight/deploy") {
        preflightQueries.push(search);
      }
    },
  };
  const h = await launchExtension({ scenario });
  try {
    await seedSelfHostedGithub(h);
    await h.sw.evaluate(async (origin) => {
      await chrome.storage.local.set({
        serviceBindings: [{ product: "github", origin, scope: "acme/web", serviceId: "web-ci" }],
      });
    }, h.origin);
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, PR_PATH);
    await togglePanel(h.sw, url);

    // deploy-verdict: already bound, so the verdict renders directly — no
    // bind form is ever shown for this scope.
    await expect(page.locator(".nimbus-deploy__bind")).toHaveCount(0);
    await expect(page.locator(".nimbus-deploy__verdict")).toContainText(
      "thing to look at before deploying",
    );

    // deploy-verdict: the one failing CI run carries a `url` and renders as a
    // clickable link — its title, not the raw url, is the link text.
    const finding = page.locator(".nimbus-deploy__check a", { hasText: "build" });
    await expect(finding).toHaveAttribute("href", "https://github.com/acme/web/actions/runs/1");

    // deploy-verdict: the binding names no default branch, so the only source
    // of a ref is the page's own — `item.branch` on the mock's default resolve
    // answer. It reached the preflight, and the verdict carries no "doesn't know
    // this page's branch" caveat (`ciRefNote` is silent for `refBasis: "page"`).
    // The first preflight can land before resolve does, so wait for the one
    // the page branch triggers rather than reading the list once.
    await expect
      .poll(() => preflightQueries.some((q) => new URLSearchParams(q).get("target_ref") === "main"))
      .toBe(true);
    await expect(page.locator(".nimbus-deploy-section")).not.toContainText(
      "doesn't know this page's",
    );
  } finally {
    await h.close();
  }
});

/** The bound-repo recipe the `web-ci` test uses, for a service id of the caller's. */
async function openBoundPr(scenario: Scenario, serviceId: string) {
  const h = await launchExtension({ scenario });
  // Until the caller's try/finally owns `h`, a failed setup step must close it
  // here, or the browser context and mock server outlive the test.
  try {
    await seedSelfHostedGithub(h);
    await h.sw.evaluate(
      async ({ origin, serviceId }) => {
        await chrome.storage.local.set({
          serviceBindings: [{ product: "github", origin, scope: "acme/web", serviceId }],
        });
      },
      { origin: h.origin, serviceId },
    );
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, PR_PATH);
    await togglePanel(h.sw, url);
    return { h, page };
  } catch (err) {
    await h.close();
    throw err;
  }
}

test("a preflight carrying risk shows it under a still-clear verdict, as inert text", async () => {
  const { h, page } = await openBoundPr(
    { preflight: { "web-risk": PREFLIGHT_OK_RISK } },
    "web-risk",
  );
  try {
    // deploy-risk: advisory — the verdict is the gateway's, and it said ok.
    await expect(page.locator(".nimbus-deploy__verdict")).toHaveText(
      "Clear to deploy web-risk at main.",
    );
    await expect(page.locator(".nimbus-deploy__risk-head")).toHaveText("Risk right now: elevated");
    const factors = page.locator(".nimbus-deploy__risk-factor");
    await expect(factors).toHaveCount(4);
    await expect(factors.filter({ hasText: "Time of week" })).toContainText("not enough data");
    // The fixture's on-call evidence carries a URL on purpose: it must stay text.
    await expect(factors.filter({ hasText: "On-call coverage" })).toContainText(
      "https://status.example/oncall",
    );
    await expect(page.locator(".nimbus-deploy__risk a")).toHaveCount(0);
  } finally {
    await h.close();
  }
});

test("a verdict the risk escalated names risk, never 0 things", async () => {
  const { h, page } = await openBoundPr(
    { preflight: { "web-escalated": PREFLIGHT_ESCALATED } },
    "web-escalated",
  );
  try {
    const verdict = page.locator(".nimbus-deploy__verdict");
    await expect(verdict).toHaveText(
      "No blockers found for web-escalated, but deploy risk is high right now — your gateway is set to warn at high.",
    );
    await expect(verdict).not.toContainText("0 things");
  } finally {
    await h.close();
  }
});

test("an unbound repo the gateway resolves seeds the bind form with its answer, not the guess", async () => {
  const h = await launchExtension();
  try {
    await seedSelfHostedGithub(h);
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, RESOLVED_PR_PATH);
    await togglePanel(h.sw, url);

    // c10-3-bind-seeded: `guessServiceId("acme/payments-service")` would offer
    // "payments-service" — the scope's own last segment. The gateway's fixture
    // answers "payments" instead, so a seed of "payments" can only have come
    // from `GET /v1/services/resolve`, never the guess.
    const input = page.locator('.nimbus-deploy__bind input[name="serviceId"]');
    await expect(input).toHaveValue("payments");
  } finally {
    await h.close();
  }
});

test("an ambiguous repo offers a candidate per service, and clicking one rewrites the input", async () => {
  const h = await launchExtension();
  try {
    await seedSelfHostedGithub(h);
    const page = await h.context.newPage();
    const url = await gotoRecognisedPage(page, h.origin, AMBIGUOUS_PR_PATH);
    await togglePanel(h.sw, url);

    const bindForm = page.locator(".nimbus-deploy__bind");
    const input = bindForm.locator('input[name="serviceId"]');
    // c10-3-bind-ambiguous: seeded with the gateway's own first pick, not the
    // guess ("monorepo").
    await expect(input).toHaveValue("checkout");

    const chips = bindForm.locator(".nimbus-deploy__chip");
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(0)).toHaveText("checkout");
    await expect(chips.nth(1)).toHaveText("cart");

    // c10-3-bind-ambiguous: clicking the second candidate rewrites the input —
    // proving the chips are wired to the field, not merely decorative.
    await chips.nth(1).click();
    await expect(input).toHaveValue("cart");
  } finally {
    await h.close();
  }
});
