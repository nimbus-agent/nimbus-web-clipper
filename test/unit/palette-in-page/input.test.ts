// @vitest-environment jsdom
// The palette's keys, pointer and focus handling.

import { describe, expect, it, vi } from "vitest";
import { PANEL_HOST_ID } from "../../../src/shared/panel-host.ts";
import {
  activeTitle,
  deliver,
  dialog,
  fakeEvent,
  fire,
  harness,
  hosts,
  input,
  listbox,
  live,
  load,
  NONE,
  PR,
  plantPanel,
  press,
  RESOLVED_PR,
  respond,
  rowEl,
  rowTitles,
  sent,
  settle,
  typeFilter,
  UNRECOGNISED,
  usePaletteHooks,
} from "./harness.ts";

usePaletteHooks();

describe("keys", () => {
  it("choosing Ask about this page sends exactly {kind:'ask-page'} and closes the palette", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    typeFilter("Ask");
    press("Enter");
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.message).toEqual({ kind: "ask-page" });
    expect(sent[0]?.hostPresent).toBe(false);
  });

  it("ArrowDown + Enter on a lane row removes the host, then sends the lane intent", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    press("ArrowDown");
    expect(activeTitle()).toBe("Who should review it");
    const enter = press("Enter");
    expect(enter.preventDefault).toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.message).toEqual({
      kind: "palette-intent",
      intent: { kind: "lane", lane: "expert" },
    });
    expect(sent[0]?.hostPresent).toBe(false);
  });

  it("ArrowUp wraps to the last enabled row", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    press("ArrowUp");
    expect(activeTitle()).toBe("Clip page");
  });

  it("Enter on Clip selection restores the saved range before sending quick-clip", async () => {
    respond(UNRECOGNISED);
    document.body.innerHTML = "<p id='p'>hello world</p>";
    const range = document.createRange();
    const text = document.getElementById("p")?.firstChild;
    if (text === null || text === undefined) {
      throw new Error("no text node");
    }
    range.setStart(text, 0);
    range.setEnd(text, 5);
    window.getSelection()?.addRange(range);
    (await load())({ recognition: NONE });
    // Focusing the input collapses the page selection in a real browser.
    window.getSelection()?.removeAllRanges();
    await settle();
    typeFilter("Clip sel");
    expect(activeTitle()).toBe("Clip selection");
    press("Enter");
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.message).toEqual({ kind: "quick-clip", mode: "selection" });
    expect(sent[0]?.selection).toBe("hello");
    expect(sent[0]?.hostPresent).toBe(false);
  });

  it("the glossary row carries the selection it saved", async () => {
    respond(UNRECOGNISED);
    document.body.innerHTML = "<p id='p'>idempotent</p>";
    const range = document.createRange();
    const p = document.getElementById("p");
    if (p === null) {
      throw new Error("no p");
    }
    range.selectNodeContents(p);
    window.getSelection()?.addRange(range);
    (await load())({ recognition: NONE });
    await settle();
    press("Enter");
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.message).toEqual({
      kind: "palette-intent",
      intent: { kind: "selection", text: "idempotent", intent: "define" },
    });
  });

  it("Escape closes only the palette, ahead of the panel's document-capture listener", async () => {
    respond(RESOLVED_PR);
    const panelEscape = vi.fn();
    plantPanel({ pinnedUrl: window.location.href, chosenId: null });
    document.addEventListener(
      "keydown",
      (e) => {
        if ((e as KeyboardEvent).key === "Escape") {
          panelEscape();
        }
      },
      { capture: true },
    );
    (await load())({ recognition: PR });
    const ev = press("Escape");
    expect(hosts()).toHaveLength(0);
    expect(panelEscape).not.toHaveBeenCalled();
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(document.getElementById(PANEL_HOST_ID)).not.toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("a non-Escape key passes the window listener by", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const ev = fakeEvent({ type: "keydown", key: "a" });
    deliver(live(window, "keydown", true), ev);
    expect(ev.stopped).toBe(false);
    expect(hosts()).toHaveLength(1);
  });

  it("a synthetic Enter does nothing", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    input()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    press("Enter", { isTrusted: false });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toHaveLength(0);
    expect(hosts()).toHaveLength(1);
  });

  it("an untrusted input event leaves the filter alone", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    const el = input();
    if (el === null) {
      throw new Error("no input");
    }
    el.value = "zzzz";
    fire(el, "input", { isTrusted: false });
    expect(rowTitles()).not.toEqual(["No matching actions"]);
  });

  it("Escape mid-composition is the IME's: the palette stays open and lets it through", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const ev = press("Escape", { isComposing: true });
    expect(hosts()).toHaveLength(1);
    expect(ev.preventDefault).not.toHaveBeenCalled();
  });

  it("Enter mid-composition does nothing", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    press("Enter", { isComposing: true });
    expect(hosts()).toHaveLength(1);
  });

  it("Tab closes the palette without trapping focus", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const ev = press("Tab");
    expect(hosts()).toHaveLength(0);
    expect(ev.preventDefault).not.toHaveBeenCalled();
  });

  it("keys typed in the palette do not bubble to the page's shortcuts", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const ev = press("s");
    expect(ev.stopPropagation).toHaveBeenCalled();
    const d = dialog();
    if (d === null) {
      throw new Error("no dialog");
    }
    expect(fire(d, "keyup").stopPropagation).toHaveBeenCalled();
    expect(fire(d, "keypress").stopPropagation).toHaveBeenCalled();
    expect(fire(d, "keyup", { isTrusted: false }).stopPropagation).not.toHaveBeenCalled();
  });
});

