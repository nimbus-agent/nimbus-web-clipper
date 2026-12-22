// @vitest-environment jsdom
// Choosing what to ask about: the ?tab= preselection, the composer and the preview gate.
import { describe, expect, test, vi } from "vitest";
import {
  $,
  checkbox,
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

describe("asked about a page (?tab=)", () => {
  const NOTICE =
    "The page you asked about can't be read any more — it navigated or closed. Pick a tab below, or ask again from the page.";
  const brieftabsCalls = (): number =>
    harness.sendMessage.mock.calls.filter(([m]) => (m as { kind?: string }).kind === "brief-tabs")
      .length;

  test("?tab= preselects that page and opens the question box", async () => {
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [
        { id: 5, url: "https://example.com/a", title: "A" },
        { id: 7, url: "https://example.com/b", title: "B" },
      ],
    });
    await loadPage({ search: "?tab=7" });
    expect(checkbox(7).checked).toBe(true);
    expect(checkbox(5).checked).toBe(false);
    expect(document.querySelector<HTMLDetailsElement>(".brief__custom")?.open).toBe(true);
    expect(document.activeElement?.id).toBe("custom-question");
  });

  test("a page with collected passages is preselected whole-page", async () => {
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [
        { id: 5, url: "https://example.com/a", title: "A" },
        { id: 7, url: "https://example.com/c", title: "C" },
      ],
      passages: [
        {
          url: "https://example.com/c",
          title: "C",
          passages: [{ url: "https://example.com/c", title: "C", text: "excerpt", at: 100 }],
        },
      ],
    });
    await loadPage({ search: "?tab=7" });
    // The whole-page row for that URL is a tab row, and it is the one picked.
    expect(checkbox(7).checked).toBe(true);
    expect(
      document.querySelector(
        '#composer input[type="checkbox"][value="passages:https://example.com/c"]',
      ),
    ).toBeNull();
  });

  test("two tabs on one URL: the shared row is preselected", async () => {
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [
        { id: 5, url: "https://example.com/a", title: "A" },
        { id: 7, url: "https://example.com/a", title: "A again" },
      ],
    });
    await loadPage({ search: "?tab=7", rows: 1 });
    // The composer shows ONE row for the URL, keyed by the first tab on it.
    expect(checkbox(5).checked).toBe(true);
  });

  test("?tab= naming no readable tab shows the notice and picks nothing", async () => {
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [{ id: 5, url: "https://example.com/a", title: "A" }],
    });
    await loadPage({ search: "?tab=7", rows: 1 });
    expect(checkbox(5).checked).toBe(false);
    expect(document.querySelector(".brief__notice")?.textContent).toBe(NOTICE);
  });

  test("the notice goes away when the user picks a tab", async () => {
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [{ id: 5, url: "https://example.com/a", title: "A" }],
    });
    await loadPage({ search: "?tab=7", rows: 1 });
    tick(checkbox(5), true);
    expect(document.querySelector(".brief__notice")).toBeNull();
  });

  test("a malformed ?tab= picks nothing and says nothing", async () => {
    await loadPage({ search: "?tab=abc" });
    expect(checkbox(1).checked).toBe(false);
    expect(checkbox(2).checked).toBe(false);
    expect(document.querySelector(".brief__notice")).toBeNull();
  });

  test("the opened question box stays open and focused across a reload", async () => {
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [{ id: 7, url: "https://example.com/b", title: "B" }],
    });
    await loadPage({ search: "?tab=7", rows: 1 });
    const oldBox = checkbox(7);
    const before = brieftabsCalls();
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(brieftabsCalls()).toBeGreaterThan(before));
    await vi.waitFor(() => expect(checkbox(7)).not.toBe(oldBox));
    expect(document.querySelector<HTMLDetailsElement>(".brief__custom")?.open).toBe(true);
    expect(document.activeElement?.id).toBe("custom-question");
  });

  test("a failed tab list does not blame the page, and the ask waits for a good one", async () => {
    harness.sendMessage.mockResolvedValue({ ...TABS, named: [], enumerationFailed: true });
    window.history.replaceState(null, "", "/brief.html?tab=7");
    document.body.innerHTML = FIXTURE;
    vi.resetModules();
    await import("../../../src/brief/brief.ts");
    await vi.waitFor(() =>
      expect(document.querySelector("#composer .brief__error")).not.toBeNull(),
    );
    expect(document.querySelector(".brief__notice")).toBeNull();
    // The next good list applies the ask.
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [{ id: 7, url: "https://example.com/b", title: "B" }],
    });
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(checkbox(7).checked).toBe(true));
  });

  test("a deferred ask never takes the selection past the source cap", async () => {
    // Enumeration fails, so the ask waits; meanwhile the user fills the cap from
    // collected passages. When the list recovers, the page is NOT added on top —
    // and none of the user's own picks is removed to make room.
    const groups = Array.from({ length: 20 }, (_, i) => ({
      url: `https://example.com/p${i}`,
      title: `P${i}`,
      passages: [{ url: `https://example.com/p${i}`, title: `P${i}`, text: `x${i}`, at: i }],
    }));
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [],
      passages: groups,
      enumerationFailed: true,
    });
    window.history.replaceState(null, "", "/brief.html?tab=7");
    document.body.innerHTML = FIXTURE;
    vi.resetModules();
    await import("../../../src/brief/brief.ts");
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('#composer input[type="checkbox"][value^="passages:"]'),
      ).toHaveLength(20),
    );
    for (const g of groups) {
      tick(pickBox(`passages:${g.url}`), true);
    }
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [{ id: 7, url: "https://example.com/b", title: "B" }],
      passages: groups,
    });
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(document.querySelector(".brief__notice")).not.toBeNull());
    expect(checkbox(7).checked).toBe(false);
    expect(
      document.querySelectorAll('#composer input[type="checkbox"][value*=":"]:checked'),
    ).toHaveLength(20);
    expect(document.querySelector(".brief__notice")?.textContent).toContain("20");
  });

  test("the preselection is applied once: unticking survives a focus reload", async () => {
    harness.sendMessage.mockResolvedValue({
      ...TABS,
      named: [
        { id: 5, url: "https://example.com/a", title: "A" },
        { id: 7, url: "https://example.com/b", title: "B" },
      ],
    });
    await loadPage({ search: "?tab=7" });
    tick(checkbox(7), false);
    // Counted relative: modules imported by earlier tests keep their own `focus`
    // listeners on this window, so one event can send several reloads.
    const before = brieftabsCalls();
    window.dispatchEvent(new Event("focus"));
    const oldBox = checkbox(7);
    await vi.waitFor(() => expect(brieftabsCalls()).toBeGreaterThan(before));
    // Wait for the reload to REPAINT (a new box), or the assertion below could
    // pass against the old DOM before the re-application it guards against.
    await vi.waitFor(() => expect(checkbox(7)).not.toBe(oldBox));
    expect(checkbox(7).checked).toBe(false);
  });
});

