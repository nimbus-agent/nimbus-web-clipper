// @vitest-environment jsdom
// Collected passages in the composer, and re-reading the tabs.
import { describe, expect, test, vi } from "vitest";
import {
  $,
  checkbox,
  click,
  compose,
  FIXTURE,
  harness,
  installBriefPageHooks,
  loadPage,
  pickBox,
  pickQuestion,
  TABS,
  tick,
} from "./brief-page-harness.ts";

installBriefPageHooks();

describe("collected passages", () => {
  const GROUP = {
    url: "https://example.com/c",
    title: "C page",
    passages: [
      { url: "https://example.com/c", title: "C page", text: "first excerpt", at: 100 },
      { url: "https://example.com/c#x", title: "C page", text: "second excerpt", at: 200 },
    ],
  };

  async function loadWithPassages(): Promise<void> {
    harness.sendMessage.mockResolvedValue({ ...TABS, passages: [GROUP] });
    document.body.innerHTML = FIXTURE;
    vi.resetModules();
    await import("../../../src/brief/brief.ts");
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#composer .brief__tabs input[type=checkbox]")).toHaveLength(
        3,
      ),
    );
  }

  test("a collected page renders its own row beside the tabs", async () => {
    await loadWithPassages();
    expect(pickBox("passages:https://example.com/c").checked).toBe(false);
    expect($("composer").textContent).toContain("2 passages");
  });

  test("picking it sends a passages pick, not a tab id", async () => {
    await loadWithPassages();
    tick(pickBox("passages:https://example.com/c"), true);
    pickQuestion();
    await vi.waitFor(() => expect($("preview").hidden).toBe(false));
    harness.sendMessage.mockResolvedValueOnce({
      kind: "feeding",
      id: "b1",
      received: 0,
      expected: 1,
    });

    click("run");

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "brief-start",
        question: "Where do these contradict each other?",
        picks: [{ kind: "passages", url: "https://example.com/c" }],
        useIndex: false,
      }),
    );
  });

  test("the preview shows the passage text that will be sent", async () => {
    await loadWithPassages();
    tick(pickBox("passages:https://example.com/c"), true);
    pickQuestion();
    await vi.waitFor(() => expect($("preview").hidden).toBe(false));
    const shown = $("preview-body").textContent ?? "";
    expect(shown).toContain("first excerpt");
    expect(shown).toContain("second excerpt");
    expect(shown).toContain("2 passages");
  });

  test("removing one passage tells the worker WHICH one, then re-reads the store", async () => {
    await loadWithPassages();
    const drop = document.querySelector<HTMLButtonElement>("#composer button.brief__drop");
    drop?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "passage-drop",
        url: "https://example.com/c",
        at: 100,
      }),
    );
    // Re-read rather than patched locally: the store is the authority.
    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenLastCalledWith({ kind: "brief-tabs" }),
    );
  });

  test("removing the page sends no `at`, and clear-all names nothing", async () => {
    await loadWithPassages();
    document
      .querySelector<HTMLButtonElement>("#composer button.brief__drop-row")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "passage-drop",
        url: "https://example.com/c",
      }),
    );

    click("clear-passages");
    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "passage-clear" }),
    );
  });

  test("a question the user typed survives dropping a passage", async () => {
    // The drop re-reads the store and redraws — the right architecture — but a
    // redraw that forgot the typed words would make an unrelated click eat them.
    await loadWithPassages();
    const custom = document.querySelector<HTMLTextAreaElement>("#custom-question");
    if (custom === null) {
      throw new Error("no custom-question box");
    }
    custom.value = "What do these have in common?";
    custom.dispatchEvent(new Event("input", { bubbles: true }));
    tick(pickBox("passages:https://example.com/c"), true);
    expect($("preview").hidden).toBe(false);

    document
      .querySelector<HTMLButtonElement>("#composer button.brief__drop")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await vi.waitFor(() =>
      expect(harness.sendMessage).toHaveBeenLastCalledWith({ kind: "brief-tabs" }),
    );
    const redrawn = document.querySelector<HTMLTextAreaElement>("#custom-question");
    expect(redrawn?.value).toBe("What do these have in common?");
    expect($("preview").hidden).toBe(false);
    expect($("preview-body").textContent).toContain("What do these have in common?");
  });

  test("ticking a row updates the source counter without redrawing the composer", async () => {
    await loadWithPassages();
    const custom = document.querySelector<HTMLTextAreaElement>("#custom-question");
    custom?.focus();
    tick(pickBox("passages:https://example.com/c"), true);
    expect($("composer").querySelector(".brief__count")?.textContent).toBe("1 of 20 sources");
    // The node the user was in is the SAME node — a tick redraws nothing.
    expect(document.querySelector("#custom-question")).toBe(custom);
    tick(pickBox("passages:https://example.com/c"), false);
    expect($("composer").querySelector(".brief__count")?.textContent).toBe("0 of 20 sources");
  });

  /** The group's page is ALSO open as tab 3, so the mode control is offered. */
  async function loadWithOpenTab(): Promise<void> {
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [...TABS.named, { id: 3, url: "https://example.com/c#live", title: "C page" }],
      passages: [GROUP],
    });
    document.body.innerHTML = FIXTURE;
    vi.resetModules();
    await import("../../../src/brief/brief.ts");
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#composer .brief__tabs input[type=checkbox]")).toHaveLength(
        3,
      ),
    );
  }

  function clickMode(): void {
    const button = document.querySelector<HTMLButtonElement>("#composer button.brief__mode");
    if (button === null) {
      throw new Error("no mode control on the composer");
    }
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }

  test("switching a row to the whole page moves the pick rather than dropping it", async () => {
    await loadWithOpenTab();
    tick(pickBox("passages:https://example.com/c"), true);
    pickQuestion();

    clickMode();

    // Same page, other mode — and still picked.
    expect(pickBox("tab:3").checked).toBe(true);
    expect(
      document.querySelector('#composer input[value="passages:https://example.com/c"]'),
    ).toBeNull();
    expect($("preview-body").textContent).toContain("https://example.com/c#live");
  });

  test("and switches BACK, with the passages intact", async () => {
    // The return path. Without it the switch destroys visible work: the tab row
    // is indistinguishable from a tab that never had passages, and nothing on
    // the page names their url again.
    await loadWithOpenTab();
    tick(pickBox("passages:https://example.com/c"), true);
    pickQuestion();
    clickMode();
    expect(pickBox("tab:3").checked).toBe(true);

    clickMode();

    const back = pickBox("passages:https://example.com/c");
    expect(back.checked).toBe(true);
    expect(document.querySelector('#composer input[value="tab:3"]')).toBeNull();
    expect($("composer").textContent).toContain("2 passages");
    expect($("preview-body").textContent).toContain("first excerpt");
  });

  test("a tab closing releases whole-page mode rather than stranding the passages", async () => {
    // A stale whole-page url with no tab would keep the group out of BOTH render
    // branches — no row, so no control carrying the url that would clear it.
    await loadWithOpenTab();
    clickMode();
    expect(pickBox("tab:3")).not.toBeNull();

    // Tab 3 has gone; the collection has not.
    harness.sendMessage.mockResolvedValue({ ...TABS, passages: [GROUP] });
    window.dispatchEvent(new Event("focus"));

    await vi.waitFor(() =>
      expect(
        document.querySelector('#composer input[value="passages:https://example.com/c"]'),
      ).not.toBeNull(),
    );
    expect($("composer").textContent).toContain("2 passages");
  });

  /** Appends a button to the composer and clicks it the way a user would. */
  function clickInjected(attrs: Record<string, string>, className = ""): void {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    for (const [key, value] of Object.entries(attrs)) {
      button.dataset[key] = value;
    }
    $("composer").append(button);
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }

  // None of these is a passage action the composer can honour: a drop naming
  // no passage instant, a control naming no page, a mode switch for a page with
  // no open tab, and a click that lands on the composer itself. Each must send
  // nothing — not a guess at what was meant.
  test("controls that name no actionable passage send nothing", async () => {
    await loadWithPassages();
    const calls = harness.sendMessage.mock.calls.length;
    const before = $("composer").querySelectorAll("input[type=checkbox]").length;

    clickInjected({ url: "https://example.com/c", at: "first" }, "brief__drop");
    clickInjected({}, "brief__drop");
    clickInjected({ url: "https://example.com/nowhere" }, "brief__mode");
    $("composer").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();

    expect(harness.sendMessage.mock.calls).toHaveLength(calls);
    expect($("composer").querySelectorAll("input[type=checkbox]")).toHaveLength(before);
  });

  // The counter is updated in place when present; a composer drawn without one
  // still records the pick and still drives the preview.
  test("a tick with no counter on the page still records the pick", async () => {
    await loadWithPassages();
    $("composer").querySelector(".brief__count")?.remove();

    tick(pickBox("passages:https://example.com/c"), true);
    pickQuestion();

    await vi.waitFor(() => expect($("preview").hidden).toBe(false));
    expect($("preview-body").textContent).toContain("first excerpt");
  });
});

