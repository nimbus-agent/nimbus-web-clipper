// @vitest-environment jsdom
// Mounting the injected panel: what it reads from the page, its first query, and closing it.

import { describe, expect, test, vi } from "vitest";
import {
  HOST_ID,
  harness,
  hit,
  host,
  loadPanel,
  shadow,
  status,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("panel-in-page mount()", () => {
  test("builds a shadow-root panel appended directly under <html>, with a loading placeholder before the query settles", async () => {
    // Hold each response open so we can observe the synchronous "Loading…"
    // state before resolving it — mockResolvedValue's promise settles too
    // quickly (before control returns to the test body) to observe reliably.
    // Related now waits on the header (mount's `loadHeader().then(loadRelated)`
    // chain), so "resolve" must settle before "related" is even sent — one
    // resolver per message kind, not one shared variable.
    const resolvers: Partial<Record<string, (value: unknown) => void>> = {};
    harness.sendMessage.mockImplementation(
      (message: unknown) =>
        new Promise((r) => {
          const kind = (message as { kind?: string }).kind ?? "unknown";
          resolvers[kind] = r;
        }),
    );

    await loadPanel();

    const el = host();
    expect(el).not.toBeNull();
    expect(el?.parentElement).toBe(document.documentElement);

    const root = shadow();
    expect(root).not.toBeNull();
    expect(root?.querySelector(".nimbus-related")).not.toBeNull();
    expect(root?.querySelector(".nimbus-related__heading")?.textContent).toBe("Related in Nimbus");
    expect(root?.querySelector(".nimbus-related__close")).not.toBeNull();
    expect(status()).toBe("Loading…");

    resolvers["resolve"]?.({
      kind: "resolve",
      ok: false,
      reason: "unreachable",
      recognition: { ok: false, reason: "unknown-host" },
    });
    await vi.waitFor(() => {
      expect(resolvers["related"]).toBeDefined();
    });
    resolvers["related"]?.({ kind: "related", ok: true, items: [] });
    await vi.waitFor(() => {
      expect(status()).toBe("No related items found.");
    });
  });
});

describe("panel-in-page readContext()", () => {
  test("flows document.title, the canonical link, and the current selection into the related request", async () => {
    document.title = "My Page";
    const link = document.createElement("link");
    link.rel = "canonical";
    link.href = "http://localhost:3000/canon";
    document.head.append(link);

    const p = document.createElement("p");
    p.textContent = "selected text";
    document.body.append(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });

    await loadPanel();

    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "related",
      title: "My Page",
      canonicalUrl: "http://localhost:3000/canon",
      selection: "selected text",
      pageUrl: location.href,
    });
  });

  test("omits canonicalUrl when there is no canonical link, and sends an empty selection", async () => {
    document.title = "Untitled";
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });

    await loadPanel();

    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "related",
      title: "Untitled",
      selection: "",
      pageUrl: location.href,
    });
  });

  test("omits canonicalUrl when the declaration is cross-origin", async () => {
    document.title = "My Page";
    const link = document.createElement("link");
    link.rel = "canonical";
    link.href = "https://elsewhere.example/stolen";
    document.head.append(link);

    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });

    await loadPanel();

    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "related",
      title: "My Page",
      selection: "",
      pageUrl: location.href,
    });
  });

  // `getSelection()` answers null in a document with no browsing context (a
  // display:none frame in Firefox). Neither read of it may throw: the panel
  // still mounts, takes no term, and asks Related with an empty selection.
  test("a page whose getSelection() is null still mounts and asks with an empty selection", async () => {
    document.title = "Framed";
    const getSelection = vi.spyOn(window, "getSelection").mockReturnValue(null);
    try {
      harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });

      await loadPanel();

      await vi.waitFor(() => {
        expect(harness.sendMessage).toHaveBeenCalledWith({
          kind: "related",
          title: "Framed",
          selection: "",
          pageUrl: location.href,
        });
      });
      expect(shadow()?.querySelector('details[data-lane="glossary"]')).toBeNull();
    } finally {
      getSelection.mockRestore();
    }
  });
});

describe("panel-in-page query()", () => {
  test("renders hits via renderHits on a successful response", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [hit] });

    await loadPanel();

    await vi.waitFor(() => {
      expect(shadow()?.querySelector(".nimbus-related__item")).not.toBeNull();
    });
    expect(shadow()?.querySelector(".nimbus-related__title")?.textContent).toBe("Doc");
    expect(status()).toBeUndefined();
  });

  test("renders the empty-state message when there are no hits", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });

    await loadPanel();

    await vi.waitFor(() => {
      expect(status()).toBe("No related items found.");
    });
  });

  test("maps a well-formed failure response to its user-facing message", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: false, reason: "not_paired" });

    await loadPanel();

    await vi.waitFor(() => {
      expect(status()).not.toBe("Loading…");
    });
    expect(status()).toBe("Pair a browser first (Options).");
  });

  test("falls back to a generic failure message for an unrecognized reason", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: false, reason: "weird" });

    await loadPanel();

    await vi.waitFor(() => {
      expect(status()).not.toBe("Loading…");
    });
    expect(status()).toBe("Couldn't fetch related items.");
  });

  test("renders an error when sendMessage rejects (not stuck on Loading…)", async () => {
    harness.sendMessage.mockRejectedValue(new Error("boom"));

    await loadPanel();

    await vi.waitFor(() => {
      expect(status()).not.toBe("Loading…");
    });
    expect(status()).toBe("Couldn't connect to Nimbus.");
  });

  test("renders a generic error for a malformed response", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [{ bad: true }] });

    await loadPanel();

    await vi.waitFor(() => {
      expect(status()).not.toBe("Loading…");
    });
    expect(status()).toBe("Unexpected response.");
  });
});

