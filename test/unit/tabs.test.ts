import { beforeEach, describe, expect, it, vi } from "vitest";
import { listCandidateTabs, openExtensionPage, tabInfo } from "../../src/browser/tabs.ts";

type FakeTab = { id?: number; url?: string | undefined; title?: string | undefined };

function installTabs(tabs: FakeTab[]): void {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: { query: vi.fn(() => Promise.resolve(tabs)) },
  };
}

describe("listCandidateTabs", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("names the tabs whose url is visible", async () => {
    installTabs([
      { id: 1, url: "https://github.com/acme/web/pull/1", title: "PR 1" },
      { id: 2, url: "https://github.com/acme/web/pull/2", title: "PR 2" },
    ]);
    const out = await listCandidateTabs();
    expect(out.named).toHaveLength(2);
    expect(out.named[0]).toEqual({
      id: 1,
      url: "https://github.com/acme/web/pull/1",
      title: "PR 1",
    });
    expect(out.hiddenCount).toBe(0);
  });

  it("COUNTS but does not name a tab whose url is withheld", async () => {
    // No host permission => chrome strips `url`/`title`. We can say how many
    // there are; we cannot say what they are, and must not guess.
    installTabs([
      { id: 1, url: "https://github.com/acme/web/pull/1", title: "PR 1" },
      { id: 2 },
      { id: 3, title: undefined },
    ]);
    const out = await listCandidateTabs();
    expect(out.named).toHaveLength(1);
    expect(out.hiddenCount).toBe(2);
  });

  it("excludes restricted-scheme tabs from BOTH counts", async () => {
    // chrome://extensions is visible but uninjectable, so offering it as a
    // source would promise a capture that always fails; counting it as
    // "ungranted" would send the user to Options to grant something no grant
    // can fix.
    installTabs([
      { id: 1, url: "https://example.com/a", title: "A" },
      { id: 2, url: "chrome://extensions", title: "Extensions" },
      { id: 3, url: "about:debugging", title: "Debug" },
    ]);
    const out = await listCandidateTabs();
    expect(out.named).toHaveLength(1);
    expect(out.hiddenCount).toBe(0);
  });

  // A url the parser cannot read is treated like a restricted one — fail
  // closed: not offered as a source, and not counted as merely ungranted.
  it("excludes a tab whose url does not parse from BOTH counts", async () => {
    installTabs([
      { id: 1, url: "https://example.com/a", title: "A" },
      { id: 2, url: "not a url", title: "Mystery" },
    ]);
    const out = await listCandidateTabs();
    expect(out.named.map((t) => t.id)).toEqual([1]);
    expect(out.hiddenCount).toBe(0);
  });

  it("skips tabs with no id, which cannot be injected into", async () => {
    installTabs([{ url: "https://example.com/a", title: "A" }]);
    const out = await listCandidateTabs();
    expect(out.named).toHaveLength(0);
    expect(out.hiddenCount).toBe(0);
  });

  it("falls back to the url when a granted tab has no title", async () => {
    installTabs([{ id: 1, url: "https://example.com/a" }]);
    const out = await listCandidateTabs();
    expect(out.named[0]?.title).toBe("https://example.com/a");
  });

  it("DISTINGUISHES a failed query from an empty one, rather than throwing", async () => {
    // "You have no eligible tabs" and "we couldn't read your tabs" are different
    // facts and must not render the same. `noConsole` is an error inside `src/`,
    // and this extension ships no telemetry, so the failure is surfaced to the
    // USER rather than to a log they will never see.
    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: { query: vi.fn(() => Promise.reject(new Error("no"))) },
    };
    const out = await listCandidateTabs();
    expect(out).toEqual({ named: [], hiddenCount: 0, enumerationFailed: true });
  });

  it("reports enumerationFailed false on a genuinely empty tab set", async () => {
    installTabs([]);
    const out = await listCandidateTabs();
    expect(out).toEqual({ named: [], hiddenCount: 0, enumerationFailed: false });
  });
});

describe("openExtensionPage", () => {
  /**
   * Plain functions, NOT `vi.fn`: a `vi.fn` spy attaches its own handlers to a
   * promise it returns (to record how it settled), which would mark a rejection
   * handled and let the swallow test pass with the `.catch` removed.
   */
  function installPages(create: (props: { url: string }) => Promise<unknown>): {
    readonly created: { url: string }[];
    readonly resolved: string[];
  } {
    const calls = { created: [] as { url: string }[], resolved: [] as string[] };
    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        create: (props: { url: string }) => {
          calls.created.push(props);
          return create(props);
        },
      },
      runtime: {
        getURL: (path: string) => {
          calls.resolved.push(path);
          return `chrome-extension://abc/${path}`;
        },
      },
    };
    return calls;
  }

  it("opens the extension's own page, resolved against the extension root, in a new tab", () => {
    const calls = installPages(() => Promise.resolve({}));
    openExtensionPage("ledger.html");
    expect(calls.resolved).toEqual(["ledger.html"]);
    expect(calls.created).toEqual([{ url: "chrome-extension://abc/ledger.html" }]);
  });

  it("swallows a failed open rather than leaving an unhandled rejection", async () => {
    const calls = installPages(() => Promise.reject(new Error("tabs.create refused")));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      openExtensionPage("brief.html");
      // Two turns: one for the rejection to settle, one for Node to report it
      // if nothing handled it.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls.created).toHaveLength(1);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("tabInfo", () => {
  function installGet(impl: () => Promise<unknown>): void {
    (globalThis as unknown as { chrome: unknown }).chrome = { tabs: { get: vi.fn(impl) } };
  }

  it("maps the tab's url and title", async () => {
    installGet(() => Promise.resolve({ id: 3, url: "https://a.test/x.pdf", title: "X" }));
    await expect(tabInfo(3)).resolves.toEqual({ url: "https://a.test/x.pdf", title: "X" });
  });

  it("defaults a missing title to the empty string", async () => {
    installGet(() => Promise.resolve({ id: 3, url: "https://a.test/x.pdf" }));
    await expect(tabInfo(3)).resolves.toEqual({ url: "https://a.test/x.pdf", title: "" });
  });

  it("is null when the tab is gone", async () => {
    installGet(() => Promise.reject(new Error("No tab with id")));
    await expect(tabInfo(3)).resolves.toBeNull();
  });

  it("is null when the url is withheld or empty", async () => {
    installGet(() => Promise.resolve({ id: 3 }));
    await expect(tabInfo(3)).resolves.toBeNull();
    installGet(() => Promise.resolve({ id: 3, url: "" }));
    await expect(tabInfo(3)).resolves.toBeNull();
  });
});