describe("pointer and focus", () => {
  it("a click on a row runs it", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    const list = listbox();
    if (list === null) {
      throw new Error("no listbox");
    }
    fire(list, "click", { target: rowEl("Related items").querySelector(".nimbus-palette__title") });
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.message).toEqual({ kind: "palette-intent", intent: { kind: "related" } });
  });

  it("a click on a disabled row, or an untrusted click, does nothing", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const list = listbox();
    if (list === null) {
      throw new Error("no listbox");
    }
    fire(list, "click", { target: rowEl("Clip selection") });
    fire(list, "click", { target: rowEl("Clip page"), isTrusted: false });
    fire(list, "click", { target: list });
    fire(list, "click", { target: null });
    expect(hosts()).toHaveLength(1);
    expect(sent).toHaveLength(0);
  });

  it("pointerdown on the dialog keeps focus in the input", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const d = dialog();
    if (d === null) {
      throw new Error("no dialog");
    }
    expect(fire(d, "pointerdown").preventDefault).toHaveBeenCalled();
    expect(fire(d, "pointerdown", { isTrusted: false }).preventDefault).not.toHaveBeenCalled();
  });

  it("focusout closes only when focus leaves the shadow root", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const d = dialog();
    if (d === null) {
      throw new Error("no dialog");
    }
    fire(d, "focusout", { relatedTarget: listbox() });
    expect(hosts()).toHaveLength(1);
    fire(d, "focusout", { relatedTarget: null, isTrusted: false });
    expect(hosts()).toHaveLength(1);
    fire(d, "focusout", { relatedTarget: null });
    expect(hosts()).toHaveLength(0);
  });

  it("focus moving to a page element closes without pulling it back", async () => {
    respond(RESOLVED_PR);
    document.body.innerHTML = "<button id='a'>a</button><input id='b'>";
    const a = document.getElementById("a") as HTMLButtonElement;
    const b = document.getElementById("b") as HTMLInputElement;
    a.focus();
    (await load())({ recognition: PR });
    const d = dialog();
    if (d === null) {
      throw new Error("no dialog");
    }
    b.focus();
    fire(d, "focusout", { relatedTarget: b });
    expect(hosts()).toHaveLength(0);
    expect(document.activeElement).toBe(b);
  });

  // A click on plain page text moves focus to nothing, so its focusout carries a
  // null relatedTarget — the same as Esc. The press itself is what says the user
  // chose somewhere on the page: it closes as `leave`, before the browser moves
  // the caret, and the old selection is never restored over the click.
  it("a real press on the page closes without restoring the old selection over it", async () => {
    respond(RESOLVED_PR);
    document.body.innerHTML = "<p id='one'>Local first</p><p id='two'>elsewhere</p>";
    const one = document.getElementById("one")?.firstChild as Text;
    const range = document.createRange();
    range.setStart(one, 0);
    range.setEnd(one, 5);
    window.getSelection()?.addRange(range);
    (await load())({ recognition: PR });
    window.getSelection()?.removeAllRanges(); // what focusing the input did
    const two = document.getElementById("two") as HTMLElement;

    const outside = fakeEvent({ type: "pointerdown", target: two, composedPath: () => [two] });
    deliver(live(window, "pointerdown", true), outside);

    expect(hosts()).toHaveLength(0);
    expect(window.getSelection()?.toString()).toBe("");
  });

  it("a press inside the palette, or an untrusted one, leaves it open", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    const host = hosts()[0] as HTMLElement;
    const inside = fakeEvent({ type: "pointerdown", target: host, composedPath: () => [host] });
    deliver(live(window, "pointerdown", true), inside);
    expect(hosts()).toHaveLength(1);
    const forged = fakeEvent({
      type: "pointerdown",
      target: document.body,
      composedPath: () => [document.body],
      isTrusted: false,
    });
    deliver(live(window, "pointerdown", true), forged);
    expect(hosts()).toHaveLength(1);
  });

  it("Escape refocuses the element active at mount", async () => {
    respond(RESOLVED_PR);
    document.body.innerHTML = "<button id='a'>a</button>";
    const a = document.getElementById("a") as HTMLButtonElement;
    a.focus();
    (await load())({ recognition: PR });
    expect(document.activeElement).not.toBe(a);
    press("Escape");
    expect(document.activeElement).toBe(a);
  });

  it("the element focused at mount removed, then Escape: no throw", async () => {
    respond(RESOLVED_PR);
    document.body.innerHTML = "<button id='a'>a</button>";
    const a = document.getElementById("a") as HTMLButtonElement;
    a.focus();
    (await load())({ recognition: PR });
    a.remove();
    expect(() => press("Escape")).not.toThrow();
    expect(hosts()).toHaveLength(0);
  });

  it("a panel intent refocuses nothing on the page", async () => {
    respond(RESOLVED_PR);
    document.body.innerHTML = "<button id='a'>a</button>";
    const a = document.getElementById("a") as HTMLButtonElement;
    a.focus();
    (await load())({ recognition: PR });
    await settle();
    press("Enter");
    expect(hosts()).toHaveLength(0);
    expect(document.activeElement).not.toBe(a);
  });

  it("Clip page refocuses the element active at mount", async () => {
    respond(RESOLVED_PR);
    document.body.innerHTML = "<button id='a'>a</button>";
    const a = document.getElementById("a") as HTMLButtonElement;
    a.focus();
    (await load())({ recognition: PR });
    const focus = vi.spyOn(a, "focus");
    typeFilter("Clip page");
    press("Enter");
    expect(focus).toHaveBeenCalled();
    expect(document.activeElement).toBe(a);
    await vi.waitFor(() => {
      expect(sent[0]?.message).toEqual({ kind: "quick-clip", mode: "article" });
    });
  });

  it("Clip selection restores the selection and does not refocus the mount-time element", async () => {
    respond(RESOLVED_PR);
    document.body.innerHTML = "<button id='a'>a</button><p id='p'>hello world</p>";
    const a = document.getElementById("a") as HTMLButtonElement;
    const p = document.getElementById("p") as HTMLElement;
    a.focus();
    const range = document.createRange();
    range.selectNodeContents(p);
    // jsdom's focus() leaves a collapsed range behind, and addRange is a no-op
    // while one exists.
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    (await load())({ recognition: PR });
    // Focusing the input collapses the page selection in a real browser.
    window.getSelection()?.removeAllRanges();
    // Refocusing a contenteditable after addRange can move the very selection
    // the capture reads, so Clip selection refocuses nothing.
    const focus = vi.spyOn(a, "focus");
    typeFilter("Clip sel");
    press("Enter");
    expect(focus).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(sent[0]?.message).toEqual({ kind: "quick-clip", mode: "selection" });
    });
    expect(sent[0]?.selection).toBe("hello world");
  });

  it("a send that rejects is swallowed", async () => {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      if ((message as { kind?: string }).kind === "resolve") {
        return RESOLVED_PR;
      }
      throw new Error("worker gone");
    });
    (await load())({ recognition: PR });
    typeFilter("Clip page");
    press("Enter");
    await new Promise((r) => setTimeout(r, 0));
    expect(hosts()).toHaveLength(0);
  });
});
