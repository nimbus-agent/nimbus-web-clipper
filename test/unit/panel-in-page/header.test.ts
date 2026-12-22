// @vitest-environment jsdom
// The panel's recognition header and each outcome the page's resolve can have.

import { describe, expect, it, test, vi } from "vitest";
import type { RelatedHit } from "../../../src/shared/types.ts";
import {
  harness,
  headerText,
  hit,
  loadPanel,
  mountPanelWithResolve,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("panel-in-page recognition header", () => {
  const item = {
    id: "i1",
    service: "github",
    type: "pr",
    title: "Add thing",
    url: "https://github.com/acme/web/pull/1",
    modifiedAt: 1_700_000_000_000,
  };
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #1",
    resolveUrl: "https://github.com/acme/web/pull/1",
  } as const;

  /** Answer both messages the panel sends, by kind. */
  function respond(resolveResponse: unknown, relatedItems: RelatedHit[] = [hit]): void {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return resolveResponse;
      }
      return { kind: "related", ok: true, items: relatedItems };
    });
  }

  test("sends the page url for resolution", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "found", matchKind: "exact", item },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(harness.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "resolve", pageUrl: window.location.href }),
      );
    });
  });

  test("a resolved item is named in the header", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "found", matchKind: "exact", item },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).toContain("GitHub PR · acme/web #1");
      expect(headerText()).toContain("Add thing");
    });
  });

  test("a miss says not indexed, and does NOT imply the related hits are the page", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: true },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("Not indexed");
    });
  });

  // Closes the gap where `outcome.fetchable` flows from the wire into the header:
  // every fixture under test/unit/panel-view/ passes `fetchable` as a hardcoded literal, so
  // it alone can't tell a real wire-through from a hardcoded `false`. This drives
  // a genuine ResolveResponse end to end through headerFrom/renderShell.
  test("a fetchable miss offers a fetch button naming the product", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: true },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).toContain("Not indexed");
    });
    expect(shadow()?.querySelector(".nimbus-related__header-state button")?.textContent).toBe(
      "Fetch this from GitHub",
    );
  });

  test("an unfetchable miss offers no fetch button", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: false },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).toContain("Not indexed");
    });
    // No fetch button — nothing left to fetch. This is exactly the miss
    // offersCapture() covers, so a capture offer renders in its place; wiring
    // its click is a later task, but the render itself is this one's.
    expect(shadow()?.querySelector(".nimbus-related__fetch")).toBeNull();
    expect(shadow()?.querySelector(".nimbus-related__capture")).not.toBeNull();
  });

  test("an unsupported gateway is a first-class state, not an error", async () => {
    respond({ kind: "resolve", ok: false, recognition, reason: "unsupported" });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("can't resolve pages yet");
    });
  });

  test("the related lane still renders when resolve fails", async () => {
    respond({ kind: "resolve", ok: false, recognition, reason: "unreachable" });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.querySelectorAll(".nimbus-related__item")).toHaveLength(1);
    });
  });

  test("an unrecognised page still renders the related lane", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("Not a recognised Nimbus surface");
      expect(shadow()?.querySelectorAll(".nimbus-related__item")).toHaveLength(1);
    });
  });

  test("a malformed resolve response degrades to an error header, never a crash", async () => {
    respond({ kind: "resolve", ok: true });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("Couldn't read Nimbus's answer.");
    });
  });
});