describe("composer", () => {
  test("renders a row per named tab and asks the worker for them on load", async () => {
    await loadPage();
    expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "brief-tabs" });
    expect(checkbox(1).checked).toBe(false);
  });

  test("a non-object answer is ignored rather than thrown through", async () => {
    harness.sendMessage.mockResolvedValue(undefined);
    document.body.innerHTML = FIXTURE;
    vi.resetModules();
    await import("../../../src/brief/brief.ts");
    await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalled());
    expect($("composer").children).toHaveLength(0);
  });

  test("a partial answer falls back to empty lists rather than rendering undefined", async () => {
    harness.sendMessage.mockResolvedValue({});
    document.body.innerHTML = FIXTURE;
    vi.resetModules();
    await import("../../../src/brief/brief.ts");
    await vi.waitFor(() => expect(harness.sendMessage).toHaveBeenCalled());
    expect(document.querySelectorAll("#composer .brief__tabs input[type=checkbox]")).toHaveLength(
      0,
    );
  });

  test("a FAILED brief-tabs renders the error, not a claim about the browser", async () => {
    // The router answers a rejected handler with a BriefState. Read as a tab
    // answer it is an empty browser, and the composer would then say "No open
    // tabs on sites you have granted page access to" — which we have no evidence
    // for. A failed enumeration is not an empty one.
    harness.sendMessage.mockResolvedValue({ kind: "failed", reason: "server_error" });
    document.body.innerHTML = FIXTURE;
    vi.resetModules();
    await import("../../../src/brief/brief.ts");
    await vi.waitFor(() => expect($("composer").querySelector(".brief__error")).not.toBeNull());
    expect($("composer").textContent).toContain("Couldn't read your open tabs");
    expect($("composer").textContent).not.toContain("No open tabs on sites you have granted");
  });

  test("the twenty-first box refuses the tick instead of buying an invalid_request", async () => {
    // `isBriefStartRequest` rejects a pick list over the cap WHOLE, so a counter
    // that keeps climbing ends a finished composition at a bare
    // `invalid_request`. The tick is refused at the box instead — and this is
    // the in-place path, which deliberately does not redraw the composer.
    const many = Array.from({ length: 21 }, (_, i) => ({
      id: i + 1,
      url: `https://example.com/t${i}`,
      title: `T${i}`,
    }));
    harness.sendMessage.mockResolvedValue({ ...TABS, named: many });
    document.body.innerHTML = FIXTURE;
    vi.resetModules();
    await import("../../../src/brief/brief.ts");
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#composer .brief__tabs input[type=checkbox]")).toHaveLength(
        21,
      ),
    );
    for (let i = 1; i <= 20; i += 1) {
      tick(checkbox(i), true);
    }
    expect($("composer").querySelector(".brief__count")?.textContent).toBe("20 of 20 sources");
    expect(checkbox(21).disabled).toBe(true);
    expect(checkbox(1).disabled).toBe(false);

    // Trading one source for another still works — the cap is not a lock.
    tick(checkbox(1), false);
    expect(checkbox(21).disabled).toBe(false);
  });
});

describe("the preview gate", () => {
  test("stays hidden with sources but no question", async () => {
    await loadPage();
    tick(checkbox(1), true);
    expect($("preview").hidden).toBe(true);
  });

  test("stays hidden with a question but no sources", async () => {
    await loadPage();
    pickQuestion();
    expect($("preview").hidden).toBe(true);
  });

  test("appears once both are present, and names the sources", async () => {
    await loadPage();
    await compose();
    expect($("preview-body").textContent).toContain("A");
    expect($("preview-body").textContent).toContain("B");
  });

  test("unticking the last source hides it again", async () => {
    await loadPage();
    await compose();
    tick(checkbox(1), false);
    tick(checkbox(2), false);
    expect($("preview").hidden).toBe(true);
  });

  test("a typed question drives the preview the same way a picked one does", async () => {
    await loadPage();
    tick(checkbox(1), true);
    const custom = document.createElement("textarea");
    custom.id = "custom-question";
    $("composer").appendChild(custom);
    custom.value = "  What breaks if all of these land?  ";
    custom.dispatchEvent(new Event("input", { bubbles: true }));
    expect($("preview").hidden).toBe(false);
  });
});
