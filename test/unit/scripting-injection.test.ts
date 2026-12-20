// @vitest-environment jsdom
// test/unit/scripting-injection.test.ts
//
// The `func` bodies `src/browser/scripting.ts` hands to `chrome.scripting`.
//
// Those bodies are serialised and evaluated in the PAGE, not in this bundle, so
// `browser-seam.test.ts` — which only asserts what was HANDED to executeScript —
// cannot reach them: it stubs the result instead of producing it. Here the fake
// `executeScript` does what the browser does, calling `injection.func(...args)`
// against a jsdom document. That is the only way the panel-host contract
// (`shared/panel-host.ts`'s element id and property NAME) is exercised end to
// end; a mismatch there fails SILENTLY in production.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  deliverIntent,
  probeContentType,
  runCapture,
  showCue,
  showPalette,
  showToast,
} from "../../src/browser/scripting.ts";
import { PANEL_HOST_ID, PANEL_INTENT_HOOK } from "../../src/shared/panel-host.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

interface Injection {
  readonly target: { tabId: number };
  readonly files?: string[];
  readonly func?: (...args: never[]) => unknown;
  readonly args?: unknown[];
}

let harness: ChromeHarness;
/** Every injection the code asked for, in order — files and funcs alike. */
let injections: Injection[];

/**
 * Run the injected function for real.
 *
 * `onFiles` stands in for what loading a bundle does to the page: `panel.js`
 * mounts the host element, so a test that wants "the panel was not there, then
 * it was" hands one in.
 */
function driveExecuteScript(onFiles?: (files: string[]) => void): void {
  harness.executeScript.mockImplementation(async (raw: unknown) => {
    const injection = raw as Injection;
    injections.push(injection);
    if (injection.files !== undefined) {
      onFiles?.(injection.files);
      return [{ result: undefined }];
    }
    const fn = injection.func as ((...args: unknown[]) => unknown) | undefined;
    return [{ result: fn === undefined ? undefined : await fn(...(injection.args ?? [])) }];
  });
}

/** Mount a panel host carrying the intent hook, and record what it receives. */
function mountPanelHost(): { received: unknown[] } {
  const received: unknown[] = [];
  const host = document.createElement("div");
  host.id = PANEL_HOST_ID;
  (host as unknown as Record<string, unknown>)[PANEL_INTENT_HOOK] = (sel: unknown): void => {
    received.push(sel);
  };
  document.body.append(host);
  return { received };
}

function funcInjections(): Injection[] {
  return injections.filter((i) => i.func !== undefined);
}

function injectedFiles(): string[] {
  return injections.flatMap((i) => i.files ?? []);
}

beforeEach(() => {
  harness = installChromeMock();
  injections = [];
  document.body.innerHTML = "";
});

afterEach(() => {
  harness.restore();
  vi.restoreAllMocks();
});

