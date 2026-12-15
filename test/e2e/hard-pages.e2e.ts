/**
 * Covers `docs/development.md` → "Manual verification — Hard pages", the
 * corpus step (id hard-pages): the ROADMAP's "Capture success" measure.
 *
 * A fixed local corpus of pages the readable-article step handles badly,
 * served by the mock gateway at `/hard/<slug>` from
 * `test/e2e/fixtures/hard-pages/`. Each fixture names its own expected outcome
 * in `<meta name="nimbus-expect">` (article | main | page | bookmark), a marker
 * the saved body must contain (`nimbus-expect-text`) and, optionally, one it
 * must not (`nimbus-expect-absent`). The unit tests stub `innerText` and
 * layout, which jsdom lacks; what only a real Chromium gives is real
 * visibility, real bounding boxes and a real late render to settle on.
 *
 * Saved through the panel's "Save a copy", as `capture-shape.e2e.ts` does
 * (Playwright cannot clip from the popup, whose active tab would be the popup
 * page itself). One test per fixture over one shared extension, run serially,
 * so no single test nears the 30 s timeout; each reads only the clips sent
 * after it started.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Harness, launchExtension } from "../../scripts/e2e/launch.ts";
import type { FedClip } from "../../scripts/screenshots/gateway-fixtures.ts";
import {
  FALLBACK_MODE,
  FALLBACK_NOTICE,
  fallbackSavedInPanel,
} from "../../src/shared/fallback-wording.ts";
import { togglePanel } from "./helpers.ts";

export const COVERS = ["hard-pages"] as const;

test.describe.configure({ mode: "serial" });

const SLUGS = [
  "article",
  "app-shell",
  "dashboard",
  "late-render",
  "thin-main",
  "empty-shell",
  "hidden-main",
] as const;

type Outcome = "article" | "main" | "page" | "bookmark";

function isOutcome(v: string | null): v is Outcome {
  return v === "article" || v === "main" || v === "page" || v === "bookmark";
}

const sent: FedClip[] = [];
let h: Harness;
const passed: string[] = [];

test.beforeAll(async () => {
  h = await launchExtension({ scenario: { onClipIngest: (b) => sent.push(b) } });
});

test.afterAll(async () => {
  // biome-ignore lint/suspicious/noConsole: the corpus's one line of output, read in the CI log.
  console.log(`capture success ${passed.length}/${SLUGS.length}`);
  await h.close();
});

async function meta(page: Page, name: string): Promise<string | null> {
  const el = page.locator(`meta[name="${name}"]`);
  return (await el.count()) === 0 ? null : el.getAttribute("content");
}

/** The visible text of the page's body, whitespace collapsed — what the capture measures. */
function bodyText(page: Page): Promise<string> {
  return page.evaluate(() =>
    // biome-ignore lint/performance/useDomNodeTextContent: visible text is the point; textContent would count the fixture's own <script>.
    document.body.innerText.replace(/\s+/g, " ").trim(),
  );
}

for (const slug of SLUGS) {
  test(`hard page: ${slug}`, async () => {
    const before = sent.length;
    const page = await h.context.newPage();
    try {
      const url = `${h.origin}/hard/${slug}`;
      await page.goto(url);
      await page.bringToFront();
      const expected = await meta(page, "nimbus-expect");
      const text = await meta(page, "nimbus-expect-text");
      const absent = await meta(page, "nimbus-expect-absent");
      if (!isOutcome(expected) || text === null) {
        throw new Error(`fixture ${slug} names no outcome or no marker`);
      }

      await togglePanel(h.sw, url);
      const capture = page.locator(".nimbus-related__capture");
      await expect(capture).toBeVisible();
      if (slug === "late-render") {
        // Start the render only now, with the panel up, so the capture's first
        // read is thin and the settle wait — not a lucky delay — finds the text.
        await page.evaluate(() =>
          (window as unknown as { __startLateRender: () => void }).__startLateRender(),
        );
        expect((await bodyText(page)).length).toBeLessThan(200);
      }
      await capture.click();

      // The confirm step says which part of the page it is about to send.
      const send = page.locator(".nimbus-related__fetch-send");
      await expect(send).toBeVisible();
      const mode = page
        .locator(".preview__row")
        .filter({ has: page.locator(".preview__label", { hasText: /^Mode$/ }) })
        .locator(".preview__value");
      const notices = page.locator(".preview__note");
      if (expected === "main" || expected === "page") {
        await expect(mode).toHaveText(FALLBACK_MODE[expected]);
        await expect(notices.filter({ hasText: FALLBACK_NOTICE[expected] })).toHaveCount(1);
      } else {
        await expect(mode).not.toHaveText(/main section|whole page/);
        for (const notice of Object.values(FALLBACK_NOTICE)) {
          await expect(notices.filter({ hasText: notice })).toHaveCount(0);
        }
      }
      await send.click();

      await expect.poll(() => sent.length).toBe(before + 1);
      const clip = sent[before];
      const body = String(clip?.body);
      expect(clip?.mode).toBe("article");
      expect(clip).not.toHaveProperty("fallback");
      if (expected === "bookmark") {
        expect(body).toBe(text);
      } else {
        expect(body).toContain(text);
      }
      if (absent !== null) {
        expect(body).not.toContain(absent);
      }
      if (expected === "main" || expected === "page") {
        await expect(
          page.getByText(fallbackSavedInPanel(expected, await page.title())),
        ).toBeVisible();
      }
      passed.push(slug);
    } finally {
      await page.close();
    }
  });
}
