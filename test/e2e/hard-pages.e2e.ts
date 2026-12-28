/**
 * Covers `docs/manual-verification/clip-content.md` → "Manual verification — Hard pages", the
 * corpus step (id hard-pages): the ROADMAP's "Capture success" measure.
 *
 * A fixed local corpus of pages the readable-article step handles badly,
 * served by the mock gateway at `/hard/<slug>` from
 * `test/e2e/fixtures/hard-pages/`. Each fixture names its own expected outcome
 * in `<meta name="nimbus-expect">` (article | main | page | bookmark), a marker
 * the saved body must contain (`nimbus-expect-text`; a fixture may give more than
 * one, and the body must contain each) and, optionally, one it must not
 * (`nimbus-expect-absent`). A fixture whose absent marker lives in an iframe
 * names it again in `nimbus-expect-frame-text`, marks that iframe
 * `data-nimbus-expect-frame`, and the frame must show it on screen before the
 * capture. The unit tests stub `innerText` and
 * layout, which jsdom lacks; what only a real Chromium gives is real
 * visibility, real bounding boxes and a real late render to settle on.
 *
 * Saved through the panel's "Save a copy", as `capture-shape.e2e.ts` does
 * (Playwright cannot clip from the popup, whose active tab would be the popup
 * page itself). One independent test per fixture over one shared extension, so
 * no single test nears the 30 s timeout and one failure does not stop the rest;
 * each reads only the clips sent after it started. A failed test restarts the
 * worker (and this module), so each outcome is written to a file the run's
 * workers share, and the "capture success N/M" line is printed once every
 * fixture has one — naming the ones that failed.
 * The file's read-modify-write is not atomic: fine while this suite runs in one
 * worker at a time (no `fullyParallel`), but parallelising it could drop
 * outcomes, and the line would then never print.
 *
 * A fixture that renders late (`window.__startLateRender(ms)`) is started only
 * once the panel is up, and records when its content landed. The worker records
 * when it called the in-page capture; the content must land well after that
 * call, so the capture's first read found the page still rendering and only the
 * settle wait can have seen the content.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Harness, launchExtension } from "../../scripts/e2e/launch.ts";
import type { FedClip } from "../../scripts/screenshots/gateway-fixtures.ts";
import { HARD_PAGES } from "../../scripts/screenshots/mock-gateway.ts";
import {
  FALLBACK_MODE,
  FALLBACK_NOTICE,
  fallbackSavedInPanel,
} from "../../src/shared/fallback-wording.ts";
import { togglePanel } from "./helpers.ts";

export const COVERS = ["hard-pages"] as const;

type Outcome = "article" | "main" | "page" | "bookmark";

function isOutcome(v: string | null): v is Outcome {
  return v === "article" || v === "main" || v === "page" || v === "bookmark";
}

/** How long a late fixture takes to render: past one quiet window, under the 3 s cap. */
const LATE_RENDER_MS = 1_200;
/** How much earlier than the content the capture must have been called. */
const LATE_MARGIN_MS = 300;

/** Shared by the run's workers: keyed by the runner process, which forks them all. */
const OUTCOMES_FILE = join(tmpdir(), `nimbus-hard-pages-${process.ppid}.json`);

function readOutcomes(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(OUTCOMES_FILE, "utf8"));
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

const TITLE_PREFIX = "hard page: ";

const sent: FedClip[] = [];
let h: Harness;

test.beforeAll(async () => {
  h = await launchExtension({ scenario: { onClipIngest: (b) => sent.push(b) } });
  // Record when the worker calls the in-page capture (the call that runs it,
  // after the injection), for the late fixtures' check.
  await h.sw.evaluate(() => {
    const g = globalThis as unknown as { __captureCalledAt: number[] };
    g.__captureCalledAt = [];
    const real = chrome.scripting.executeScript.bind(chrome.scripting);
    chrome.scripting.executeScript = ((
      injection: chrome.scripting.ScriptInjection<unknown[], unknown>,
    ) => {
      const args: unknown = Reflect.get(injection, "args");
      if (Array.isArray(args) && args[0] === "article") {
        g.__captureCalledAt.push(Date.now());
      }
      return real(injection);
    }) as typeof chrome.scripting.executeScript;
  });
});

test.afterEach(() => {
  const info = test.info();
  const slug = info.title.slice(TITLE_PREFIX.length);
  const outcomes = readOutcomes();
  // A retry overwrites the first attempt's outcome: the last one counts.
  outcomes[slug] = info.status === info.expectedStatus ? "passed" : (info.status ?? "failed");
  writeFileSync(OUTCOMES_FILE, JSON.stringify(outcomes));
});