describe("runCapture's injected body", () => {
  const capture = {
    url: "https://ex.com/p",
    title: "P",
    mode: "selection" as const,
    body: "b",
    readableFound: true,
  };

  test("calls the page's __nimbusCapture with the mode it was asked for", async () => {
    // The two-step exists because `func` cannot carry imports: capture.js sets
    // the global, and this body is the call. If the two spellings drift, the
    // call throws in the page and the clip never happens.
    const nimbusCapture = vi.fn(() => capture);
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = nimbusCapture;
    driveExecuteScript();

    expect(await runCapture(7, "selection")).toEqual(capture);
    expect(nimbusCapture).toHaveBeenCalledWith("selection");
    expect(nimbusCapture.mock.calls[0]).toHaveLength(1);
    expect(injectedFiles()).toEqual(["capture.js"]);
  });

  test("hands an article capture the requested shape as the second argument", async () => {
    const article = { ...capture, mode: "article" as const };
    const nimbusCapture = vi.fn((..._args: unknown[]) => article);
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = nimbusCapture;
    driveExecuteScript();

    expect(await runCapture(7, "article", "full")).toEqual({ ...article, shape: "full" });
    expect(nimbusCapture).toHaveBeenCalledWith("article", "full", {
      interactive: true,
      transcriptLang: "browser",
    });
  });

  test("an interactive article capture passes the stored transcript language", async () => {
    const article = { ...capture, mode: "article" as const };
    const nimbusCapture = vi.fn((..._args: unknown[]) => article);
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = nimbusCapture;
    driveExecuteScript();
    harness.storage.set("transcript-lang", "he");

    await runCapture(7, "article");
    expect(nimbusCapture).toHaveBeenCalledWith("article", "readable", {
      interactive: true,
      transcriptLang: "he",
    });
  });

  test("an unreadable storage reads as browser and the capture still resolves", async () => {
    const article = { ...capture, mode: "article" as const };
    const nimbusCapture = vi.fn((..._args: unknown[]) => article);
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = nimbusCapture;
    driveExecuteScript();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));

    await runCapture(7, "article");
    expect(nimbusCapture).toHaveBeenCalledWith("article", "readable", {
      interactive: true,
      transcriptLang: "browser",
    });
  });

  test("a non-interactive capture sends no transcriptLang and reads no storage", async () => {
    const article = { ...capture, mode: "article" as const };
    const nimbusCapture = vi.fn((..._args: unknown[]) => article);
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = nimbusCapture;
    driveExecuteScript();

    await runCapture(7, "article", "readable", { interactive: false });
    expect(nimbusCapture).toHaveBeenCalledWith("article", "readable", { interactive: false });
    expect(harness.storageGet).not.toHaveBeenCalled();
  });

  test("a page-returned shape is stripped on selection and overwritten on article", async () => {
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = (
      m: string,
    ): unknown => ({ ...capture, mode: m, shape: "full" });
    driveExecuteScript();

    const sel = await runCapture(7, "selection", "full");
    expect("shape" in sel).toBe(false);
    expect((await runCapture(7, "article", "readable")).shape).toBe("readable");
  });

  test("a page-returned fallback is stripped on selection and on the full shape, kept on readable", async () => {
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = (
      m: string,
    ): unknown => ({ ...capture, mode: m, fallback: "page" });
    driveExecuteScript();

    expect("fallback" in (await runCapture(7, "selection"))).toBe(false);
    expect("fallback" in (await runCapture(7, "article", "full"))).toBe(false);
    expect((await runCapture(7, "article", "readable")).fallback).toBe("page");
  });

  test("rejects when the page global returns something that is not a CaptureResult", async () => {
    // A page can define `__nimbusCapture` itself. Whatever it returns is
    // untrusted input crossing back into the extension, so it is guarded here
    // rather than downstream.
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = (): unknown => ({
      url: "https://ex.com/p",
    });
    driveExecuteScript();

    await expect(runCapture(7, "article")).rejects.toThrow();
  });

  test("rejects a result whose mode is not the one it asked for", async () => {
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = (): unknown => ({
      ...capture,
      mode: "article",
    });
    driveExecuteScript();

    await expect(runCapture(7, "selection")).rejects.toThrow("capture failed");
    (globalThis as unknown as Record<string, unknown>)["__nimbusCapture"] = (): unknown => capture;
    await expect(runCapture(7, "article")).rejects.toThrow("capture failed");
  });
});

