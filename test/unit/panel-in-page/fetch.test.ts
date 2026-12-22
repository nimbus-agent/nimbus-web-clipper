// @vitest-environment jsdom
// Fetching a page Nimbus has not indexed: preview, send, and what each answer shows.

import { describe, expect, it } from "vitest";
import { trustedClick } from "../helpers/trusted-click.ts";
import {
  clickFetch,
  clickPreviewCancel,
  clickPreviewSend,
  flush,
  harness,
  mountPanelWithScript,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("panel-in-page fetch state machine", () => {
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #1",
    resolveUrl: "https://github.com/acme/web/pull/1",
  } as const;

  const miss = {
    kind: "resolve",
    ok: true,
    recognition,
    outcome: { kind: "not-indexed", fetchable: true },
  };

  function found(): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "i1",
          service: "github",
          type: "pr",
          title: "Add thing",
          url: "https://github.com/acme/web/pull/1",
          modifiedAt: Date.now(),
        },
      },
    };
  }

  const indexed = {
    kind: "fetch",
    ok: true,
    recognition,
    outcome: { kind: "indexed", itemId: "i1" },
  };

  const timedOut = {
    kind: "fetch",
    ok: false,
    recognition,
    reason: "timeout",
  };

  const rateLimited = {
    kind: "fetch",
    ok: true,
    recognition,
    outcome: { kind: "rate-limited" },
  };

  it("pressing Fetch shows the target and sends NO fetch yet", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();

    // The assertion that matters: the trace shows the resolve only.
    expect(sent).toEqual(["resolve"]);
    expect(panel.textContent).toContain("Address");
  });

  it("confirming sends exactly one fetch", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss, found()],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();

    expect(sent).toEqual(["resolve", "fetch", "resolve"]);
  });

  it("cancelling sends nothing AND leaves the fetch button usable", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss, found()],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    clickPreviewCancel(panel);
    await flush();
    expect(sent).toEqual(["resolve"]);

    // `fetchSent` must NOT have latched. Cancelling is not an attempt, and a
    // latch here would turn "no thanks" into "never again" for this panel.
    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
    expect(sent).toEqual(["resolve", "fetch", "resolve"]);
  });

  it("fetches on click, then re-resolves to show the item", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss, found()],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();

    expect(sent).toEqual(["resolve", "fetch", "resolve"]);
    expect(panel.textContent).toContain("Updated just now");
  });

  it("after a timeout, Check again re-resolves and does NOT fetch again", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [timedOut],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
    expect(panel.textContent).toContain("Still working");

    (panel.querySelector("button") as HTMLButtonElement).click(); // Check again
    await flush();

    // One fetch, ever. The recovery click is a resolve.
    expect(sent.filter((k) => k === "fetch")).toHaveLength(1);
    expect(sent[sent.length - 1]).toBe("resolve");
  });

  it("does not re-offer the Fetch button when the recovery resolve is still a miss", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [timedOut],
    });

    clickFetch(panel); // Fetch
    await flush();
    clickPreviewSend(panel); // confirm
    await flush();
    (panel.querySelector("button") as HTMLButtonElement).click(); // Check again
    await flush();

    // Falling back to not-indexed would restore the Fetch button and allow a second
    // outbound request for work possibly still in flight.
    expect(panel.textContent).toContain("Still working");
    expect(panel.textContent).not.toContain("Fetch this from");
    expect(sent.filter((k) => k === "fetch")).toHaveLength(1);
  });

  // The other guard behind the same rule. An `indexed` answer clears `fetchState`
  // before it re-resolves, so the test above's guard is gone by then: if the index
  // has not caught up and that resolve is still a miss, only the `fetchSent` latch
  // `headerFrom` passes down keeps the button away — a button `sendFetch` would
  // then ignore, since the latch is still set.
  it("does not re-offer the Fetch button when an indexed fetch's re-resolve is still a miss", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();

    expect(sent).toEqual(["resolve", "fetch", "resolve"]);
    expect(panel.textContent).toContain("Not indexed");
    expect(panel.querySelector(".nimbus-related__fetch")).toBeNull();
  });

  it("a rate-limited outcome renders Try again", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [rateLimited],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();

    expect(panel.textContent).toContain("Rate limited");
    const labels = Array.from(panel.querySelectorAll("button")).map((b) => b.textContent);
    expect(labels).toContain("Try again");
  });

  it("clicking Try again after rate-limited sends a second fetch", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [rateLimited, indexed],
    });

    clickFetch(panel); // Fetch
    await flush();
    clickPreviewSend(panel); // confirm the first fetch
    await flush();
    (panel.querySelector("button") as HTMLButtonElement).click(); // Try again -> a fresh preview
    await flush();
    clickPreviewSend(panel); // confirm the second fetch
    await flush();

    // rate_limited is returned before any outbound call happens — unlike
    // timeout, a second fetch after it is exactly as safe as the first.
    expect(sent.filter((k) => k === "fetch")).toHaveLength(2);
  });

  it("pins the distinction: a timeout followed by a recovery click still sends exactly one fetch", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [timedOut],
    });

    clickFetch(panel); // Fetch
    await flush();
    clickPreviewSend(panel); // confirm
    await flush();
    (panel.querySelector("button") as HTMLButtonElement).click(); // Check again
    await flush();

    // Unlike rate-limited, timeout means an outbound call may still be
    // running — the latch must stay set and the recovery click must be a
    // resolve, not a second fetch.
    expect(sent.filter((k) => k === "fetch")).toHaveLength(1);
    expect(sent[sent.length - 1]).toBe("resolve");
  });

  // FIX 1: a fetch response that fails with a synthesised, non-recognising
  // `recognition` (the service worker's catch-all on a rejected getOrigins/
  // getConnection — see service-worker.ts's isFetchRequest branch) must NOT
  // discard the surface the panel already knows from the prior resolve. The
  // panel closure's own `surface`, not `res.recognition`, is what
  // `fetchOutcomeHeader` renders — checking `res.recognition` first (the old
  // order) threw that away and rendered "Not a recognised Nimbus surface" for
  // a page the panel had just correctly identified.
  it("a fetch failure with a non-recognising recognition keeps the surface line, not 'unrecognised'", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [
        {
          kind: "fetch",
          ok: false,
          reason: "server_error",
          recognition: { ok: false, reason: "unknown-host" },
        },
      ],
    });

    clickFetch(panel); // Fetch
    await flush();
    clickPreviewSend(panel); // confirm
    await flush();

    expect(panel.textContent).toContain("GitHub PR · acme/web #1");
    expect(panel.textContent).toContain("Nimbus had an error fetching this page.");
    expect(panel.textContent).not.toContain("Not a recognised Nimbus surface");
  });

  // The Send control is replaced on the repaint its own click triggers, but a
  // second click can still land on the element the user is holding. The latch,
  // not the DOM, is what keeps that to one outbound request.
  it("a double click on Send still sends exactly one fetch", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss, found()],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    const send = panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    trustedClick(send);
    trustedClick(send);
    await flush();

    expect(sent.filter((k) => k === "fetch")).toHaveLength(1);
  });

  /** Opens the fetch preview and confirms it, letting the fetch settle. */
  async function confirmOneFetch(panel: HTMLElement): Promise<void> {
    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
  }

  it("a fetch the worker cannot deliver says so, keeping the surface line", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, { resolve: [miss] });
    harness.sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("GitHub PR · acme/web #1");
    expect(panel.textContent).toContain("Couldn't connect to Nimbus.");
    // Still latched: the send may have reached the worker before it failed.
    expect(panel.querySelector("button.nimbus-related__fetch")).toBeNull();
  });

  it("an unreadable fetch answer is reported as such, not as a miss", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [{ kind: "fetch", ok: true }],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("GitHub PR · acme/web #1");
    expect(panel.textContent).toContain("Couldn't read Nimbus's answer.");
  });

  it("a fetch refused for scope names the fetch scope and the exact command", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [
        {
          kind: "fetch",
          ok: false,
          recognition,
          reason: "insufficient_scope",
          scopeGap: { label: "chrome", required: "fetch", granted: ["clip", "resolve"] },
        },
      ],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("This pairing can't fetch pages yet.");
    expect(panel.textContent).toContain(
      "Grant it on the gateway: nimbus clip scopes chrome --set clip,resolve,fetch",
    );
  });

  it("a fetch refused for scope WITHOUT detail falls back to naming the tool only", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [{ kind: "fetch", ok: false, recognition, reason: "insufficient_scope" }],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("This pairing can't fetch pages yet.");
    expect(panel.textContent).toContain(
      "Grant it on the gateway: run nimbus clip status to find this device, then nimbus clip scopes.",
    );
    expect(panel.textContent).not.toContain("--set");
  });

  it("a fetch failure with a reason this panel has no sentence for gets the generic one", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [{ kind: "fetch", ok: false, recognition, reason: "payload_too_large" }],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("Couldn't fetch this page.");
    expect(panel.textContent).not.toContain("Nimbus had an error fetching this page.");
  });

  it("a successful fetch answer that no longer recognises the page renders unrecognised", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [
        {
          kind: "fetch",
          ok: true,
          recognition: { ok: false, reason: "unknown-host" },
          outcome: { kind: "unfetchable" },
        },
      ],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("Not a recognised Nimbus surface");
  });

  it("an unfetchable outcome says Nimbus can't fetch this page, with no retry", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [{ kind: "fetch", ok: true, recognition, outcome: { kind: "unfetchable" } }],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("Nimbus can't fetch this page.");
    const labels = Array.from(panel.querySelectorAll("button")).map((b) => b.textContent);
    expect(labels).not.toContain("Try again");
    expect(labels).not.toContain("Check again");
  });
});
