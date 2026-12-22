// @vitest-environment jsdom
// Re-reading the panel for the page the tab now shows.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceTimers,
  clickFetch,
  clickPreviewSend,
  harness,
  headerText,
  loadPanel,
  shadow,
  usePanelHooks,
} from "./harness.ts";
import { mountWatching, notice, PR482, PR517, resolvedFor } from "./navigation-fixtures.ts";

usePanelHooks();

describe("following a client-side navigation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("re-reads on request: new header, lanes reset, nothing running", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    const impactLane = (): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');

    // Expand impact on the PINNED item before the re-read. Without this, the
    // "lanes reset" assertion below passes vacuously — a lane that was never
    // open stays "closed" whether or not reread() actually resets anything.
    const beforeReread = impactLane();
    if (beforeReread !== null) {
      beforeReread.open = true;
    }
    beforeReread?.dispatchEvent(new Event("toggle"));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    expect(impactLane()?.open).toBe(true);

    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);

    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind === "resolve") return resolvedFor(PR517);
      if (m.kind === "recognise") return { kind: "recognition", ok: true, recognition: PR517 };
      return { kind: "related", ok: true, items: [] };
    });
    const callsBeforeReread = harness.sendMessage.mock.calls.length;
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above

    expect(notice(root)).toBeNull();
    expect(headerText()).toContain("acme/web #517");
    // Scoped to calls made AFTER the re-read click: the pre-reread expand above
    // genuinely sent its own "agent-run", so an unscoped `not.toHaveBeenCalledWith`
    // would fail for the wrong reason. What "nothing running" actually claims is
    // that the re-read itself starts no run on the new item.
    const sentAfterReread = harness.sendMessage.mock.calls
      .slice(callsBeforeReread)
      .map((call) => (call[0] as { kind?: string }).kind);
    expect(sentAfterReread).not.toContain("agent-run");
    expect(impactLane()?.open).toBe(false);
  });

  // clearLanePoll cancels a PENDING timer; only the generation guard can stop a
  // poll whose answer is already in flight from starting a fresh loop for the item
  // the panel has stopped describing.
  it("a poll in flight during a re-read neither repaints nor reschedules", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    // No-op initial value, not `null` — see the identical note on `releaseStale`
    // above.
    let releasePoll: (value: unknown) => void = () => {};
    const kinds: string[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      kinds.push(m.kind ?? "");
      if (m.kind === "resolve") return resolvedFor(PR517);
      if (m.kind === "recognise") return { kind: "recognition", ok: true, recognition: PR517 };
      if (m.kind === "agent-run") {
        return { kind: "agent-state", lane: "impact", state: { kind: "running", runId: "r1" } };
      }
      if (m.kind === "agent-state") {
        return await new Promise((resolve) => {
          releasePoll = resolve;
        });
      }
      return { kind: "related", ok: true, items: [] };
    });

    // Start impact on the pinned PR, then let its first poll go out and hang.
    // `el.open = true` BEFORE dispatching: attachLaneToggle swallows a toggle
    // that merely repeats the element's own starting value (see its doc
    // comment) — this is what makes the dispatch below a genuine expand.
    const impactLane = root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');
    if (impactLane !== null) {
      impactLane.open = true;
    }
    impactLane?.dispatchEvent(new Event("toggle"));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    await advanceTimers(1200); // past AGENT_POLL_MS (1000) — the poll is now awaiting
    expect(kinds).toContain("agent-state");

    // Re-read while that poll is still in flight.
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    const afterReread = kinds.length;

    releasePoll({ kind: "agent-state", lane: "impact", state: { kind: "running", runId: "r1" } });
    await advanceTimers(3000);
    expect(kinds.slice(afterReread).filter((k) => k === "agent-state")).toEqual([]);
    expect(headerText()).toContain("acme/web #517");
  });

  // Task 6 proves the view renders the generic copy for `pinnedRef: null`; this
  // proves the panel actually produces null when the pinned page had no ref.
  it("uses the generic copy when the pinned page was unrecognised", async () => {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") {
        return {
          kind: "resolve",
          ok: true,
          recognition: { ok: false, reason: "unrecognised-path" },
          outcome: { kind: "not-indexed", fetchable: false },
        };
      }
      if (m.kind === "recognise") {
        return {
          kind: "recognition",
          ok: true,
          recognition: (m.pageUrl ?? "").includes("/pull/482")
            ? PR482
            : { ok: false, reason: "unrecognised-path" },
        };
      }
      return { kind: "related", ok: true, items: [] };
    });
    window.history.pushState({}, "", "/acme/web");
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");

    window.history.pushState({}, "", "/acme/web/pull/482");
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain(
      "This panel is still about the page you opened it on.",
    );
  });

  it("sends the NEW pinned url after a re-read", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    const newPin = window.location.href;

    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind === "resolve") return resolvedFor(PR517);
      if (m.kind === "recognise") return { kind: "recognition", ok: true, recognition: PR517 };
      if (m.kind === "agent-run")
        return { kind: "agent-state", lane: "impact", state: { kind: "done", brief: "b" } };
      return { kind: "related", ok: true, items: [] };
    });
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    // `el.open = true` BEFORE dispatching — see the identical note above.
    const impactLane = root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');
    if (impactLane !== null) {
      impactLane.open = true;
    }
    impactLane?.dispatchEvent(new Event("toggle"));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above

    expect(harness.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "agent-run", pageUrl: newPin }),
    );
  });

  // IMPORTANT 2: the design spec's reset test promised coverage of "lane state,
  // `chosen`, `fetchState` and `fetchSent`" — the shipped tests cover only lane
  // state and the header. If `reread()` ever dropped `fetchState = null`,
  // `paint()`'s `fetchState !== null` precedence would keep showing the OLD
  // page's fetch-in-progress header over a panel now pinned to a different
  // item; if it dropped `fetchSent = false`, `headerFrom` would force
  // `fetchable: false` on every resolve for the rest of the panel's life.
  // Neither has a dedicated test today.
  it("reread resets fetchState and fetchSent — the new page's own miss offers a fresh Fetch button", async () => {
    const missPR482 = {
      kind: "resolve",
      ok: true,
      recognition: PR482,
      outcome: { kind: "not-indexed", fetchable: true },
    };
    const missPR517 = {
      kind: "resolve",
      ok: true,
      recognition: PR517,
      outcome: { kind: "not-indexed", fetchable: true },
    };
    const timedOutFetch = {
      kind: "fetch",
      ok: false,
      recognition: PR482,
      reason: "timeout",
    };

    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") {
        return (m.pageUrl ?? "").includes("/pull/517") ? missPR517 : missPR482;
      }
      if (m.kind === "fetch") {
        return timedOutFetch;
      }
      if (m.kind === "recognise") {
        return {
          kind: "recognition",
          ok: true,
          recognition: (m.pageUrl ?? "").includes("/pull/517") ? PR517 : PR482,
        };
      }
      return { kind: "related", ok: true, items: [] };
    });

    window.history.pushState({}, "", "/acme/web/pull/482");
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");

    // Fetch on the pinned page — the first click opens the confirm preview,
    // the second (Send) confirms it. It times out — `fetchState` latches to
    // `fetch-retry`/`still-working` and `fetchSent` latches `true`, per
    // `sendFetch`'s own doc comment, for the life of THIS page.
    clickFetch(root);
    await advanceTimers(0);
    clickPreviewSend(root);
    await advanceTimers(0);
    expect(headerText()).toContain("Still working");

    // Navigate to a different item and re-read.
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0);

    // (a) the header describes the NEW item and shows no fetch-in-progress
    // text — a stale `fetchState` would keep "Still working" (or "Fetching…")
    // as the header of a panel now pinned to a different item entirely.
    expect(headerText()).toContain("acme/web #517");
    expect(headerText()).not.toContain("Still working");
    expect(headerText()).not.toContain("Fetching");

    // (b) the Fetch affordance is available again for the new page — a stale
    // `fetchSent` would force `fetchable: false` on every resolve for the rest
    // of the panel's life.
    expect(
      root.querySelector<HTMLButtonElement>(".nimbus-related__header-state button")?.textContent,
    ).toBe("Fetch this from GitHub");
  });
});