test.afterAll(async () => {
  const outcomes = readOutcomes();
  if (HARD_PAGES.every((slug) => slug in outcomes)) {
    const failed = HARD_PAGES.filter((slug) => outcomes[slug] !== "passed");
    const passed = HARD_PAGES.length - failed.length;
    const names = failed.length === 0 ? "" : ` (failed: ${failed.join(", ")})`;
    // biome-ignore lint/suspicious/noConsole: the corpus's one line of output, read in the CI log.
    console.log(`capture success ${passed}/${HARD_PAGES.length}${names}`);
    rmSync(OUTCOMES_FILE, { force: true });
  }
  await h.close();
});

async function meta(page: Page, name: string): Promise<string | null> {
  const el = page.locator(`meta[name="${name}"]`);
  return (await el.count()) === 0 ? null : el.getAttribute("content");
}

/** Every `<meta name>` of that name's content, in document order. */
async function metas(page: Page, name: string): Promise<string[]> {
  const contents = await page
    .locator(`meta[name="${name}"]`)
    .evaluateAll((els) => els.map((el) => el.getAttribute("content")));
  return contents.filter((c): c is string => c !== null);
}

/** The visible text of the page's body, whitespace collapsed — what the capture measures. */
function bodyText(page: Page): Promise<string> {
  return page.evaluate(() =>
    // biome-ignore lint/performance/useDomNodeTextContent: visible text is the point; textContent would count the fixture's own <script>.
    document.body.innerText.replace(/\s+/g, " ").trim(),
  );
}

interface LateWindow {
  __startLateRender?: (ms: number) => void;
  __lateRenderedAt?: number;
}

for (const slug of HARD_PAGES) {
  test(`${TITLE_PREFIX}${slug}`, async () => {
    const before = sent.length;
    const page = await h.context.newPage();
    try {
      const url = `${h.origin}/hard/${slug}`;
      await page.goto(url);
      await page.bringToFront();
      const expected = await meta(page, "nimbus-expect");
      const texts = await metas(page, "nimbus-expect-text");
      const text = texts[0] ?? null;
      const absent = await meta(page, "nimbus-expect-absent");
      if (!isOutcome(expected) || text === null) {
        throw new Error(`fixture ${slug} names no outcome or no marker`);
      }
      // A marker the clip must not hold proves nothing if its frame never
      // rendered: see the frame's text on screen before the capture.
      const frameText = await meta(page, "nimbus-expect-frame-text");
      if (frameText !== null) {
        await expect(
          page.frameLocator("iframe[data-nimbus-expect-frame]").getByText(frameText),
        ).toBeVisible();
      }

      await togglePanel(h.sw, url);
      const capture = page.locator(".nimbus-related__capture");
      await expect(capture).toBeVisible();
      const late = await page.evaluate(
        () => typeof (window as LateWindow).__startLateRender === "function",
      );
      if (late) {
        // Start the render only now, with the panel up, and check the marker
        // is not on the page yet: the capture's first read cannot find it.
        await page.evaluate((ms) => (window as LateWindow).__startLateRender?.(ms), LATE_RENDER_MS);
        expect(await bodyText(page)).not.toContain(text);
      }
      const callsBefore = await h.sw.evaluate(
        () => (globalThis as unknown as { __captureCalledAt: number[] }).__captureCalledAt.length,
      );
      await capture.click();

      // The confirm step says which part of the page it is about to send.
      const send = page.locator(".nimbus-related__fetch-send");
      await expect(send).toBeVisible();
      if (late) {
        const calledAt = await h.sw.evaluate(
          (i) => (globalThis as unknown as { __captureCalledAt: number[] }).__captureCalledAt[i],
          callsBefore,
        );
        const renderedAt = await page.evaluate(() => (window as LateWindow).__lateRenderedAt);
        expect(calledAt).toBeDefined();
        expect(renderedAt).toBeDefined();
        expect(Number(renderedAt) - Number(calledAt)).toBeGreaterThanOrEqual(LATE_MARGIN_MS);
      }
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
        for (const marker of texts) {
          expect(body).toContain(marker);
        }
      }
      if (absent !== null) {
        expect(body).not.toContain(absent);
      }
      if (expected === "main" || expected === "page") {
        await expect(
          page.getByText(fallbackSavedInPanel(expected, await page.title())),
        ).toBeVisible();
      }
    } finally {
      await page.close();
    }
  });
}
