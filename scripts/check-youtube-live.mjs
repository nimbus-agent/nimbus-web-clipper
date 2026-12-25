// scripts/check-youtube-live.mjs
// Runs the clipper's own YouTube transcript reader against the live watch page,
// in a headless Chromium (no window), and says whether it still reads.
//
//   node scripts/check-youtube-live.mjs [video-id] [--channel=chromium]
//
// Never part of CI: it needs youtube.com, and YouTube serves more than one
// layout, so one run sees one of them. Run it a few times, in both headless
// modes (the default and `--channel=chromium`), before a release and whenever
// a YouTube clip starts saving a bookmark. A failure is a `YT_SELECTORS` edit
// (src/capture/youtube-transcript/panel.ts). It checks the default read only:
// the language switch is not driven here.

import { chromium } from "@playwright/test";
import { build } from "esbuild";

/** A talk with a human-made transcript in many languages. */
const DEFAULT_VIDEO = "iG9CE55wbtY";

const args = process.argv.slice(2);
const channel = args.find((a) => a.startsWith("--channel="))?.slice("--channel=".length);
const videoId = args.find((a) => !a.startsWith("--")) ?? DEFAULT_VIDEO;

const bundle = await build({
  stdin: {
    contents: 'import * as yt from "./src/capture/youtube-transcript.ts"; globalThis.__yt = yt;',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  write: false,
  target: "chrome120",
});
const reader = bundle.outputFiles[0]?.text ?? "";

/** The panels that are open or hold segments, and whether the description is collapsed. */
function pageState() {
  const laidOut = (el) => {
    const r = el?.getBoundingClientRect();
    return r !== undefined && r.width > 0 && r.height > 0;
  };
  return {
    panels: Array.from(document.querySelectorAll("ytd-engagement-panel-section-list-renderer"))
      .map((p) => ({
        id: p.getAttribute("target-id"),
        open: p.getAttribute("visibility") === "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED",
        segments: p.querySelectorAll(
          "transcript-segment-view-model, ytd-transcript-segment-renderer",
        ).length,
      }))
      .filter((p) => p.open || p.segments > 0),
    collapsed: laidOut(document.querySelector("#description #expand")),
  };
}

async function read(page, interactive) {
  return page.evaluate(async (isInteractive) => {
    const yt = globalThis.__yt;
    const id = yt.videoIdOf(location.href);
    const started = performance.now();
    const r = await yt.readYoutubeTranscript(document, {
      interactive: isInteractive,
      timeoutMs: 5000,
      settleMs: 300,
      videoId: id,
      last: globalThis.__last,
    });
    globalThis.__last = yt.rememberTranscript(id, r.defaultPieces) ?? globalThis.__last;
    return {
      ms: Math.round(performance.now() - started),
      pieces: r.pieces.length,
      // The whole read, so two reads are compared by text and order, not by count.
      texts: r.pieces,
      first: (r.pieces[0] ?? "").slice(0, 60),
      timestamps: r.pieces.filter((s) => /^\d+:\d\d/.test(s)).length,
    };
  }, interactive);
}

/** Two reads with the same texts in the same order, and at least one. */
function sameRead(a, b) {
  return (
    a.texts.length > 0 &&
    a.texts.length === b.texts.length &&
    a.texts.every((t, i) => t === b.texts[i])
  );
}

const failures = [];
function check(what, ok, detail) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail === undefined ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(what);
}

const browser = await chromium.launch({
  headless: true,
  ...(channel === undefined ? {} : { channel }),
  args: ["--mute-audio"],
});
try {
  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 1400, height: 1000 },
  });
  const page = await context.newPage();
  await page.goto(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.waitForSelector("ytd-watch-flexy", { timeout: 30_000 });
  await page.waitForTimeout(5000);
  await page.evaluate(reader);
  const before = await page.evaluate(pageState);
  console.log(`video ${videoId}, ${channel ?? "default headless"}: ${await page.title()}`);

  const first = await read(page, true);
  await page.waitForTimeout(800);
  const afterFirst = await page.evaluate(pageState);
  const where = afterFirst.panels.map((p) => p.id ?? "(no id)").join(", ");
  check(
    "a clip reads the transcript",
    first.pieces > 0,
    `${first.pieces} segments in ${first.ms} ms, panel: ${where}; "${first.first}"`,
  );
  check(
    "no timestamp in the text",
    first.timestamps === 0,
    `${first.timestamps} segments start with one`,
  );
  check("well inside the 5 s deadline", first.ms < 4000, `${first.ms} ms`);
  check(
    "the panel is closed again",
    afterFirst.panels.every((p) => !p.open),
  );
  check("the description is collapsed again", afterFirst.collapsed === before.collapsed);

  const again = await read(page, true);
  await page.waitForTimeout(800);
  check(
    "a re-clip reads the same transcript",
    sameRead(again, first),
    `${again.pieces} segments in ${again.ms} ms`,
  );
  check(
    "the panel is closed after the re-clip",
    (await page.evaluate(pageState)).panels.every((p) => !p.open),
  );

  // The panel opened by hand, with a real pointer click: read it and leave it open.
  await page.evaluate(() => {
    const expand = document.querySelector("#description #expand");
    if (expand instanceof HTMLElement && expand.getBoundingClientRect().width > 0) expand.click();
  });
  await page.waitForTimeout(800);
  const show = page
    .locator("ytd-video-description-transcript-section-renderer button")
    .locator("visible=true")
    .first();
  await show.scrollIntoViewIfNeeded();
  await show.click({ timeout: 8000 });
  await page.waitForTimeout(3000);
  const open = await read(page, true);
  const afterOpen = await page.evaluate(pageState);
  check(
    "a panel opened by hand is read, the same transcript",
    sameRead(open, first),
    `${open.pieces} segments in ${open.ms} ms`,
  );
  check(
    "and stays open",
    afterOpen.panels.some((p) => p.open && p.segments > 0),
  );
  const brief = await read(page, false);
  check(
    "a research brief reads the open panel, the same transcript",
    sameRead(brief, first),
    `${brief.pieces} segments`,
  );
} catch (err) {
  check("the run finished", false, String(err).slice(0, 300));
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(
    `\n${failures.length} check(s) failed. See YT_SELECTORS in src/capture/youtube-transcript/panel.ts.`,
  );
  process.exit(1);
}
console.log("\nYouTube's transcript panel is read as expected.");
