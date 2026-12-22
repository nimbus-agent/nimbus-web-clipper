/** @vitest-environment jsdom */
// Parts of the open panel driven on their own: what a queued clip shows, the PDF
// clip when the worker cannot be reached or answers nonsense, and where focus goes
// across a repaint.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createCaptureFlow } from "../../src/panel/panel-in-page/capture-flow.ts";
import { createCaptureSlot } from "../../src/panel/panel-in-page/capture-slot.ts";
import { focusKeeper } from "../../src/panel/panel-in-page/focus-keeper.ts";
import { createHeaderBoard, shownHeader } from "../../src/panel/panel-in-page/header-board.ts";
import { createPagePin } from "../../src/panel/panel-in-page/page-pin.ts";
import { createPdfClipFlow } from "../../src/panel/panel-in-page/pdf-clip-flow.ts";
import { offersCapture } from "../../src/shared/capture-offer.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

let harness: ChromeHarness;

beforeEach(() => {
  harness = installChromeMock();
});

afterEach(() => {
  harness.restore();
  document.body.replaceChildren();
});

describe("a clip the gateway could not take yet", () => {
  test("shows its status in place of the Save offer, and frees the slot", async () => {
    const capture = {
      url: "https://wiki.example.com/runbook",
      title: "Runbook",
      mode: "article",
      body: "Some readable body text.",
      readableFound: true,
    };
    harness.sendMessage.mockImplementation((message: unknown) =>
      Promise.resolve(
        (message as { kind: string }).kind === "capture"
          ? { kind: "capture", ok: true, capture, preview: null }
          : { kind: "clip", ok: false, reason: "rate_limited", queued: true },
      ),
    );
    const board = createHeaderBoard();
    board.header = { kind: "unrecognised" };
    expect(offersCapture(shownHeader(board))).toBe(true);
    const slot = createCaptureSlot(board);
    const flow = createCaptureFlow({
      page: createPagePin(),
      board,
      slot,
      paint: vi.fn(),
      loadHeader: vi.fn(async () => undefined),
    });

    flow.run();

    await vi.waitFor(() =>
      expect(shownHeader(board)).toMatchObject({
        message: "Nimbus is busy — queued, will retry shortly.",
      }),
    );
    // Nothing to retry: the clip was kept, so the offer does not come back.
    expect(offersCapture(shownHeader(board))).toBe(false);
    expect(slot.busy()).toBe(false);
    expect(slot.refusal()).toBeNull();
  });
});

describe("a PDF clip the worker does not answer properly", () => {
  async function sendOnce() {
    const board = createHeaderBoard();
    const slot = createCaptureSlot(board);
    const paint = vi.fn();
    const loadHeader = vi.fn(async () => undefined);
    const flow = createPdfClipFlow({ page: createPagePin(), board, slot, paint, loadHeader });
    slot.begin();
    await flow.offer("https://example.com/a.pdf", false);
    return { board, slot, loadHeader };
  }

  test.each([
    ["a rejected send", () => Promise.reject(new Error("gone")), "Couldn't connect to Nimbus."],
    [
      "an unreadable answer",
      () => Promise.resolve({ kind: "something-else" }),
      "Couldn't read Nimbus's answer.",
    ],
  ])("%s is a refusal that leaves Save usable", async (_name, answer, message) => {
    harness.sendMessage.mockImplementation(answer);

    const { board, slot, loadHeader } = await sendOnce();

    expect(slot.refusal()).toEqual({ message });
    expect(board.captureState).toBeNull();
    expect(slot.busy()).toBe(false);
    expect(loadHeader).not.toHaveBeenCalled();
  });
});

describe("focus across a repaint of the shell", () => {
  function shell() {
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    const shellHost = document.createElement("div");
    const outside = document.createElement("button");
    root.append(shellHost, outside);
    return { root, shellHost, outside };
  }

  function element(tag: string, className: string): HTMLElement {
    const el = document.createElement(tag);
    el.className = className;
    el.tabIndex = 0;
    return el;
  }

  test("moves to the rebuilt can't-answer notice", () => {
    const { root, shellHost } = shell();
    const before = element("p", "nimbus-panel__notice");
    shellHost.append(before);
    before.focus();

    const restore = focusKeeper(shellHost);
    const after = element("p", "nimbus-panel__notice");
    shellHost.replaceChildren(after);
    restore();

    expect(root.activeElement).toBe(after);
  });

  test("is left alone for a control the rebuild drops", () => {
    const { root, shellHost } = shell();
    const before = element("button", "nimbus-related__action");
    shellHost.append(before);
    before.focus();

    const restore = focusKeeper(shellHost);
    shellHost.replaceChildren(element("button", "nimbus-related__action"));
    restore();

    expect(root.activeElement).toBeNull();
  });

  test("returns to an element the rebuild keeps", () => {
    const { root, shellHost } = shell();
    const kept = element("a", "nimbus-related__title");
    shellHost.append(kept);
    kept.focus();

    const restore = focusKeeper(shellHost);
    shellHost.replaceChildren(kept);
    restore();

    expect(root.activeElement).toBe(kept);
  });

  test("outside the shell is never moved", () => {
    const { root, shellHost, outside } = shell();
    outside.focus();

    const restore = focusKeeper(shellHost);
    shellHost.replaceChildren(element("p", "nimbus-panel__notice"));
    restore();

    expect(root.activeElement).toBe(outside);
  });
});
