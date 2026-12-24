// @vitest-environment jsdom
// test/unit/options-partial-dom.test.ts
//
// options.ts looks every control up by id and tolerates a page that lacks one
// (or has a different element under that id). Each test boots a deliberately
// partial page and asserts the handler does nothing outward rather than throw.
import { afterEach, describe, expect, test } from "vitest";
import "../../src/options/options.ts";
import type { ConnectionResponse } from "../../src/shared/messages.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

const unpaired: ConnectionResponse = { kind: "connection", paired: false };
const paired: ConnectionResponse = {
  kind: "connection",
  paired: true,
  label: "MacBook",
  origin: "http://127.0.0.1:7474",
  pairedAt: 1_782_518_400_000,
  queueDepth: 0,
  reachable: true,
  stale: false,
};

let harness: ChromeHarness;

async function flush(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

async function bootWith(markup: string, reply: unknown = unpaired): Promise<void> {
  harness = installChromeMock();
  harness.sendMessage.mockResolvedValue(reply);
  document.body.innerHTML = markup;
  document.dispatchEvent(new Event("DOMContentLoaded"));
  await flush();
  harness.sendMessage.mockClear();
}

function kinds(): unknown[] {
  return harness.sendMessage.mock.calls.map((c) => (c[0] as { kind: string }).kind);
}

afterEach(() => {
  harness.restore();
});

describe("a control that is missing or is the wrong element", () => {
  test("Pair does nothing when the origin box is not an input", async () => {
    await bootWith(`
      <div id="origin">http://127.0.0.1:7474</div>
      <input id="code" value="ABC123" />
      <button id="pair" type="button">Pair</button>
      <output id="pairing-status"></output>`);
    (document.getElementById("pair") as HTMLButtonElement).click();
    await flush();
    expect(kinds()).toEqual([]);
    expect(document.getElementById("pairing-status")?.textContent).toBe("");
  });

  test("Find my gateway does nothing when the origin box is not an input", async () => {
    await bootWith(`
      <div id="origin"></div>
      <button id="discover" type="button">Find</button>
      <output id="discover-status"></output>`);
    (document.getElementById("discover") as HTMLButtonElement).click();
    await flush();
    expect(kinds()).toEqual([]);
    expect(document.getElementById("discover-status")?.textContent).toBe("");
  });

  test("Unpair confirms and sends even when its buttons are not <button>s", async () => {
    await bootWith(`
      <a id="unpair" href="#">Unpair this browser</a>
      <span id="unpair-cancel" hidden>Cancel</span>`);
    const unpair = document.getElementById("unpair") as HTMLElement;
    const cancel = document.getElementById("unpair-cancel") as HTMLElement;

    unpair.click();
    await flush();
    // Armed: the cancel control shows, but a non-button label is left alone.
    expect(cancel.hidden).toBe(false);
    expect(unpair.textContent).toBe("Unpair this browser");
    expect(kinds()).toEqual([]);

    unpair.click();
    await flush();
    expect(kinds()).toEqual(["unpair"]);
    expect(unpair.textContent).toBe("Unpair this browser");
  });

  test("Unpair arms without a cancel control on the page", async () => {
    // Paired: Unpair is offered only while there is a pairing to remove.
    await bootWith(`<button id="unpair" type="button">Unpair this browser</button>`, paired);
    const unpair = document.getElementById("unpair") as HTMLButtonElement;
    unpair.click();
    await flush();
    expect(unpair.textContent).toBe("Click again to confirm unpair");
    unpair.click();
    await flush();
    expect(kinds()).toEqual(["unpair"]);
    expect(unpair.disabled).toBe(false);
  });

  test("Add surface does nothing when the product picker is not a select", async () => {
    await bootWith(`
      <input id="surface-origin" value="https://git.example.com" />
      <input id="surface-product" value="gitlab" />
      <button id="surface-add" type="button">Add</button>
      <output id="surface-status"></output>
      <div id="surface-list"></div>`);
    (document.getElementById("surface-add") as HTMLButtonElement).click();
    await flush();
    expect(harness.storageSet).not.toHaveBeenCalled();
    expect(document.getElementById("surface-status")?.textContent).toBe("");
  });

  test("Check with Nimbus does nothing when its control is not a button", async () => {
    await bootWith(`
      <div id="bindings-check">Check with Nimbus</div>
      <div id="bindings-list"></div>`);
    (document.getElementById("bindings-check") as HTMLElement).click();
    await flush();
    expect(kinds()).not.toContain("service-bindings-check");
  });

  test("a check that cannot be read finishes quietly with no status line on the page", async () => {
    await bootWith(
      `<button id="bindings-check" type="button">Check with Nimbus</button>
       <div id="bindings-list"></div>`,
      { unexpected: true },
    );
    const check = document.getElementById("bindings-check") as HTMLButtonElement;
    check.click();
    await flush();
    expect(kinds()).toContain("service-bindings-check");
    expect(check.disabled).toBe(false);
    expect(check.textContent).toBe("Check with Nimbus");
  });

  test("the preview and index toggles write nothing once their boxes are gone", async () => {
    await bootWith(`
      <input id="preview-toggle" type="checkbox" checked />
      <input id="index-toggle" type="checkbox" />`);
    const preview = document.getElementById("preview-toggle") as HTMLInputElement;
    const index = document.getElementById("index-toggle") as HTMLInputElement;
    // The listeners stay on the elements; the lookup by id is what comes up empty.
    preview.id = "renamed-preview";
    index.id = "renamed-index";
    preview.checked = false;
    index.checked = true;
    preview.dispatchEvent(new Event("change"));
    index.dispatchEvent(new Event("change"));
    await flush();
    expect(harness.storageSet).not.toHaveBeenCalled();
  });

  test("Open metrics opens the extension's dora page in a new tab", async () => {
    harness = installChromeMock();
    harness.sendMessage.mockResolvedValue(unpaired);
    const opened: string[] = [];
    const chromeLike = globalThis as unknown as {
      chrome: { tabs: Record<string, unknown>; runtime: Record<string, unknown> };
    };
    chromeLike.chrome.tabs["create"] = async (props: { url: string }) => {
      opened.push(props.url);
      return {};
    };
    chromeLike.chrome.runtime["getURL"] = (path: string) => `chrome-extension://abc/${path}`;
    document.body.innerHTML = `<button id="open-dora" type="button">Metrics</button>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
    (document.getElementById("open-dora") as HTMLButtonElement).click();
    await flush();
    expect(opened).toEqual(["chrome-extension://abc/dora.html"]);
  });
  test("Forget tag history sends and tolerates a missing status line", async () => {
    await bootWith(`<button id="forget-tags" type="button">Forget</button>`, {
      kind: "tag-history-clear",
      ok: true,
    });
    (document.getElementById("forget-tags") as HTMLButtonElement).click();
    await flush();
    expect(kinds()).toEqual(["tag-history-clear"]);
  });

  test("a status line with no button is left alone", async () => {
    await bootWith(`<output id="forget-tags-status"></output>`);
    await flush();
    expect(kinds()).toEqual([]);
    expect(document.getElementById("forget-tags-status")?.textContent).toBe("");
  });
});