describe("deliverIntent", () => {
  const selection = { kind: "selection", text: "idempotent", intent: "define" } as const;

  test("hands the selection to an OPEN panel without re-injecting panel.js", async () => {
    // `panel.js` is a self-toggle: injecting it to deliver a selection would
    // CLOSE the panel whenever one was already open — precisely when the user is
    // most likely to be using these menu entries.
    const { received } = mountPanelHost();
    driveExecuteScript();

    await deliverIntent(7, selection);

    expect(received).toEqual([selection]);
    expect(injectedFiles()).toEqual([]);
  });

  test("mounts a panel on a miss, then hands the SAME selection to it", async () => {
    // The freshly mounted panel is handed the selection rather than being left
    // to read the page: by then the click may already have collapsed it.
    let mounted: { received: unknown[] } | null = null;
    driveExecuteScript((files) => {
      if (files.includes("panel.js")) {
        mounted = mountPanelHost();
      }
    });

    await deliverIntent(7, selection);

    expect(injectedFiles()).toEqual(["panel.js"]);
    expect(mounted).not.toBeNull();
    expect((mounted as unknown as { received: unknown[] }).received).toEqual([selection]);
    // Hook, mount, hook — the second hook call is what actually delivers.
    expect(funcInjections()).toHaveLength(2);
  });

  test("finds the open panel behind a decoy the page planted first under its id", async () => {
    // getElementById returns only the FIRST match: a decoy ahead of the real
    // host would hide its hook, and the re-injection that follows would CLOSE
    // the open panel instead of handing it the intent.
    const decoy = document.createElement("div");
    decoy.id = PANEL_HOST_ID;
    const { received } = mountPanelHost();
    document.body.prepend(decoy);
    driveExecuteScript();

    await deliverIntent(7, selection);

    expect(received).toEqual([selection]);
    expect(injectedFiles()).toEqual([]);
  });

  test("treats a host whose hook is not a function as no panel at all", async () => {
    // A page is free to own an element with that id. Calling a non-function
    // would throw in the page, so the body checks the TYPE before calling.
    const host = document.createElement("div");
    host.id = PANEL_HOST_ID;
    (host as unknown as Record<string, unknown>)[PANEL_INTENT_HOOK] = "not a function";
    document.body.append(host);
    driveExecuteScript();

    await deliverIntent(7, selection);

    expect(injectedFiles()).toEqual(["panel.js"]);
  });

  test("looks the panel up by the SHARED id and hook name, not by a local copy", async () => {
    // A host under any other id must not be found: that is the drift this
    // asserts against, and it is the failure that is silent in production.
    const host = document.createElement("div");
    host.id = `${PANEL_HOST_ID}-other`;
    (host as unknown as Record<string, unknown>)[PANEL_INTENT_HOOK] = (): void => undefined;
    document.body.append(host);
    driveExecuteScript();

    await deliverIntent(7, selection);

    expect(injectedFiles()).toEqual(["panel.js"]);
  });

  test("a hook hit for a non-selection intent injects no panel.js", async () => {
    const { received } = mountPanelHost();
    driveExecuteScript();
    const intent = { kind: "lane", lane: "impact" } as const;

    await deliverIntent(7, intent);

    expect(received).toEqual([intent]);
    expect(injectedFiles()).toEqual([]);
  });

  test("a miss injects panel.js once, then calls the hook with the same intent object", async () => {
    let mounted: { received: unknown[] } | null = null;
    driveExecuteScript((files) => {
      if (files.includes("panel.js")) {
        mounted = mountPanelHost();
      }
    });
    const intent = { kind: "candidates" } as const;

    await deliverIntent(7, intent);

    expect(injectedFiles()).toEqual(["panel.js"]);
    const second = funcInjections()[1];
    expect(second?.args?.[2]).toBe(intent);
    expect((mounted as unknown as { received: unknown[] }).received).toEqual([intent]);
  });
});

describe("showToast / showCue injected bodies", () => {
  test("showToast calls the page's __nimbusToast with the state", async () => {
    const nimbusToast = vi.fn();
    (globalThis as unknown as Record<string, unknown>)["__nimbusToast"] = nimbusToast;
    driveExecuteScript();

    await showToast(7, { variant: "success", text: "Clipped" });

    expect(injectedFiles()).toEqual(["toast.js"]);
    expect(nimbusToast).toHaveBeenCalledWith({ variant: "success", text: "Clipped" });
  });

  test("showCue calls the page's __nimbusCue with the state", async () => {
    const nimbusCue = vi.fn();
    (globalThis as unknown as Record<string, unknown>)["__nimbusCue"] = nimbusCue;
    driveExecuteScript();

    await showCue(7, { label: "GitHub PR", ref: "acme/web #482" });

    expect(injectedFiles()).toEqual(["cue.js"]);
    expect(nimbusCue).toHaveBeenCalledWith({ label: "GitHub PR", ref: "acme/web #482" });
  });
});

describe("showPalette injected body", () => {
  test("calls the page's __nimbusPalette with the init", async () => {
    const nimbusPalette = vi.fn();
    (globalThis as unknown as Record<string, unknown>)["__nimbusPalette"] = nimbusPalette;
    driveExecuteScript();
    const init = { recognition: { ok: false, reason: "unknown-host" } } as const;

    await showPalette(7, init);

    expect(injectedFiles()).toEqual(["palette.js"]);
    expect(nimbusPalette).toHaveBeenCalledWith(init);
  });
});

describe("probeContentType", () => {
  test("returns the page's document.contentType via a self-contained func", async () => {
    driveExecuteScript();
    Object.defineProperty(document, "contentType", {
      value: "application/pdf",
      configurable: true,
    });
    try {
      await expect(probeContentType(5)).resolves.toBe("application/pdf");
    } finally {
      Reflect.deleteProperty(document, "contentType");
    }
    expect(funcInjections()).toHaveLength(1);
    expect(funcInjections()[0]?.target).toEqual({ tabId: 5 });
  });

  test("is null when the injection throws", async () => {
    harness.executeScript.mockRejectedValue(new Error("Cannot access"));
    await expect(probeContentType(5)).resolves.toBeNull();
  });

  test("is null when the result is not a string", async () => {
    harness.executeScript.mockResolvedValue([{ result: 42 }]);
    await expect(probeContentType(5)).resolves.toBeNull();
    harness.executeScript.mockResolvedValue([]);
    await expect(probeContentType(5)).resolves.toBeNull();
  });
});
