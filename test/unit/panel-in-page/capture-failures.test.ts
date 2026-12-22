// @vitest-environment jsdom
// Saving a copy: in-flight state, cancellation and every way the worker can fail it.

import { describe, expect, it, vi } from "vitest";
import { trustedClick } from "../helpers/trusted-click.ts";
import { CAPTURE, CAPTURED_RESOLVE, PREVIEW, UNFETCHABLE_MISS } from "./capture-fixtures.ts";
import {
  clickCapture,
  clickPreviewCancel,
  clickPreviewSend,
  clickRecapture,
  flush,
  harness,
  headerText,
  loadPanel,
  mountPanelWithScript,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("panel-in-page capture state machine", () => {
  // Update this copy runs the IDENTICAL flow — not a second one. Ingest
  // upserts on the canonicalised URL, so a re-capture refreshes the one item.
  it("Update this copy on the captured header runs the identical capture flow", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [CAPTURED_RESOLVE, CAPTURED_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "updated", bookmarked: true }],
    });

    clickRecapture(panel);
    await flush();

    expect(sent).toContain("capture");
    expect(sent).toContain("clip");
    expect(sent.filter((k) => k === "resolve").length).toBeGreaterThan(1);
  });

  // Every in-flight state renders: with preview OFF there is no confirm
  // step, so the status lines are the only sign that an injection, a POST
  // and a re-resolve are happening — a click that produces no visible change
  // reads as broken. Held open deliberately so the "Capturing…" status can be
  // observed before it resolves.
  it("shows a status line while capturing, before the capture response lands", async () => {
    let resolveCapture: (value: unknown) => void = () => {};
    harness.sendMessage.mockImplementation((message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return Promise.resolve(UNFETCHABLE_MISS);
      }
      if (kind === "related") {
        return Promise.resolve({ kind: "related", ok: true, items: [] });
      }
      if (kind === "capture") {
        return new Promise((resolve) => {
          resolveCapture = resolve;
        });
      }
      throw new Error(`unscripted message kind ${String(kind)}`);
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const panel = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (panel === null || panel === undefined) {
      throw new Error("panel body not found");
    }

    clickCapture(panel);
    await flush();

    expect(headerText()).toContain("Capturing this page");

    // Settle the held request so it doesn't leak into a later test — a plain
    // refusal, so this test stays about the ONE status line under test rather
    // than exercising the clip step too.
    resolveCapture({ kind: "capture", ok: false, reason: "empty" });
    await flush();
  });

  // `capturing` latches for the whole round trip, the capture twin of the
  // fetch double-click test: the offer clicked again while its capture is
  // still out (a double-click on the same control) starts no second capture.
  it("a second click on the offer while its capture is out sends one capture", async () => {
    let resolveCapture: (value: unknown) => void = () => {};
    const sent: string[] = [];
    harness.sendMessage.mockImplementation((message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      sent.push(String(kind));
      if (kind === "resolve") {
        return Promise.resolve(UNFETCHABLE_MISS);
      }
      if (kind === "capture") {
        return new Promise((resolve) => {
          resolveCapture = resolve;
        });
      }
      return Promise.resolve({ kind: "related", ok: true, items: [] });
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const offer = shadow()?.querySelector<HTMLButtonElement>("button.nimbus-related__capture");
    if (offer === null || offer === undefined) {
      throw new Error("capture offer not rendered");
    }

    trustedClick(offer);
    await flush();
    trustedClick(offer);
    await flush();

    expect(sent.filter((kind) => kind === "capture")).toEqual(["capture"]);
    expect(headerText()).toContain("Capturing this page");
    resolveCapture({ kind: "capture", ok: false, reason: "empty" });
    await flush();
  });

  /** The refusal line rendered BENEATH the header — never in place of it. */
  function refusal(panel: HTMLElement): string | null | undefined {
    return panel.querySelector(".nimbus-related__capture-refusal")?.textContent;
  }

  it("a capture the worker cannot deliver refuses, and the offer stays live", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, { resolve: [UNFETCHABLE_MISS] });
    harness.sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));

    clickCapture(panel);
    await flush();

    expect(refusal(panel)).toContain("Couldn't connect to Nimbus.");
    expect(panel.querySelector("button.nimbus-related__capture")).not.toBeNull();
    expect(sent).not.toContain("clip");
  });

  it("an unreadable capture answer refuses as such", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true }],
    });

    clickCapture(panel);
    await flush();

    expect(refusal(panel)).toContain("Couldn't read Nimbus's answer.");
    expect(sent).not.toContain("clip");
  });

  // Declining is not an attempt: the offer must be exactly as usable as before.
  it("Cancel on the capture preview sends nothing and re-arms the offer", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
    });

    clickCapture(panel);
    await flush();
    clickPreviewCancel(panel);
    await flush();

    expect(sent).not.toContain("clip");
    expect(panel.querySelector("button.nimbus-related__fetch-send")).toBeNull();
    // Not latched: a second offer click captures again.
    clickCapture(panel);
    await flush();
    expect(sent.filter((k) => k === "capture")).toHaveLength(2);
  });

  // The Send control the user was holding outlives the Cancel that removed it
  // from the panel; a click on it then has nothing pending to send.
  it("a stale Send clicked after Cancel sends no clip", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
    });

    clickCapture(panel);
    await flush();
    const send = panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    clickPreviewCancel(panel);
    await flush();
    trustedClick(send);
    await flush();

    expect(send).not.toBeNull();
    expect(sent).not.toContain("clip");
  });

  it("a clip the worker cannot deliver refuses, and the offer stays live", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
    });

    clickCapture(panel);
    await flush();
    harness.sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));
    clickPreviewSend(panel);
    await flush();

    expect(refusal(panel)).toContain("Couldn't connect to Nimbus.");
    expect(panel.querySelector("button.nimbus-related__capture")).not.toBeNull();
  });

  it("an unreadable clip answer refuses as such", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "related", ok: true, items: [] }],
    });

    clickCapture(panel);
    await flush();

    expect(sent).toContain("clip");
    expect(refusal(panel)).toContain("Couldn't read Nimbus's answer.");
  });

  // A NON-queued failure is a real refusal — the clip was dropped — so it gets
  // the refusal line (not the queued status line) and the offer stays live.
  it("a clip failure that was not queued refuses with its own sentence", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: false, reason: "payload_too_large" }],
    });

    clickCapture(panel);
    await flush();

    expect(refusal(panel)).toContain("Couldn't save this copy to Nimbus.");
    expect(headerText()).not.toContain("queued");
    expect(panel.querySelector("button.nimbus-related__capture")).not.toBeNull();
  });
});
