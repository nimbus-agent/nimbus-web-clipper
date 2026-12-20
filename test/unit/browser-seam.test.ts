import { afterEach, describe, expect, test } from "vitest";
import { setBadgeCount } from "../../src/browser/action.ts";
import { clearAlarm, ensureAlarm, rearmAlarm } from "../../src/browser/alarms.ts";
import { addCommandListener, getAllCommands } from "../../src/browser/commands.ts";
import { onPermissionsAdded } from "../../src/browser/permissions.ts";
import { addBroadcastListener, isFirefoxRuntime } from "../../src/browser/runtime.ts";
import { injectPanel, runCapture, showCue } from "../../src/browser/scripting.ts";
import { storageGet, storageRemove, storageSet } from "../../src/browser/storage.ts";
import {
  activeTab,
  addNavigationListener,
  addTabClosedListener,
  type TabNavigation,
  tabUrl,
} from "../../src/browser/tabs.ts";
import { installChromeStub } from "./chrome-stub.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

let harness: ChromeHarness;
afterEach(() => {
  (globalThis as unknown as { chrome?: unknown }).chrome = undefined;
});

describe("storage", () => {
  test("set then get round-trips; remove deletes", async () => {
    installChromeStub();
    await storageSet("k", { a: 1 });
    expect(await storageGet("k")).toEqual({ a: 1 });
    await storageRemove("k");
    expect(await storageGet("k")).toBeUndefined();
  });
});

describe("activeTab", () => {
  test("returns id/url/title from chrome.tabs.query", async () => {
    installChromeStub({ tab: { id: 7, url: "https://ex.com/p", title: "Page" } });
    expect(await activeTab()).toEqual({ id: 7, url: "https://ex.com/p", title: "Page" });
  });

  // Without host permission the browser strips `url` and `title`; the tab is
  // still the one to act on, so they read as empty strings, never undefined.
  test("a tab whose url and title are withheld still resolves, with both empty", async () => {
    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: { query: async () => [{ id: 7 }] },
    };
    expect(await activeTab()).toEqual({ id: 7, url: "", title: "" });
  });
});

describe("runCapture", () => {
  test("returns the CaptureResult the injected function yields", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "article",
      body: "b",
      readableFound: true,
    };
    installChromeStub({ executeResults: [{ result: capture }] });
    // The worker attaches the shape it REQUESTED — readable by default.
    expect(await runCapture(7, "article")).toEqual({ ...capture, shape: "readable" });
  });
  test("an article capture passes the shape to the page and attaches it to the result", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "article",
      body: "b",
      readableFound: true,
    };
    const { executeCalls } = installChromeStub({ executeResults: [{ result: capture }] });
    expect(await runCapture(7, "article", "full")).toEqual({ ...capture, shape: "full" });
    expect((executeCalls[1] as { args?: unknown[] }).args).toEqual([
      "article",
      "full",
      { interactive: true, transcriptLang: "browser" },
    ]);
  });
  test("a page-returned shape is overwritten on article by the shape the worker asked for", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "article",
      body: "b",
      readableFound: true,
      shape: "full",
    };
    installChromeStub({ executeResults: [{ result: capture }] });
    expect((await runCapture(7, "article", "readable")).shape).toBe("readable");
  });
  test("a selection capture passes only the mode and carries no shape, even one the page set", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "selection",
      body: "b",
      readableFound: true,
      shape: "full",
    };
    const { executeCalls } = installChromeStub({ executeResults: [{ result: capture }] });
    const out = await runCapture(7, "selection", "full");
    expect("shape" in out).toBe(false);
    expect((executeCalls[1] as { args?: unknown[] }).args).toEqual(["selection"]);
  });
  test("a non-interactive article capture hands the page interactive: false", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "article",
      body: "b",
      readableFound: true,
    };
    const { executeCalls } = installChromeStub({ executeResults: [{ result: capture }] });
    await runCapture(7, "article", "readable", { interactive: false });
    expect((executeCalls[1] as { args?: unknown[] }).args).toEqual([
      "article",
      "readable",
      { interactive: false },
    ]);
  });
  test("a transcript marker survives on article and is dropped on selection", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "article",
      body: "b",
      readableFound: true,
      transcript: "youtube",
    };
    installChromeStub({ executeResults: [{ result: capture }] });
    expect((await runCapture(7, "article")).transcript).toBe("youtube");
    installChromeStub({ executeResults: [{ result: { ...capture, mode: "selection" } }] });
    expect("transcript" in (await runCapture(7, "selection"))).toBe(false);
  });
  test("throws when the page returns a shape outside the closed set", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "article",
      body: "b",
      readableFound: true,
      shape: "everything",
    };
    installChromeStub({ executeResults: [{ result: capture }] });
    await expect(runCapture(7, "article")).rejects.toThrow("capture failed");
  });
  test("throws when the injected result is not a CaptureResult", async () => {
    installChromeStub({ executeResults: [{ result: undefined }] });
    await expect(runCapture(7, "article")).rejects.toThrow();
  });
  test("carries source across the injection boundary", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "article",
      body: "b",
      readableFound: true,
      source: { author: "Ada Lovelace", publishedAt: 1_710_149_400_000 },
    };
    installChromeStub({ executeResults: [{ result: capture }] });
    expect((await runCapture(7, "article")).source).toEqual(capture.source);
  });
  test("rejects a source that is not an object at all", async () => {
    const capture = {
      url: "https://ex.com/p",
      title: "P",
      mode: "article",
      body: "b",
      readableFound: true,
      source: "Ada Lovelace",
    };
    installChromeStub({ executeResults: [{ result: capture }] });
    await expect(runCapture(7, "article")).rejects.toThrow();
  });

  const SELECTION = {
    url: "https://ex.com/p",
    title: "P",
    mode: "selection",
    body: "picked words",
    readableFound: true,
  };

  test("carries a resolved canonical and a canonical refusal across the boundary", async () => {
    const resolved = { ...SELECTION, canonicalUrl: "https://ex.com/canonical" };
    installChromeStub({ executeResults: [{ result: resolved }] });
    expect((await runCapture(7, "selection")).canonicalUrl).toBe("https://ex.com/canonical");

    const refused = { ...SELECTION, canonicalRejected: "cross-origin" };
    installChromeStub({ executeResults: [{ result: refused }] });
    expect((await runCapture(7, "selection")).canonicalRejected).toBe("cross-origin");
  });

  // The page wrote these values; anything off-shape is refused, not coerced.
  test.each([
    ["a non-string canonicalUrl", { ...SELECTION, canonicalUrl: 7 }],
    ["a refusal reason outside the closed set", { ...SELECTION, canonicalRejected: "vibes" }],
  ])("throws on %s", async (_why, result) => {
    installChromeStub({ executeResults: [{ result }] });
    await expect(runCapture(7, "selection")).rejects.toThrow("capture failed");
  });
});