describe("re-enumeration", () => {
  test("a grant made in Options refreshes the composer without a reload", async () => {
    await loadPage();
    const calls = harness.sendMessage.mock.calls.length;

    harness.emitPermissionsAdded();

    await vi.waitFor(() => expect(harness.sendMessage.mock.calls.length).toBeGreaterThan(calls));
    expect(harness.sendMessage).toHaveBeenLastCalledWith({ kind: "brief-tabs" });
  });

  test("regaining focus re-enumerates too", async () => {
    await loadPage();
    const calls = harness.sendMessage.mock.calls.length;

    window.dispatchEvent(new Event("focus"));

    await vi.waitFor(() => expect(harness.sendMessage.mock.calls.length).toBeGreaterThan(calls));
  });

  test("a ticked tab that closed is dropped from the selection and the count", async () => {
    await loadPage();
    await compose();
    expect($("composer").querySelector(".brief__count")?.textContent).toBe("2 of 20 sources");

    // Tab 2 has closed; its tick must not outlive its row.
    harness.sendMessage.mockResolvedValue({ ...TABS, named: [TABS.named[0]] });
    window.dispatchEvent(new Event("focus"));

    await vi.waitFor(() =>
      expect($("composer").querySelector(".brief__count")?.textContent).toBe("1 of 20 sources"),
    );
    expect($("preview-body").textContent).not.toContain("B");
  });

  test("a toggle on a details element that is not the question box leaves it as it was", async () => {
    await loadPage();
    const oldBox = checkbox(1);
    const other = document.createElement("details");
    $("composer").append(other);
    other.open = true;
    other.dispatchEvent(new Event("toggle"));

    // A reload repaints the composer; the question box must still be closed.
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(checkbox(1)).not.toBe(oldBox));
    expect(document.querySelector<HTMLDetailsElement>(".brief__custom")?.open).toBe(false);
  });

  test("a re-enumeration that rejects is swallowed, not thrown at the page", async () => {
    await loadPage();
    harness.sendMessage.mockRejectedValueOnce(new Error("worker gone"));

    harness.emitPermissionsAdded();

    await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalledTimes(2));
    expect(document.querySelectorAll("#composer .brief__tabs input[type=checkbox]")).toHaveLength(
      2,
    );
  });
});
