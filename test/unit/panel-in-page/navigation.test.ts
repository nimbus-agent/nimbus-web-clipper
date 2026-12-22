// @vitest-environment jsdom
// Noticing that the tab has moved away from the page the panel is pinned to.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceTimers,
  harness,
  headerText,
  host,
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

  it("says nothing when only the sub-tab changed", async () => {
    const root = await mountWatching({ "/pull/482": PR482 });
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
  });

  it("names the pinned item once the tab shows a different one", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  it("clears itself when the user comes back, with no re-read", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(notice(root)).not.toBeNull();
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
  });

  it("checks nothing while the tab is hidden, and immediately once it is visible", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(2000);
    expect(notice(root)).toBeNull();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    expect(notice(root)).not.toBeNull();
  });

  // Back/forward fires popstate, which the panel answers AT ONCE rather than up
  // to one interval later. No time passes here at all, so only the listener
  // can have raised the notice.
  it("checks immediately on popstate, without waiting for the interval", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    window.history.pushState({}, "", "/acme/web/pull/517");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await advanceTimers(0);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  // A host removed by anything but its own teardown — a page script detaching
  // it, say — skips `stopAgentPolls`, so the 2 Hz interval must notice the
  // detached body and stop ITSELF rather than ticking forever with nothing to
  // paint into.
  it("a host removed without its own teardown stops its navigation interval", async () => {
    await mountWatching({ "/pull/482": PR482 });
    const el = host();
    if (el === null) throw new Error("panel host not found");
    harness.sendMessage.mockClear();

    el.remove();
    expect(host()).toBeNull();
    expect(vi.getTimerCount()).toBe(1); // the orphaned panel's interval, still armed

    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);

    expect(vi.getTimerCount()).toBe(0);
    expect(harness.sendMessage).not.toHaveBeenCalled();

    // Nothing aborted the orphan's popstate listener, so a back/forward still
    // reaches its check — which must find the body gone and ask nothing.
    window.dispatchEvent(new PopStateEvent("popstate"));
    await advanceTimers(0);
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });

  // Property 1: `paint()` is response-driven, never tick-driven. A tick whose
  // `recognise` answer leaves `navAway` unchanged (same item, only the sub-tab
  // differs) must not repaint at all — only an actual flip may.
  it("paints on a navAway flip, and only on a flip", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    const body = root.querySelector<HTMLElement>(".nimbus-related__shell");
    if (body === null) throw new Error("panel shell host not found");
    const replaceChildren = vi.spyOn(body, "replaceChildren");
    replaceChildren.mockClear(); // drop the mount-time paints; count only from here

    // Same item, only the sub-tab changed: checkNavigation's own
    // `away === navAway` (false === false) returns before paint() runs.
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    expect(replaceChildren).not.toHaveBeenCalled();

    // A genuine identity change is the one tick that must paint — exactly once.
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(replaceChildren).toHaveBeenCalledTimes(1);
  });

  // The ordering guard. A -> B(same item) -> C(different item) with B's answer
  // deliberately delivered LAST must leave the notice correct for C.
  it("ignores a stale recognition answer that lands after a newer one", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    // Matches the file's own `resolveAgentRun`/`resolvePoll` pattern above: a
    // no-op initial value, not `null` — a `let` reassigned only inside a
    // nested Promise executor narrows to `never` at a later read otherwise
    // (a TypeScript control-flow limitation, not a runtime concern).
    let releaseStale: () => void = () => {};
    // Without this, the test can pass vacuously: if the "/files" branch below
    // were never reached (e.g. a regression that skips sending it, or coalesces
    // it away), `releaseStale` would stay the initial no-op and the test would
    // still see the notice stand — for the wrong reason.
    let staleBranchEntered = false;
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind !== "recognise") return { kind: "related", ok: true, items: [] };
      if ((m.pageUrl ?? "").includes("/files")) {
        staleBranchEntered = true;
        await new Promise<void>((resolve) => {
          releaseStale = resolve;
        });
        return { kind: "recognition", ok: true, recognition: PR482 };
      }
      return { kind: "recognition", ok: true, recognition: PR517 };
    });
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(staleBranchEntered).toBe(true);
    expect(notice(root)).not.toBeNull();
    releaseStale();
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    expect(notice(root)).not.toBeNull();
  });

  // The failure twin of the ordering guard: a check that REJECTS after a newer
  // one already took the marker must not roll the marker back to the url it
  // replaced — the next tick would then re-ask about a url already settled.
  it("a stale check that fails after a newer one leaves the newer marker in place", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    // No-op initial value — see the identical note on `releaseStale` above.
    let failStale: (error: Error) => void = () => {};
    let staleBranchEntered = false;
    const asked: string[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind !== "recognise") return { kind: "related", ok: true, items: [] };
      asked.push(m.pageUrl ?? "");
      if ((m.pageUrl ?? "").includes("/files")) {
        staleBranchEntered = true;
        return await new Promise((_resolve, reject) => {
          failStale = reject;
        });
      }
      return { kind: "recognition", ok: true, recognition: PR517 };
    });
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(staleBranchEntered).toBe(true);
    expect(notice(root)).not.toBeNull();
    const askedBefore = asked.length;

    failStale(new Error("worker unreachable"));
    await advanceTimers(600);

    expect(asked.slice(askedBefore)).toEqual([]);
    expect(notice(root)).not.toBeNull();
  });

  // The false-notice path the response envelope exists to prevent: a storage
  // failure in the worker must not read as "you navigated away" on a page the
  // user never left.
  it("does not raise the notice when the worker could not classify the url", async () => {
    const root = await mountWatching({ "/pull/482": PR482 });
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind === "recognise") return { kind: "recognition", ok: false, reason: "server_error" };
      return { kind: "related", ok: true, items: [] };
    });
    // Same item, only the sub-tab changed — so even a successful check would not
    // notify. The failure arm must not notify either.
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
  });

  // Every OTHER test in this file mounts via `mountWatching`, which awaits the
  // header settling past "Checking Nimbus…" before doing anything else — so
  // none of them ever navigates while `pinnedRecognition` is still null. This
  // one does, deliberately: the interval starts at `createPanel`, before the
  // first resolve is even sent, and `reread()` nulls the pin again for its own
  // whole round trip — both are real windows, not edge cases.
  it("does not permanently suppress the notice for a navigation that lands before the pin exists", async () => {
    let resolveHeader: (value: unknown) => void = () => {};
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") {
        return await new Promise((resolve) => {
          resolveHeader = resolve;
        });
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
    expect(headerText()).toContain("Checking Nimbus");

    // Navigate away WHILE the pin does not exist yet. Without the fix, this
    // tick marks `lastCheckedUrl` as "/pull/517" and never rolls it back
    // (there is no pin to compare against, so `away` is trivially false) —
    // burning the only check this URL will ever get.
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);

    // Let the header resolve now, for the originally pinned page (#482).
    resolveHeader(resolvedFor(PR482));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");

    // The tab is still on #517 and a pin now exists — this tick must still be
    // free to notice it. Without the fix, `lastCheckedUrl` already equals the
    // current URL from the burned check above, so this tick is a no-op and the
    // notice never appears.
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  // A navigation check has no button and no error state, so the next tick is the
  // only recovery there is — a failed check must not be recorded as a done one.
  it("re-checks the same url after the worker was briefly unreachable", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    let failOnce = true;
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind !== "recognise") return { kind: "related", ok: true, items: [] };
      if (failOnce) {
        failOnce = false;
        throw new Error("worker unreachable");
      }
      return { kind: "recognition", ok: true, recognition: PR517 };
    });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  // IMPORTANT 1 regression: `ok: false` means the worker could not classify the
  // URL — a check that reached no conclusion — not "nothing changed here". The
  // existing "worker unreachable" test above navigates to the SAME item, so it
  // cannot tell a burned check from a correct one: no notice is due either way.
  // This one navigates to a DIFFERENT item, so a bug here is directly
  // observable: if the first (ok:false) check is wrongly treated as completed,
  // `lastCheckedUrl` stays marked at the new URL forever and the second,
  // real answer is never even asked for.
  it("re-checks the same url after the worker answered ok:false, and still raises the notice", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    let failOnce = true;
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind !== "recognise") return { kind: "related", ok: true, items: [] };
      if (failOnce) {
        failOnce = false;
        return { kind: "recognition", ok: false, reason: "server_error" };
      }
      return { kind: "recognition", ok: true, recognition: PR517 };
    });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });
});