describe("injectPanel", () => {
  test("injects panel.js into the target tab", async () => {
    const { executeCalls } = installChromeStub();
    await injectPanel(7);
    expect(executeCalls).toEqual([{ target: { tabId: 7 }, files: ["panel.js"] }]);
  });
});

describe("showCue", () => {
  test("showCue injects cue.js then calls its global with the state", async () => {
    harness = installChromeMock();
    await showCue(7, { label: "GitHub PR", ref: "acme/web #482" });
    expect(harness.executeScript).toHaveBeenNthCalledWith(1, {
      target: { tabId: 7 },
      files: ["cue.js"],
    });
    const second = harness.executeScript.mock.calls[1]?.[0] as { args?: unknown[] };
    expect(second.args).toEqual([{ label: "GitHub PR", ref: "acme/web #482" }]);
  });
});

describe("alarms seam", () => {
  test("ensureAlarm creates a periodic alarm; clearAlarm clears it", async () => {
    const { alarmCalls } = installChromeStub();
    await ensureAlarm("flush-clip-queue", 1);
    await clearAlarm("flush-clip-queue");
    expect(alarmCalls).toEqual([
      { create: "flush-clip-queue", info: { periodInMinutes: 1 } },
      { clear: "flush-clip-queue" },
    ]);
  });

  // Regression: chrome.alarms.create REPLACES a same-named alarm, restarting its
  // countdown. syncQueueState runs after every clip, so a re-create on each call
  // would push the flush alarm out forever and the queue would never drain.
  test("ensureAlarm does not re-create an alarm that already exists", async () => {
    const { alarmCalls } = installChromeStub();
    await ensureAlarm("flush-clip-queue", 1);
    await ensureAlarm("flush-clip-queue", 1);
    await ensureAlarm("flush-clip-queue", 1);
    expect(alarmCalls).toEqual([{ create: "flush-clip-queue", info: { periodInMinutes: 1 } }]);
  });

  test("ensureAlarm creates again after the alarm is cleared", async () => {
    const { alarmCalls } = installChromeStub();
    await ensureAlarm("flush-clip-queue", 1);
    await clearAlarm("flush-clip-queue");
    await ensureAlarm("flush-clip-queue", 1);
    expect(alarmCalls.filter((c) => "create" in (c as object))).toHaveLength(2);
  });

  test("rearmAlarm always replaces, with a delay and a period", async () => {
    const { alarmCalls } = installChromeStub();
    await rearmAlarm("flush-clip-queue", 0.75, 1);
    await rearmAlarm("flush-clip-queue", 0.5, 1);
    expect(alarmCalls).toEqual([
      { create: "flush-clip-queue", info: { delayInMinutes: 0.75, periodInMinutes: 1 } },
      { create: "flush-clip-queue", info: { delayInMinutes: 0.5, periodInMinutes: 1 } },
    ]);
  });

  // Chrome's MV3 create() returns a promise. Fired and forgotten, its rejection
  // escaped as an unhandled rejection while the caller saw success; awaited, it
  // reaches the caller, whose own error handling then decides what happens.
  test("a create() rejection reaches the caller of ensureAlarm and of rearmAlarm", async () => {
    harness = installChromeMock();
    harness.alarmsCreate.mockRejectedValue(new Error("alarm limit"));
    await expect(ensureAlarm("flush-clip-queue", 1)).rejects.toThrow("alarm limit");
    await expect(rearmAlarm("flush-clip-queue", 0.5, 1)).rejects.toThrow("alarm limit");
    expect(harness.alarmsCreate).toHaveBeenCalledTimes(2);
  });
});