describe("panel-in-page related lane and the resolved item id", () => {
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #1",
    resolveUrl: "https://github.com/acme/web/pull/1",
  } as const;

  const resolvedItem = {
    id: "i1",
    service: "github",
    type: "pr",
    title: "Add thing",
    url: "https://github.com/acme/web/pull/1",
    modifiedAt: 1_700_000_000_000,
  };

  const resolvedResponse = {
    kind: "resolve",
    ok: true,
    recognition,
    outcome: { kind: "found", matchKind: "exact", item: resolvedItem },
  };

  // Finding 1: `loadRelated` reads the header SYNCHRONOUSLY, before its own
  // first `await`, so firing it alongside `loadHeader` on a plain panel open
  // (no selection involved) sent every related request with `itemId`
  // undefined — the header was still `{kind:"loading"}`. This pins the fix:
  // a resolved page's very first related request must carry the item id.
  test("sends itemId on a plain panel open of a resolved page", async () => {
    const relatedMessages: unknown[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return resolvedResponse;
      }
      if (kind === "related") {
        relatedMessages.push(message);
      }
      return { kind: "related", ok: true, items: [] };
    });

    await loadPanel();

    await vi.waitFor(() => {
      expect(relatedMessages.length).toBeGreaterThan(0);
    });
    expect(relatedMessages[0]).toMatchObject({ kind: "related", itemId: "i1" });
  });

  // Finding 2: an older gateway ignores `itemId` and applies no exclusion of
  // its own, so the resolved page's own title-matched hit would render as its
  // own top related result. The client filters it out regardless of what the
  // gateway did.
  test("filters the current item out of the rendered related list", async () => {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return resolvedResponse;
      }
      return {
        kind: "related",
        ok: true,
        items: [
          { id: "i1", title: "Self", service: "github", snippet: "s1", url: null },
          { id: "i2", title: "Other", service: "github", snippet: "s2", url: null },
        ],
      };
    });

    await loadPanel();

    await vi.waitFor(() => {
      expect(shadow()?.querySelectorAll(".nimbus-related__item")).toHaveLength(1);
    });
    expect(shadow()?.querySelector(".nimbus-related__title")?.textContent).toBe("Other");
  });
});

describe("panel-in-page teardown / self-toggle", () => {
  test("clicking the close control removes the panel from the document", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });
    await loadPanel();
    expect(host()).not.toBeNull();

    shadow()?.querySelector<HTMLButtonElement>(".nimbus-related__close")?.click();

    expect(host()).toBeNull();
  });

  test("Escape closes the panel", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });
    await loadPanel();
    expect(host()).not.toBeNull();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(host()).toBeNull();
  });

  // The listener runs in the capture phase on the whole document, so it must
  // swallow ONLY Escape: any other key belongs to the page and passes through.
  test("any other key leaves the panel open and reaches the page untouched", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });
    await loadPanel();
    const pageSaw: string[] = [];
    const pageListener = (e: KeyboardEvent): void => {
      pageSaw.push(e.key);
    };
    document.addEventListener("keydown", pageListener);

    const event = new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    document.removeEventListener("keydown", pageListener);

    expect(host()).not.toBeNull();
    expect(event.defaultPrevented).toBe(false);
    expect(pageSaw).toEqual(["k"]);
  });

  test("re-injection while a panel is open closes it instead of mounting a second one", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });
    await loadPanel();
    expect(host()).not.toBeNull();

    await loadPanel();

    expect(host()).toBeNull();
    // Only a single host ever existed at once — no leaked duplicate.
    expect(document.documentElement.querySelectorAll(`#${HOST_ID}`)).toHaveLength(0);
  });

  // A page can plant an element under the panel's id. It carries no teardown
  // hook — that expando is set from the extension's isolated world, which page
  // script cannot reach — so it is a decoy: removed, and the panel mounts in the
  // same press rather than the press being swallowed.
  test("a host planted by the page is removed and the panel mounts on the same press", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });
    const planted = document.createElement("div");
    planted.id = HOST_ID;
    const plantedRoot = planted.attachShadow({ mode: "open" });
    document.documentElement.append(planted);

    await loadPanel();

    expect(planted.isConnected).toBe(false);
    expect(plantedRoot.childNodes).toHaveLength(0);
    expect(host()).not.toBe(planted);
    expect(shadow()?.querySelector(".nimbus-related")).toBeInstanceOf(HTMLElement);
  });

  test("every planted host is removed, not just the first, and only one panel exists", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });
    for (let i = 0; i < 2; i++) {
      const planted = document.createElement("div");
      planted.id = HOST_ID;
      document.documentElement.append(planted);
    }

    await loadPanel();

    const hosts = document.documentElement.querySelectorAll(`#${HOST_ID}`);
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.shadowRoot?.querySelector(".nimbus-related")).toBeInstanceOf(HTMLElement);
  });

  test("a decoy planted beside an open panel never stops the press from closing it", async () => {
    harness.sendMessage.mockResolvedValue({ kind: "related", ok: true, items: [] });
    await loadPanel();
    const planted = document.createElement("div");
    planted.id = HOST_ID;
    document.documentElement.prepend(planted);

    await loadPanel();

    expect(document.documentElement.querySelectorAll(`#${HOST_ID}`)).toHaveLength(0);
  });
});
