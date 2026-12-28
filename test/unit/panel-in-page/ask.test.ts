// @vitest-environment jsdom
// Ask about this page, inside the panel.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trustedClickWithin } from "../helpers/trusted-click.ts";
import { advanceTimers, harness, headerText, loadPanel, shadow, usePanelHooks } from "./harness.ts";

usePanelHooks();

describe("Ask about this page, in the panel (Phase 1.1)", () => {
  const PR482 = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #482",
    resolveUrl: "https://github.com/acme/web/pull/482",
  };
  const PR517 = {
    ...PR482,
    ref: "acme/web #517",
    resolveUrl: "https://github.com/acme/web/pull/517",
  };

  function recognitionFor(url: string): unknown {
    if (url.includes("/pull/517")) return PR517;
    if (url.includes("/pull/482")) return PR482;
    return { ok: false, reason: "unrecognised-path" };
  }

  let sentLog: Array<Record<string, unknown>>;
  let latest: unknown;
  let startReply: unknown;
  let holdResolve: Promise<void> | null;

  function route(): void {
    sentLog = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as Record<string, unknown> & { kind?: string; pageUrl?: string };
      sentLog.push(m);
      if (m.kind === "resolve") {
        if (holdResolve !== null) await holdResolve;
        return {
          kind: "resolve",
          ok: true,
          recognition: recognitionFor(m.pageUrl ?? ""),
          outcome: { kind: "not-indexed", fetchable: false },
        };
      }
      if (m.kind === "recognise") {
        return { kind: "recognition", ok: true, recognition: recognitionFor(m.pageUrl ?? "") };
      }
      if (m.kind === "brief-panel-latest") return latest;
      if (m.kind === "brief-panel-start") return startReply;
      if (m.kind === "brief-state") {
        return {
          run: {
            id: "b1",
            question: "q",
            declared: [{ url: m.pageUrl, title: "T" }],
            phase: { kind: "running" },
            expiresAtMs: Date.now() + 60_000,
          },
        };
      }
      return { kind: "related", ok: true, items: [] };
    });
  }

  function askHost(root: ShadowRoot): HTMLElement {
    const host = root.querySelector<HTMLElement>(".nimbus-related__body")?.children[4];
    if (!(host instanceof HTMLElement)) throw new Error("ask host not found");
    return host;
  }

  function sentKinds(kind: string): Array<Record<string, unknown>> {
    return sentLog.filter((m) => m["kind"] === kind);
  }

  async function mountOn(path: string): Promise<ShadowRoot> {
    route();
    window.history.pushState({}, "", path);
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");
    return root;
  }

  beforeEach(() => {
    latest = { run: null };
    startReply = undefined;
    holdResolve = null;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("appears only once the header has landed, and asks for this page's latest run", async () => {
    let release: () => void = () => undefined;
    holdResolve = new Promise((r) => {
      release = r;
    });
    route();
    window.history.pushState({}, "", "/acme/web/pull/482");
    await loadPanel();
    await advanceTimers(0);
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");
    expect(askHost(root).childNodes).toHaveLength(0);
    release();
    await vi.waitFor(() => expect(askHost(root).querySelector("details")).not.toBeNull());
    expect(sentKinds("brief-panel-latest")).toEqual([
      { kind: "brief-panel-latest", pageUrl: window.location.href },
    ]);
  });

  it("a header that lands after the panel closed never mounts the section", async () => {
    let release: () => void = () => undefined;
    holdResolve = new Promise((r) => {
      release = r;
    });
    route();
    window.history.pushState({}, "", "/acme/web/pull/482");
    await loadPanel();
    await advanceTimers(0);
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");
    const host = askHost(root);
    root.querySelector<HTMLButtonElement>(".nimbus-related__close")?.click();
    release();
    await advanceTimers(0);
    await advanceTimers(0);
    expect(host.childNodes).toHaveLength(0);
    expect(sentKinds("brief-panel-latest")).toEqual([]);
  });

  it("offers the questions the pinned page earns", async () => {
    const root = await mountOn("/acme/web/pull/482");
    await vi.waitFor(() => expect(askHost(root).querySelector("details")).not.toBeNull());
    const suggestions = [...askHost(root).querySelectorAll('[data-ask="suggest"]')];
    expect(suggestions.map((s) => s.textContent)).toEqual([
      "What does this change do?",
      "What could this change break?",
    ]);
  });

  it("a lane repaint keeps the textarea, its value, its focus and the open section", async () => {
    const root = await mountOn("/acme/web/pull/482");
    await vi.waitFor(() => expect(askHost(root).querySelector("textarea")).not.toBeNull());
    const details = askHost(root).querySelector("details") as HTMLDetailsElement;
    details.open = true;
    const box = askHost(root).querySelector("textarea") as HTMLTextAreaElement;
    box.value = "half a question";
    box.focus();

    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600); // a navAway repaint
    expect(root.querySelector(".nimbus-related__navaway")).not.toBeNull();
    expect(askHost(root).querySelector("textarea")).toBe(box);
    expect(box.value).toBe("half a question");
    expect(root.activeElement).toBe(box);
    expect(details.open).toBe(true);
  });

  it("a re-read resets the section for the new page", async () => {
    const root = await mountOn("/acme/web/pull/482");
    await vi.waitFor(() => expect(askHost(root).querySelector("textarea")).not.toBeNull());
    (askHost(root).querySelector("textarea") as HTMLTextAreaElement).value = "old question";

    document.title = "The other PR";
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0);
    await vi.waitFor(() => expect(sentKinds("brief-panel-latest")).toHaveLength(2));
    expect(sentKinds("brief-panel-latest")[1]?.["pageUrl"]).toContain("/pull/517");
    const box = askHost(root).querySelector("textarea") as HTMLTextAreaElement;
    expect(box.value).toBe("");
    expect(askHost(root).querySelector('[data-ask="preview"]')?.textContent).toContain(
      "The other PR",
    );
  });

  it("Re-read this page on a moved-page refusal reads the new page", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const host = askHost(root);
    const click = (kind: string): void => {
      const target = host.querySelector(`[data-ask="${kind}"]`);
      expect(target).not.toBeNull();
      trustedClickWithin(host, target);
    };
    await vi.waitFor(() => expect(host.querySelector('[data-ask="suggest"]')).not.toBeNull());
    window.history.pushState({}, "", "/acme/web/pull/517");
    startReply = { kind: "failed", reason: "url-changed" };
    click("suggest");
    click("ask");
    await vi.waitFor(() => expect(host.querySelector('[data-ask="reread"]')).not.toBeNull());

    click("reread");

    await vi.waitFor(() => expect(sentKinds("brief-panel-latest")).toHaveLength(2));
    expect(sentKinds("brief-panel-latest")[1]?.["pageUrl"]).toContain("/pull/517");
    expect(askHost(root).querySelector('[data-ask="reread"]')).toBeNull();
  });

  it("closing the panel stops the ask poll", async () => {
    latest = {
      run: {
        id: "b1",
        question: "q",
        declared: [{ url: "x", title: "T" }],
        phase: { kind: "running" },
        expiresAtMs: Date.now() + 60_000,
      },
    };
    const root = await mountOn("/acme/web/pull/482");
    await vi.waitFor(() => expect(askHost(root).textContent).toContain("writing the answer"));
    await advanceTimers(1_000);
    expect(sentKinds("brief-state").length).toBeGreaterThan(0);
    root.querySelector<HTMLButtonElement>(".nimbus-related__close")?.click();
    const polls = sentKinds("brief-state").length;
    await advanceTimers(5_000);
    expect(sentKinds("brief-state")).toHaveLength(polls);
  });

  it("a key typed into the question never reaches the page", async () => {
    const root = await mountOn("/acme/web/pull/482");
    await vi.waitFor(() => expect(askHost(root).querySelector("textarea")).not.toBeNull());
    const seen: string[] = [];
    const onKey = (e: KeyboardEvent) => seen.push(e.key);
    document.addEventListener("keydown", onKey);
    askHost(root)
      .querySelector("textarea")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, composed: true }));
    document.removeEventListener("keydown", onKey);
    expect(seen).toEqual([]);
  });
});
