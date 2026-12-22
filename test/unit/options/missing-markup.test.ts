// @vitest-environment jsdom
// A page with parts missing or unexpected input: what still works.

import "../../../src/options/options.ts";
import { describe, expect, test } from "vitest";
import {
  boot,
  button,
  clickFor,
  el,
  FIXTURE,
  flush,
  freshChrome,
  harness,
  input,
  select,
  unpaired,
  useOptionsHooks,
} from "./harness.ts";

useOptionsHooks();

describe("options: the arms the main flows above never reach", () => {
  /** Every message kind the page sent, in order. */
  function sentKinds(): string[] {
    return harness.sendMessage.mock.calls.map((c) => String((c[0] as { kind?: string }).kind));
  }

  // A page missing a section's markup must still boot — and must not ask the
  // worker for anything it has nowhere to show.
  test("boots with no markup at all, asking only for the connection", async () => {
    freshChrome();
    harness.sendMessage.mockResolvedValue(unpaired);
    document.body.innerHTML = "";
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();

    expect(sentKinds()).toEqual(["connection-status"]);
  });

  // The status slots are separate elements from the controls that write them;
  // a page that lacks a slot loses the message, never the action.
  test("controls act even when their status slots are missing", async () => {
    freshChrome();
    harness.sendMessage.mockImplementation(async (m: { kind: string }) => {
      if (m.kind === "discover") {
        return { kind: "discover", origin: "http://127.0.0.1:7474" };
      }
      if (m.kind === "pair") {
        return { kind: "pair", ok: false, reason: "pairing_failed" };
      }
      return unpaired;
    });
    document.body.innerHTML = `
      <input id="origin" type="text" />
      <input id="code" type="text" />
      <button id="discover" type="button">Find</button>
      <button id="pair" type="button">Pair</button>
      <input id="surface-origin" type="text" />
      <select id="surface-product"></select>
      <button id="surface-add" type="button">Add</button>
      <div id="surface-list"></div>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();

    button("discover").click();
    await flush();
    expect(input("origin").value).toBe("http://127.0.0.1:7474");

    input("code").value = "429173";
    button("pair").click();
    await flush();
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "pair",
      origin: "http://127.0.0.1:7474",
      code: "429173",
    });

    input("surface-origin").value = "https://corp.example/jenkins";
    select("surface-product").value = "jenkins";
    button("surface-add").click();
    await flush();
    expect(harness.storage.get("origins")).toEqual([
      { origin: "https://corp.example/jenkins", product: "jenkins" },
    ]);
  });

  test("a product value outside the registry is refused with the picker's guidance", async () => {
    await boot();
    const productSelect = select("surface-product");
    const option = document.createElement("option");
    option.value = "not-a-product";
    productSelect.append(option);
    productSelect.value = "not-a-product";
    input("surface-origin").value = "https://corp.example/thing";

    button("surface-add").click();
    await flush();

    expect(el("surface-status").textContent).toBe("Pick what this instance is running.");
    expect(harness.storage.get("origins")).toBeUndefined();
  });

  // Neither click names a row action, so neither may touch permissions, the
  // status line, or the list — the list is NOT re-rendered (the stray button
  // survives), which a fall-through to the trailing refresh would have done.
  test("a click in the surface list that is not a row action changes nothing", async () => {
    await boot();
    el("surface-status").textContent = "sentinel";
    const stray = document.createElement("button");
    stray.type = "button";
    stray.textContent = "stray";
    el("surface-list").append(stray);

    el("surface-list").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    stray.click();
    await flush();

    expect(harness.permissionsRequest).not.toHaveBeenCalled();
    expect(harness.permissionsRemove).not.toHaveBeenCalled();
    expect(el("surface-status").textContent).toBe("sentinel");
    expect(el("surface-list").contains(stray)).toBe(true);
  });

  test("a grant the user declines says page access was not granted", async () => {
    await boot();
    harness.permissionsRequest.mockResolvedValueOnce(false);

    clickFor("grant", "github.com");
    await flush();

    expect(el("surface-status").textContent).toBe("Page access was not granted.");
  });

  // Only an `ambient` checkbox WITH a pattern may write the preference.
  test("a change from a non-ambient control, or an ambient one with no pattern, stores nothing", async () => {
    await boot();
    const other = document.createElement("input");
    other.type = "checkbox";
    other.dataset["pattern"] = "https://github.com/*";
    const patternless = document.createElement("input");
    patternless.type = "checkbox";
    patternless.dataset["action"] = "ambient";
    el("surface-list").append(other, patternless);

    for (const box of [other, patternless]) {
      box.checked = true;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }
    await flush();

    expect(harness.storage.get("ambient-hosts")).toBeUndefined();
    expect(harness.storageSet).not.toHaveBeenCalledWith(
      expect.objectContaining({ "ambient-hosts": expect.anything() }),
    );
  });

  // Fail SAFE: an unreadable preference shows the preview. The markup default
  // is flipped off first, so only the failure path can have turned it on.
  test("an unreadable preview preference shows the switch ON", async () => {
    freshChrome();
    harness.sendMessage.mockResolvedValue(unpaired);
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "preview-enabled") {
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    document.body.innerHTML = FIXTURE;
    input("preview-toggle").checked = false;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();

    expect(input("preview-toggle").checked).toBe(true);
  });

  test("Open brief and Open Activity open the extension's own pages in new tabs", async () => {
    freshChrome();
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
    document.body.innerHTML = `${FIXTURE}<button id="open-brief" type="button">Open</button>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();

    button("open-brief").click();
    button("trust-ledger-open").click();
    await flush();

    expect(opened).toEqual([
      "chrome-extension://abc/brief.html",
      "chrome-extension://abc/ledger.html",
    ]);
  });

  test("a click in the disclosure log that is not Clear sends no clear", async () => {
    freshChrome();
    harness.sendMessage.mockImplementation(async (m: { kind: string }) =>
      m.kind === "brief-log" ? { entries: [] } : unpaired,
    );
    document.body.innerHTML = `${FIXTURE}<div id="brief-log"></div>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
    const other = document.createElement("button");
    other.type = "button";
    other.id = "not-clear";
    el("brief-log").append(other);

    other.click();
    el("brief-log").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();

    expect(sentKinds()).not.toContain("brief-log-clear");
  });
});
