// @vitest-environment jsdom
// Opening, placing and closing the injected palette.

import { describe, expect, it, vi } from "vitest";
import { PANEL_HOST_ID } from "../../../src/shared/panel-host.ts";
import {
  dialog,
  fire,
  HOST_ID,
  hosts,
  input,
  listbox,
  live,
  load,
  PR,
  plantPanel,
  press,
  RESOLVED_PR,
  recorded,
  respond,
  root,
  rowEl,
  rowTitles,
  sent,
  settle,
  typeFilter,
  usePaletteHooks,
} from "./harness.ts";

usePaletteHooks();

describe("host trust and the toggle", () => {
  it("removes a planted decoy and mounts", async () => {
    respond(RESOLVED_PR);
    const decoy = document.createElement("div");
    decoy.id = HOST_ID;
    document.documentElement.append(decoy);
    const fn = await load();
    fn({ recognition: PR });
    expect(decoy.isConnected).toBe(false);
    expect(hosts()).toHaveLength(1);
    expect(dialog()?.getAttribute("aria-label")).toBeTruthy();
  });

  it("a second call closes it: no host, every listener detached", async () => {
    respond(RESOLVED_PR);
    const fn = await load();
    fn({ recognition: PR });
    expect(hosts()).toHaveLength(1);
    fn({ recognition: PR });
    expect(hosts()).toHaveLength(0);
    const mine = recorded.filter((r) => r.signal !== undefined);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.signal?.aborted === true)).toBe(true);
    // An Escape after the close reaches nothing of the palette's.
    expect(live(window, "keydown", true)).toHaveLength(0);
  });

  it("two presses across a re-evaluated bundle toggle: open then closed, never two hosts", async () => {
    respond(RESOLVED_PR);
    const first = await load();
    first({ recognition: PR });
    expect(hosts()).toHaveLength(1);
    const second = await load();
    expect(second).not.toBe(first);
    second({ recognition: PR });
    expect(hosts()).toHaveLength(0);
  });

  it("every listener it adds hangs off its one AbortController", async () => {
    respond(RESOLVED_PR);
    const fn = await load();
    recorded.length = 0;
    fn({ recognition: PR });
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.every((r) => r.signal !== undefined)).toBe(true);
    expect(new Set(recorded.map((r) => r.signal)).size).toBe(1);
  });
});

describe("ARIA and placement", () => {
  it("wires combobox → listbox and tracks the active row", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const el = input();
    const list = listbox();
    expect(el?.getAttribute("role")).toBe("combobox");
    expect(el?.getAttribute("aria-controls")).toBe(list?.id);
    const active = root()?.querySelector("[aria-selected=true]");
    expect(active?.getAttribute("role")).toBe("option");
    expect(el?.getAttribute("aria-activedescendant")).toBe(active?.id);
    expect(document.activeElement).toBe(document.getElementById(HOST_ID));
    expect(root()?.activeElement).toBe(el);
  });

  it("no match: one disabled row and no active descendant", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    typeFilter("zzzz");
    expect(rowTitles()).toEqual(["No matching actions"]);
    expect(input()?.hasAttribute("aria-activedescendant")).toBe(false);
    press("Enter");
    expect(sent).toHaveLength(0);
    expect(hosts()).toHaveLength(1);
  });

  it("sits beside an open panel", async () => {
    respond(RESOLVED_PR);
    plantPanel({ pinnedUrl: "https://elsewhere.test/", chosenId: null });
    (await load())({ recognition: PR });
    expect(dialog()?.classList.contains("nimbus-palette--beside-panel")).toBe(true);
  });

  it("sits beside an open panel even behind a decoy planted first under its id", async () => {
    respond(RESOLVED_PR);
    plantPanel({ pinnedUrl: "https://elsewhere.test/", chosenId: null });
    const decoy = document.createElement("div");
    decoy.id = PANEL_HOST_ID;
    document.documentElement.prepend(decoy);
    (await load())({ recognition: PR });
    expect(dialog()?.classList.contains("nimbus-palette--beside-panel")).toBe(true);
  });

  it("sits top-centre with no panel", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    expect(dialog()?.classList.contains("nimbus-palette--beside-panel")).toBe(false);
  });
});