describe("panel-in-page resolve outcomes", () => {
  it("renders scope guidance for an insufficient_scope reason", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: false,
      reason: "insufficient_scope",
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "a/b #1",
        resolveUrl: "https://github.com/a/b/pull/1",
      },
    });
    expect(panel.textContent).toContain("nimbus clip scopes");
    expect(panel.textContent).not.toContain("had an error");
  });

  it("renders the real built command when the 403 carried a scope gap", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: false,
      reason: "insufficient_scope",
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "a/b #1",
        resolveUrl: "https://github.com/a/b/pull/1",
      },
      scopeGap: { label: "chrome", required: "resolve", granted: ["clip", "briefs"] },
    });
    expect(panel.textContent).toContain("nimbus clip scopes chrome --set clip,briefs,resolve");
  });

  // A failure reason this panel has no sentence of its own for still gets an
  // honest one — never a blank header, and never another reason's wording.
  it("renders the generic resolve sentence for a reason with no copy of its own", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: false,
      reason: "rate_limited",
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "a/b #1",
        resolveUrl: "https://github.com/a/b/pull/1",
      },
    });
    expect(panel.textContent).toContain("GitHub PR · a/b #1");
    expect(panel.textContent).toContain("Couldn't resolve this page.");
    expect(panel.textContent).not.toContain("Nimbus had an error resolving this page.");
  });

  it("renders the chooser for an ambiguous outcome and settles on the clicked candidate", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product: "jira",
        kind: "issue",
        label: "Jira issue",
        ref: "ABC-1",
        resolveUrl: "https://acme.atlassian.net/browse/ABC-1",
      },
      outcome: {
        kind: "ambiguous",
        fetchable: false,
        truncated: false,
        candidates: [
          { id: "a", service: "jira", type: "issue", title: "One", url: null },
          { id: "b", service: "jira", type: "issue", title: "Two", url: null },
        ],
      },
    });

    const buttons = panel.querySelectorAll("button.nimbus-related__candidate");
    expect(buttons).toHaveLength(2);
    (buttons[1] as HTMLButtonElement).click();

    expect(panel.textContent).toContain("Two");
    expect(panel.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(0);
  });

  // `headerFrom` must carry the truncation flag through, not only the list.
  // Upstream sends an EMPTY candidate list when it would have to truncate, so a
  // dropped flag would put an empty chooser under "Several indexed items match"
  // instead of saying the answer is on no list the panel could show.
  it("says so, and offers no chooser, when an ambiguous answer was truncated", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product: "jira",
        kind: "issue",
        label: "Jira issue",
        ref: "ABC-1",
        resolveUrl: "https://acme.atlassian.net/browse/ABC-1",
      },
      outcome: { kind: "ambiguous", fetchable: false, truncated: true, candidates: [] },
    });

    expect(panel.textContent).toContain("Too many matches to choose from");
    expect(panel.textContent).not.toContain("Several indexed items match this page");
    expect(panel.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(0);
  });

  // The gap `headerFrom` closes: nothing else makes a COLD panel open (no
  // capture performed in this session) show the captured-copy header.
  // Without this branch, a page captured last week would present as ordinary
  // connector data the moment the panel is reopened — exactly the dishonesty
  // the `captured` header arm exists to prevent.
  it("a cold panel open on a captured item renders the captured header, not resolved", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "acme/web #9",
        resolveUrl: "https://github.com/acme/web/pull/9",
      },
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "nimbus:clip:1",
          service: "nimbus",
          type: "web_clip",
          title: "Runbook copy",
          url: "https://github.com/acme/web/pull/9",
          modifiedAt: 1_700_000_000_000,
        },
      },
    });

    expect(panel.textContent).toContain("Runbook copy");
    expect(panel.textContent).toContain("copy you saved");
    expect(panel.querySelector(".nimbus-related__recapture")).not.toBeNull();
    // The `resolved` arm WOULD render a surface line ("GitHub PR ·
    // acme/web #9") for this same recognised page — `captured` renders none,
    // which is the one observable difference proving `headerFrom` took the
    // `captured` branch rather than the `resolved` one it used to fall into.
    expect(panel.querySelector(".nimbus-related__surface")).toBeNull();
  });
});

describe("panel-in-page lane state", () => {
  test("a lane the user collapsed stays collapsed across the next repaint", async () => {
    // resolve and related settle at different times and each repaints the shell.
    let settleResolve: (value: unknown) => void = () => {};
    harness.sendMessage.mockImplementation((message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "related") {
        return Promise.resolve({ kind: "related", ok: true, items: [hit] });
      }
      return new Promise((r) => {
        settleResolve = r;
      });
    });

    await loadPanel();
    const lane = (): HTMLDetailsElement | null | undefined =>
      shadow()?.querySelector<HTMLDetailsElement>('[data-lane="related"]');
    await vi.waitFor(() => {
      expect(lane()?.open).toBe(true);
    });

    // The user collapses the lane while the resolve request is still in flight.
    const details = lane();
    if (details) {
      details.open = false;
    }

    settleResolve({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
    });

    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("Not a recognised Nimbus surface");
    });
    expect(lane()?.open).toBe(false);
  });
});
