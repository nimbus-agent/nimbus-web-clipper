// @vitest-environment jsdom
// The popup when the browser or the worker refuses what it asks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src/popup/popup.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

const CANNOT_CLIP = "Nimbus can't clip browser system or store pages.";

let harness: ChromeHarness;

const status = (): string => document.getElementById("status")?.textContent ?? "";
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function boot(): Promise<void> {
  document.body.innerHTML = `
    <p id="lookup" hidden></p>
    <button id="clip-as-pdf" type="button">Clip as PDF</button>
    <output id="status"></output>`;
  document.dispatchEvent(new Event("DOMContentLoaded"));
  await settle();
}

const clipAsPdf = (): void => {
  document.getElementById("clip-as-pdf")?.click();
};

beforeEach(() => {
  harness = installChromeMock();
});

afterEach(() => {
  harness.restore();
});

describe("Clip as PDF", () => {
  beforeEach(boot);

  it("says it cannot clip when there is no active tab", async () => {
    harness.tabsQuery.mockRejectedValue(new Error("no window"));
    clipAsPdf();
    await vi.waitFor(() => expect(status()).toBe(CANNOT_CLIP));
  });

  it("says it cannot clip a browser system page", async () => {
    harness.tabsQuery.mockResolvedValue([{ id: 1, url: "chrome://settings" }]);
    clipAsPdf();
    await vi.waitFor(() => expect(status()).toBe(CANNOT_CLIP));
  });
});

describe("the never-clip-twice line", () => {
  it("is never asked about a browser system page", async () => {
    harness.tabsQuery.mockResolvedValue([{ id: 1, url: "chrome://settings" }]);
    await boot();
    await settle();
    expect(document.getElementById("lookup")?.hidden).toBe(true);
    expect(harness.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "clip-lookup" }),
    );
  });

  it("stays hidden when there is no active tab", async () => {
    harness.tabsQuery.mockRejectedValue(new Error("no window"));
    await boot();
    expect(document.getElementById("lookup")?.hidden).toBe(true);
    expect(harness.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "clip-lookup" }),
    );
  });
});