describe("lifetime", () => {
  it("a stale close called twice is a no-op the second time", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const host = document.getElementById(HOST_ID) as HTMLElement & { __nimbusClose?: () => void };
    host.__nimbusClose?.();
    expect(hosts()).toHaveLength(0);
    expect(() => host.__nimbusClose?.()).not.toThrow();
  });

  it("a document with no selection object mounts and closes cleanly", async () => {
    respond(RESOLVED_PR);
    vi.spyOn(window, "getSelection").mockReturnValue(null);
    (await load())({ recognition: PR });
    expect(rowEl("Clip selection").getAttribute("aria-disabled")).toBe("true");
    press("Escape");
    expect(hosts()).toHaveLength(0);
  });

  it("a URL change closes it", async () => {
    vi.useFakeTimers();
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const before = window.location.href;
    await vi.advanceTimersByTimeAsync(500);
    expect(hosts()).toHaveLength(1);
    history.pushState(null, "", "/moved");
    await vi.advanceTimersByTimeAsync(500);
    expect(hosts()).toHaveLength(0);
    history.pushState(null, "", before);
  });

  it("a fragment-only URL change (a scroll-spy replaceState) keeps it open", async () => {
    vi.useFakeTimers();
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const before = window.location.href;
    history.replaceState(null, "", "#section-2");
    await vi.advanceTimersByTimeAsync(1000);
    expect(hosts()).toHaveLength(1);
    history.replaceState(null, "", before);
  });

  it("a palette closed from inside its own focus call leaves no running timer", async () => {
    respond(RESOLVED_PR);
    document.body.innerHTML = "<button id='trap'>trap</button>";
    const trap = document.getElementById("trap") as HTMLButtonElement;
    const trapOff = new AbortController();
    // A page focus trap: it answers our focusin by taking focus back, which
    // reaches the palette as a trusted focusout naming the trap.
    document.addEventListener(
      "focusin",
      (e) => {
        const d = dialog();
        if (e.target !== trap && d !== null) {
          trap.focus();
          fire(d, "focusout", { relatedTarget: trap });
        }
      },
      { signal: trapOff.signal },
    );
    const fn = await load();
    const setSpy = vi.spyOn(globalThis, "setInterval");
    const clearSpy = vi.spyOn(globalThis, "clearInterval");
    fn({ recognition: PR });
    trapOff.abort();
    expect(hosts()).toHaveLength(0);
    expect(setSpy).toHaveBeenCalledTimes(1);
    const id = setSpy.mock.results[0]?.value;
    expect(id).toBeDefined();
    expect(clearSpy).toHaveBeenCalledWith(id);
  });

  it("a tick after a close whose clear was missed stops the timer itself", async () => {
    respond(RESOLVED_PR);
    const fn = await load();
    const setSpy = vi.spyOn(globalThis, "setInterval");
    fn({ recognition: PR });
    const tick = setSpy.mock.calls[0]?.[0];
    const id = setSpy.mock.results[0]?.value;
    if (typeof tick !== "function") {
      throw new Error("no interval tick captured");
    }
    // The close's own clear is skipped, as if it had never run.
    const clearSpy = vi.spyOn(globalThis, "clearInterval").mockImplementationOnce(() => undefined);
    press("Escape");
    expect(hosts()).toHaveLength(0);
    clearSpy.mockClear();
    tick();
    expect(clearSpy).toHaveBeenCalledWith(id);
  });

  it("a host the page detached tears itself down", async () => {
    vi.useFakeTimers();
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const host = document.getElementById(HOST_ID);
    host?.remove();
    await vi.advanceTimersByTimeAsync(500);
    expect(live(window, "keydown", true)).toHaveLength(0);
  });
});