describe("action badge seam", () => {
  test("setBadgeCount shows the number when > 0 and clears at 0", async () => {
    const { badgeTexts } = installChromeStub();
    await setBadgeCount(3);
    await setBadgeCount(0);
    expect(badgeTexts).toEqual(["3", ""]);
  });
});

describe("browser/tabs navigation seam", () => {
  test("a URL change on an active tab reaches the listener", () => {
    harness = installChromeMock();
    const seen: TabNavigation[] = [];
    addNavigationListener((nav) => seen.push(nav));
    harness.emitTabUpdated(7, { url: "https://github.com/acme/web/pull/482" }, { active: true });
    expect(seen).toEqual([{ tabId: 7, url: "https://github.com/acme/web/pull/482", active: true }]);
  });

  test("an update with no url is not a navigation and is dropped", () => {
    harness = installChromeMock();
    const seen: TabNavigation[] = [];
    addNavigationListener((nav) => seen.push(nav));
    // The browser omits changeInfo.url for hosts we hold no permission on — the
    // permission boundary is enforced here, by the browser, not by our own check.
    harness.emitTabUpdated(7, {}, { active: true });
    harness.emitTabUpdated(7, { url: undefined }, { active: true });
    expect(seen).toEqual([]);
  });

  test("an inactive tab is reported as inactive rather than dropped here", () => {
    harness = installChromeMock();
    const seen: TabNavigation[] = [];
    addNavigationListener((nav) => seen.push(nav));
    harness.emitTabUpdated(7, { url: "https://github.com/x" }, { active: false });
    expect(seen[0]?.active).toBe(false);
  });

  test("a missing active flag is treated as inactive, never assumed active", () => {
    harness = installChromeMock();
    const seen: TabNavigation[] = [];
    addNavigationListener((nav) => seen.push(nav));
    harness.emitTabUpdated(7, { url: "https://github.com/x" }, {});
    expect(seen[0]?.active).toBe(false);
  });

  test("tab closure reaches its listener", () => {
    harness = installChromeMock();
    const closed: number[] = [];
    addTabClosedListener((tabId) => closed.push(tabId));
    harness.emitTabRemoved(7);
    expect(closed).toEqual([7]);
  });

  test("tabUrl returns the tab's url", async () => {
    harness = installChromeMock();
    harness.tabsGet.mockResolvedValueOnce({ url: "https://github.com/acme/web/pull/517" });
    expect(await tabUrl(7)).toBe("https://github.com/acme/web/pull/517");
  });

  test("tabUrl is null for a tab that has gone away", async () => {
    harness = installChromeMock();
    harness.tabsGet.mockRejectedValueOnce(new Error("No tab with id: 7"));
    expect(await tabUrl(7)).toBeNull();
  });

  test("tabUrl is null when the url is not visible to us", async () => {
    harness = installChromeMock();
    harness.tabsGet.mockResolvedValueOnce({});
    expect(await tabUrl(7)).toBeNull();
  });
});

describe("addCommandListener", () => {
  test("addCommandListener forwards keyboard commands", () => {
    harness = installChromeMock();
    let received = "";
    addCommandListener((command) => {
      received = command;
    });

    harness.emitCommand("clip-page");

    expect(received).toBe("clip-page");
  });
});

