// @vitest-environment jsdom
// Answers to requests made before a re-read, landing after it.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceTimers,
  clickCapture,
  clickFetch,
  clickPreviewSend,
  harness,
  headerText,
  hit,
  loadPanel,
  shadow,
  status,
  usePanelHooks,
} from "./harness.ts";
import { PR482, PR517, resolvedFor } from "./navigation-fixtures.ts";

usePanelHooks();

describe("following a client-side navigation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Every async step in the panel re-checks `generation` after its await, so an
  // answer — or a failure — for the page the panel has LEFT is dropped rather
  // than painted over the page it moved on to. Each test parks one request,
  // re-reads to #517 while it is still out, then lets the stale outcome land.
  describe("answers that land after a re-read", () => {
    type Outcome = { readonly value: unknown } | { readonly error: Error };

    const unreachable: Outcome = { error: new Error("Extension context invalidated.") };

    function missOn482(fetchable: boolean): unknown {
      return {
        kind: "resolve",
        ok: true,
        recognition: PR482,
        outcome: { kind: "not-indexed", fetchable },
      };
    }

    const CAPTURE = {
      url: "https://github.com/acme/web/pull/482",
      title: "Add retry budget",
      mode: "article" as const,
      body: "Some readable body text.",
      readableFound: true,
    };

    const PREVIEW = {
      fields: [{ label: "Title", value: "Add retry budget" }],
      excerpt: "Some readable body text.",
      bodyLength: 24,
      truncated: false,
    };

    interface Route {
      /** Every message sent, in order: its kind, and its page where it names one. */
      readonly sent: readonly { readonly kind: string; readonly pageUrl: string | undefined }[];
      /** Lands the parked request's outcome. */
      settle(outcome: Outcome): void;
      /** Whether the parked request has actually gone out. */
      parked(): boolean;
    }

    /**
     * Routes the panel's traffic: `recognise` follows the url, #517 always
     * resolves as found, #482's resolves answer from `pinned` in order (the
     * last one repeating), and the `nth` (0-based) request of `hold.kind` is
     * parked until the test settles it. Anything else answers from `answers`,
     * or as an empty related list.
     */
    function route(opts: {
      readonly pinned: readonly unknown[];
      readonly hold: { readonly kind: string; readonly nth?: number };
      readonly answers?: Readonly<Record<string, unknown>>;
    }): Route {
      const sent: { kind: string; pageUrl: string | undefined }[] = [];
      const seen: Record<string, number> = {};
      let pinnedCalls = 0;
      let isParked = false;
      // No-op initial value — see the identical note on `releaseStale` above.
      let release: (outcome: Outcome) => void = () => {};
      harness.sendMessage.mockImplementation(async (message: unknown) => {
        const m = message as { kind?: string; pageUrl?: string };
        const kind = m.kind ?? "";
        sent.push({ kind, pageUrl: m.pageUrl });
        const nth = seen[kind] ?? 0;
        seen[kind] = nth + 1;
        if (kind === opts.hold.kind && nth === (opts.hold.nth ?? 0)) {
          isParked = true;
          return await new Promise((resolve, reject) => {
            release = (outcome) => {
              if ("error" in outcome) {
                reject(outcome.error);
              } else {
                resolve(outcome.value);
              }
            };
          });
        }
        const on517 = (m.pageUrl ?? "").includes("/pull/517");
        if (kind === "recognise") {
          return { kind: "recognition", ok: true, recognition: on517 ? PR517 : PR482 };
        }
        if (kind === "resolve") {
          if (on517) {
            return resolvedFor(PR517);
          }
          const answer = opts.pinned[Math.min(pinnedCalls, opts.pinned.length - 1)];
          pinnedCalls += 1;
          return answer;
        }
        return opts.answers?.[kind] ?? { kind: "related", ok: true, items: [] };
      });
      return { sent, settle: (outcome) => release(outcome), parked: () => isParked };
    }

    async function mountOn482(): Promise<ShadowRoot> {
      window.history.pushState({}, "", "/acme/web/pull/482");
      await loadPanel();
      await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
      const root = shadow();
      if (root === null) throw new Error("panel shadow root not found");
      return root;
    }

    /** Moves the tab to #517 and clicks the notice's Re-read: from here on the
     *  panel describes #517, and whatever is still out belongs to #482. */
    async function rereadTo517(root: ShadowRoot): Promise<void> {
      window.history.pushState({}, "", "/acme/web/pull/517");
      await advanceTimers(600);
      const reread = root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button");
      if (reread === null) throw new Error("the navigation notice never appeared");
      reread.click();
      await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
      expect(headerText()).toContain("acme/web #517");
    }

    function kindsSince(r: Route, from: number): string[] {
      return r.sent.slice(from).map((m) => m.kind);
    }

    const fetchOutcomes: [string, Outcome, string][] = [
      [
        "an answer",
        { value: { kind: "fetch", ok: false, recognition: PR482, reason: "timeout" } },
        "Still working",
      ],
      ["a failure", unreachable, "Couldn't connect to Nimbus."],
    ];

    it.each(fetchOutcomes)(
      "%s for a fetch of the page it left is dropped",
      async (_label, outcome, stale) => {
        const r = route({ pinned: [missOn482(true)], hold: { kind: "fetch" } });
        const root = await mountOn482();
        clickFetch(root);
        await advanceTimers(0);
        clickPreviewSend(root);
        await advanceTimers(0);
        expect(r.parked()).toBe(true);
        expect(headerText()).toContain("Fetching from GitHub");

        await rereadTo517(root);
        r.settle(outcome);
        await advanceTimers(0);

        expect(headerText()).toContain("acme/web #517");
        expect(headerText()).not.toContain(stale);
      },
    );

    // An answer that WOULD have gone on to send the clip (the preview is off) is
    // the costly one: it would save the page the panel already left.
    const captureOutcomes: [string, Outcome][] = [
      ["an answer", { value: { kind: "capture", ok: true, capture: CAPTURE, preview: null } }],
      ["a failure", unreachable],
    ];

    it.each(captureOutcomes)(
      "%s for a capture of the page it left is dropped",
      async (_label, outcome) => {
        const r = route({ pinned: [missOn482(false)], hold: { kind: "capture" } });
        const root = await mountOn482();
        clickCapture(root);
        await advanceTimers(0);
        expect(r.parked()).toBe(true);
        expect(headerText()).toContain("Capturing this page");

        await rereadTo517(root);
        const before = r.sent.length;
        r.settle(outcome);
        await advanceTimers(0);

        expect(kindsSince(r, before)).toEqual([]);
        expect(headerText()).toContain("acme/web #517");
        expect(root.querySelector(".nimbus-related__capture-refusal")).toBeNull();
      },
    );

    const clipOutcomes: [string, Outcome][] = [
      ["a refusal", { value: { kind: "clip", ok: false, reason: "payload_too_large" } }],
      ["a failure", unreachable],
    ];

    it.each(clipOutcomes)(
      "%s for a clip of the page it left is dropped",
      async (_label, outcome) => {
        const r = route({
          pinned: [missOn482(false)],
          hold: { kind: "clip" },
          answers: { capture: { kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW } },
        });
        const root = await mountOn482();
        clickCapture(root);
        await advanceTimers(0);
        clickPreviewSend(root);
        await advanceTimers(0);
        expect(r.parked()).toBe(true);
        expect(headerText()).toContain("Saving to Nimbus");

        await rereadTo517(root);
        const before = r.sent.length;
        r.settle(outcome);
        await advanceTimers(0);

        expect(kindsSince(r, before)).toEqual([]);
        expect(headerText()).toContain("acme/web #517");
        expect(root.querySelector(".nimbus-related__capture-refusal")).toBeNull();
      },
    );

    const relatedOutcomes: [string, Outcome][] = [
      ["an answer", { value: { kind: "related", ok: true, items: [hit] } }],
      ["a failure", unreachable],
    ];

    it.each(relatedOutcomes)(
      "%s for Related on the page it left is dropped",
      async (_label, outcome) => {
        const r = route({ pinned: [resolvedFor(PR482)], hold: { kind: "related" } });
        const root = await mountOn482();
        await advanceTimers(0);
        expect(r.parked()).toBe(true);

        await rereadTo517(root);
        await vi.waitFor(() => expect(status()).toBe("No related items found."));
        r.settle(outcome);
        await advanceTimers(0);

        expect(status()).toBe("No related items found.");
        expect(root.querySelector('details[data-lane="related"]')?.textContent).not.toContain(
          "Doc",
        );
      },
    );

    // "Check again" re-resolves the pinned page; a re-read landing while that
    // resolve is out must keep the header on the page it moved to.
    const recheckOutcomes: [string, Outcome, string][] = [
      ["an answer", { value: resolvedFor(PR482) }, "acme/web #482"],
      ["a failure", unreachable, "Couldn't connect to Nimbus."],
    ];

    it.each(recheckOutcomes)(
      "%s for a re-check of the page it left is dropped",
      async (_label, outcome, stale) => {
        const r = route({
          pinned: [missOn482(true)],
          hold: { kind: "resolve", nth: 1 },
          answers: { fetch: { kind: "fetch", ok: false, recognition: PR482, reason: "timeout" } },
        });
        const root = await mountOn482();
        clickFetch(root);
        await advanceTimers(0);
        clickPreviewSend(root);
        await advanceTimers(0);
        const checkAgain = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
          (button) => button.textContent === "Check again",
        );
        if (checkAgain === undefined) throw new Error("no Check again control");
        checkAgain.click();
        await advanceTimers(0);
        expect(r.parked()).toBe(true);

        await rereadTo517(root);
        r.settle(outcome);
        await advanceTimers(0);

        expect(headerText()).toContain("acme/web #517");
        expect(headerText()).not.toContain(stale);
      },
    );

    // A failed run for the OLD item must neither paint its failure into the new
    // item's lane nor leave that lane marked as failed — a lane that is not
    // `collapsed` never starts a run on expand, so the new item could not run.
    it("a failed agent run of the page it left leaves the new page's lane runnable", async () => {
      const r = route({
        pinned: [resolvedFor(PR482)],
        hold: { kind: "agent-run" },
        answers: {
          "agent-run": { kind: "agent-state", lane: "impact", state: { kind: "done", brief: "b" } },
        },
      });
      const root = await mountOn482();
      const impact = (): HTMLDetailsElement | null =>
        root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');
      const expandImpact = async (): Promise<void> => {
        const lane = impact();
        if (lane === null) throw new Error("impact lane not rendered");
        // `open = true` BEFORE dispatching — see the identical note above.
        lane.open = true;
        lane.dispatchEvent(new Event("toggle"));
        await advanceTimers(0);
      };
      await expandImpact();
      expect(r.parked()).toBe(true);

      await rereadTo517(root);
      r.settle(unreachable);
      await advanceTimers(0);
      expect(impact()?.textContent).not.toContain("Couldn't connect to Nimbus.");

      await expandImpact();
      expect(r.sent.filter((m) => m.kind === "agent-run").map((m) => m.pageUrl)).toEqual([
        expect.stringContaining("/pull/482"),
        expect.stringContaining("/pull/517"),
      ]);
    });
  });
});
