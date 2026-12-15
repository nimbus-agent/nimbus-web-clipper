/**
 * Covers `docs/development.md` → "Manual verification — Video transcripts",
 * the caption-track step (id video-transcript).
 *
 * The unit tests fake `TextTrack` loading through a seam, because jsdom loads
 * no tracks; what only a real Chromium gives is the browser fetching the
 * page's own `.vtt` once the capture switches the track to `hidden`, parsing
 * it into cues, and the capture switching it back. It asserts on the wire:
 * the body is the cue text with the `<v>` voice tag stripped, and the
 * `transcript` marker never travels.
 *
 * Saved through the panel's "Save a copy", as `capture-shape.e2e.ts` does
 * (Playwright cannot clip from the popup, whose active tab would be the popup
 * page itself).
 */
import { expect, test } from "@playwright/test";
import { launchExtension } from "../../scripts/e2e/launch.ts";
import type { FedClip } from "../../scripts/screenshots/gateway-fixtures.ts";
import { togglePanel } from "./helpers.ts";

export const COVERS = ["video-transcript"] as const;

test("Save a copy on a captioned video page sends the track's text and restores the track", async () => {
  const sent: FedClip[] = [];
  const h = await launchExtension({ scenario: { onClipIngest: (b) => sent.push(b) } });
  try {
    const page = await h.context.newPage();
    const url = `${h.origin}/sample-video`;
    await page.goto(url);
    await page.bringToFront();
    expect(await page.evaluate(() => document.querySelector("track")?.track.mode)).toBe("disabled");

    await togglePanel(h.sw, url);
    await page.locator(".nimbus-related__capture").click();
    await page.locator(".nimbus-related__fetch-send").click();

    await expect.poll(() => sent.length).toBe(1);
    const body = String(sent[0]?.body);
    expect(sent[0]?.mode).toBe("article");
    expect(body).toContain("CUE-ONE local-first software keeps your data.");
    expect(body).toContain("CUE-TWO the network can go away.");
    expect(body).toContain("CUE-THREE and the work stays yours.");
    expect(body).not.toContain("<v");
    expect(sent[0]).not.toHaveProperty("transcript");
    // The marker did reach the panel, which names what it saved.
    await expect(
      page.getByText("Saved the video's transcript for “Video fixture” to Nimbus."),
    ).toBeVisible();

    // The page is left as it was found: the track the capture turned on is off again.
    expect(await page.evaluate(() => document.querySelector("track")?.track.mode)).toBe("disabled");
  } finally {
    await h.close();
  }
});