describe("getAllCommands", () => {
  test("maps chrome.commands.getAll into plain bindings", async () => {
    installChromeStub();
    (globalThis as unknown as { chrome: Record<string, unknown> }).chrome["commands"] = {
      getAll: (cb: (c: unknown[]) => void) =>
        cb([
          {
            name: "show_related",
            description: "Show related items in Nimbus",
            shortcut: "Alt+Shift+O",
          },
          { name: "clip-page", description: "Clip the current page to Nimbus", shortcut: "" },
        ]),
    };
    expect(await getAllCommands()).toEqual([
      {
        name: "show_related",
        description: "Show related items in Nimbus",
        shortcut: "Alt+Shift+O",
      },
      { name: "clip-page", description: "Clip the current page to Nimbus", shortcut: "" },
    ]);
  });

  test("a command with no shortcut field reads as unbound, not undefined", async () => {
    installChromeStub();
    (globalThis as unknown as { chrome: Record<string, unknown> }).chrome["commands"] = {
      getAll: (cb: (c: unknown[]) => void) => cb([{ name: "show_related" }]),
    };
    expect(await getAllCommands()).toEqual([
      { name: "show_related", description: "", shortcut: "" },
    ]);
  });

  test("an absent chrome.commands API yields an empty list, not a throw", async () => {
    installChromeStub();
    expect(await getAllCommands()).toEqual([]);
  });
});

describe("addBroadcastListener", () => {
  test("delivers a message the worker sends unprompted", async () => {
    harness = installChromeMock();
    const seen: unknown[] = [];
    addBroadcastListener((message) => seen.push(message));
    await harness.emitMessage({ kind: "brief-state", state: { kind: "feeding" } });
    expect(seen).toEqual([{ kind: "brief-state", state: { kind: "feeding" } }]);
  });
});

describe("onPermissionsAdded", () => {
  test("fires when a grant lands in another surface", () => {
    harness = installChromeMock();
    let calls = 0;
    onPermissionsAdded(() => {
      calls += 1;
    });
    harness.emitPermissionsAdded();
    expect(calls).toBe(1);
  });
});

describe("isFirefoxRuntime", () => {
  test("true for a moz-extension runtime URL", () => {
    installChromeStub();
    (globalThis as unknown as { chrome: Record<string, unknown> }).chrome["runtime"] = {
      getURL: () => "moz-extension://abc/",
    };
    expect(isFirefoxRuntime()).toBe(true);
  });

  test("false for a chrome-extension runtime URL", () => {
    installChromeStub();
    (globalThis as unknown as { chrome: Record<string, unknown> }).chrome["runtime"] = {
      getURL: () => "chrome-extension://abc/",
    };
    expect(isFirefoxRuntime()).toBe(false);
  });

  test("false rather than throwing when getURL is unavailable", () => {
    installChromeStub();
    expect(isFirefoxRuntime()).toBe(false);
  });
});
describe("getAllCommands hardens whatever the browser hands back", () => {
  function stubCommands(getAll: unknown): void {
    installChromeStub();
    (globalThis as unknown as { chrome: Record<string, unknown> }).chrome["commands"] = { getAll };
  }

  test("a getAll that calls back with nothing yields an empty list", async () => {
    // Firefox has answered `undefined` here on a profile with no bindings at
    // all. `raw.map` on that throws, and the throw escapes into Options'
    // `void refreshShortcuts()` as an unhandled rejection.
    stubCommands((cb: (c: unknown[] | undefined) => void) => cb(undefined));
    expect(await getAllCommands()).toEqual([]);
  });

  test("an entry that is not an object still yields a fully-formed binding", async () => {
    stubCommands((cb: (c: unknown[]) => void) => cb([null, "show_related", 7]));
    expect(await getAllCommands()).toEqual([
      { name: "", description: "", shortcut: "" },
      { name: "", description: "", shortcut: "" },
      { name: "", description: "", shortcut: "" },
    ]);
  });

  test("non-string fields normalise to empty, never to the word undefined", async () => {
    // The shortcut is rendered straight into the Options row. A non-string
    // reaching the DOM would print as "undefined" or "[object Object]" and read
    // as a binding the user cannot find on their keyboard.
    stubCommands((cb: (c: unknown[]) => void) =>
      cb([{ name: 7, description: null, shortcut: { key: "Alt" } }]),
    );
    expect(await getAllCommands()).toEqual([{ name: "", description: "", shortcut: "" }]);
  });

  test("a chrome.commands object with no getAll is treated as absent", async () => {
    // Options must still render if the API is unavailable: a page that fails to
    // render tells the user nothing at all.
    stubCommands(undefined);
    expect(await getAllCommands()).toEqual([]);
  });
});
