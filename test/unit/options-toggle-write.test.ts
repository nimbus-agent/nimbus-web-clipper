// @vitest-environment jsdom
// A settings checkbox whose write storage refuses goes back to the stored value.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../src/options/options.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe("a settings checkbox whose write fails", () => {
  let harness: ChromeHarness;

  beforeEach(async () => {
    harness = installChromeMock();
    document.body.innerHTML = `
      <input id="preview-toggle" type="checkbox" />
      <input id="index-toggle" type="checkbox" />`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await settle();
    harness.storageSet.mockRejectedValue(new Error("quota"));
  });

  afterEach(() => {
    harness.restore();
  });

  it.each([
    ["preview-toggle", true],
    ["index-toggle", false],
  ])("#%s shows the stored value again", async (id, stored) => {
    const box = document.getElementById(id) as HTMLInputElement;
    expect(box.checked).toBe(stored);
    box.checked = !stored;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(box.checked).toBe(stored);
  });
});
