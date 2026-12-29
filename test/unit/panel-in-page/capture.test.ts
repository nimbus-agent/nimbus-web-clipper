// @vitest-environment jsdom
// Saving a copy of the page: the preview, the send and how each result reads.

import { describe, expect, it } from "vitest";
import {
  CAPTURE,
  CAPTURED_RESOLVE,
  PREVIEW,
  UNFETCHABLE_MISS,
  UNRECOGNISED_RESOLVE,
} from "./capture-fixtures.ts";
import {
  applyIntent,
  clickCapture,
  clickFetch,
  clickPreviewSend,
  flush,
  headerText,
  mountPanelWithScript,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("panel-in-page capture state machine", () => {
  it("preview OFF sends the clip and then re-resolves", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS, CAPTURED_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();

    expect(sent).toContain("capture");
    expect(sent).toContain("clip");
    // The re-resolve is what turns the header into the captured arm.
    expect(sent.filter((k) => k === "resolve").length).toBeGreaterThan(1);
    expect(panel.querySelector(".nimbus-related__recapture")).not.toBeNull();
  });

  it("preview ON does NOT clip until Send is clicked", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS, CAPTURED_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();
    expect(sent).not.toContain("clip");

    clickPreviewSend(panel);
    await flush();
    expect(sent).toContain("clip");
  });

  it("a url-changed refusal says so and does not clip", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: false, reason: "url-changed" }],
    });

    clickCapture(panel);
    await flush();

    expect(sent).not.toContain("clip");
    expect(panel.textContent).toMatch(/moved|changed/i);
  });

  // FINDING 1 (branch review): `captureState` used to win unconditionally in
  // `shownHeader()` and nothing ever cleared a REFUSAL's entry there — a
  // refused capture stranded the panel with no header, no offer, nothing to
  // retry but closing and reopening the panel. The refusal now lives in its
  // own field, rendered BENEATH the header instead of replacing it, so the
  // header — and the very offer that produced the refusal — stays fully live.
  it("a refusal leaves the header and its capture offer live, not stranded", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [
        { kind: "capture", ok: false, reason: "empty" },
        { kind: "capture", ok: true, capture: CAPTURE, preview: null },
      ],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();

    // The refusal is visible...
    expect(panel.textContent).toContain("There's nothing readable on this page to save.");
    // ...but the underlying header — surface line and all — never left.
    expect(headerText()).toContain("GitHub PR");
    expect(headerText()).toContain("acme/web #1");

    // And the offer is a genuinely live control, not a dead one left on
    // screen: clicking it again sends a fresh capture, which this time
    // succeeds all the way through to a clip.
    clickCapture(panel);
    await flush();

    expect(sent.filter((k) => k === "capture")).toHaveLength(2);
    expect(sent).toContain("clip");
  });

  // FINDING 1 (branch review): `loadHeader`'s clearing rule for the sticky
  // capture-success line covered only `captured` — so a post-save re-resolve
  // landing on `ambiguous` left "Saved a copy of …" permanently covering a
  // candidate chooser the user could never again reach. The rule now clears
  // on every settle the user can act on, `ambiguous` included.
  it("a success followed by an ambiguous settle does not cover the chooser", async () => {
    const sent: string[] = [];
    const AMBIGUOUS_RESOLVE = {
      kind: "resolve",
      ok: true,
      recognition: UNFETCHABLE_MISS.recognition,
      outcome: {
        kind: "ambiguous",
        fetchable: false,
        truncated: false,
        candidates: [
          { id: "a", service: "jira", type: "issue", title: "One", url: null },
          { id: "b", service: "jira", type: "issue", title: "Two", url: null },
        ],
      },
    };
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS, AMBIGUOUS_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();

    // The re-resolve settled on an ambiguous answer — the chooser must be
    // reachable, not buried under the sticky "Saved a copy" line.
    expect(headerText()).not.toContain("Saved a copy");
    expect(panel.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(2);
  });

  it("a second click while one is in flight sends only one capture", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
    });

    clickCapture(panel);
    clickCapture(panel);
    await flush();

    expect(sent.filter((k) => k === "capture")).toHaveLength(1);
  });

  // FIX 1 (review round 1): `fetch-blocked` exists ONLY as a `fetchState`
  // value — `headerFrom` never produces it — so every earlier test above
  // reaches the capture offer through `header` (`unrecognised`/`not-indexed`),
  // where `fetchState` is null. This test reaches the offer via `sendFetch`
  // -> `not-configured` instead, so `fetchState` is genuinely non-null when
  // capture starts. `captureRefusal` (FINDING 1, branch review) is rendered
  // as its own line regardless of which header/fetchState combination the
  // offer came from, so this exercises that independence.
  it("a capture refusal renders even when the offer came from a fetch-blocked (not-configured) header", async () => {
    const sent: string[] = [];
    const recognition = {
      ok: true,
      product: "github",
      kind: "pr",
      label: "GitHub PR",
      ref: "acme/web #1",
      resolveUrl: "https://github.com/acme/web/pull/1",
    } as const;
    const panel = await mountPanelWithScript(sent, {
      resolve: [
        {
          kind: "resolve",
          ok: true,
          recognition,
          outcome: { kind: "not-indexed", fetchable: true },
        },
      ],
      fetch: [{ kind: "fetch", ok: true, recognition, outcome: { kind: "not-configured" } }],
      capture: [{ kind: "capture", ok: false, reason: "restricted" }],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
    expect(panel.textContent).toContain("No GitHub connector is configured");

    // The offer is sourced from `fetchState` here, not from `headerFrom`.
    expect(panel.querySelector(".nimbus-related__capture")).not.toBeNull();

    clickCapture(panel);
    await flush();

    // The fetch-blocked box (still `fetchState`) and the refusal (its own
    // `captureRefusal` line) both render — neither replaces the other.
    expect(panel.textContent).toContain("No GitHub connector is configured");
    expect(panel.textContent).toContain("Nimbus can't capture browser system pages.");
  });

  // FIX 2 (review round 1): on the primary target for this feature — a page
  // with no configured connector at all — `handleResolve`'s recognise gate
  // means the post-clip re-resolve can NEVER produce the richer `captured`
  // header (it never even calls the gateway for a page it cannot
  // recognise). Without a save producing its own confirmation, a successful
  // capture on this path would repaint to the exact pre-click "Save a copy"
  // offer — looking exactly like nothing happened.
  it("a successful save on an unrecognised page shows its own confirmation, even though the re-resolve stays a miss", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      // The SAME miss both before and after the clip — mirrors
      // `handleResolve`'s real short-circuit for a page it cannot recognise.
      resolve: [UNRECOGNISED_RESOLVE, UNRECOGNISED_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();

    expect(sent).toContain("clip");
    expect(headerText()).toContain("Saved a copy");
    expect(headerText()).toContain("Runbook");
    // Never claims connector/indexed status it does not have on this path.
    expect(panel.querySelector(".nimbus-related__capture")).toBeNull();
  });

  it("a transcript save says so instead of 'Saved a copy'", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNRECOGNISED_RESOLVE, UNRECOGNISED_RESOLVE],
      capture: [
        {
          kind: "capture",
          ok: true,
          capture: { ...CAPTURE, transcript: "youtube" },
          preview: null,
        },
      ],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: false }],
    });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain("Saved the video's transcript for “Runbook” to Nimbus.");
    expect(headerText()).not.toContain("Saved a copy");
  });

  it.each([
    ["main", "Saved the main section of “Runbook” to Nimbus."],
    ["page", "Saved the text of “Runbook” to Nimbus."],
  ] as const)(
    "a %s fallback save names the part instead of 'Saved a copy'",
    async (fallback, line) => {
      const sent: string[] = [];
      const panel = await mountPanelWithScript(sent, {
        resolve: [UNRECOGNISED_RESOLVE, UNRECOGNISED_RESOLVE],
        capture: [{ kind: "capture", ok: true, capture: { ...CAPTURE, fallback }, preview: null }],
        clip: [{ kind: "clip", ok: true, status: "created", bookmarked: false }],
      });
      clickCapture(panel);
      await flush();
      expect(headerText()).toContain(line);
      expect(headerText()).not.toContain("Saved a copy");
    },
  );

  // A summon the roster refused is not a pending request: when a later reload of the
  // same view (here, the re-resolve after a save) learns the gateway serves huddle,
  // the lane must not appear unasked.
  it("a refused summon does not surface on a later reload of the same view", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [
        { ...UNRECOGNISED_RESOLVE, offeredLanes: ["glossary"] },
        { ...UNRECOGNISED_RESOLVE, offeredLanes: ["glossary", "huddle"] },
      ],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });
    applyIntent({ kind: "lane", lane: "huddle" });
    await flush();
    clickCapture(panel);
    await flush();
    expect(sent.filter((k) => k === "resolve")).toHaveLength(2);
    expect(shadow()?.querySelector('[data-lane="huddle"]')).toBeNull();
  });

  // FIX 3 (review round 1): `ClipResponse`'s `queued` rides on the `ok:
  // false` arm — a queued clip (offline, or rate-limit-paused) was NOT
  // dropped, and reporting it as a plain failure is false. Mirrors
  // popup.ts's own wording for the identical response shape.
  it("a queued clip (offline/rate-limited) is reported as queued, not as a failure", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: false, reason: "unreachable", queued: true }],
    });

    clickCapture(panel);
    await flush();

    expect(headerText()).not.toContain("Couldn't save this copy to Nimbus.");
    expect(headerText()).toContain("Saved offline — will sync when Nimbus is back.");
  });

  it("warns about a dropped clip without putting its title on another page", async () => {
    const panel = await mountPanelWithScript([], {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [
        {
          kind: "clip",
          ok: false,
          reason: "unreachable",
          queued: true,
          dropped: { title: "Old page", count: 1 },
        },
      ],
    });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain("The queue was full, so the oldest clip was removed.");
    expect(headerText()).not.toContain("Old page");
  });

  it("a rate-limited clip says busy, distinctly from the generic queued wording", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: false, reason: "rate_limited", queued: true }],
    });

    clickCapture(panel);
    await flush();

    expect(headerText()).toContain("Nimbus is busy — queued, will retry shortly.");
  });
});
