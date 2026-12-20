// @vitest-environment jsdom
// test/unit/panel-in-page.test.ts
import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";
import { headerFrom, laneInputsFrom, withPick } from "../../src/panel/header-state.ts";
import {
  laneContextFrom,
  showsRelated,
  termStateFrom,
  visibleLanes,
} from "../../src/panel/lane-input.ts";
import { PANEL_INTENT_HOOK, PANEL_STATE_HOOK } from "../../src/shared/panel-host.ts";
import {
  PDF_CONFIRM_TEXT,
  PDF_DOWNLOADING_TEXT,
  pdfFailureLine,
  pdfSuccessLine,
} from "../../src/shared/pdf.ts";
import {
  AGENT_LANES,
  type AgentLane,
  type LaneState,
  type RelatedHit,
  SURFACE_KINDS,
  scopeForLane,
} from "../../src/shared/types.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";
import {
  recordClickListeners,
  stopRecordingClickListeners,
  trustedClick,
} from "./helpers/trusted-click.ts";

// panel-in-page.ts is an injected content script: it runs its mount/self-toggle
// logic as a module-level side effect on import (see the file's final lines).
// Re-injection is simulated here by resetting the module registry and
// re-importing — the same way the browser re-runs the injected script.
const MODULE_PATH = "../../src/panel/panel-in-page.ts";
const HOST_ID = "nimbus-related-host";

let harness: ChromeHarness;

async function loadPanel(): Promise<void> {
  vi.resetModules();
  await import(MODULE_PATH);
}

/** Flushes pending microtasks (chained `await`s in the click handlers under
 *  test) via a real macrotask tick — Node drains the microtask queue fully
 *  before any queued macrotask runs, so one tick is enough regardless of how
 *  deep the awaited chain is (e.g. fetch -> re-resolve). */
async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Advances FAKE timers by `ms`, awaiting any promise chains a fired timer
 *  kicks off along the way — the panel's agent-state poll reschedules its own
 *  next tick from inside an async callback, so the plain synchronous
 *  `vi.advanceTimersByTime` would fire a timer without ever letting that
 *  callback's `await sendMessage(...)` resolve. Callers must have
 *  `vi.useFakeTimers()` active already. */
async function advanceTimers(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

function host(): HTMLElement | null {
  return document.getElementById(HOST_ID);
}

/** Call a hook the mounted panel exposes on its host element, by its SHARED
 *  name — the lookup `callIntentHook` (browser/scripting.ts) performs. */
function callHook(name: string, ...args: unknown[]): unknown {
  const fn = (host() as (HTMLElement & Record<string, unknown>) | null)?.[name];
  if (typeof fn !== "function") {
    throw new Error(`no ${name} hook on the panel host`);
  }
  return (fn as (...a: unknown[]) => unknown)(...args);
}

/** Hand the mounted panel an intent, as the worker's `deliverIntent` does. */
function applyIntent(intent: unknown): void {
  callHook(PANEL_INTENT_HOOK, intent);
}

function shadow(): ShadowRoot | null {
  return host()?.shadowRoot ?? null;
}

/** The RELATED lane's status line. Scoped to the lane on purpose: since the panel
 *  grew a recognition header, that header carries its own `__status` element and
 *  an unscoped query would return it instead. */
function status(): string | null | undefined {
  return shadow()?.querySelector(".nimbus-related__lane .nimbus-related__status")?.textContent;
}

/** The recognition header's text — surface line plus item/status. */
function headerText(): string | null | undefined {
  return shadow()?.querySelector(".nimbus-related__header-state")?.textContent;
}

/** Mounts the panel with a stubbed "resolve" response (and an empty "related"
 *  response), waiting for the header to settle past "Checking Nimbus…". Returns
 *  the shadow root so callers can query/click into the rendered header. */
async function mountPanelWithResolve(resolveResponse: unknown): Promise<ShadowRoot> {
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    const kind = (message as { kind?: string }).kind;
    if (kind === "resolve") {
      return resolveResponse;
    }
    return { kind: "related", ok: true, items: [] };
  });

  await loadPanel();
  await vi.waitFor(() => {
    expect(headerText()).not.toContain("Checking Nimbus");
  });

  const root = shadow();
  if (root === null) {
    throw new Error("panel shadow root not found");
  }
  return root;
}

/**
 * Mounts the panel with a scripted SEQUENCE of responses per message kind, and
 * records each "resolve"/"fetch" kind sent (in order) into `sent` — the
 * assertion surface for "exactly one fetch, ever". "related" traffic is
 * answered with a fixed empty response and deliberately NOT recorded: it fires
 * in parallel with every mount and isn't part of the fetch state machine under
 * test, so recording it would make `sent` an unpredictable interleave instead
 * of the ordered ["resolve", "fetch", ...] trace these tests assert on.
 *
 * Each kind's array is consumed in order; once exhausted, its last entry
 * repeats for any further call of that kind (a recovery resolve after a single
 * scripted miss keeps returning that same miss).
 *
 * Returns the panel's BODY element (not the full shadow root) so callers can
 * do `panel.querySelector("button")` unambiguously — the shadow root's first
 * button is the panel's own close control, which lives outside the body.
 */
async function mountPanelWithScript(
  sent: string[],
  script: {
    readonly resolve?: unknown[];
    readonly fetch?: unknown[];
    readonly capture?: unknown[];
    readonly clip?: unknown[];
  },
): Promise<HTMLElement> {
  const counters: Record<string, number> = {};
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    const kind = (message as { kind?: string }).kind;
    if (kind === "related") {
      return { kind: "related", ok: true, items: [] };
    }
    if (kind !== "resolve" && kind !== "fetch" && kind !== "capture" && kind !== "clip") {
      throw new Error(`mountPanelWithScript: unscripted message kind ${String(kind)}`);
    }
    sent.push(kind);
    const responses = script[kind] ?? [];
    const i = counters[kind] ?? 0;
    counters[kind] = i + 1;
    return responses[Math.min(i, responses.length - 1)];
  });

  await loadPanel();
  await vi.waitFor(() => {
    expect(headerText()).not.toContain("Checking Nimbus");
  });

  const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
  if (body === null || body === undefined) {
    throw new Error("panel body not found");
  }
  return body;
}

/**
 * Selects the panel's Fetch button — by CLASS, not position. Once a fetch
 * preview can be open, "the first button in the panel" is ambiguous between
 * this control and the preview's own Send/Cancel (see the fetch-state-machine
 * describe block below), so every caller that means "click Fetch" must say so
 * by class, never `panel.querySelector("button")`.
 */
function clickFetch(root: ParentNode): void {
  root.querySelector<HTMLButtonElement>("button.nimbus-related__fetch")?.click();
}

/** Selects the open preview's Send (confirm) control — by class, for the same
 *  reason as `clickFetch` above. A TRUSTED click: Send acts only on
 *  `event.isTrusted` (`requireTrusted`), and jsdom's `.click()` is untrusted. */
function clickPreviewSend(root: ParentNode): void {
  trustedClick(root.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send"));
}

/** Selects the open preview's Cancel control — by class, for the same reason
 *  as `clickFetch` above. */
function clickPreviewCancel(root: ParentNode): void {
  root.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-cancel")?.click();
}

/** Selects the capture offer — by CLASS, for the same reason as `clickFetch`:
 *  once a confirm preview can be open, "the first button in the panel" is
 *  ambiguous. */
function clickCapture(root: ParentNode): void {
  trustedClick(root.querySelector<HTMLButtonElement>("button.nimbus-related__capture"));
}

/** Selects the captured header's "Update this copy" control — by class, same
 *  reason as `clickFetch` above. */
function clickRecapture(root: ParentNode): void {
  trustedClick(root.querySelector<HTMLButtonElement>("button.nimbus-related__recapture"));
}

const hit: RelatedHit = {
  id: "1",
  title: "Doc",
  service: "drive",
  snippet: "a snippet",
  url: "https://ex.com/d",
};

beforeEach(() => {
  // Fresh <html> on every test: drops any host/listeners a prior test left behind
  // and resets document.title (the <title> element lives in <head>).
  document.documentElement.innerHTML = "<head></head><body></body>";
  window.getSelection()?.removeAllRanges();
  harness = installChromeMock();
  recordClickListeners();
});

afterEach(() => {
  // Most tests leave the panel mounted; its Escape keydown listener lives on
  // `document` and only detaches via the host's own teardown hook. Close it
  // deterministically here, before the next test's beforeEach resets the DOM —
  // otherwise stale document-level listeners accumulate across tests (the
  // "Escape closes the panel" test below would then pass partly by luck).
  // No-op when no panel is mounted.
  const el = host();
  const closePanel = (el as unknown as { __nimbusClose?: () => void } | null)?.__nimbusClose;
  closePanel?.();
  harness.restore();
  stopRecordingClickListeners();
  // A successful agent-run schedules a real in-worker poll timer via setTimeout;
  // vi.resetModules() does not cancel it. Restoring real timers here — rather
  // than as each fake-timer test's own last statement — means a test that fails
  // (and exits before reaching that statement) does not leave setTimeout faked
  // for every test that runs after it. Mirrors service-worker.test.ts's afterEach.
  vi.useRealTimers();
});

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

describe("panel-in-page recognition header", () => {
  const item = {
    id: "i1",
    service: "github",
    type: "pr",
    title: "Add thing",
    url: "https://github.com/acme/web/pull/1",
    modifiedAt: 1_700_000_000_000,
  };
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #1",
    resolveUrl: "https://github.com/acme/web/pull/1",
  } as const;

  /** Answer both messages the panel sends, by kind. */
  function respond(resolveResponse: unknown, relatedItems: RelatedHit[] = [hit]): void {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return resolveResponse;
      }
      return { kind: "related", ok: true, items: relatedItems };
    });
  }

  test("sends the page url for resolution", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "found", matchKind: "exact", item },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(harness.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "resolve", pageUrl: window.location.href }),
      );
    });
  });

  test("a resolved item is named in the header", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "found", matchKind: "exact", item },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).toContain("GitHub PR · acme/web #1");
      expect(headerText()).toContain("Add thing");
    });
  });

  test("a miss says not indexed, and does NOT imply the related hits are the page", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: true },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("Not indexed");
    });
  });

  // Closes the gap where `outcome.fetchable` flows from the wire into the header:
  // every panel-view.test.ts fixture passes `fetchable` as a hardcoded literal, so
  // it alone can't tell a real wire-through from a hardcoded `false`. This drives
  // a genuine ResolveResponse end to end through headerFrom/renderShell.
  test("a fetchable miss offers a fetch button naming the product", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: true },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).toContain("Not indexed");
    });
    expect(shadow()?.querySelector(".nimbus-related__header-state button")?.textContent).toBe(
      "Fetch this from GitHub",
    );
  });

  test("an unfetchable miss offers no fetch button", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: false },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).toContain("Not indexed");
    });
    // No fetch button — nothing left to fetch. This is exactly the miss
    // offersCapture() covers, so a capture offer renders in its place; wiring
    // its click is a later task, but the render itself is this one's.
    expect(shadow()?.querySelector(".nimbus-related__fetch")).toBeNull();
    expect(shadow()?.querySelector(".nimbus-related__capture")).not.toBeNull();
  });

  test("an unsupported gateway is a first-class state, not an error", async () => {
    respond({ kind: "resolve", ok: false, recognition, reason: "unsupported" });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("can't resolve pages yet");
    });
  });

  test("the related lane still renders when resolve fails", async () => {
    respond({ kind: "resolve", ok: false, recognition, reason: "unreachable" });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.querySelectorAll(".nimbus-related__item")).toHaveLength(1);
    });
  });

  test("an unrecognised page still renders the related lane", async () => {
    respond({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("Not a recognised Nimbus surface");
      expect(shadow()?.querySelectorAll(".nimbus-related__item")).toHaveLength(1);
    });
  });

  test("a malformed resolve response degrades to an error header, never a crash", async () => {
    respond({ kind: "resolve", ok: true });
    await loadPanel();
    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("Couldn't read Nimbus's answer.");
    });
  });
});

describe("panel-in-page resolve outcomes", () => {
  it("renders scope guidance for an insufficient_scope reason", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: false,
      reason: "insufficient_scope",
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "a/b #1",
        resolveUrl: "https://github.com/a/b/pull/1",
      },
    });
    expect(panel.textContent).toContain("nimbus clip scopes");
    expect(panel.textContent).not.toContain("had an error");
  });

  it("renders the real built command when the 403 carried a scope gap", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: false,
      reason: "insufficient_scope",
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "a/b #1",
        resolveUrl: "https://github.com/a/b/pull/1",
      },
      scopeGap: { label: "chrome", required: "resolve", granted: ["clip", "briefs"] },
    });
    expect(panel.textContent).toContain("nimbus clip scopes chrome --set clip,briefs,resolve");
  });

  // A failure reason this panel has no sentence of its own for still gets an
  // honest one — never a blank header, and never another reason's wording.
  it("renders the generic resolve sentence for a reason with no copy of its own", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: false,
      reason: "rate_limited",
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "a/b #1",
        resolveUrl: "https://github.com/a/b/pull/1",
      },
    });
    expect(panel.textContent).toContain("GitHub PR · a/b #1");
    expect(panel.textContent).toContain("Couldn't resolve this page.");
    expect(panel.textContent).not.toContain("Nimbus had an error resolving this page.");
  });

  it("renders the chooser for an ambiguous outcome and settles on the clicked candidate", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product: "jira",
        kind: "issue",
        label: "Jira issue",
        ref: "ABC-1",
        resolveUrl: "https://acme.atlassian.net/browse/ABC-1",
      },
      outcome: {
        kind: "ambiguous",
        fetchable: false,
        truncated: false,
        candidates: [
          { id: "a", service: "jira", type: "issue", title: "One", url: null },
          { id: "b", service: "jira", type: "issue", title: "Two", url: null },
        ],
      },
    });

    const buttons = panel.querySelectorAll("button.nimbus-related__candidate");
    expect(buttons).toHaveLength(2);
    (buttons[1] as HTMLButtonElement).click();

    expect(panel.textContent).toContain("Two");
    expect(panel.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(0);
  });

  // `headerFrom` must carry the truncation flag through, not only the list.
  // Upstream sends an EMPTY candidate list when it would have to truncate, so a
  // dropped flag would put an empty chooser under "Several indexed items match"
  // instead of saying the answer is on no list the panel could show.
  it("says so, and offers no chooser, when an ambiguous answer was truncated", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product: "jira",
        kind: "issue",
        label: "Jira issue",
        ref: "ABC-1",
        resolveUrl: "https://acme.atlassian.net/browse/ABC-1",
      },
      outcome: { kind: "ambiguous", fetchable: false, truncated: true, candidates: [] },
    });

    expect(panel.textContent).toContain("Too many matches to choose from");
    expect(panel.textContent).not.toContain("Several indexed items match this page");
    expect(panel.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(0);
  });

  // The gap `headerFrom` closes: nothing else makes a COLD panel open (no
  // capture performed in this session) show the captured-copy header.
  // Without this branch, a page captured last week would present as ordinary
  // connector data the moment the panel is reopened — exactly the dishonesty
  // the `captured` header arm exists to prevent.
  it("a cold panel open on a captured item renders the captured header, not resolved", async () => {
    const panel = await mountPanelWithResolve({
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "acme/web #9",
        resolveUrl: "https://github.com/acme/web/pull/9",
      },
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "nimbus:clip:1",
          service: "nimbus",
          type: "web_clip",
          title: "Runbook copy",
          url: "https://github.com/acme/web/pull/9",
          modifiedAt: 1_700_000_000_000,
        },
      },
    });

    expect(panel.textContent).toContain("Runbook copy");
    expect(panel.textContent).toContain("copy you saved");
    expect(panel.querySelector(".nimbus-related__recapture")).not.toBeNull();
    // The `resolved` arm WOULD render a surface line ("GitHub PR ·
    // acme/web #9") for this same recognised page — `captured` renders none,
    // which is the one observable difference proving `headerFrom` took the
    // `captured` branch rather than the `resolved` one it used to fall into.
    expect(panel.querySelector(".nimbus-related__surface")).toBeNull();
  });
});

describe("panel-in-page lane state", () => {
  test("a lane the user collapsed stays collapsed across the next repaint", async () => {
    // resolve and related settle at different times and each repaints the shell.
    let settleResolve: (value: unknown) => void = () => {};
    harness.sendMessage.mockImplementation((message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "related") {
        return Promise.resolve({ kind: "related", ok: true, items: [hit] });
      }
      return new Promise((r) => {
        settleResolve = r;
      });
    });

    await loadPanel();
    const lane = (): HTMLDetailsElement | null | undefined =>
      shadow()?.querySelector<HTMLDetailsElement>('[data-lane="related"]');
    await vi.waitFor(() => {
      expect(lane()?.open).toBe(true);
    });

    // The user collapses the lane while the resolve request is still in flight.
    const details = lane();
    if (details) {
      details.open = false;
    }

    settleResolve({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
    });

    await vi.waitFor(() => {
      expect(shadow()?.textContent).toContain("Not a recognised Nimbus surface");
    });
    expect(lane()?.open).toBe(false);
  });
});

describe("panel-in-page fetch state machine", () => {
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #1",
    resolveUrl: "https://github.com/acme/web/pull/1",
  } as const;

  const miss = {
    kind: "resolve",
    ok: true,
    recognition,
    outcome: { kind: "not-indexed", fetchable: true },
  };

  function found(): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "i1",
          service: "github",
          type: "pr",
          title: "Add thing",
          url: "https://github.com/acme/web/pull/1",
          modifiedAt: Date.now(),
        },
      },
    };
  }

  const indexed = {
    kind: "fetch",
    ok: true,
    recognition,
    outcome: { kind: "indexed", itemId: "i1" },
  };

  const timedOut = {
    kind: "fetch",
    ok: false,
    recognition,
    reason: "timeout",
  };

  const rateLimited = {
    kind: "fetch",
    ok: true,
    recognition,
    outcome: { kind: "rate-limited" },
  };

  it("pressing Fetch shows the target and sends NO fetch yet", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();

    // The assertion that matters: the trace shows the resolve only.
    expect(sent).toEqual(["resolve"]);
    expect(panel.textContent).toContain("Address");
  });

  it("confirming sends exactly one fetch", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss, found()],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();

    expect(sent).toEqual(["resolve", "fetch", "resolve"]);
  });

  it("cancelling sends nothing AND leaves the fetch button usable", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss, found()],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    clickPreviewCancel(panel);
    await flush();
    expect(sent).toEqual(["resolve"]);

    // `fetchSent` must NOT have latched. Cancelling is not an attempt, and a
    // latch here would turn "no thanks" into "never again" for this panel.
    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
    expect(sent).toEqual(["resolve", "fetch", "resolve"]);
  });

  it("fetches on click, then re-resolves to show the item", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss, found()],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();

    expect(sent).toEqual(["resolve", "fetch", "resolve"]);
    expect(panel.textContent).toContain("Updated just now");
  });

  it("after a timeout, Check again re-resolves and does NOT fetch again", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [timedOut],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
    expect(panel.textContent).toContain("Still working");

    (panel.querySelector("button") as HTMLButtonElement).click(); // Check again
    await flush();

    // One fetch, ever. The recovery click is a resolve.
    expect(sent.filter((k) => k === "fetch")).toHaveLength(1);
    expect(sent[sent.length - 1]).toBe("resolve");
  });

  it("does not re-offer the Fetch button when the recovery resolve is still a miss", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [timedOut],
    });

    clickFetch(panel); // Fetch
    await flush();
    clickPreviewSend(panel); // confirm
    await flush();
    (panel.querySelector("button") as HTMLButtonElement).click(); // Check again
    await flush();

    // Falling back to not-indexed would restore the Fetch button and allow a second
    // outbound request for work possibly still in flight.
    expect(panel.textContent).toContain("Still working");
    expect(panel.textContent).not.toContain("Fetch this from");
    expect(sent.filter((k) => k === "fetch")).toHaveLength(1);
  });

  // The other guard behind the same rule. An `indexed` answer clears `fetchState`
  // before it re-resolves, so the test above's guard is gone by then: if the index
  // has not caught up and that resolve is still a miss, only the `fetchSent` latch
  // `headerFrom` passes down keeps the button away — a button `sendFetch` would
  // then ignore, since the latch is still set.
  it("does not re-offer the Fetch button when an indexed fetch's re-resolve is still a miss", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();

    expect(sent).toEqual(["resolve", "fetch", "resolve"]);
    expect(panel.textContent).toContain("Not indexed");
    expect(panel.querySelector(".nimbus-related__fetch")).toBeNull();
  });

  it("a rate-limited outcome renders Try again", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [rateLimited],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();

    expect(panel.textContent).toContain("Rate limited");
    const labels = Array.from(panel.querySelectorAll("button")).map((b) => b.textContent);
    expect(labels).toContain("Try again");
  });

  it("clicking Try again after rate-limited sends a second fetch", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [rateLimited, indexed],
    });

    clickFetch(panel); // Fetch
    await flush();
    clickPreviewSend(panel); // confirm the first fetch
    await flush();
    (panel.querySelector("button") as HTMLButtonElement).click(); // Try again -> a fresh preview
    await flush();
    clickPreviewSend(panel); // confirm the second fetch
    await flush();

    // rate_limited is returned before any outbound call happens — unlike
    // timeout, a second fetch after it is exactly as safe as the first.
    expect(sent.filter((k) => k === "fetch")).toHaveLength(2);
  });

  it("pins the distinction: a timeout followed by a recovery click still sends exactly one fetch", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [timedOut],
    });

    clickFetch(panel); // Fetch
    await flush();
    clickPreviewSend(panel); // confirm
    await flush();
    (panel.querySelector("button") as HTMLButtonElement).click(); // Check again
    await flush();

    // Unlike rate-limited, timeout means an outbound call may still be
    // running — the latch must stay set and the recovery click must be a
    // resolve, not a second fetch.
    expect(sent.filter((k) => k === "fetch")).toHaveLength(1);
    expect(sent[sent.length - 1]).toBe("resolve");
  });

  // FIX 1: a fetch response that fails with a synthesised, non-recognising
  // `recognition` (the service worker's catch-all on a rejected getOrigins/
  // getConnection — see service-worker.ts's isFetchRequest branch) must NOT
  // discard the surface the panel already knows from the prior resolve. The
  // panel closure's own `surface`, not `res.recognition`, is what
  // `fetchOutcomeHeader` renders — checking `res.recognition` first (the old
  // order) threw that away and rendered "Not a recognised Nimbus surface" for
  // a page the panel had just correctly identified.
  it("a fetch failure with a non-recognising recognition keeps the surface line, not 'unrecognised'", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [
        {
          kind: "fetch",
          ok: false,
          reason: "server_error",
          recognition: { ok: false, reason: "unknown-host" },
        },
      ],
    });

    clickFetch(panel); // Fetch
    await flush();
    clickPreviewSend(panel); // confirm
    await flush();

    expect(panel.textContent).toContain("GitHub PR · acme/web #1");
    expect(panel.textContent).toContain("Nimbus had an error fetching this page.");
    expect(panel.textContent).not.toContain("Not a recognised Nimbus surface");
  });

  // The Send control is replaced on the repaint its own click triggers, but a
  // second click can still land on the element the user is holding. The latch,
  // not the DOM, is what keeps that to one outbound request.
  it("a double click on Send still sends exactly one fetch", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss, found()],
      fetch: [indexed],
    });

    clickFetch(panel);
    await flush();
    const send = panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    trustedClick(send);
    trustedClick(send);
    await flush();

    expect(sent.filter((k) => k === "fetch")).toHaveLength(1);
  });

  /** Opens the fetch preview and confirms it, letting the fetch settle. */
  async function confirmOneFetch(panel: HTMLElement): Promise<void> {
    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
  }

  it("a fetch the worker cannot deliver says so, keeping the surface line", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, { resolve: [miss] });
    harness.sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("GitHub PR · acme/web #1");
    expect(panel.textContent).toContain("Couldn't connect to Nimbus.");
    // Still latched: the send may have reached the worker before it failed.
    expect(panel.querySelector("button.nimbus-related__fetch")).toBeNull();
  });

  it("an unreadable fetch answer is reported as such, not as a miss", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [{ kind: "fetch", ok: true }],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("GitHub PR · acme/web #1");
    expect(panel.textContent).toContain("Couldn't read Nimbus's answer.");
  });

  it("a fetch refused for scope names the fetch scope and the exact command", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [
        {
          kind: "fetch",
          ok: false,
          recognition,
          reason: "insufficient_scope",
          scopeGap: { label: "chrome", required: "fetch", granted: ["clip", "resolve"] },
        },
      ],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("This pairing can't fetch pages yet.");
    expect(panel.textContent).toContain(
      "Grant it on the gateway: nimbus clip scopes chrome --set clip,resolve,fetch",
    );
  });

  it("a fetch refused for scope WITHOUT detail falls back to naming the tool only", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [{ kind: "fetch", ok: false, recognition, reason: "insufficient_scope" }],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("This pairing can't fetch pages yet.");
    expect(panel.textContent).toContain(
      "Grant it on the gateway: run nimbus clip status to find this device, then nimbus clip scopes.",
    );
    expect(panel.textContent).not.toContain("--set");
  });

  it("a fetch failure with a reason this panel has no sentence for gets the generic one", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [{ kind: "fetch", ok: false, recognition, reason: "payload_too_large" }],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("Couldn't fetch this page.");
    expect(panel.textContent).not.toContain("Nimbus had an error fetching this page.");
  });

  it("a successful fetch answer that no longer recognises the page renders unrecognised", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [
        {
          kind: "fetch",
          ok: true,
          recognition: { ok: false, reason: "unknown-host" },
          outcome: { kind: "unfetchable" },
        },
      ],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("Not a recognised Nimbus surface");
  });

  it("an unfetchable outcome says Nimbus can't fetch this page, with no retry", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [miss],
      fetch: [{ kind: "fetch", ok: true, recognition, outcome: { kind: "unfetchable" } }],
    });

    await confirmOneFetch(panel);

    expect(panel.textContent).toContain("Nimbus can't fetch this page.");
    const labels = Array.from(panel.querySelectorAll("button")).map((b) => b.textContent);
    expect(labels).not.toContain("Try again");
    expect(labels).not.toContain("Check again");
  });
});

describe("panel-in-page capture state machine", () => {
  const CAPTURE = {
    url: "https://wiki.example.com/runbook",
    title: "Runbook",
    mode: "article" as const,
    body: "Some readable body text.",
    readableFound: true,
  };

  const PREVIEW = {
    fields: [
      { label: "Title", value: "Runbook" },
      { label: "URL", value: "https://wiki.example.com/runbook" },
      { label: "Mode", value: "article" },
      { label: "Tags", value: "none" },
    ],
    excerpt: "Some readable body text.",
    bodyLength: 24,
    truncated: false,
  };

  // A recognised-but-unfetchable page — offers capture the same as an
  // unrecognised one (`offersCapture`), but keeps a surface line, which is
  // what the second resolve entry below relies on to reach the `found`/
  // `captured` branch of `headerFrom` (an unrecognised `recognition` never
  // gets that far — see the `headerFrom` gap test above).
  const UNFETCHABLE_MISS = {
    kind: "resolve",
    ok: true,
    recognition: {
      ok: true,
      product: "github",
      kind: "pr",
      label: "GitHub PR",
      ref: "acme/web #1",
      resolveUrl: "https://github.com/acme/web/pull/1",
    },
    outcome: { kind: "not-indexed", fetchable: false },
  };

  const CAPTURED_RESOLVE = {
    kind: "resolve",
    ok: true,
    recognition: UNFETCHABLE_MISS.recognition,
    outcome: {
      kind: "found",
      matchKind: "exact",
      item: {
        id: "nimbus:clip:1",
        service: "nimbus",
        type: "web_clip",
        title: "Runbook",
        url: "https://wiki.example.com/runbook",
        modifiedAt: 1_700_000_000_000,
      },
    },
  };

  // A genuinely unrecognised page — `handleResolve` never RESOLVES one (its own
  // `!recognition.ok` short-circuit; paired, it reads only the agent roster), so a
  // re-resolve of this exact response is what a real re-resolve after capturing
  // here would actually return: the SAME miss, forever. See FIX 2 below.
  const UNRECOGNISED_RESOLVE = {
    kind: "resolve",
    ok: true,
    recognition: { ok: false, reason: "unknown-host" },
    outcome: { kind: "not-indexed", fetchable: false },
  };

  it("preview OFF sends the clip and then re-resolves", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS, CAPTURED_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();

    expect(sent).toContain("capture");
    expect(sent).toContain("clip");
    // The re-resolve is what turns the header into the captured arm.
    expect(sent.filter((k) => k === "resolve").length).toBeGreaterThan(1);
    expect(panel.querySelector(".nimbus-related__recapture")).not.toBeNull();
  });

  it("preview ON does NOT clip until Send is clicked", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS, CAPTURED_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();
    expect(sent).not.toContain("clip");

    clickPreviewSend(panel);
    await flush();
    expect(sent).toContain("clip");
  });

  it("a url-changed refusal says so and does not clip", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: false, reason: "url-changed" }],
    });

    clickCapture(panel);
    await flush();

    expect(sent).not.toContain("clip");
    expect(panel.textContent).toMatch(/moved|changed/i);
  });

  // FINDING 1 (branch review): `captureState` used to win unconditionally in
  // `shownHeader()` and nothing ever cleared a REFUSAL's entry there — a
  // refused capture stranded the panel with no header, no offer, nothing to
  // retry but closing and reopening the panel. The refusal now lives in its
  // own field, rendered BENEATH the header instead of replacing it, so the
  // header — and the very offer that produced the refusal — stays fully live.
  it("a refusal leaves the header and its capture offer live, not stranded", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [
        { kind: "capture", ok: false, reason: "empty" },
        { kind: "capture", ok: true, capture: CAPTURE, preview: null },
      ],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();

    // The refusal is visible...
    expect(panel.textContent).toContain("There's nothing readable on this page to save.");
    // ...but the underlying header — surface line and all — never left.
    expect(headerText()).toContain("GitHub PR");
    expect(headerText()).toContain("acme/web #1");

    // And the offer is a genuinely live control, not a dead one left on
    // screen: clicking it again sends a fresh capture, which this time
    // succeeds all the way through to a clip.
    clickCapture(panel);
    await flush();

    expect(sent.filter((k) => k === "capture")).toHaveLength(2);
    expect(sent).toContain("clip");
  });

  // FINDING 1 (branch review): `loadHeader`'s clearing rule for the sticky
  // capture-success line covered only `captured` — so a post-save re-resolve
  // landing on `ambiguous` left "Saved a copy of …" permanently covering a
  // candidate chooser the user could never again reach. The rule now clears
  // on every settle the user can act on, `ambiguous` included.
  it("a success followed by an ambiguous settle does not cover the chooser", async () => {
    const sent: string[] = [];
    const AMBIGUOUS_RESOLVE = {
      kind: "resolve",
      ok: true,
      recognition: UNFETCHABLE_MISS.recognition,
      outcome: {
        kind: "ambiguous",
        fetchable: false,
        truncated: false,
        candidates: [
          { id: "a", service: "jira", type: "issue", title: "One", url: null },
          { id: "b", service: "jira", type: "issue", title: "Two", url: null },
        ],
      },
    };
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS, AMBIGUOUS_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();

    // The re-resolve settled on an ambiguous answer — the chooser must be
    // reachable, not buried under the sticky "Saved a copy" line.
    expect(headerText()).not.toContain("Saved a copy");
    expect(panel.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(2);
  });

  it("a second click while one is in flight sends only one capture", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
    });

    clickCapture(panel);
    clickCapture(panel);
    await flush();

    expect(sent.filter((k) => k === "capture")).toHaveLength(1);
  });

  // FIX 1 (review round 1): `fetch-blocked` exists ONLY as a `fetchState`
  // value — `headerFrom` never produces it — so every earlier test above
  // reaches the capture offer through `header` (`unrecognised`/`not-indexed`),
  // where `fetchState` is null. This test reaches the offer via `sendFetch`
  // -> `not-configured` instead, so `fetchState` is genuinely non-null when
  // capture starts. `captureRefusal` (FINDING 1, branch review) is rendered
  // as its own line regardless of which header/fetchState combination the
  // offer came from, so this exercises that independence.
  it("a capture refusal renders even when the offer came from a fetch-blocked (not-configured) header", async () => {
    const sent: string[] = [];
    const recognition = {
      ok: true,
      product: "github",
      kind: "pr",
      label: "GitHub PR",
      ref: "acme/web #1",
      resolveUrl: "https://github.com/acme/web/pull/1",
    } as const;
    const panel = await mountPanelWithScript(sent, {
      resolve: [
        {
          kind: "resolve",
          ok: true,
          recognition,
          outcome: { kind: "not-indexed", fetchable: true },
        },
      ],
      fetch: [{ kind: "fetch", ok: true, recognition, outcome: { kind: "not-configured" } }],
      capture: [{ kind: "capture", ok: false, reason: "restricted" }],
    });

    clickFetch(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
    expect(panel.textContent).toContain("No GitHub connector is configured");

    // The offer is sourced from `fetchState` here, not from `headerFrom`.
    expect(panel.querySelector(".nimbus-related__capture")).not.toBeNull();

    clickCapture(panel);
    await flush();

    // The fetch-blocked box (still `fetchState`) and the refusal (its own
    // `captureRefusal` line) both render — neither replaces the other.
    expect(panel.textContent).toContain("No GitHub connector is configured");
    expect(panel.textContent).toContain("Nimbus can't capture browser system pages.");
  });

  // FIX 2 (review round 1): on the primary target for this feature — a page
  // with no configured connector at all — `handleResolve`'s recognise gate
  // means the post-clip re-resolve can NEVER produce the richer `captured`
  // header (it never even calls the gateway for a page it cannot
  // recognise). Without a save producing its own confirmation, a successful
  // capture on this path would repaint to the exact pre-click "Save a copy"
  // offer — looking exactly like nothing happened.
  it("a successful save on an unrecognised page shows its own confirmation, even though the re-resolve stays a miss", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      // The SAME miss both before and after the clip — mirrors
      // `handleResolve`'s real short-circuit for a page it cannot recognise.
      resolve: [UNRECOGNISED_RESOLVE, UNRECOGNISED_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });

    clickCapture(panel);
    await flush();

    expect(sent).toContain("clip");
    expect(headerText()).toContain("Saved a copy");
    expect(headerText()).toContain("Runbook");
    // Never claims connector/indexed status it does not have on this path.
    expect(panel.querySelector(".nimbus-related__capture")).toBeNull();
  });

  it("a transcript save says so instead of 'Saved a copy'", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNRECOGNISED_RESOLVE, UNRECOGNISED_RESOLVE],
      capture: [
        {
          kind: "capture",
          ok: true,
          capture: { ...CAPTURE, transcript: "youtube" },
          preview: null,
        },
      ],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: false }],
    });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain("Saved the video's transcript for “Runbook” to Nimbus.");
    expect(headerText()).not.toContain("Saved a copy");
  });

  it.each([
    ["main", "Saved the main section of “Runbook” to Nimbus."],
    ["page", "Saved the text of “Runbook” to Nimbus."],
  ] as const)(
    "a %s fallback save names the part instead of 'Saved a copy'",
    async (fallback, line) => {
      const sent: string[] = [];
      const panel = await mountPanelWithScript(sent, {
        resolve: [UNRECOGNISED_RESOLVE, UNRECOGNISED_RESOLVE],
        capture: [{ kind: "capture", ok: true, capture: { ...CAPTURE, fallback }, preview: null }],
        clip: [{ kind: "clip", ok: true, status: "created", bookmarked: false }],
      });
      clickCapture(panel);
      await flush();
      expect(headerText()).toContain(line);
      expect(headerText()).not.toContain("Saved a copy");
    },
  );

  // A summon the roster refused is not a pending request: when a later reload of the
  // same view (here, the re-resolve after a save) learns the gateway serves huddle,
  // the lane must not appear unasked.
  it("a refused summon does not surface on a later reload of the same view", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [
        { ...UNRECOGNISED_RESOLVE, offeredLanes: ["glossary"] },
        { ...UNRECOGNISED_RESOLVE, offeredLanes: ["glossary", "huddle"] },
      ],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "created", bookmarked: true }],
    });
    applyIntent({ kind: "lane", lane: "huddle" });
    await flush();
    clickCapture(panel);
    await flush();
    expect(sent.filter((k) => k === "resolve")).toHaveLength(2);
    expect(shadow()?.querySelector('[data-lane="huddle"]')).toBeNull();
  });

  // FIX 3 (review round 1): `ClipResponse`'s `queued` rides on the `ok:
  // false` arm — a queued clip (offline, or rate-limit-paused) was NOT
  // dropped, and reporting it as a plain failure is false. Mirrors
  // popup.ts's own wording for the identical response shape.
  it("a queued clip (offline/rate-limited) is reported as queued, not as a failure", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: false, reason: "unreachable", queued: true }],
    });

    clickCapture(panel);
    await flush();

    expect(headerText()).not.toContain("Couldn't save this copy to Nimbus.");
    expect(headerText()).toContain("Saved offline — will sync when Nimbus is back.");
  });

  it("a rate-limited clip says busy, distinctly from the generic queued wording", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: false, reason: "rate_limited", queued: true }],
    });

    clickCapture(panel);
    await flush();

    expect(headerText()).toContain("Nimbus is busy — queued, will retry shortly.");
  });

  // Update this copy runs the IDENTICAL flow — not a second one. Ingest
  // upserts on the canonicalised URL, so a re-capture refreshes the one item.
  it("Update this copy on the captured header runs the identical capture flow", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [CAPTURED_RESOLVE, CAPTURED_RESOLVE],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: true, status: "updated", bookmarked: true }],
    });

    clickRecapture(panel);
    await flush();

    expect(sent).toContain("capture");
    expect(sent).toContain("clip");
    expect(sent.filter((k) => k === "resolve").length).toBeGreaterThan(1);
  });

  // Every in-flight state renders: with preview OFF there is no confirm
  // step, so the status lines are the only sign that an injection, a POST
  // and a re-resolve are happening — a click that produces no visible change
  // reads as broken. Held open deliberately so the "Capturing…" status can be
  // observed before it resolves.
  it("shows a status line while capturing, before the capture response lands", async () => {
    let resolveCapture: (value: unknown) => void = () => {};
    harness.sendMessage.mockImplementation((message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return Promise.resolve(UNFETCHABLE_MISS);
      }
      if (kind === "related") {
        return Promise.resolve({ kind: "related", ok: true, items: [] });
      }
      if (kind === "capture") {
        return new Promise((resolve) => {
          resolveCapture = resolve;
        });
      }
      throw new Error(`unscripted message kind ${String(kind)}`);
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const panel = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (panel === null || panel === undefined) {
      throw new Error("panel body not found");
    }

    clickCapture(panel);
    await flush();

    expect(headerText()).toContain("Capturing this page");

    // Settle the held request so it doesn't leak into a later test — a plain
    // refusal, so this test stays about the ONE status line under test rather
    // than exercising the clip step too.
    resolveCapture({ kind: "capture", ok: false, reason: "empty" });
    await flush();
  });

  // `capturing` latches for the whole round trip, the capture twin of the
  // fetch double-click test: the offer clicked again while its capture is
  // still out (a double-click on the same control) starts no second capture.
  it("a second click on the offer while its capture is out sends one capture", async () => {
    let resolveCapture: (value: unknown) => void = () => {};
    const sent: string[] = [];
    harness.sendMessage.mockImplementation((message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      sent.push(String(kind));
      if (kind === "resolve") {
        return Promise.resolve(UNFETCHABLE_MISS);
      }
      if (kind === "capture") {
        return new Promise((resolve) => {
          resolveCapture = resolve;
        });
      }
      return Promise.resolve({ kind: "related", ok: true, items: [] });
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const offer = shadow()?.querySelector<HTMLButtonElement>("button.nimbus-related__capture");
    if (offer === null || offer === undefined) {
      throw new Error("capture offer not rendered");
    }

    trustedClick(offer);
    await flush();
    trustedClick(offer);
    await flush();

    expect(sent.filter((kind) => kind === "capture")).toEqual(["capture"]);
    expect(headerText()).toContain("Capturing this page");
    resolveCapture({ kind: "capture", ok: false, reason: "empty" });
    await flush();
  });

  /** The refusal line rendered BENEATH the header — never in place of it. */
  function refusal(panel: HTMLElement): string | null | undefined {
    return panel.querySelector(".nimbus-related__capture-refusal")?.textContent;
  }

  it("a capture the worker cannot deliver refuses, and the offer stays live", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, { resolve: [UNFETCHABLE_MISS] });
    harness.sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));

    clickCapture(panel);
    await flush();

    expect(refusal(panel)).toContain("Couldn't connect to Nimbus.");
    expect(panel.querySelector("button.nimbus-related__capture")).not.toBeNull();
    expect(sent).not.toContain("clip");
  });

  it("an unreadable capture answer refuses as such", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true }],
    });

    clickCapture(panel);
    await flush();

    expect(refusal(panel)).toContain("Couldn't read Nimbus's answer.");
    expect(sent).not.toContain("clip");
  });

  // Declining is not an attempt: the offer must be exactly as usable as before.
  it("Cancel on the capture preview sends nothing and re-arms the offer", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
    });

    clickCapture(panel);
    await flush();
    clickPreviewCancel(panel);
    await flush();

    expect(sent).not.toContain("clip");
    expect(panel.querySelector("button.nimbus-related__fetch-send")).toBeNull();
    // Not latched: a second offer click captures again.
    clickCapture(panel);
    await flush();
    expect(sent.filter((k) => k === "capture")).toHaveLength(2);
  });

  // The Send control the user was holding outlives the Cancel that removed it
  // from the panel; a click on it then has nothing pending to send.
  it("a stale Send clicked after Cancel sends no clip", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
    });

    clickCapture(panel);
    await flush();
    const send = panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    clickPreviewCancel(panel);
    await flush();
    trustedClick(send);
    await flush();

    expect(send).not.toBeNull();
    expect(sent).not.toContain("clip");
  });

  it("a clip the worker cannot deliver refuses, and the offer stays live", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW }],
    });

    clickCapture(panel);
    await flush();
    harness.sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));
    clickPreviewSend(panel);
    await flush();

    expect(refusal(panel)).toContain("Couldn't connect to Nimbus.");
    expect(panel.querySelector("button.nimbus-related__capture")).not.toBeNull();
  });

  it("an unreadable clip answer refuses as such", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "related", ok: true, items: [] }],
    });

    clickCapture(panel);
    await flush();

    expect(sent).toContain("clip");
    expect(refusal(panel)).toContain("Couldn't read Nimbus's answer.");
  });

  // A NON-queued failure is a real refusal — the clip was dropped — so it gets
  // the refusal line (not the queued status line) and the offer stays live.
  it("a clip failure that was not queued refuses with its own sentence", async () => {
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, {
      resolve: [UNFETCHABLE_MISS],
      capture: [{ kind: "capture", ok: true, capture: CAPTURE, preview: null }],
      clip: [{ kind: "clip", ok: false, reason: "payload_too_large" }],
    });

    clickCapture(panel);
    await flush();

    expect(refusal(panel)).toContain("Couldn't save this copy to Nimbus.");
    expect(headerText()).not.toContain("queued");
    expect(panel.querySelector("button.nimbus-related__capture")).not.toBeNull();
  });
});

describe("panel-in-page agent lanes", () => {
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

  const missResponse = {
    kind: "resolve",
    ok: true,
    recognition,
    outcome: { kind: "not-indexed", fetchable: false },
  };

  /**
   * Mounts the panel against a RESOLVED header — the only header kinds
   * (`resolved`/`chosen`) that render the two agent lanes — and records each
   * "agent-run"/"agent-state" message KIND sent into `sent`, in order.
   *
   * `initial` seeds the answer to a lane's FIRST "agent-run"/"agent-state" call
   * (defaulting to a generic `done`, for a lane not under test in a given
   * test). `runSequence`, when given, instead drives a whole SEQUENCE of
   * per-lane answers — consumed in order per lane, repeating the last entry
   * once exhausted — for a test that watches a lane progress through several
   * states across both the initial run and subsequent polls.
   */
  async function mountResolvedPanel(
    sent: string[],
    initial: Partial<Record<AgentLane, LaneState>> = {},
    runSequence?: readonly LaneState[],
  ): Promise<HTMLElement> {
    const counters: Partial<Record<AgentLane, number>> = {};
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return resolvedResponse;
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      if (kind !== "agent-run" && kind !== "agent-state") {
        throw new Error(`mountResolvedPanel: unscripted message kind ${String(kind)}`);
      }
      sent.push(kind);
      const lane = (message as { lane: AgentLane }).lane;
      if (runSequence !== undefined) {
        const i = counters[lane] ?? 0;
        counters[lane] = i + 1;
        const state = runSequence[Math.min(i, runSequence.length - 1)];
        return { kind: "agent-state", lane, state };
      }
      const state: LaneState = initial[lane] ?? { kind: "done", brief: "ok" };
      return { kind: "agent-state", lane, state };
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }
    return body;
  }

  /** Mounts the panel against a MISS header — there is no single resolved item
   *  to ask an agent about, so neither lane is offered at all. */
  async function mountMissPanel(): Promise<HTMLElement> {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return missResponse;
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      throw new Error(`mountMissPanel: unscripted message kind ${String(kind)}`);
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }
    return body;
  }

  it("invokes a lane's agent when it is expanded, and only then", async () => {
    const sent: string[] = [];
    const panel = await mountResolvedPanel(sent);
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(0); // collapsed: nothing

    (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
    await flush();

    expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);
  });

  it("does not re-invoke when a done lane is collapsed and expanded again", async () => {
    const sent: string[] = [];
    const panel = await mountResolvedPanel(sent, { impact: { kind: "done", brief: "b" } });
    const summary = panel.querySelector('details[data-lane="impact"] summary') as HTMLElement;
    summary.click();
    await flush();
    summary.click();
    await flush();
    summary.click();
    await flush();
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);
  });

  it("shows no lanes when the page is not resolved", async () => {
    const panel = await mountMissPanel();
    expect(panel.querySelector('details[data-lane="impact"]')).toBeNull();
  });

  it("shows both lanes when the page resolves to one item", async () => {
    const panel = await mountResolvedPanel([]);
    expect(panel.querySelector('details[data-lane="impact"]')).not.toBeNull();
    expect(panel.querySelector('details[data-lane="expert"]')).not.toBeNull();
  });

  /**
   * The other half of the pair above: an AMBIGUOUS answer offers no lanes until
   * the user picks a candidate — and both lanes the moment they do (C2.5;
   * architecture.md, "Lanes that take an input").
   *
   * Before the pick there is nothing to ask about. After it there is, and the
   * picked id rides along on `agent-run` so `resolveForAgent` can honour it
   * instead of re-resolving into the same ambiguity and refusing with
   * `not_resolved` under a header naming the item just picked.
   */
  it("shows the lanes on an ambiguous page only once a candidate is chosen", async () => {
    const sent: string[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return {
          kind: "resolve",
          ok: true,
          recognition,
          outcome: {
            kind: "ambiguous",
            fetchable: false,
            truncated: false,
            candidates: [
              { id: "a", service: "github", type: "pr", title: "One", url: null },
              { id: "b", service: "github", type: "pr", title: "Two", url: null },
            ],
          },
        };
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      // The ask section (Phase 1.1) asks for this page's latest run on every
      // header arm — the ambiguous one included. It runs nothing.
      if (kind === "brief-panel-latest") {
        return { run: null };
      }
      sent.push(String(kind));
      throw new Error(`ambiguous panel must not send ${String(kind)}`);
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }

    // Before the pick: the chooser is up, and no lanes.
    expect(body.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(2);
    for (const lane of AGENT_LANES) {
      expect(body.querySelector(`details[data-lane="${lane}"]`)).toBeNull();
    }

    (body.querySelectorAll("button.nimbus-related__candidate")[1] as HTMLButtonElement).click();
    await flush();

    // After the pick: the header names the chosen candidate, and the three
    // pull-request lanes are offered against it.
    expect(body.textContent).toContain("Two");
    expect(body.querySelectorAll("button.nimbus-related__candidate")).toHaveLength(0);
    expect(body.querySelector('details[data-lane="impact"]')).not.toBeNull();
    expect(body.querySelector('details[data-lane="expert"]')).not.toBeNull();
    expect(body.querySelector('details[data-lane="why"]')).not.toBeNull();
    // Still no glossary lane: nothing has selected a term.
    expect(body.querySelector('details[data-lane="glossary"]')).toBeNull();
    // Rendering lanes is not asking anything of them — a lane invokes on its
    // first expand, never on a repaint.
    expect(sent).toEqual([]);
  });

  // The reason the picked id has to travel: without it the worker re-resolves,
  // gets `ambiguous` a second time, and refuses.
  it("carries the picked candidate id on agent-run", async () => {
    const runs: Array<Record<string, unknown>> = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const msg = message as Record<string, unknown>;
      const kind = String(msg["kind"]);
      if (kind === "resolve") {
        return {
          kind: "resolve",
          ok: true,
          recognition,
          outcome: {
            kind: "ambiguous",
            fetchable: false,
            truncated: false,
            candidates: [
              { id: "a", service: "github", type: "pr", title: "One", url: null },
              { id: "b", service: "github", type: "pr", title: "Two", url: null },
            ],
          },
        };
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      if (kind === "agent-run") {
        runs.push(msg);
        return { kind: "agent-state", lane: msg["lane"], state: { kind: "done", brief: "ok" } };
      }
      return { kind: "agent-state", lane: msg["lane"], state: { kind: "collapsed" } };
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }
    (body.querySelectorAll("button.nimbus-related__candidate")[1] as HTMLButtonElement).click();
    await flush();

    const lane = body.querySelector<HTMLDetailsElement>('details[data-lane="impact"]');
    if (lane === null) {
      throw new Error("impact lane not rendered on the chosen candidate");
    }
    lane.open = true;
    lane.dispatchEvent(new Event("toggle"));
    await flush();

    expect(runs).toHaveLength(1);
    expect(runs[0]?.["itemId"]).toBe("b");
  });

  // The rapid-toggle race the cached-state check alone cannot close: unlike the
  // "done, reopened" test above, the FIRST agent-run here never settles before
  // the second and third toggles fire, so `laneState` is still `collapsed` each
  // time — only the in-flight Set (see `laneInFlight`'s doc comment in
  // panel-in-page.ts) stops the second and third from sending their own
  // agent-run.
  it("guards a double invoke on rapid toggling: three quick toggles send exactly one agent-run", async () => {
    const sent: string[] = [];
    let resolveAgentRun: (value: unknown) => void = () => {};
    harness.sendMessage.mockImplementation((message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return Promise.resolve(resolvedResponse);
      }
      if (kind === "related") {
        return Promise.resolve({ kind: "related", ok: true, items: [] });
      }
      if (kind === "agent-run") {
        sent.push(kind);
        // Held open deliberately: nothing has persisted `{kind:"running"}` yet
        // when the second and third toggles below fire.
        return new Promise((resolve) => {
          resolveAgentRun = resolve;
        });
      }
      throw new Error(`unscripted message kind ${String(kind)}`);
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }

    const summary = body.querySelector('details[data-lane="impact"] summary') as HTMLElement;
    // Each click awaits a flush before the next: a real <details> queues its
    // "toggle" event as its own task (jsdom included) rather than firing it
    // synchronously, so three back-to-back clicks with no yield between them
    // would coalesce into a single net "open" toggle — a false pass that
    // would never exercise this guard at all. Awaiting between clicks is what
    // makes each one its own genuine open/close/open transition, matching a
    // real user's three separate clicks — while `resolveAgentRun` is what
    // keeps the first request from ever settling, which is the actual race:
    // `laneState` is still `collapsed` at every one of these three toggles.
    summary.click(); // expand — sends the only agent-run
    await flush();
    summary.click(); // collapse — the request is still in flight
    await flush();
    summary.click(); // expand again — must be ignored, not sent
    await flush();

    expect(sent).toHaveLength(1);

    // Let the held request settle so it doesn't leak into a later test.
    resolveAgentRun({ kind: "agent-state", lane: "impact", state: { kind: "done", brief: "b" } });
    await flush();
  });

  // The send itself failing (the worker is gone) is a lane failure the user can
  // act on — `unreachable`, with a Re-run — and it must release the in-flight
  // latch, or that Re-run would be a dead control.
  it("an agent-run the worker cannot deliver fails the lane as unreachable, and Re-run works", async () => {
    const sent: string[] = [];
    const panel = await mountResolvedPanel(sent);
    harness.sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));

    (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
    await flush();

    const lane = panel.querySelector('details[data-lane="impact"]');
    expect(lane?.textContent).toContain("Couldn't connect to Nimbus.");
    const rerun = Array.from(lane?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent === "Re-run",
    );
    expect(rerun).toBeDefined();

    (rerun as HTMLButtonElement).click();
    await flush();
    // The rejected send was never recorded; this is the Re-run's own agent-run.
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);
    const after = panel.querySelector('details[data-lane="impact"]')?.textContent;
    expect(after).not.toContain("Couldn't connect to Nimbus.");
    expect(after).toContain("ok");
  });

  // The other half of the panel's two documented dead-control bugs (see the
  // rate-limited "Try again" button and the related panel's single unreachable
  // entry point): `renderLaneBody`'s onRerun is OPTIONAL so it stays testable
  // without one, but every lane THIS panel renders must supply a real handler —
  // never render one that quietly does nothing when clicked.
  it("wires every rendered lane's Re-run button so it isn't a dead control", async () => {
    const sent: string[] = [];
    const panel = await mountResolvedPanel(sent, {
      impact: { kind: "failed", reason: "unreachable" },
      expert: { kind: "failed", reason: "unreachable" },
    });

    for (const lane of ["impact", "expert"] as const) {
      (panel.querySelector(`details[data-lane="${lane}"] summary`) as HTMLElement).click();
      await flush();
    }
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(2);

    const rerunButtons = Array.from(panel.querySelectorAll("button")).filter(
      (b) => b.textContent === "Re-run",
    );
    expect(rerunButtons).toHaveLength(2);
    for (const button of rerunButtons) {
      (button as HTMLButtonElement).click();
    }
    await flush();

    // A lane rendered WITHOUT a real onRerun handler would leave this at 2 —
    // the click would be a dead control.
    expect(sent.filter((k) => k === "agent-run")).toHaveLength(4);
  });

  // CRITICAL 1 (review round 1): `sendAgentRun` and `pollLane` both resume
  // after an `await` — a real round trip to the worker — with no liveness
  // check, so a response landing after the panel was already torn down would
  // start a BRAND NEW poll timer that `stopAgentPolls` has already run past
  // and can never clear. The whole invoke round trip is the window: expand a
  // lane, close the panel before the invoke answers, then let it answer.
  it("stops polling once the panel is closed — a response landing after teardown starts nothing new", async () => {
    const sent: string[] = [];
    let resolveAgentRun: (value: unknown) => void = () => {};
    harness.sendMessage.mockImplementation((message: unknown) => {
      const kind = (message as { kind?: string }).kind;
      if (kind === "resolve") {
        return Promise.resolve(resolvedResponse);
      }
      if (kind === "related") {
        return Promise.resolve({ kind: "related", ok: true, items: [] });
      }
      if (kind === "agent-run") {
        sent.push(kind);
        // Held open deliberately: this resolves only AFTER the panel below
        // is torn down, reproducing the exact window CRITICAL 1 describes.
        return new Promise((resolve) => {
          resolveAgentRun = resolve;
        });
      }
      if (kind === "agent-state") {
        sent.push(kind);
        // Still running, every time — if teardown failed to stop the loop,
        // this keeps a bad poll alive forever instead of settling it away.
        return Promise.resolve({
          kind: "agent-state",
          lane: "impact",
          state: { kind: "running", runId: "r1" },
        });
      }
      throw new Error(`unscripted message kind ${String(kind)}`);
    });

    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const panelBody = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (panelBody === null || panelBody === undefined) {
      throw new Error("panel body not found");
    }

    (panelBody.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
    await flush();
    expect(sent).toEqual(["agent-run"]);

    // Close the panel BEFORE the invoke answers — Escape, same as a real user.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(host()).toBeNull();

    // Switch to fake timers BEFORE the held response resolves: a buggy
    // `sendAgentRun` would call `scheduleLanePoll` — a `setTimeout` — as part
    // of resolving it. Enabling fake timers only AFTER that point would leave
    // any such timer running on the REAL clock, unreachable by
    // `advanceTimers` below and invisible to this test regardless of whether
    // the bug is present — exactly the false-pass this test exists to avoid.
    vi.useFakeTimers();

    // The invoke answers `running` only NOW, after teardown.
    resolveAgentRun({
      kind: "agent-state",
      lane: "impact",
      state: { kind: "running", runId: "r1" },
    });
    // Not `flush()`: `setTimeout` is fake now, so a real-timer flush would
    // hang. `advanceTimers(0)` drains the same pending microtask chain.
    await advanceTimers(0);

    // A live bug here starts a poll loop on a panel that no longer exists.
    // Advance well past several ticks and assert NOTHING further was sent.
    await advanceTimers(10_000);
    expect(sent).toEqual(["agent-run"]);
  });

  describe("agent-state polling", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("polls agent-state while a lane is running and stops when it settles", async () => {
      const sent: string[] = [];
      const panel = await mountResolvedPanel(sent, {}, [
        { kind: "running", runId: "r1" },
        { kind: "running", runId: "r1" },
        { kind: "done", brief: "answered" },
      ]);
      (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      await advanceTimers(3_000);

      expect(panel.textContent).toContain("answered");
      const before = sent.filter((k) => k === "agent-state").length;
      await advanceTimers(5_000);
      // Settled: the panel must stop asking. A poll that never stops is a battery bug
      // and keeps the worker alive for no reason.
      expect(sent.filter((k) => k === "agent-state")).toHaveLength(before);
    });

    /** A resolved panel whose impact lane is running, with every agent-state
     *  poll answered by `poll` — recorded into `sent` either way. */
    async function mountRunningLane(sent: string[], poll: () => unknown): Promise<HTMLElement> {
      harness.sendMessage.mockImplementation(async (message: unknown) => {
        const kind = (message as { kind?: string }).kind;
        if (kind === "resolve") {
          return resolvedResponse;
        }
        if (kind === "related") {
          return { kind: "related", ok: true, items: [] };
        }
        // The ask section's one mount-time read (Phase 1.1) — not lane traffic.
        if (kind === "brief-panel-latest") {
          return { run: null };
        }
        sent.push(String(kind));
        if (kind === "agent-run") {
          return { kind: "agent-state", lane: "impact", state: { kind: "running", runId: "r1" } };
        }
        return poll();
      });
      await loadPanel();
      await vi.waitFor(() => {
        expect(headerText()).not.toContain("Checking Nimbus");
      });
      const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
      if (body === null || body === undefined) {
        throw new Error("panel body not found");
      }
      (body.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      await advanceTimers(0);
      return body;
    }

    // The poll has no button of its own to recover with, and the worker being
    // gone says nothing about the run: the lane keeps what it last knew rather
    // than inventing a failure, and the loop stops instead of hammering a dead
    // worker every second.
    it("a poll the worker cannot answer keeps the lane as it was and stops asking", async () => {
      const sent: string[] = [];
      const panel = await mountRunningLane(sent, () => {
        throw new Error("Extension context invalidated.");
      });

      await advanceTimers(1_000);
      expect(sent).toEqual(["agent-run", "agent-state"]);
      expect(panel.querySelector('details[data-lane="impact"]')?.textContent).toContain("Working…");

      await advanceTimers(5_000);
      expect(sent).toEqual(["agent-run", "agent-state"]);
    });

    // A `done` with no brief fails the response guard. Storing it would paint a
    // finished lane with nothing in it; the panel keeps the last good state.
    it("an unreadable poll answer is not stored, and the loop stops", async () => {
      const sent: string[] = [];
      const panel = await mountRunningLane(sent, () => ({
        kind: "agent-state",
        lane: "impact",
        state: { kind: "done" },
      }));

      await advanceTimers(1_000);
      expect(panel.querySelector('details[data-lane="impact"]')?.textContent).toContain("Working…");
      await advanceTimers(5_000);
      expect(sent).toEqual(["agent-run", "agent-state"]);
    });

    // This is an END-TO-END regression test for a USER-VISIBLE property, NOT
    // a test of `attachLaneToggle`'s own suppression — see
    // `describe("panel-in-page attachLaneToggle", …)` below for that. Do not
    // read a failure here as proof `attachLaneToggle` broke: TWO independent
    // fixes both prevent this specific outcome today (`attachLaneToggle`'s
    // synthetic-toggle suppression, AND `pollLane` no longer ever storing
    // `collapsed` for an open lane — see review round 2), so this test can
    // no longer tell you WHICH one is doing the work. It is kept anyway
    // because the property itself — repainting an expanded lane must never
    // auto-invoke an agent on its own — is worth holding independently of
    // which layer currently delivers it.
    //
    // Original finding (review round 1, CRITICAL 2): `renderLane`
    // (panel-view.ts) sets `details.open = lane.expanded` on a FRESH element
    // every repaint. Per the HTML spec — confirmed directly in jsdom — that
    // queues a "toggle" task just like a real click, even on a still-detached
    // element, regardless of when a listener is attached relative to it. So
    // repainting an EXPANDED lane always synthesises an open event out of
    // nothing. Left unguarded, once a lane's cached state went stale back to
    // `collapsed` (a resumed run's TTL lapsing, or eviction past
    // MAX_STORED_RUNS — handleAgentState's own `?? {kind:"collapsed"}`
    // fallback), each repaint invoked a brand-new gateway run, WHOSE OWN
    // optimistic+real repaints queued their own synthetic toggle too — a
    // tight, self-sustaining loop from one real click, confirmed directly
    // against the unfixed code (it did not merely grow linearly; it pegged
    // the event loop until the test runner itself gave up). The 3rd scripted
    // answer below is what keeps an unfixed run bounded rather than an actual
    // hang in this suite: `done` is neither `running` (nothing left to poll)
    // nor `collapsed` (`onLaneToggle`'s own guard then blocks any further
    // synthetic re-invoke), so a regression here fails with a clean, finite
    // assertion instead of timing out the whole file.
    it("does not auto-re-invoke when a repaint reflects a lane that has gone stale back to collapsed", async () => {
      const sent: string[] = [];
      const panel = await mountResolvedPanel(sent, {}, [
        { kind: "running", runId: "r1" },
        { kind: "collapsed" },
        { kind: "done", brief: "stop" },
      ]);
      (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      // Settle the click's own agent-run (`running`) and its first poll tick,
      // which answers `collapsed` — as if the run's TTL lapsed or its entry
      // was evicted while the panel sat open. The lane is still visually
      // expanded, so that repaint recreates its <details> with open=true
      // again — the HTML spec (see the probe referenced above) queues that as
      // its own toggle task even though nothing was clicked. This needs more
      // than one poll interval of virtual time for that queued task to
      // actually fire — 1_000ms alone is not enough headroom.
      await advanceTimers(2_000);

      expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);
    });

    // Review round 2: the empty render this closes pre-dated CRITICAL 2's own
    // fix above — it just used to be masked, because the (buggy) synthetic
    // re-invoke silently replaced the blank `collapsed` lane with a fresh
    // `running` one before anyone could see it sitting empty. Once the
    // synthetic toggle stopped re-invoking, a lane the user has open that
    // polls back to `collapsed` (TTL lapse, eviction past MAX_STORED_RUNS, or
    // a resolve landing on a different item id — handlers.ts's own
    // `?? {kind:"collapsed"}` fallback) would otherwise sit open and
    // PERMANENTLY BLANK: `renderLaneBody`'s `collapsed` arm is a deliberately
    // empty box (correct for a lane never opened), and polling stops the
    // moment the answer isn't `running`, so nothing would ever repaint it
    // again without an invisible manual collapse+reopen. `pollLane` now
    // stores `failed`/`stale` instead whenever this happens to an OPEN lane —
    // the state that already exists for "this run is gone", with a Re-run
    // button that genuinely works.
    it("shows the stale message with a working Re-run — never a permanently blank lane — when a poll answers collapsed", async () => {
      const sent: string[] = [];
      const panel = await mountResolvedPanel(sent, {}, [
        { kind: "running", runId: "r1" },
        { kind: "collapsed" },
        { kind: "running", runId: "r2" },
      ]);
      (panel.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      await advanceTimers(1_000); // fire the poll tick that answers `collapsed`

      expect(panel.textContent).toContain("This run is gone — re-run it.");
      const rerun = Array.from(panel.querySelectorAll("button")).find(
        (b) => b.textContent === "Re-run",
      );
      expect(rerun).toBeDefined();
      // No auto re-invoke — the one agent-run so far is the user's original
      // click, not something the stale-recovery repaint fired on its own.
      expect(sent.filter((k) => k === "agent-run")).toHaveLength(1);

      // The button is not a dead control either: handleAgentRun does not
      // short-circuit on a cached `failed` state, so this genuinely re-invokes.
      (rerun as HTMLButtonElement).click();
      await advanceTimers(0);
      expect(sent.filter((k) => k === "agent-run")).toHaveLength(2);
    });

    // CRITICAL 1's other half: `pollLane` resumes after its OWN await, not
    // just `sendAgentRun`'s. A poll already in flight when the panel closes
    // must not reschedule once its answer lands late, either.
    it("also stops a poll already in flight when the panel closes before it answers", async () => {
      const sent: string[] = [];
      let resolvePoll: (value: unknown) => void = () => {};
      let pollCalls = 0;
      harness.sendMessage.mockImplementation((message: unknown) => {
        const kind = (message as { kind?: string }).kind;
        if (kind === "resolve") {
          return Promise.resolve(resolvedResponse);
        }
        if (kind === "related") {
          return Promise.resolve({ kind: "related", ok: true, items: [] });
        }
        if (kind === "agent-run") {
          sent.push(kind);
          return Promise.resolve({
            kind: "agent-state",
            lane: "impact",
            state: { kind: "running", runId: "r1" },
          });
        }
        if (kind === "agent-state") {
          sent.push(kind);
          pollCalls += 1;
          if (pollCalls === 1) {
            // Held open: the panel closes WHILE this specific poll is in
            // flight, reproducing CRITICAL 1's window on the poll path.
            return new Promise((resolve) => {
              resolvePoll = resolve;
            });
          }
          // Only reached if a live bug reschedules a second poll.
          return Promise.resolve({
            kind: "agent-state",
            lane: "impact",
            state: { kind: "running", runId: "r1" },
          });
        }
        throw new Error(`unscripted message kind ${String(kind)}`);
      });

      await loadPanel();
      await vi.waitFor(() => {
        expect(headerText()).not.toContain("Checking Nimbus");
      });
      const panelBody = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
      if (panelBody === null || panelBody === undefined) {
        throw new Error("panel body not found");
      }

      (panelBody.querySelector('details[data-lane="impact"] summary') as HTMLElement).click();
      await advanceTimers(0); // settle agent-run (`running`), schedules the first poll
      expect(sent).toEqual(["agent-run"]);

      await advanceTimers(1_000); // fire the first poll tick — sent, held open
      expect(sent).toEqual(["agent-run", "agent-state"]);

      // Close the panel WHILE this poll is in flight.
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(host()).toBeNull();

      // Let the held poll response land, now that the panel is gone.
      resolvePoll({ kind: "agent-state", lane: "impact", state: { kind: "running", runId: "r1" } });
      await advanceTimers(0);

      // A live bug reschedules another poll here. Advance well past several
      // ticks and confirm nothing further was sent.
      await advanceTimers(10_000);
      expect(sent).toEqual(["agent-run", "agent-state"]);
    });
  });
});

// Review round 3: `attachLaneToggle`'s own invariant, pinned one level down
// from the full panel — no panel state, message scripting, or poll. The
// end-to-end test above ("does not auto-re-invoke when a repaint reflects a
// lane that has gone stale back to collapsed") no longer discriminates this
// function in isolation, since a second, independent fix (pollLane never
// storing `collapsed` for an open lane) now also prevents that outcome. THIS
// describe block is what actually exercises `attachLaneToggle`'s own
// contract: swallow exactly the first toggle that just repeats the value the
// element was created with, and deliver every other one.
describe("panel-in-page attachLaneToggle", () => {
  /** `panel-in-page.ts` runs mount() as a module-level side effect on import
   *  (see the file's own docblock) — there is no way to import it without
   *  that side effect firing. `attachLaneToggle` itself needs none of that
   *  side effect's state: it is a pure DOM-level helper, so the mounted panel
   *  this leaves behind is inert clutter, cleaned up like every other test's
   *  by the file's global `afterEach`. */
  async function loadAttachLaneToggle(): Promise<
    (el: HTMLDetailsElement, onToggle: (open: boolean) => void) => void
  > {
    vi.resetModules();
    const mod = (await import(MODULE_PATH)) as {
      attachLaneToggle: (el: HTMLDetailsElement, onToggle: (open: boolean) => void) => void;
    };
    return mod.attachLaneToggle;
  }

  it("swallows a toggle event whose open value matches what the element started with — a programmatic open is not a user action", async () => {
    const attachLaneToggle = await loadAttachLaneToggle();
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    details.append(summary);
    // As renderLane does for an already-expanded lane: `open` is set on a
    // FRESH element BEFORE any listener is attached.
    details.open = true;
    document.body.append(details);

    const calls: boolean[] = [];
    attachLaneToggle(details, (open) => calls.push(open));

    // Let the HTML-spec-queued "toggle" task fire — confirmed directly in
    // jsdom that setting `open` on a fresh element queues this task even
    // though nothing was clicked, and even on an element not yet attached to
    // the document at the moment `open` was set.
    await flush();

    expect(calls).toEqual([]);
  });

  it("still delivers a genuine second toggle on the same element — the guard does not just swallow everything", async () => {
    const attachLaneToggle = await loadAttachLaneToggle();
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    details.append(summary);
    details.open = true;
    document.body.append(details);

    const calls: boolean[] = [];
    attachLaneToggle(details, (open) => calls.push(open));
    await flush(); // the synthetic one, swallowed — see the test above

    summary.click(); // a REAL user click — flips `open` to a DIFFERENT value
    await flush();

    // A guard that simply swallowed every event would leave this empty too —
    // this is the positive control that proves it does not.
    expect(calls).toEqual([false]);
  });

  it("delivers the very first toggle when the element was created collapsed — a real first expand is never mistaken for a synthetic one", async () => {
    const attachLaneToggle = await loadAttachLaneToggle();
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    details.append(summary);
    // Left at the default `false` — no attribute change happens, so no
    // synthetic task is ever queued for this element in the first place.
    document.body.append(details);

    const calls: boolean[] = [];
    attachLaneToggle(details, (open) => calls.push(open));

    summary.click(); // a REAL first expand
    await flush();

    expect(calls).toEqual([true]);
  });
});

describe("the panel pins the page it was opened on", () => {
  const RESOLVED = {
    kind: "resolve",
    ok: true,
    recognition: {
      ok: true,
      product: "github",
      kind: "pr",
      label: "GitHub PR",
      ref: "acme/web #482",
      resolveUrl: "https://github.com/acme/web/pull/482",
    },
    outcome: {
      kind: "found",
      matchKind: "exact",
      item: {
        id: "it-1",
        service: "github",
        type: "pr",
        title: "Add retry budget",
        url: "https://github.com/acme/web/pull/482",
        modifiedAt: Date.now(),
      },
    },
  };

  it("sends the pinned url after a client-side navigation, not the live one", async () => {
    window.history.pushState({}, "", "/acme/web/pull/482");
    const pinned = window.location.href;
    const root = await mountPanelWithResolve(RESOLVED);

    window.history.pushState({}, "", "/acme/web/pull/517");
    expect(window.location.href).not.toBe(pinned);

    const lane = root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');
    expect(lane).not.toBeNull();
    if (lane !== null) {
      lane.open = true;
    }
    lane?.dispatchEvent(new Event("toggle"));
    await flush();

    expect(harness.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "agent-run", lane: "impact", pageUrl: pinned }),
    );
  });
});

describe("lanes appear only where they can answer", () => {
  function resolved(product: string, kind: string, ref: string): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product,
        kind,
        label: `${product} ${kind}`,
        ref,
        resolveUrl: "https://example.test/x",
      },
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "it-1",
          service: product,
          type: kind,
          title: "An indexed item",
          url: "https://example.test/x",
          modifiedAt: Date.now(),
        },
      },
      // `headerFrom` reads `outcome` only off a NON-file recognition — a `file`
      // one branches on `file` instead (see its own doc comment), so a file-kind
      // caller must carry this for `pageSubject` to see a hit at all. Harmless on
      // every other kind, which never looks at this field.
      ...(kind === "file" ? { file: { kind: "found" as const, path: ref } } : {}),
    };
  }

  it("offers both lanes on a resolved pull request", async () => {
    const root = await mountPanelWithResolve(resolved("github", "pr", "acme/web #482"));
    expect(root.querySelector('[data-lane="impact"]')).not.toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).not.toBeNull();
  });

  // Before LANE_SURFACES every lane appeared here too, and expanding `impact`
  // handed the issue URL to agents.impact as its `fileOrPrUrl`. `impact` is still
  // withheld for exactly that reason — its non-PR arm answers about a FILE — while
  // the three item lanes now answer about the issue itself, through `itemUrl`.
  it("keeps impact off a resolved Jira issue, and offers the three item lanes", async () => {
    const root = await mountPanelWithResolve(resolved("jira", "issue", "ABC-12"));
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).not.toBeNull();
    expect(root.querySelector('[data-lane="why"]')).not.toBeNull();
    expect(root.querySelector('[data-lane="ownership"]')).not.toBeNull();
    // The Related lane is unaffected — it works in every header state.
    expect(root.querySelector('[data-lane="related"]')).not.toBeNull();
  });

  function laneTitles(root: ParentNode): Record<string, string> {
    const titles: Record<string, string> = {};
    for (const lane of root.querySelectorAll<HTMLDetailsElement>("details[data-lane]")) {
      const id = lane.dataset["lane"];
      if (id !== undefined) {
        titles[id] = lane.querySelector("summary")?.textContent?.trim() ?? "";
      }
    }
    return titles;
  }

  // The copy `LANE_TITLES` ships was written for a pull request, where it is
  // right. "Why does this change exist" over a Jira issue is a different claim:
  // an issue is not a change.
  it("titles the item lanes for the item, not for a change under review", async () => {
    const root = await mountPanelWithResolve(resolved("jira", "issue", "ABC-12"));
    const titles = laneTitles(root);
    expect(titles["why"]).toBe("How did we get here");
    expect(titles["expert"]).toBe("Who should I talk to");
    expect(titles["ownership"]).toBe("Who owns this");
  });

  // The assertion that matters more: the override is an EXCEPTION table, so a
  // surface it does not name must render the shipped copy byte-for-byte.
  it("leaves the pull-request titles exactly as they shipped", async () => {
    const root = await mountPanelWithResolve(resolved("github", "pr", "acme/web #482"));
    const titles = laneTitles(root);
    expect(titles["impact"]).toBe("What breaks if it lands");
    expect(titles["expert"]).toBe("Who should review it");
    expect(titles["why"]).toBe("Why does this change exist");
  });

  // The two tables are deliberately separate — `LANE_RULES` says where a lane
  // belongs, `SURFACE_LANE_TITLES` says what it is called there — and nothing
  // joins them, so `incident` could be deleted from the title table and every
  // test above would still pass: they name `issue` and `pr` by hand. This one
  // derives the pairs from `LANE_RULES` instead. The rule it pins: an item-scope
  // lane on any surface that is NOT a pull request must have an override, because
  // the copy it would otherwise fall through to was written for a change under
  // review and is false about anything else. Keeping the tables separate is the
  // point; leaving them unchecked was not.
  const ITEM_TITLES: Readonly<Record<string, string>> = {
    why: "How did we get here",
    expert: "Who should I talk to",
    ownership: "Who owns this",
    // Incident-only, so `LANE_TITLES` holds it directly — no surface override.
    oncall: "Who’s on call and what changed",
  };
  // One product per item surface, so the pair can actually be mounted. A new
  // item surface with no entry here throws rather than silently mounting under
  // some other product's recognition.
  const PRODUCT_FOR_KIND: Readonly<Record<string, string>> = {
    issue: "jira",
    incident: "pagerduty",
  };

  const itemTitlePairs = SURFACE_KINDS.flatMap((kind) =>
    AGENT_LANES.filter((lane) => scopeForLane(lane, kind) === "item" && kind !== "pr").map(
      (lane) => ({ lane, kind }),
    ),
  );

  // A guard on the derivation itself: an empty list would make every case below
  // vacuously green, and `it.each([])` is not an error.
  it("derives at least one item-scope pair off a pull request", () => {
    expect(itemTitlePairs.length).toBeGreaterThan(0);
  });

  // One `it` per pair, not one loop inside one `it`: each case mounts the panel,
  // and the mount is torn down per test.
  it.each(itemTitlePairs)("titles $lane for the item on $kind", async ({ lane, kind }) => {
    const product = PRODUCT_FOR_KIND[kind];
    if (product === undefined) {
      throw new Error(`add a product for the new item surface "${kind}"`);
    }
    const root = await mountPanelWithResolve(resolved(product, kind, "REF-1"));
    expect(laneTitles(root)[lane]).toBe(ITEM_TITLES[lane]);
  });

  // The `file` scope's own copy table — a second, disjoint object from
  // `ITEM_TITLES` on purpose: `SURFACE_LANE_TITLES.file` is its own object in
  // `panel-in-page.ts` (a file and an issue are not the same kind of thing even
  // though `ownership`'s wording happens to coincide), so its test double must
  // not collapse the two and hide a drift between them.
  const FILE_TITLES: Readonly<Record<string, string>> = {
    impact: "What breaks if this changes",
    expert: "Who knows this file",
    ownership: "Who owns this",
  };

  // Derived exactly like `itemTitlePairs` above, filtered on the `file` scope
  // instead of `item` — the same mechanism, pointed at the surface `LANE_RULES`
  // gained in this task rather than a hand-picked lane list that could drift
  // from the table it is meant to check.
  const fileTitlePairs = SURFACE_KINDS.flatMap((kind) =>
    AGENT_LANES.filter((lane) => scopeForLane(lane, kind) === "file").map((lane) => ({
      lane,
      kind,
    })),
  );

  // Same guard as `itemTitlePairs`: an empty derivation would make the
  // `it.each` below vacuously pass if `file` ever lost every lane.
  it("derives at least one file-scope pair", () => {
    expect(fileTitlePairs.length).toBeGreaterThan(0);
  });

  // Renders through the real panel path exactly as the item-title case does —
  // `resolved()` is generic over `kind`, so a `file` recognition mounts the
  // same way a `pr` or `issue` one does. Unlike the item case, though, the
  // header this produces is `file`, not `resolved`: `pageSubject` gates a file
  // page's lanes on the PROBE (`resolved()`'s synthetic `file: {kind:"found"}`
  // above), not on the outcome — `outcome.item`/`type` here are placeholders
  // `headerFrom` never reads for a `file` recognition. This is what pins the
  // three titles character-exact: a mistyped or dropped entry in
  // `SURFACE_LANE_TITLES.file` fails this, not a constant compared to itself.
  it.each(fileTitlePairs)("titles $lane for a file on $kind", async ({ lane, kind }) => {
    const root = await mountPanelWithResolve(
      resolved("github", kind, "acme/web main/src/index.ts"),
    );
    expect(laneTitles(root)[lane]).toBe(FILE_TITLES[lane]);
  });

  it("offers no agent lane on a resolved Jenkins build", async () => {
    const root = await mountPanelWithResolve(resolved("jenkins", "build", "web #482"));
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).toBeNull();
  });

  // `pageSubject` gates a file page's lanes on the PROBE, not on the header —
  // the header renders identically on a hit, a miss, and a gateway too old for
  // the route (see `laneContextFrom` in lane-input.ts). These two pin the two
  // ways the gate must stay CLOSED even though the header still says "file".
  function fileResolve(product: string, ref: string, file: unknown): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product,
        kind: "file",
        label: `${product} file`,
        ref,
        resolveUrl: "https://example.test/x",
      },
      outcome: { kind: "not-indexed", fetchable: false },
      file,
    };
  }

  it("offers no agent lane on a file miss", async () => {
    const root = await mountPanelWithResolve(
      fileResolve("github", "acme/web main/src/index.ts", {
        kind: "miss",
        reason: "file_not_indexed",
        repo: "acme/web",
      }),
    );
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).toBeNull();
    expect(root.querySelector('[data-lane="ownership"]')).toBeNull();
  });

  it("offers no agent lane on a file page an older gateway can't place", async () => {
    const root = await mountPanelWithResolve(
      fileResolve("github", "acme/web main/src/index.ts", { kind: "unsupported" }),
    );
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).toBeNull();
    expect(root.querySelector('[data-lane="ownership"]')).toBeNull();
  });

  // Each miss reason names its own fix: one says the repo is untracked, the
  // other that the file is unindexed — never one generic "not indexed".
  it("names the untracked repository when the gateway has no checkout of it", async () => {
    await mountPanelWithResolve(
      fileResolve("github", "acme/web main/src/index.ts", {
        kind: "miss",
        reason: "remote_not_tracked",
        repo: "acme/web",
      }),
    );
    expect(headerText()).toContain(
      "Nimbus has no local checkout of `acme/web`, so it cannot answer about its files.",
    );
    expect(headerText()).not.toContain("this file is not in its index");
  });

  it("names the unindexed file when the checkout exists", async () => {
    await mountPanelWithResolve(
      fileResolve("github", "acme/web main/src/index.ts", {
        kind: "miss",
        reason: "file_not_indexed",
        repo: "acme/web",
      }),
    );
    expect(headerText()).toContain(
      "Nimbus has a checkout of `acme/web`, but this file is not in its index.",
    );
    expect(headerText()).not.toContain("no local checkout");
  });
});

describe("the deploy-readiness section", () => {
  const PR = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #482",
    resolveUrl: "https://github.com/acme/web/pull/482",
    scope: "acme/web",
    origin: "https://github.com",
  } as const;

  const ITEM = {
    id: "github:acme/web#482",
    service: "github",
    type: "pr",
    title: "Add retry budget",
    url: "https://github.com/acme/web/pull/482",
    modifiedAt: 1_700_000_000_000,
  };

  /** Mounts with `resolveResponse`, recording every deploy-preflight message
   *  and answering each with a refusal the section renders as a sentence. */
  async function mountWithDeploy(
    resolveResponse: unknown,
    asked: Array<Record<string, unknown>>,
  ): Promise<ShadowRoot> {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as Record<string, unknown>;
      if (m["kind"] === "resolve") {
        return resolveResponse;
      }
      if (m["kind"] === "deploy-preflight") {
        asked.push(m);
        return { kind: "deploy-preflight", ok: false, reason: "unreachable" };
      }
      return { kind: "related", ok: true, items: [] };
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const root = shadow();
    if (root === null) {
      throw new Error("panel shadow root not found");
    }
    return root;
  }

  it("mounts under a recognised PR and asks with the resolved item's branch", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const root = await mountWithDeploy(
      {
        kind: "resolve",
        ok: true,
        recognition: PR,
        outcome: { kind: "found", matchKind: "exact", item: { ...ITEM, branch: "feat/x" } },
      },
      asked,
    );
    await vi.waitFor(() => {
      expect(root.querySelector(".nimbus-deploy-section")?.textContent).toContain(
        "Nimbus could not reach the deploy checks for this service.",
      );
    });
    // Asked once, however many repaints the mount went through.
    expect(asked).toEqual([
      {
        kind: "deploy-preflight",
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
        targetRef: "feat/x",
      },
    ]);
  });

  // A gateway older than v10.13.0 resolves the item but sends no branch: the
  // worker then falls back to the binding's default branch.
  it("asks with no targetRef when the resolved item carries no branch", async () => {
    const asked: Array<Record<string, unknown>> = [];
    await mountWithDeploy(
      {
        kind: "resolve",
        ok: true,
        recognition: PR,
        outcome: { kind: "found", matchKind: "exact", item: ITEM },
      },
      asked,
    );
    await vi.waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    expect(asked[0]).toEqual({
      kind: "deploy-preflight",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
    });
  });

  it("asks with no targetRef at all when the page is not indexed", async () => {
    const asked: Array<Record<string, unknown>> = [];
    await mountWithDeploy(
      {
        kind: "resolve",
        ok: true,
        recognition: PR,
        outcome: { kind: "not-indexed", fetchable: false },
      },
      asked,
    );
    await vi.waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    expect(asked[0]).toEqual({
      kind: "deploy-preflight",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
    });
  });

  it.each([
    ["a PR recognition carrying no scope", { ...PR, scope: undefined }],
    [
      "an issue, which no binding can be keyed by",
      {
        ok: true,
        product: "jira",
        kind: "issue",
        label: "Jira issue",
        ref: "PLAT-91",
        resolveUrl: "https://acme.atlassian.net/browse/PLAT-91",
        scope: "PLAT",
        origin: "https://acme.atlassian.net",
      },
    ],
  ])("does not mount for %s", async (_why, recognition) => {
    const asked: Array<Record<string, unknown>> = [];
    const root = await mountWithDeploy(
      {
        kind: "resolve",
        ok: true,
        recognition,
        outcome: { kind: "not-indexed", fetchable: false },
      },
      asked,
    );
    await flush();
    expect(asked).toEqual([]);
    expect(root.querySelector(".nimbus-deploy-section")).toBeNull();
  });
});

describe("the offered-lanes gate", () => {
  const PR482 = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #482",
    resolveUrl: "https://github.com/acme/web/pull/482",
  };

  function resolvedFor(recognition: unknown, offeredLanes?: readonly string[]): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "it-1",
          service: "github",
          type: "pr",
          title: "Add retry budget",
          url: "https://github.com/acme/web/pull/482",
          modifiedAt: Date.now(),
        },
      },
      ...(offeredLanes === undefined ? {} : { offeredLanes }),
    };
  }

  const renderedLanes = (root: ParentNode): (string | null)[] =>
    Array.from(root.querySelectorAll<HTMLDetailsElement>("details[data-lane]")).map((el) =>
      el.getAttribute("data-lane"),
    );

  it("renders only the lanes the resolve answer offered", async () => {
    const root = await mountPanelWithResolve(resolvedFor(PR482, ["impact"]));
    expect(renderedLanes(root)).toEqual(["related", "impact"]);
  });

  // No `offeredLanes` at all — the shape an older gateway sends, and the same
  // "absent means unknown" fixture the connector gate above regression-guards.
  // Byte-identical to what this panel rendered before this feature existed.
  it("filters nothing when the resolve answer carries no offered list", async () => {
    const root = await mountPanelWithResolve(resolvedFor(PR482));
    expect(renderedLanes(root)).toEqual(["related", "impact", "expert", "why"]);
  });

  // No test here exercises reread()'s `offeredLanes = null;` reset — it is not
  // observable through this panel's rendered output. Every route that could show
  // a stale offered list closes on its own: the transient paint() reread() runs
  // BEFORE loadHeader() has `header: loading` and `term: none`, both of which
  // already block every offered-gated lane regardless of `offered`; and every
  // header kind that unblocks one (`resolved`/`service`/`chosen`) is produced
  // only from the `res.ok` arm of `headerFrom`, which is the exact same arm that
  // just overwrote `offeredLanes` from that response. So a header capable of
  // showing an offered-gated lane never coexists with a stale offered list — see
  // the reset's own comment in panel-in-page.ts for the fuller trail. The reset
  // stays for when that ordering someday changes; a test asserting it today
  // would pass with the reset present, absent, or replaced by a no-op, which
  // makes it a false guard rather than a true one.
});

describe("following a client-side navigation", () => {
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

  function resolvedFor(recognition: unknown): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "it-1",
          service: "github",
          type: "pr",
          title: "Add retry budget",
          url: "https://github.com/acme/web/pull/482",
          modifiedAt: Date.now(),
        },
      },
    };
  }

  /** Mounts on #482 with `recognise` answered from a URL→recognition table. */
  async function mountWatching(table: Record<string, unknown>): Promise<ShadowRoot> {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") return resolvedFor(PR482);
      if (m.kind === "recognise") {
        const hit = Object.entries(table).find(([path]) => (m.pageUrl ?? "").includes(path));
        return {
          kind: "recognition",
          ok: true,
          recognition: hit?.[1] ?? { ok: false, reason: "unrecognised-path" },
        };
      }
      return { kind: "related", ok: true, items: [] };
    });
    window.history.pushState({}, "", "/acme/web/pull/482");
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");
    return root;
  }

  function notice(root: ShadowRoot): Element | null {
    return root.querySelector(".nimbus-related__navaway");
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says nothing when only the sub-tab changed", async () => {
    const root = await mountWatching({ "/pull/482": PR482 });
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
  });

  it("names the pinned item once the tab shows a different one", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  it("clears itself when the user comes back, with no re-read", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(notice(root)).not.toBeNull();
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
  });

  it("checks nothing while the tab is hidden, and immediately once it is visible", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(2000);
    expect(notice(root)).toBeNull();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    expect(notice(root)).not.toBeNull();
  });

  // Back/forward fires popstate, which the panel answers AT ONCE rather than up
  // to one interval later. No time passes here at all, so only the listener
  // can have raised the notice.
  it("checks immediately on popstate, without waiting for the interval", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    window.history.pushState({}, "", "/acme/web/pull/517");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await advanceTimers(0);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  // A host removed by anything but its own teardown — a page script detaching
  // it, say — skips `stopAgentPolls`, so the 2 Hz interval must notice the
  // detached body and stop ITSELF rather than ticking forever with nothing to
  // paint into.
  it("a host removed without its own teardown stops its navigation interval", async () => {
    await mountWatching({ "/pull/482": PR482 });
    const el = host();
    if (el === null) throw new Error("panel host not found");
    harness.sendMessage.mockClear();

    el.remove();
    expect(host()).toBeNull();
    expect(vi.getTimerCount()).toBe(1); // the orphaned panel's interval, still armed

    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);

    expect(vi.getTimerCount()).toBe(0);
    expect(harness.sendMessage).not.toHaveBeenCalled();

    // Nothing aborted the orphan's popstate listener, so a back/forward still
    // reaches its check — which must find the body gone and ask nothing.
    window.dispatchEvent(new PopStateEvent("popstate"));
    await advanceTimers(0);
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });

  // Property 1: `paint()` is response-driven, never tick-driven. A tick whose
  // `recognise` answer leaves `navAway` unchanged (same item, only the sub-tab
  // differs) must not repaint at all — only an actual flip may.
  it("paints on a navAway flip, and only on a flip", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    const body = root.querySelector<HTMLElement>(".nimbus-related__shell");
    if (body === null) throw new Error("panel shell host not found");
    const replaceChildren = vi.spyOn(body, "replaceChildren");
    replaceChildren.mockClear(); // drop the mount-time paints; count only from here

    // Same item, only the sub-tab changed: checkNavigation's own
    // `away === navAway` (false === false) returns before paint() runs.
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    expect(replaceChildren).not.toHaveBeenCalled();

    // A genuine identity change is the one tick that must paint — exactly once.
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(replaceChildren).toHaveBeenCalledTimes(1);
  });

  // The ordering guard. A -> B(same item) -> C(different item) with B's answer
  // deliberately delivered LAST must leave the notice correct for C.
  it("ignores a stale recognition answer that lands after a newer one", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    // Matches the file's own `resolveAgentRun`/`resolvePoll` pattern above: a
    // no-op initial value, not `null` — a `let` reassigned only inside a
    // nested Promise executor narrows to `never` at a later read otherwise
    // (a TypeScript control-flow limitation, not a runtime concern).
    let releaseStale: () => void = () => {};
    // Without this, the test can pass vacuously: if the "/files" branch below
    // were never reached (e.g. a regression that skips sending it, or coalesces
    // it away), `releaseStale` would stay the initial no-op and the test would
    // still see the notice stand — for the wrong reason.
    let staleBranchEntered = false;
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind !== "recognise") return { kind: "related", ok: true, items: [] };
      if ((m.pageUrl ?? "").includes("/files")) {
        staleBranchEntered = true;
        await new Promise<void>((resolve) => {
          releaseStale = resolve;
        });
        return { kind: "recognition", ok: true, recognition: PR482 };
      }
      return { kind: "recognition", ok: true, recognition: PR517 };
    });
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(staleBranchEntered).toBe(true);
    expect(notice(root)).not.toBeNull();
    releaseStale();
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    expect(notice(root)).not.toBeNull();
  });

  // The failure twin of the ordering guard: a check that REJECTS after a newer
  // one already took the marker must not roll the marker back to the url it
  // replaced — the next tick would then re-ask about a url already settled.
  it("a stale check that fails after a newer one leaves the newer marker in place", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    // No-op initial value — see the identical note on `releaseStale` above.
    let failStale: (error: Error) => void = () => {};
    let staleBranchEntered = false;
    const asked: string[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind !== "recognise") return { kind: "related", ok: true, items: [] };
      asked.push(m.pageUrl ?? "");
      if ((m.pageUrl ?? "").includes("/files")) {
        staleBranchEntered = true;
        return await new Promise((_resolve, reject) => {
          failStale = reject;
        });
      }
      return { kind: "recognition", ok: true, recognition: PR517 };
    });
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(staleBranchEntered).toBe(true);
    expect(notice(root)).not.toBeNull();
    const askedBefore = asked.length;

    failStale(new Error("worker unreachable"));
    await advanceTimers(600);

    expect(asked.slice(askedBefore)).toEqual([]);
    expect(notice(root)).not.toBeNull();
  });

  // The false-notice path the response envelope exists to prevent: a storage
  // failure in the worker must not read as "you navigated away" on a page the
  // user never left.
  it("does not raise the notice when the worker could not classify the url", async () => {
    const root = await mountWatching({ "/pull/482": PR482 });
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind === "recognise") return { kind: "recognition", ok: false, reason: "server_error" };
      return { kind: "related", ok: true, items: [] };
    });
    // Same item, only the sub-tab changed — so even a successful check would not
    // notify. The failure arm must not notify either.
    window.history.pushState({}, "", "/acme/web/pull/482/files");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
  });

  // Every OTHER test in this file mounts via `mountWatching`, which awaits the
  // header settling past "Checking Nimbus…" before doing anything else — so
  // none of them ever navigates while `pinnedRecognition` is still null. This
  // one does, deliberately: the interval starts at `createPanel`, before the
  // first resolve is even sent, and `reread()` nulls the pin again for its own
  // whole round trip — both are real windows, not edge cases.
  it("does not permanently suppress the notice for a navigation that lands before the pin exists", async () => {
    let resolveHeader: (value: unknown) => void = () => {};
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") {
        return await new Promise((resolve) => {
          resolveHeader = resolve;
        });
      }
      if (m.kind === "recognise") {
        return {
          kind: "recognition",
          ok: true,
          recognition: (m.pageUrl ?? "").includes("/pull/517") ? PR517 : PR482,
        };
      }
      return { kind: "related", ok: true, items: [] };
    });
    window.history.pushState({}, "", "/acme/web/pull/482");
    await loadPanel();
    expect(headerText()).toContain("Checking Nimbus");

    // Navigate away WHILE the pin does not exist yet. Without the fix, this
    // tick marks `lastCheckedUrl` as "/pull/517" and never rolls it back
    // (there is no pin to compare against, so `away` is trivially false) —
    // burning the only check this URL will ever get.
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);

    // Let the header resolve now, for the originally pinned page (#482).
    resolveHeader(resolvedFor(PR482));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");

    // The tab is still on #517 and a pin now exists — this tick must still be
    // free to notice it. Without the fix, `lastCheckedUrl` already equals the
    // current URL from the burned check above, so this tick is a no-op and the
    // notice never appears.
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  it("re-reads on request: new header, lanes reset, nothing running", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    const impactLane = (): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');

    // Expand impact on the PINNED item before the re-read. Without this, the
    // "lanes reset" assertion below passes vacuously — a lane that was never
    // open stays "closed" whether or not reread() actually resets anything.
    const beforeReread = impactLane();
    if (beforeReread !== null) {
      beforeReread.open = true;
    }
    beforeReread?.dispatchEvent(new Event("toggle"));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    expect(impactLane()?.open).toBe(true);

    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);

    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind === "resolve") return resolvedFor(PR517);
      if (m.kind === "recognise") return { kind: "recognition", ok: true, recognition: PR517 };
      return { kind: "related", ok: true, items: [] };
    });
    const callsBeforeReread = harness.sendMessage.mock.calls.length;
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above

    expect(notice(root)).toBeNull();
    expect(headerText()).toContain("acme/web #517");
    // Scoped to calls made AFTER the re-read click: the pre-reread expand above
    // genuinely sent its own "agent-run", so an unscoped `not.toHaveBeenCalledWith`
    // would fail for the wrong reason. What "nothing running" actually claims is
    // that the re-read itself starts no run on the new item.
    const sentAfterReread = harness.sendMessage.mock.calls
      .slice(callsBeforeReread)
      .map((call) => (call[0] as { kind?: string }).kind);
    expect(sentAfterReread).not.toContain("agent-run");
    expect(impactLane()?.open).toBe(false);
  });

  // A navigation check has no button and no error state, so the next tick is the
  // only recovery there is — a failed check must not be recorded as a done one.
  it("re-checks the same url after the worker was briefly unreachable", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    let failOnce = true;
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind !== "recognise") return { kind: "related", ok: true, items: [] };
      if (failOnce) {
        failOnce = false;
        throw new Error("worker unreachable");
      }
      return { kind: "recognition", ok: true, recognition: PR517 };
    });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  // IMPORTANT 1 regression: `ok: false` means the worker could not classify the
  // URL — a check that reached no conclusion — not "nothing changed here". The
  // existing "worker unreachable" test above navigates to the SAME item, so it
  // cannot tell a burned check from a correct one: no notice is due either way.
  // This one navigates to a DIFFERENT item, so a bug here is directly
  // observable: if the first (ok:false) check is wrongly treated as completed,
  // `lastCheckedUrl` stays marked at the new URL forever and the second,
  // real answer is never even asked for.
  it("re-checks the same url after the worker answered ok:false, and still raises the notice", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    let failOnce = true;
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind !== "recognise") return { kind: "related", ok: true, items: [] };
      if (failOnce) {
        failOnce = false;
        return { kind: "recognition", ok: false, reason: "server_error" };
      }
      return { kind: "recognition", ok: true, recognition: PR517 };
    });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    expect(notice(root)).toBeNull();
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain("acme/web #482");
  });

  // clearLanePoll cancels a PENDING timer; only the generation guard can stop a
  // poll whose answer is already in flight from starting a fresh loop for the item
  // the panel has stopped describing.
  it("a poll in flight during a re-read neither repaints nor reschedules", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    // No-op initial value, not `null` — see the identical note on `releaseStale`
    // above.
    let releasePoll: (value: unknown) => void = () => {};
    const kinds: string[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      kinds.push(m.kind ?? "");
      if (m.kind === "resolve") return resolvedFor(PR517);
      if (m.kind === "recognise") return { kind: "recognition", ok: true, recognition: PR517 };
      if (m.kind === "agent-run") {
        return { kind: "agent-state", lane: "impact", state: { kind: "running", runId: "r1" } };
      }
      if (m.kind === "agent-state") {
        return await new Promise((resolve) => {
          releasePoll = resolve;
        });
      }
      return { kind: "related", ok: true, items: [] };
    });

    // Start impact on the pinned PR, then let its first poll go out and hang.
    // `el.open = true` BEFORE dispatching: attachLaneToggle swallows a toggle
    // that merely repeats the element's own starting value (see its doc
    // comment) — this is what makes the dispatch below a genuine expand.
    const impactLane = root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');
    if (impactLane !== null) {
      impactLane.open = true;
    }
    impactLane?.dispatchEvent(new Event("toggle"));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    await advanceTimers(1200); // past AGENT_POLL_MS (1000) — the poll is now awaiting
    expect(kinds).toContain("agent-state");

    // Re-read while that poll is still in flight.
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    const afterReread = kinds.length;

    releasePoll({ kind: "agent-state", lane: "impact", state: { kind: "running", runId: "r1" } });
    await advanceTimers(3000);
    expect(kinds.slice(afterReread).filter((k) => k === "agent-state")).toEqual([]);
    expect(headerText()).toContain("acme/web #517");
  });

  // Task 6 proves the view renders the generic copy for `pinnedRef: null`; this
  // proves the panel actually produces null when the pinned page had no ref.
  it("uses the generic copy when the pinned page was unrecognised", async () => {
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") {
        return {
          kind: "resolve",
          ok: true,
          recognition: { ok: false, reason: "unrecognised-path" },
          outcome: { kind: "not-indexed", fetchable: false },
        };
      }
      if (m.kind === "recognise") {
        return {
          kind: "recognition",
          ok: true,
          recognition: (m.pageUrl ?? "").includes("/pull/482")
            ? PR482
            : { ok: false, reason: "unrecognised-path" },
        };
      }
      return { kind: "related", ok: true, items: [] };
    });
    window.history.pushState({}, "", "/acme/web");
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");

    window.history.pushState({}, "", "/acme/web/pull/482");
    await advanceTimers(600);
    expect(notice(root)?.textContent).toContain(
      "This panel is still about the page you opened it on.",
    );
  });

  it("sends the NEW pinned url after a re-read", async () => {
    const root = await mountWatching({ "/pull/482": PR482, "/pull/517": PR517 });
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    const newPin = window.location.href;

    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string };
      if (m.kind === "resolve") return resolvedFor(PR517);
      if (m.kind === "recognise") return { kind: "recognition", ok: true, recognition: PR517 };
      if (m.kind === "agent-run")
        return { kind: "agent-state", lane: "impact", state: { kind: "done", brief: "b" } };
      return { kind: "related", ok: true, items: [] };
    });
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
    // `el.open = true` BEFORE dispatching — see the identical note above.
    const impactLane = root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');
    if (impactLane !== null) {
      impactLane.open = true;
    }
    impactLane?.dispatchEvent(new Event("toggle"));
    await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above

    expect(harness.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "agent-run", pageUrl: newPin }),
    );
  });

  // IMPORTANT 2: the design spec's reset test promised coverage of "lane state,
  // `chosen`, `fetchState` and `fetchSent`" — the shipped tests cover only lane
  // state and the header. If `reread()` ever dropped `fetchState = null`,
  // `paint()`'s `fetchState !== null` precedence would keep showing the OLD
  // page's fetch-in-progress header over a panel now pinned to a different
  // item; if it dropped `fetchSent = false`, `headerFrom` would force
  // `fetchable: false` on every resolve for the rest of the panel's life.
  // Neither has a dedicated test today.
  it("reread resets fetchState and fetchSent — the new page's own miss offers a fresh Fetch button", async () => {
    const missPR482 = {
      kind: "resolve",
      ok: true,
      recognition: PR482,
      outcome: { kind: "not-indexed", fetchable: true },
    };
    const missPR517 = {
      kind: "resolve",
      ok: true,
      recognition: PR517,
      outcome: { kind: "not-indexed", fetchable: true },
    };
    const timedOutFetch = {
      kind: "fetch",
      ok: false,
      recognition: PR482,
      reason: "timeout",
    };

    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") {
        return (m.pageUrl ?? "").includes("/pull/517") ? missPR517 : missPR482;
      }
      if (m.kind === "fetch") {
        return timedOutFetch;
      }
      if (m.kind === "recognise") {
        return {
          kind: "recognition",
          ok: true,
          recognition: (m.pageUrl ?? "").includes("/pull/517") ? PR517 : PR482,
        };
      }
      return { kind: "related", ok: true, items: [] };
    });

    window.history.pushState({}, "", "/acme/web/pull/482");
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");

    // Fetch on the pinned page — the first click opens the confirm preview,
    // the second (Send) confirms it. It times out — `fetchState` latches to
    // `fetch-retry`/`still-working` and `fetchSent` latches `true`, per
    // `sendFetch`'s own doc comment, for the life of THIS page.
    clickFetch(root);
    await advanceTimers(0);
    clickPreviewSend(root);
    await advanceTimers(0);
    expect(headerText()).toContain("Still working");

    // Navigate to a different item and re-read.
    window.history.pushState({}, "", "/acme/web/pull/517");
    await advanceTimers(600);
    root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    await advanceTimers(0);

    // (a) the header describes the NEW item and shows no fetch-in-progress
    // text — a stale `fetchState` would keep "Still working" (or "Fetching…")
    // as the header of a panel now pinned to a different item entirely.
    expect(headerText()).toContain("acme/web #517");
    expect(headerText()).not.toContain("Still working");
    expect(headerText()).not.toContain("Fetching");

    // (b) the Fetch affordance is available again for the new page — a stale
    // `fetchSent` would force `fetchable: false` on every resolve for the rest
    // of the panel's life.
    expect(
      root.querySelector<HTMLButtonElement>(".nimbus-related__header-state button")?.textContent,
    ).toBe("Fetch this from GitHub");
  });

  // Every async step in the panel re-checks `generation` after its await, so an
  // answer — or a failure — for the page the panel has LEFT is dropped rather
  // than painted over the page it moved on to. Each test parks one request,
  // re-reads to #517 while it is still out, then lets the stale outcome land.
  describe("answers that land after a re-read", () => {
    type Outcome = { readonly value: unknown } | { readonly error: Error };

    const unreachable: Outcome = { error: new Error("Extension context invalidated.") };

    function missOn482(fetchable: boolean): unknown {
      return {
        kind: "resolve",
        ok: true,
        recognition: PR482,
        outcome: { kind: "not-indexed", fetchable },
      };
    }

    const CAPTURE = {
      url: "https://github.com/acme/web/pull/482",
      title: "Add retry budget",
      mode: "article" as const,
      body: "Some readable body text.",
      readableFound: true,
    };

    const PREVIEW = {
      fields: [{ label: "Title", value: "Add retry budget" }],
      excerpt: "Some readable body text.",
      bodyLength: 24,
      truncated: false,
    };

    interface Route {
      /** Every message sent, in order: its kind, and its page where it names one. */
      readonly sent: readonly { readonly kind: string; readonly pageUrl: string | undefined }[];
      /** Lands the parked request's outcome. */
      settle(outcome: Outcome): void;
      /** Whether the parked request has actually gone out. */
      parked(): boolean;
    }

    /**
     * Routes the panel's traffic: `recognise` follows the url, #517 always
     * resolves as found, #482's resolves answer from `pinned` in order (the
     * last one repeating), and the `nth` (0-based) request of `hold.kind` is
     * parked until the test settles it. Anything else answers from `answers`,
     * or as an empty related list.
     */
    function route(opts: {
      readonly pinned: readonly unknown[];
      readonly hold: { readonly kind: string; readonly nth?: number };
      readonly answers?: Readonly<Record<string, unknown>>;
    }): Route {
      const sent: { kind: string; pageUrl: string | undefined }[] = [];
      const seen: Record<string, number> = {};
      let pinnedCalls = 0;
      let isParked = false;
      // No-op initial value — see the identical note on `releaseStale` above.
      let release: (outcome: Outcome) => void = () => {};
      harness.sendMessage.mockImplementation(async (message: unknown) => {
        const m = message as { kind?: string; pageUrl?: string };
        const kind = m.kind ?? "";
        sent.push({ kind, pageUrl: m.pageUrl });
        const nth = seen[kind] ?? 0;
        seen[kind] = nth + 1;
        if (kind === opts.hold.kind && nth === (opts.hold.nth ?? 0)) {
          isParked = true;
          return await new Promise((resolve, reject) => {
            release = (outcome) => {
              if ("error" in outcome) {
                reject(outcome.error);
              } else {
                resolve(outcome.value);
              }
            };
          });
        }
        const on517 = (m.pageUrl ?? "").includes("/pull/517");
        if (kind === "recognise") {
          return { kind: "recognition", ok: true, recognition: on517 ? PR517 : PR482 };
        }
        if (kind === "resolve") {
          if (on517) {
            return resolvedFor(PR517);
          }
          const answer = opts.pinned[Math.min(pinnedCalls, opts.pinned.length - 1)];
          pinnedCalls += 1;
          return answer;
        }
        return opts.answers?.[kind] ?? { kind: "related", ok: true, items: [] };
      });
      return { sent, settle: (outcome) => release(outcome), parked: () => isParked };
    }

    async function mountOn482(): Promise<ShadowRoot> {
      window.history.pushState({}, "", "/acme/web/pull/482");
      await loadPanel();
      await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
      const root = shadow();
      if (root === null) throw new Error("panel shadow root not found");
      return root;
    }

    /** Moves the tab to #517 and clicks the notice's Re-read: from here on the
     *  panel describes #517, and whatever is still out belongs to #482. */
    async function rereadTo517(root: ShadowRoot): Promise<void> {
      window.history.pushState({}, "", "/acme/web/pull/517");
      await advanceTimers(600);
      const reread = root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button");
      if (reread === null) throw new Error("the navigation notice never appeared");
      reread.click();
      await advanceTimers(0); // not flush() -- fake timers are active here, same reasoning as above
      expect(headerText()).toContain("acme/web #517");
    }

    function kindsSince(r: Route, from: number): string[] {
      return r.sent.slice(from).map((m) => m.kind);
    }

    const fetchOutcomes: [string, Outcome, string][] = [
      [
        "an answer",
        { value: { kind: "fetch", ok: false, recognition: PR482, reason: "timeout" } },
        "Still working",
      ],
      ["a failure", unreachable, "Couldn't connect to Nimbus."],
    ];

    it.each(fetchOutcomes)(
      "%s for a fetch of the page it left is dropped",
      async (_label, outcome, stale) => {
        const r = route({ pinned: [missOn482(true)], hold: { kind: "fetch" } });
        const root = await mountOn482();
        clickFetch(root);
        await advanceTimers(0);
        clickPreviewSend(root);
        await advanceTimers(0);
        expect(r.parked()).toBe(true);
        expect(headerText()).toContain("Fetching from GitHub");

        await rereadTo517(root);
        r.settle(outcome);
        await advanceTimers(0);

        expect(headerText()).toContain("acme/web #517");
        expect(headerText()).not.toContain(stale);
      },
    );

    // An answer that WOULD have gone on to send the clip (the preview is off) is
    // the costly one: it would save the page the panel already left.
    const captureOutcomes: [string, Outcome][] = [
      ["an answer", { value: { kind: "capture", ok: true, capture: CAPTURE, preview: null } }],
      ["a failure", unreachable],
    ];

    it.each(captureOutcomes)(
      "%s for a capture of the page it left is dropped",
      async (_label, outcome) => {
        const r = route({ pinned: [missOn482(false)], hold: { kind: "capture" } });
        const root = await mountOn482();
        clickCapture(root);
        await advanceTimers(0);
        expect(r.parked()).toBe(true);
        expect(headerText()).toContain("Capturing this page");

        await rereadTo517(root);
        const before = r.sent.length;
        r.settle(outcome);
        await advanceTimers(0);

        expect(kindsSince(r, before)).toEqual([]);
        expect(headerText()).toContain("acme/web #517");
        expect(root.querySelector(".nimbus-related__capture-refusal")).toBeNull();
      },
    );

    const clipOutcomes: [string, Outcome][] = [
      ["a refusal", { value: { kind: "clip", ok: false, reason: "payload_too_large" } }],
      ["a failure", unreachable],
    ];

    it.each(clipOutcomes)(
      "%s for a clip of the page it left is dropped",
      async (_label, outcome) => {
        const r = route({
          pinned: [missOn482(false)],
          hold: { kind: "clip" },
          answers: { capture: { kind: "capture", ok: true, capture: CAPTURE, preview: PREVIEW } },
        });
        const root = await mountOn482();
        clickCapture(root);
        await advanceTimers(0);
        clickPreviewSend(root);
        await advanceTimers(0);
        expect(r.parked()).toBe(true);
        expect(headerText()).toContain("Saving to Nimbus");

        await rereadTo517(root);
        const before = r.sent.length;
        r.settle(outcome);
        await advanceTimers(0);

        expect(kindsSince(r, before)).toEqual([]);
        expect(headerText()).toContain("acme/web #517");
        expect(root.querySelector(".nimbus-related__capture-refusal")).toBeNull();
      },
    );

    const relatedOutcomes: [string, Outcome][] = [
      ["an answer", { value: { kind: "related", ok: true, items: [hit] } }],
      ["a failure", unreachable],
    ];

    it.each(relatedOutcomes)(
      "%s for Related on the page it left is dropped",
      async (_label, outcome) => {
        const r = route({ pinned: [resolvedFor(PR482)], hold: { kind: "related" } });
        const root = await mountOn482();
        await advanceTimers(0);
        expect(r.parked()).toBe(true);

        await rereadTo517(root);
        await vi.waitFor(() => expect(status()).toBe("No related items found."));
        r.settle(outcome);
        await advanceTimers(0);

        expect(status()).toBe("No related items found.");
        expect(root.querySelector('details[data-lane="related"]')?.textContent).not.toContain(
          "Doc",
        );
      },
    );

    // "Check again" re-resolves the pinned page; a re-read landing while that
    // resolve is out must keep the header on the page it moved to.
    const recheckOutcomes: [string, Outcome, string][] = [
      ["an answer", { value: resolvedFor(PR482) }, "acme/web #482"],
      ["a failure", unreachable, "Couldn't connect to Nimbus."],
    ];

    it.each(recheckOutcomes)(
      "%s for a re-check of the page it left is dropped",
      async (_label, outcome, stale) => {
        const r = route({
          pinned: [missOn482(true)],
          hold: { kind: "resolve", nth: 1 },
          answers: { fetch: { kind: "fetch", ok: false, recognition: PR482, reason: "timeout" } },
        });
        const root = await mountOn482();
        clickFetch(root);
        await advanceTimers(0);
        clickPreviewSend(root);
        await advanceTimers(0);
        const checkAgain = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
          (button) => button.textContent === "Check again",
        );
        if (checkAgain === undefined) throw new Error("no Check again control");
        checkAgain.click();
        await advanceTimers(0);
        expect(r.parked()).toBe(true);

        await rereadTo517(root);
        r.settle(outcome);
        await advanceTimers(0);

        expect(headerText()).toContain("acme/web #517");
        expect(headerText()).not.toContain(stale);
      },
    );

    // A failed run for the OLD item must neither paint its failure into the new
    // item's lane nor leave that lane marked as failed — a lane that is not
    // `collapsed` never starts a run on expand, so the new item could not run.
    it("a failed agent run of the page it left leaves the new page's lane runnable", async () => {
      const r = route({
        pinned: [resolvedFor(PR482)],
        hold: { kind: "agent-run" },
        answers: {
          "agent-run": { kind: "agent-state", lane: "impact", state: { kind: "done", brief: "b" } },
        },
      });
      const root = await mountOn482();
      const impact = (): HTMLDetailsElement | null =>
        root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');
      const expandImpact = async (): Promise<void> => {
        const lane = impact();
        if (lane === null) throw new Error("impact lane not rendered");
        // `open = true` BEFORE dispatching — see the identical note above.
        lane.open = true;
        lane.dispatchEvent(new Event("toggle"));
        await advanceTimers(0);
      };
      await expandImpact();
      expect(r.parked()).toBe(true);

      await rereadTo517(root);
      r.settle(unreachable);
      await advanceTimers(0);
      expect(impact()?.textContent).not.toContain("Couldn't connect to Nimbus.");

      await expandImpact();
      expect(r.sent.filter((m) => m.kind === "agent-run").map((m) => m.pageUrl)).toEqual([
        expect.stringContaining("/pull/482"),
        expect.stringContaining("/pull/517"),
      ]);
    });
  });
});

describe("the dashboard panel", () => {
  const HOME_RESOLVE = {
    kind: "resolve",
    ok: true,
    recognition: {
      ok: true,
      product: "github",
      kind: "home",
      label: "GitHub dashboard",
      ref: "",
      resolveUrl: "https://github.com/",
    },
    outcome: { kind: "not-indexed", fetchable: false },
  };

  const PR_RESOLVE = {
    kind: "resolve",
    ok: true,
    recognition: {
      ok: true,
      product: "github",
      kind: "pr",
      label: "GitHub PR",
      ref: "acme/web #482",
      resolveUrl: "https://github.com/acme/web/pull/482",
    },
    outcome: {
      kind: "found",
      matchKind: "exact",
      item: {
        id: "github:482",
        service: "github",
        type: "pr",
        title: "Add the thing",
        url: "https://github.com/acme/web/pull/482",
        modifiedAt: 1_800_000_000_000,
      },
    },
  };

  const laneIds = (root: ShadowRoot): (string | null)[] =>
    [...root.querySelectorAll("details[data-lane]")].map((el) => el.getAttribute("data-lane"));

  it("renders the service header and the three service lanes", async () => {
    const root = await mountPanelWithResolve(HOME_RESOLVE);
    expect(headerText()).toContain("GitHub dashboard");
    expect(laneIds(root)).toEqual(["catchup", "decisions", "ownership"]);
  });

  it("shows no related lane on a dashboard", async () => {
    const root = await mountPanelWithResolve(HOME_RESOLVE);
    expect(root.querySelector('details[data-lane="related"]')).toBeNull();
  });

  it("still shows related and the item lanes on a pull request", async () => {
    const root = await mountPanelWithResolve(PR_RESOLVE);
    expect(laneIds(root)).toEqual(["related", "impact", "expert", "why"]);
  });

  // `HOME_RESOLVE` above carries no `connector` at all — the shape an older
  // gateway (no `/v1/connectors`) sends. That is `unknown`'s OTHER source (the
  // other being an unreadable answer), so the very first test in this describe
  // block is already the regression guard the brief calls out: no note, no
  // "Synced" line, three lanes — byte-identical to what this panel rendered
  // before this feature existed. It is asserted again here, explicitly, so a
  // future edit to the gate cannot silently change that fixture's meaning.
  it("an unrecognised/unreadable connector state renders ungated, with no note", async () => {
    const root = await mountPanelWithResolve(HOME_RESOLVE);
    expect(laneIds(root)).toEqual(["catchup", "decisions", "ownership"]);
    expect(headerText()).not.toContain("Synced");
    expect(headerText()).not.toMatch(/degraded|rate-limit|paused|never synced|rejected|failed/i);
  });

  it("a healthy connector renders three lanes and no note", async () => {
    const root = await mountPanelWithResolve({ ...HOME_RESOLVE, connector: { state: "healthy" } });
    expect(laneIds(root)).toEqual(["catchup", "decisions", "ownership"]);
    expect(headerText()).not.toContain("Synced");
    expect(headerText()).not.toMatch(/degraded|rate-limit|paused|never synced|rejected|failed/i);
  });

  it("an unconfigured connector renders the note and zero agent lanes", async () => {
    const root = await mountPanelWithResolve({
      ...HOME_RESOLVE,
      connector: { state: "not_configured" },
    });
    expect(laneIds(root)).toEqual([]);
    expect(headerText()).toMatch(/never synced/i);
    expect(headerText()).not.toContain("Nimbus can answer");
  });

  it("a degraded connector renders three lanes AND the caveat", async () => {
    const root = await mountPanelWithResolve({ ...HOME_RESOLVE, connector: { state: "degraded" } });
    expect(laneIds(root)).toEqual(["catchup", "decisions", "ownership"]);
    expect(headerText()).toContain("Nimbus can answer");
    expect(headerText()).toMatch(/degraded/i);
  });

  it("a degraded connector with a sync time renders the age line as well as the caveat", async () => {
    const root = await mountPanelWithResolve({
      ...HOME_RESOLVE,
      connector: { state: "degraded", lastSuccessfulSyncMs: Date.now() - 3 * 24 * 60 * 60 * 1000 },
    });
    expect(laneIds(root)).toEqual(["catchup", "decisions", "ownership"]);
    expect(headerText()).toMatch(/degraded/i);
    expect(headerText()).toMatch(/Synced .*ago/);
  });

  it("a withheld state renders no age line even when the gateway supplied a sync time", async () => {
    await mountPanelWithResolve({
      ...HOME_RESOLVE,
      connector: { state: "error", lastSuccessfulSyncMs: Date.now() - 3 * 24 * 60 * 60 * 1000 },
    });
    expect(headerText()).not.toContain("Synced");
    expect(headerText()).not.toMatch(/ago/);
  });
});

describe("the glossary lane", () => {
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #1",
    resolveUrl: "https://github.com/acme/web/pull/1",
  } as const;

  const PR_RESOLVE = {
    kind: "resolve",
    ok: true,
    recognition,
    outcome: {
      kind: "found",
      matchKind: "exact",
      item: {
        id: "i1",
        service: "github",
        type: "pr",
        title: "Add thing",
        url: "https://github.com/acme/web/pull/1",
        modifiedAt: 1_700_000_000_000,
      },
    },
  };

  const UNRECOGNISED_RESOLVE = {
    kind: "resolve",
    ok: true,
    recognition: { ok: false, reason: "unknown-host" },
  };

  /** Put a real selection on the page, the way a user would. */
  function selectText(text: string): void {
    const p = document.createElement("p");
    p.textContent = text;
    document.body.append(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  /** Hand a selection to the mounted panel, exactly as the service worker's
   *  `deliverIntent` does — by calling the intent hook on the host element. */
  function deliver(text: string, intent: "define" | "related"): void {
    applyIntent({ kind: "selection", text, intent });
  }

  function lane(root: ShadowRoot): HTMLDetailsElement | null {
    return root.querySelector<HTMLDetailsElement>('details[data-lane="glossary"]');
  }

  /** Mounts with a caller-supplied message script. NOT `mountPanelWithResolve`,
   *  which installs its own implementation and would silently replace one set
   *  here — every test below needs to script `agent-run` itself. */
  async function mountWith(
    impl: (message: Record<string, unknown>) => unknown,
  ): Promise<ShadowRoot> {
    harness.sendMessage.mockImplementation(async (message: unknown) =>
      impl(message as Record<string, unknown>),
    );
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const root = shadow();
    if (root === null) {
      throw new Error("no panel");
    }
    return root;
  }

  it("does not exist until a term does", async () => {
    const root = await mountPanelWithResolve(PR_RESOLVE);
    expect(lane(root)).toBeNull();
  });

  it("appears titled with the term when a selection is live at mount, and asks nothing", async () => {
    selectText("  idempotency   key ");
    const sent: string[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const kind = String((message as { kind?: string }).kind);
      sent.push(kind);
      return kind === "resolve" ? PR_RESOLVE : { kind: "related", ok: true, items: [] };
    });
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    const root = shadow();
    if (root === null) {
      throw new Error("no panel");
    }
    // Normalised on the way in — the title is the term, not the raw drag.
    expect(lane(root)?.querySelector("summary")?.textContent).toContain("idempotency key");
    // The mount snapshot is the convenience path: it makes the term visible,
    // it does not ask a question nobody asked.
    expect(sent).not.toContain("agent-run");
  });

  it("runs on Define, carrying the term", async () => {
    const runs: Array<Record<string, unknown>> = [];
    const root = await mountWith((msg) => {
      const kind = String(msg["kind"]);
      if (kind === "resolve") {
        return PR_RESOLVE;
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      if (kind === "agent-run") {
        runs.push(msg);
        return {
          kind: "agent-state",
          lane: "glossary",
          state: { kind: "done", brief: "A token…" },
        };
      }
      return { kind: "agent-state", lane: msg["lane"], state: { kind: "collapsed" } };
    });
    deliver("idempotency key", "define");
    await flush();

    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ lane: "glossary", term: "idempotency key" });
    // Expanded and answered, because the user asked a question.
    expect(lane(root)?.open).toBe(true);
    expect(root.textContent).toContain("A token…");
  });

  it("re-runs related on the selection without spending an agent run", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const root = await mountWith((msg) => {
      sent.push(msg);
      return String(msg["kind"]) === "resolve"
        ? PR_RESOLVE
        : { kind: "related", ok: true, items: [] };
    });
    deliver("blast radius", "related");
    await flush();

    const related = sent.filter((m) => m["kind"] === "related");
    expect(related.at(-1)?.["selection"]).toBe("blast radius");
    expect(sent.some((m) => m["kind"] === "agent-run")).toBe(false);
    // The term is visible to the panel now, so the lane is there — collapsed,
    // and unasked.
    expect(lane(root)).not.toBeNull();
    expect(lane(root)?.open).toBe(false);
  });

  // Refused, never truncated: answering about the first 128 characters of a
  // 3,000-character selection would look exactly like the feature working.
  it("refuses a passage in the lane instead of sending it", async () => {
    const sent: string[] = [];
    const root = await mountWith((msg) => {
      const kind = String(msg["kind"]);
      sent.push(kind);
      return kind === "resolve" ? PR_RESOLVE : { kind: "related", ok: true, items: [] };
    });
    deliver("x".repeat(400), "define");
    await flush();

    expect(sent).not.toContain("agent-run");
    expect(root.textContent).toContain("That's a passage, not a term");
    // No term to name, so the lane falls back to its generic title.
    expect(lane(root)?.querySelector("summary")?.textContent).toContain("Definition");
  });

  // The same fallback with NO recognised surface at all: there is no surface
  // to look an override title up under, and the lane still renders its refusal.
  it("titles a refused passage 'Definition' on a page the recogniser rejects", async () => {
    const sent: string[] = [];
    const root = await mountWith((msg) => {
      const kind = String(msg["kind"]);
      sent.push(kind);
      return kind === "resolve" ? UNRECOGNISED_RESOLVE : { kind: "related", ok: true, items: [] };
    });
    deliver("y".repeat(400), "define");
    await flush();

    expect(sent).not.toContain("agent-run");
    expect(lane(root)?.querySelector("summary")?.textContent).toContain("Definition");
    expect(lane(root)?.textContent).toContain("That's a passage, not a term");
  });

  // Two Define gestures in quick succession are one question: the in-flight
  // latch drops the second until the first has answered.
  it("a second Define while the first is still in flight sends one agent-run", async () => {
    const runs: Array<Record<string, unknown>> = [];
    let answer: (value: unknown) => void = () => {};
    const root = await mountWith((msg) => {
      const kind = String(msg["kind"]);
      if (kind === "resolve") {
        return PR_RESOLVE;
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      if (kind === "agent-run") {
        runs.push(msg);
        return new Promise((resolve) => {
          answer = resolve;
        });
      }
      return { kind: "agent-state", lane: msg["lane"], state: { kind: "collapsed" } };
    });

    deliver("idempotency key", "define");
    await flush();
    deliver("idempotency key", "define");
    await flush();
    expect(runs).toHaveLength(1);

    answer({ kind: "agent-state", lane: "glossary", state: { kind: "done", brief: "A token…" } });
    await flush();
    expect(root.textContent).toContain("A token…");
  });

  // The decision this slice turns on: glossary's input is not the page, so no
  // property of the page can withhold it.
  it("works on a page the recogniser rejects", async () => {
    const runs: Array<Record<string, unknown>> = [];
    const root = await mountWith((msg) => {
      const kind = String(msg["kind"]);
      if (kind === "resolve") {
        return UNRECOGNISED_RESOLVE;
      }
      if (kind === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      if (kind === "agent-run") {
        runs.push(msg);
        return { kind: "agent-state", lane: "glossary", state: { kind: "done", brief: "defined" } };
      }
      return { kind: "agent-state", lane: msg["lane"], state: { kind: "collapsed" } };
    });
    deliver("runbook", "define");
    await flush();

    expect(lane(root)).not.toBeNull();
    expect(runs[0]).toMatchObject({ lane: "glossary", term: "runbook" });
    // And still no page lanes, which DO depend on the page.
    expect(root.querySelector('details[data-lane="impact"]')).toBeNull();
  });
});

// The panel and any other caller of lane-input.ts must show the same lanes: the
// panel renders `visibleLanes`, so this pins that nothing in `paint()` filters,
// prepends or gates on top of it. Every case is built from the same resolve
// answer the panel is mounted with, so the expectation shares no state with it.
describe("lane list parity", () => {
  const SELECTION = "idempotency key";
  const ITEM = (id: string, kind: string) => ({
    id,
    service: "github",
    type: kind,
    title: `Item ${id}`,
    url: null,
  });

  function recognitionFor(kind: string): unknown {
    return {
      ok: true,
      product: "github",
      kind,
      label: `GitHub ${kind}`,
      ref: "acme/web #1",
      resolveUrl: "https://github.com/acme/web/x",
    };
  }

  interface Fixture {
    readonly name: string;
    readonly res: unknown;
    readonly pick: string | null;
  }

  function fixturesFor(kind: string): Fixture[] {
    const recognition = recognitionFor(kind);
    const answer = (outcome: unknown, extra: object = {}): unknown => ({
      kind: "resolve",
      ok: true,
      recognition,
      outcome,
      ...extra,
    });
    const found = {
      kind: "found",
      matchKind: "exact",
      item: { ...ITEM("a", kind), modifiedAt: 1_700_000_000_000 },
    };
    const ambiguous = {
      kind: "ambiguous",
      fetchable: false,
      truncated: false,
      candidates: [ITEM("a", kind), ITEM("b", kind)],
    };
    const notIndexed = { kind: "not-indexed", fetchable: false };
    const out: Fixture[] = [
      { name: "found", res: answer(found), pick: null },
      { name: "ambiguous, no pick", res: answer(ambiguous), pick: null },
      { name: "ambiguous, with a pick", res: answer(ambiguous), pick: "b" },
      { name: "not indexed", res: answer(notIndexed), pick: null },
      {
        name: "found, with an offered list",
        res: answer(found, { offeredLanes: ["impact", "why"] }),
        pick: null,
      },
      {
        name: "ok:false",
        res: { kind: "resolve", ok: false, recognition, reason: "server_error" },
        pick: null,
      },
      {
        name: "unrecognised",
        res: { kind: "resolve", ok: true, recognition: { ok: false, reason: "unknown-host" } },
        pick: null,
      },
    ];
    if (kind === "file") {
      out.push(
        {
          name: "file found",
          res: answer(found, { file: { kind: "found", path: "a.ts" } }),
          pick: null,
        },
        {
          name: "file miss",
          res: answer(found, { file: { kind: "miss", reason: "file_not_indexed", repo: "r" } }),
          pick: null,
        },
      );
    }
    if (kind === "home") {
      for (const state of ["healthy", "not_configured", "degraded"]) {
        out.push({
          name: `home, ${state}`,
          res: answer(notIndexed, { connector: { state } }),
          pick: null,
        });
      }
    }
    return out;
  }

  const CASES = SURFACE_KINDS.flatMap((kind) =>
    fixturesFor(kind).flatMap((fixture) =>
      [true, false].map((withTerm) => ({ kind, fixture, withTerm })),
    ),
  );

  function select(text: string): void {
    const p = document.createElement("p");
    p.textContent = text;
    document.body.append(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    window.getSelection()?.addRange(range);
  }

  test.each(CASES)("$kind / $fixture.name / term $withTerm", async ({ fixture, withTerm }) => {
    if (withTerm) {
      select(SELECTION);
    }
    const root = await mountPanelWithResolve(fixture.res);
    if (fixture.pick !== null) {
      const buttons = root.querySelectorAll<HTMLButtonElement>("button.nimbus-related__candidate");
      const index = fixture.pick === "a" ? 0 : 1;
      buttons[index]?.click();
      await flush();
    }
    // The palette's derivation (`resolvedFrom`) uses this same pair of
    // helpers; the panel must render exactly what they say.
    const inputs = laneInputsFrom(fixture.res);
    const ctx = laneContextFrom({
      shown: withPick(headerFrom(fixture.res, Date.now(), false), fixture.pick),
      recognition: inputs?.recognition ?? null,
      file: inputs?.file ?? null,
      offered: inputs?.offered ?? null,
      term: termStateFrom(withTerm ? SELECTION : null),
    });
    const rendered = [...root.querySelectorAll("details[data-lane]")]
      .map((el) => el.getAttribute("data-lane"))
      .filter((id) => id !== "related");
    expect(rendered).toEqual(visibleLanes(ctx).map((l) => l.lane));
    expect(root.querySelector('details[data-lane="related"]') !== null).toBe(showsRelated(ctx));
  });
});

describe("panel intents", () => {
  const PR = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #482",
    resolveUrl: "https://github.com/acme/web/pull/482",
    scope: "acme/web",
    origin: "https://github.com",
  } as const;
  const ITEM = {
    id: "github:acme/web#482",
    service: "github",
    type: "pr",
    title: "Add retry budget",
    url: "https://github.com/acme/web/pull/482",
    modifiedAt: 1_700_000_000_000,
  };
  const FOUND = {
    kind: "resolve",
    ok: true,
    recognition: PR,
    outcome: { kind: "found", matchKind: "exact", item: ITEM },
  };
  const AMBIGUOUS = {
    kind: "resolve",
    ok: true,
    recognition: {
      ok: true,
      product: "github",
      kind: "issue",
      label: "GitHub issue",
      ref: "acme/web #9",
      resolveUrl: "https://github.com/acme/web/issues/9",
    },
    outcome: {
      kind: "ambiguous",
      fetchable: false,
      truncated: false,
      candidates: [
        { id: "a", service: "github", type: "issue", title: "One", url: null },
        { id: "b", service: "github", type: "issue", title: "Two", url: null },
      ],
    },
  };
  const UNRECOGNISED = {
    kind: "resolve",
    ok: true,
    recognition: { ok: false, reason: "unknown-host" },
  };
  const DONE = (lane: unknown) => ({
    kind: "agent-state",
    lane,
    state: { kind: "done", brief: `Answer for ${String(lane)}` },
  });

  type Msg = Record<string, unknown>;
  interface Answers {
    readonly resolve?: (m: Msg) => unknown;
    readonly agentRun?: (m: Msg) => unknown;
    readonly agentState?: (m: Msg) => unknown;
    readonly recognise?: (m: Msg) => unknown;
  }

  /** The recogniser's answer for a URL: `/pull/<n>` (and any sub-tab under it)
   *  is PR #n, so a sub-tab is the same item and another number is not. */
  function recogniseByUrl(m: Msg): unknown {
    const n = /\/pull\/(\d+)/.exec(String(m["pageUrl"]))?.[1];
    const recognition =
      n === undefined
        ? { ok: false, reason: "unknown-host" }
        : {
            ...PR,
            ref: `acme/web #${n}`,
            resolveUrl: `https://github.com/acme/web/pull/${n}`,
          };
    return { kind: "recognition", ok: true, recognition };
  }

  /** Script every message kind the panel sends, recording each in `sent`. */
  function script(answers: Answers = {}): Msg[] {
    const sent: Msg[] = [];
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as Msg;
      sent.push(m);
      switch (m["kind"]) {
        case "resolve":
          return answers.resolve === undefined ? FOUND : answers.resolve(m);
        case "agent-run":
          return answers.agentRun === undefined ? DONE(m["lane"]) : answers.agentRun(m);
        case "related":
          return { kind: "related", ok: true, items: [] };
        case "deploy-preflight":
          return { kind: "deploy-preflight", ok: false, reason: "unreachable" };
        case "recognise":
          return (answers.recognise ?? recogniseByUrl)(m);
        case "agent-state":
          if (answers.agentState !== undefined) {
            return answers.agentState(m);
          }
          return { kind: "agent-state", lane: m["lane"], state: { kind: "collapsed" } };
        default:
          return { kind: "agent-state", lane: m["lane"], state: { kind: "collapsed" } };
      }
    });
    return sent;
  }

  /** A resolve held open until the test releases it. */
  function heldResolve(answer: unknown = FOUND): {
    readonly resolve: () => Promise<unknown>;
    readonly release: () => void;
  } {
    let release: () => void = () => undefined;
    return {
      resolve: () =>
        new Promise((r) => {
          release = () => r(answer);
        }),
      release: () => release(),
    };
  }

  const ofKind = (sent: Msg[], kind: string): Msg[] => sent.filter((m) => m["kind"] === kind);

  async function settled(): Promise<ShadowRoot> {
    await loadPanel();
    await vi.waitFor(() => {
      expect(headerText()).not.toContain("Checking Nimbus");
    });
    await flush();
    const root = shadow();
    if (root === null) {
      throw new Error("no panel");
    }
    return root;
  }

  /** The class of whatever holds focus inside the panel's shadow root. */
  function focused(): string {
    return shadow()?.activeElement?.className ?? "(nothing)";
  }

  function focusedLane(): string | null | undefined {
    return shadow()?.activeElement?.closest("[data-lane]")?.getAttribute("data-lane");
  }

  beforeEach(() => {
    window.history.pushState({}, "", "/acme/web/pull/482");
  });

  it("a lane intent on a fresh mount waits for the resolve, then runs exactly once", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(0);

    held.release();
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(1);
    expect(ofKind(sent, "agent-run")[0]).toMatchObject({ lane: "impact" });
  });

  it("two lane intents before the resolve: only the second runs", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    applyIntent({ kind: "lane", lane: "why" });
    held.release();
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    await flush();
    expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["why"]);
  });

  it("a lane the roster does not offer runs nothing and focuses the header", async () => {
    const sent = script({ resolve: () => ({ ...FOUND, offeredLanes: ["why"] }) });
    const root = await settled();
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(0);
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(focused()).toBe("nimbus-related__heading");
  });

  it("a lane intent for a failed lane asks again, once", async () => {
    const sent = script({
      agentRun: (m) =>
        ofKind(sent, "agent-run").length === 1
          ? {
              kind: "agent-state",
              lane: m["lane"],
              state: { kind: "failed", reason: "server_error" },
            }
          : DONE(m["lane"]),
    });
    const root = await settled();
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(1);
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(2);
    expect(root.textContent).toContain("Answer for impact");
  });

  it("a lane intent for a lane already done sends no agent-run, and expands it", async () => {
    const sent = script();
    const root = await settled();
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    const lane = (): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>('details[data-lane="impact"]');
    // The user collapses it; the palette's intent re-expands without re-asking.
    lane()?.querySelector("summary")?.click();
    await flush();
    expect(lane()?.open).toBe(false);
    applyIntent({ kind: "lane", lane: "impact" });
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(1);
    expect(lane()?.open).toBe(true);
  });

  it("a stale pin re-reads first, then runs the define on the NEW page with the new term", async () => {
    const sent = script();
    await settled();
    window.history.pushState({}, "", "/acme/web/pull/517");
    applyIntent({ kind: "selection", text: "widget", intent: "define" });
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    await flush();
    expect(String(ofKind(sent, "resolve").at(-1)?.["pageUrl"])).toMatch(/\/pull\/517$/);
    const run = ofKind(sent, "agent-run")[0];
    expect(run).toMatchObject({ lane: "glossary", term: "widget" });
    expect(String(run?.["pageUrl"])).toMatch(/\/pull\/517$/);
    // The term survived the re-read: the lane is there and answered.
    expect(shadow()?.textContent).toContain("Answer for glossary");
  });

  it("a fragment-only change is the same page: the intent applies with no new resolve", async () => {
    const sent = script();
    const root = await settled();
    applyIntent({ kind: "selection", text: "alpha", intent: "define" });
    await flush();
    window.history.pushState({}, "", "/acme/web/pull/482#issuecomment-1");
    applyIntent({ kind: "lane", lane: "why" });
    await flush();
    expect(ofKind(sent, "resolve")).toHaveLength(1);
    expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["glossary", "why"]);
    // Nothing was reset: the term's lane and its answer are still there.
    expect(root.querySelector('details[data-lane="glossary"]')).not.toBeNull();
    expect(root.textContent).toContain("Answer for glossary");
  });

  describe("a stale pin compares items, not URLs", () => {
    const lane = (root: ShadowRoot, id: string): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>(`details[data-lane="${id}"]`);

    it("a same-item sub-tab move applies a menu Define directly: no re-read, the open lane kept", async () => {
      const sent = script();
      const root = await settled();
      applyIntent({ kind: "lane", lane: "why" });
      await flush();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "selection", text: "widget", intent: "define" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(2));
      await flush();
      expect(ofKind(sent, "resolve")).toHaveLength(1);
      expect(String(ofKind(sent, "recognise").at(-1)?.["pageUrl"])).toMatch(/\/pull\/482\/files$/);
      expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["why", "glossary"]);
      // Answered about the pinned page, which is the same item.
      expect(String(ofKind(sent, "agent-run")[1]?.["pageUrl"])).toMatch(/\/pull\/482$/);
      expect(lane(root, "why")?.open).toBe(true);
      expect(root.textContent).toContain("Answer for why");
      expect(root.textContent).toContain("Answer for glossary");
    });

    it("a same-item sub-tab move applies a palette lane intent directly: lanes and term kept", async () => {
      const sent = script();
      const root = await settled();
      applyIntent({ kind: "selection", text: "alpha", intent: "define" });
      await flush();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(2));
      await flush();
      expect(ofKind(sent, "resolve")).toHaveLength(1);
      expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["glossary", "why"]);
      expect(lane(root, "glossary")?.querySelector("summary")?.textContent).toContain("alpha");
      expect(root.textContent).toContain("Answer for glossary");
    });

    it("a same-item move keeps the candidate the user picked", async () => {
      const sent = script({
        resolve: () => AMBIGUOUS,
        recognise: () => ({ kind: "recognition", ok: true, recognition: AMBIGUOUS.recognition }),
      });
      const root = await settled();
      root.querySelector<HTMLButtonElement>("button.nimbus-related__candidate")?.click();
      await flush();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "related" });
      await vi.waitFor(() => expect(ofKind(sent, "recognise").length).toBeGreaterThan(0));
      await flush();
      expect(ofKind(sent, "resolve")).toHaveLength(1);
      expect((callHook(PANEL_STATE_HOOK) as { chosenId: unknown }).chosenId).toBe("a");
      expect(focusedLane()).toBe("related");
    });

    it("a different item at a new path re-reads, then runs against the new page", async () => {
      const sent = script({
        recognise: () => ({
          kind: "recognition",
          ok: true,
          recognition: { ...PR, ref: "acme/web #517" },
        }),
      });
      await settled();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
      expect(ofKind(sent, "resolve")).toHaveLength(2);
      expect(String(ofKind(sent, "agent-run")[0]?.["pageUrl"])).toMatch(/\/pull\/482\/files$/);
    });

    it.each([
      [
        "answers ok:false",
        () => ({ kind: "recognition", ok: false, reason: "server_error" }) as unknown,
      ],
      [
        "rejects",
        (): unknown => {
          throw new Error("worker gone");
        },
      ],
    ])("a recognise that %s re-reads", async (_label, recognise) => {
      const sent = script({ recognise });
      await settled();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
      expect(ofKind(sent, "resolve")).toHaveLength(2);
      expect(String(ofKind(sent, "resolve")[1]?.["pageUrl"])).toMatch(/\/pull\/482\/files$/);
    });

    it("a newer intent while the recognise is out wins: only it runs", async () => {
      const releases: Array<() => void> = [];
      const sent = script({
        recognise: (m) =>
          new Promise((r) => {
            releases.push(() => r(recogniseByUrl(m)));
          }),
      });
      await settled();
      window.history.pushState({}, "", "/acme/web/pull/482/files");
      applyIntent({ kind: "lane", lane: "impact" });
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(releases.length).toBeGreaterThanOrEqual(2));
      for (const release of releases) {
        release();
      }
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
      await flush();
      expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["why"]);
      expect(ofKind(sent, "resolve")).toHaveLength(1);
    });
  });

  it("a parked intent is released when the resolve send fails: the header takes focus and nothing runs", async () => {
    const sent = script({
      resolve: () => {
        throw new Error("worker gone");
      },
    });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    await vi.waitFor(() => expect(headerText()).toContain("Couldn't connect to Nimbus."));
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(0);
    expect(focused()).toBe("nimbus-related__heading");
  });

  it("a parked lane intent, then a Define before the resolve: only the glossary runs", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    applyIntent({ kind: "selection", text: "widget", intent: "define" });
    held.release();
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    await flush();
    expect(ofKind(sent, "agent-run").map((m) => m["lane"])).toEqual(["glossary"]);
  });

  it("with the URL changed after mount, a lane intent re-resolves and runs against the new page", async () => {
    const sent = script();
    await settled();
    expect(ofKind(sent, "resolve")).toHaveLength(1);
    window.history.pushState({}, "", "/acme/web/pull/517");
    applyIntent({ kind: "lane", lane: "why" });
    await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
    expect(ofKind(sent, "resolve")).toHaveLength(2);
    expect(String(ofKind(sent, "resolve")[1]?.["pageUrl"])).toMatch(/\/pull\/517$/);
    expect(String(ofKind(sent, "agent-run")[0]?.["pageUrl"])).toMatch(/\/pull\/517$/);
  });

  // The race since C2.5: mount's own selection-less related request could land
  // after the menu's, and overwrite it.
  it("a related selection into a fresh mount: the last related request carries the selection", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "selection", text: "blast radius", intent: "related" });
    held.release();
    await vi.waitFor(() => expect(ofKind(sent, "related").length).toBeGreaterThanOrEqual(2));
    await flush();
    expect(ofKind(sent, "related").at(-1)?.["selection"]).toBe("blast radius");
    expect(ofKind(sent, "agent-run")).toHaveLength(0);
  });

  it("a re-read drops the related selection along with the rest of the old page", async () => {
    const sent = script();
    await settled();
    applyIntent({ kind: "selection", text: "blast radius", intent: "related" });
    await flush();
    window.history.pushState({}, "", "/acme/web/pull/517");
    applyIntent({ kind: "related" });
    await vi.waitFor(() => expect(ofKind(sent, "resolve")).toHaveLength(2));
    await flush();
    expect(ofKind(sent, "related").at(-1)?.["selection"]).not.toBe("blast radius");
  });

  describe("Is this resource still used?", () => {
    const REF = "arn:aws:s3:::legacy";
    const CANT = "Nimbus can't answer “still used?” here";
    const OFFERING = (lanes: readonly string[]) => ({
      kind: "resolve",
      ok: true,
      recognition: { ok: false, reason: "unknown-host" },
      outcome: { kind: "not-indexed", fetchable: false },
      offeredLanes: lanes,
    });
    const janitor = (root: ShadowRoot | null): HTMLDetailsElement | null =>
      root?.querySelector<HTMLDetailsElement>('details[data-lane="janitor"]') ?? null;
    const stillUsed = (text: string) => ({ kind: "selection", text, intent: "still-used" });
    const runs = (sent: Msg[]) => ofKind(sent, "agent-run");
    /** A typed janitor answer naming one teammate — the janitor's prose is never shown. */
    const toldBy = (who: string) => ({
      kind: "done",
      brief: "",
      findings: {
        kind: "janitor",
        query: { idleDays: 30 },
        idle: false,
        proposalSuppressed: false,
        peersClear: 0,
        peersTouched: [{ who, lastSeenDaysAgo: 2 }],
      },
    });

    beforeEach(() => {
      window.history.pushState({}, "", "/console/s3");
    });

    it("waits for the header, then asks once with the ref", async () => {
      const held = heldResolve(OFFERING(["glossary", "janitor"]));
      const sent = script({ resolve: held.resolve });
      await loadPanel();
      applyIntent(stillUsed(REF));
      await flush();
      expect(runs(sent)).toHaveLength(0);
      held.release();
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      await flush();
      expect(runs(sent)).toHaveLength(1);
      expect(runs(sent)[0]).toMatchObject({ lane: "janitor", resourceRef: REF });
      expect(runs(sent)[0]).not.toHaveProperty("term");
      expect(janitor(shadow())?.open).toBe(true);
      expect(janitor(shadow())?.querySelector("summary")?.textContent).toContain(
        `Is “${REF}” still used?`,
      );
      expect(focusedLane()).toBe("janitor");
    });

    // A fresh mount snapshots the live selection as a term; asking "still used?"
    // about that same selection must not leave a Definition lane beside it.
    it("shows no glossary lane for the same live selection", async () => {
      const sel = vi.spyOn(window, "getSelection").mockReturnValue({
        toString: () => REF,
      } as unknown as Selection);
      script({ resolve: () => OFFERING(["glossary", "janitor"]) });
      await loadPanel();
      sel.mockRestore();
      applyIntent(stillUsed(REF));
      await vi.waitFor(() => expect(janitor(shadow())).not.toBeNull());
      expect(shadow()?.querySelector('[data-lane="glossary"]')).toBeNull();
    });

    it("says it can't answer when the roster does not offer it, and sends nothing", async () => {
      const sent = script({ resolve: () => OFFERING(["glossary"]) });
      const root = await settled();
      applyIntent(stillUsed(REF));
      await flush();
      expect(runs(sent)).toHaveLength(0);
      expect(janitor(root)).toBeNull();
      expect(shadow()?.textContent).toContain(CANT);
      // Focus lands on the line itself, so a screen reader reads it out.
      expect(shadow()?.activeElement?.classList.contains("nimbus-panel__notice")).toBe(true);
    });

    // Another lane's poll repaints the panel while the notice holds focus: the
    // repaint replaces the notice, and focus must follow it, not fall out of the panel.
    it("keeps focus on the notice across another lane's repaint", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const sent = script({
          resolve: () => OFFERING(["glossary"]),
          agentRun: () => ({
            kind: "agent-state",
            lane: "glossary",
            state: { kind: "running", runId: "rg" },
          }),
          agentState: () => ({
            kind: "agent-state",
            lane: "glossary",
            state: { kind: "running", runId: "rg" },
          }),
        });
        await settled();
        applyIntent({ kind: "selection", text: "canary", intent: "define" });
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
        applyIntent(stillUsed(REF));
        await flush();
        expect(shadow()?.activeElement?.classList.contains("nimbus-panel__notice")).toBe(true);
        const polls = ofKind(sent, "agent-state").length;
        await vi.advanceTimersByTimeAsync(3_000);
        expect(ofKind(sent, "agent-state").length).toBeGreaterThan(polls);
        expect(shadow()?.activeElement?.classList.contains("nimbus-panel__notice")).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    // The gateway's prose is CLI copy ("Consider cleanup."); with no typed answer
    // the lane says where to read one instead.
    it("never shows the gateway's cleanup prose when the typed answer is missing", async () => {
      const sent = script({
        resolve: () => OFFERING(["janitor"]),
        agentRun: () => ({
          kind: "agent-state",
          lane: "janitor",
          state: { kind: "done", brief: "Idle ≥ 30d across 1 peer(s). Consider cleanup." },
        }),
      });
      await settled();
      applyIntent(stillUsed(REF));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      await flush();
      expect(janitor(shadow())?.textContent).not.toContain("Consider cleanup");
      expect(janitor(shadow())?.textContent).toContain("can't show");
    });

    // A snapshot term on a fresh mount, and the still-used gesture arriving while
    // the header still loads: no Definition lane may flash up meanwhile.
    it("shows no glossary lane while the header loads either", async () => {
      const sel = vi.spyOn(window, "getSelection").mockReturnValue({
        toString: () => REF,
      } as unknown as Selection);
      const held = heldResolve(OFFERING(["glossary", "janitor"]));
      script({ resolve: held.resolve });
      await loadPanel();
      sel.mockRestore();
      applyIntent(stillUsed(REF));
      await flush();
      expect(shadow()?.querySelector('[data-lane="glossary"]')).toBeNull();
      held.release();
      await vi.waitFor(() => expect(janitor(shadow())).not.toBeNull());
      expect(shadow()?.querySelector('[data-lane="glossary"]')).toBeNull();
    });

    // A poll for ref A is already out when the user asks about B: A's late poll
    // answer must not land on B's lane.
    it("drops a poll answer for a ref that moved on while it was in flight", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let releasePoll: (v: unknown) => void = () => undefined;
        const sent = script({
          resolve: () => OFFERING(["janitor"]),
          agentRun: (m) => ({
            kind: "agent-state",
            lane: "janitor",
            state: { kind: "running", runId: `run-${String(m["resourceRef"])}` },
          }),
          agentState: (m) =>
            m["resourceRef"] === "i-0aaa111"
              ? new Promise((r) => {
                  releasePoll = r;
                })
              : {
                  kind: "agent-state",
                  lane: "janitor",
                  state: { kind: "running", runId: "run-B" },
                },
        });
        await settled();
        applyIntent(stillUsed("i-0aaa111"));
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
        await vi.waitFor(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
          expect(ofKind(sent, "agent-state").some((m) => m["resourceRef"] === "i-0aaa111")).toBe(
            true,
          );
        });
        applyIntent(stillUsed("i-0bbb222"));
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(2));
        releasePoll({ kind: "agent-state", lane: "janitor", state: toldBy("LATE A") });
        await flush();
        await flush();
        const lane = janitor(shadow());
        expect(lane?.querySelector("summary")?.textContent).toContain("i-0bbb222");
        expect(lane?.textContent).not.toContain("LATE A");
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ["the roster could not be read", () => ({ ...OFFERING([]), offeredLanes: undefined })],
      [
        "the browser is not paired",
        () => ({ kind: "resolve", ok: false, recognition: PR, reason: "not_paired" }),
      ],
    ])("says so too when %s", async (_label, answer) => {
      const sent = script({ resolve: answer });
      await settled();
      applyIntent(stillUsed(REF));
      await flush();
      expect(runs(sent)).toHaveLength(0);
      expect(shadow()?.textContent).toContain(CANT);
    });

    it("renders the refusal for something that isn't an id, and sends nothing", async () => {
      const sent = script({ resolve: () => OFFERING(["janitor"]) });
      await settled();
      applyIntent(stillUsed("my bucket"));
      await vi.waitFor(() => expect(janitor(shadow())).not.toBeNull());
      expect(runs(sent)).toHaveLength(0);
      expect(janitor(shadow())?.textContent).toContain("That isn't a resource id");
    });

    it("re-asking the same answered ref expands it without a second run", async () => {
      const sent = script({ resolve: () => OFFERING(["janitor"]) });
      await settled();
      applyIntent(stillUsed(REF));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      await flush();
      applyIntent(stillUsed(REF));
      await flush();
      expect(runs(sent)).toHaveLength(1);
    });

    // The run for ref A is still out when the user asks about ref B: A's answer
    // must never paint under B's title, and B gets its own run.
    it("a second ref supersedes one still in flight", async () => {
      let releaseA: (v: unknown) => void = () => undefined;
      const sent = script({
        resolve: () => OFFERING(["janitor"]),
        agentRun: (m) =>
          m["resourceRef"] === "i-0aaa111"
            ? new Promise((r) => {
                releaseA = r;
              })
            : {
                kind: "agent-state",
                lane: "janitor",
                state: toldBy("Answer for B"),
              },
      });
      await settled();
      applyIntent(stillUsed("i-0aaa111"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      applyIntent(stillUsed("i-0bbb222"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(2));
      await flush();
      releaseA({
        kind: "agent-state",
        lane: "janitor",
        state: toldBy("Answer for A"),
      });
      await flush();
      await flush();
      const lane = janitor(shadow());
      expect(lane?.querySelector("summary")?.textContent).toContain("i-0bbb222");
      expect(lane?.textContent).toContain("Answer for B");
      expect(lane?.textContent).not.toContain("Answer for A");
      expect(runs(sent).map((m) => m["resourceRef"])).toEqual(["i-0aaa111", "i-0bbb222"]);
    });

    // A running, polling ref A, then an invalid selection B: no poll may go out
    // without a ref (the worker would answer no_resource), and A's loop stops.
    it("a refused ref stops the previous ref's polling", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const sent = script({
          resolve: () => OFFERING(["janitor"]),
          agentRun: () => ({
            kind: "agent-state",
            lane: "janitor",
            state: { kind: "running", runId: "rA" },
          }),
        });
        await settled();
        applyIntent(stillUsed("i-0aaa111"));
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
        await flush();
        applyIntent(stillUsed("my bucket"));
        await flush();
        const before = ofKind(sent, "agent-state").length;
        await vi.advanceTimersByTimeAsync(10_000);
        const polls = ofKind(sent, "agent-state")
          .slice(before)
          .filter((m) => m["lane"] === "janitor");
        expect(polls).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    // A definition the user ASKED for is not a mount snapshot: still-used must not
    // wipe it, and must never leave its poll asking with no term.
    it("keeps a definition the user asked for, and its poll keeps its term", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const sent = script({
          resolve: () => OFFERING(["glossary", "janitor"]),
          agentRun: (m) => ({
            kind: "agent-state",
            lane: m["lane"],
            state: { kind: "running", runId: `r-${String(m["lane"])}` },
          }),
        });
        await settled();
        applyIntent({ kind: "selection", text: "canary", intent: "define" });
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
        applyIntent(stillUsed(REF));
        await vi.waitFor(() => expect(runs(sent)).toHaveLength(2));
        await vi.advanceTimersByTimeAsync(5_000);
        const glossaryPolls = ofKind(sent, "agent-state").filter((m) => m["lane"] === "glossary");
        expect(glossaryPolls.length).toBeGreaterThan(0);
        expect(glossaryPolls.every((m) => m["term"] === "canary")).toBe(true);
        expect(shadow()?.querySelector('[data-lane="glossary"]')).not.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    // Superseded while the header loads: the withdrawn ask must not surface later.
    it("a still-used superseded before the header lands leaves no janitor lane", async () => {
      const held = heldResolve(OFFERING(["glossary", "janitor"]));
      const sent = script({ resolve: held.resolve });
      await loadPanel();
      applyIntent(stillUsed(REF));
      applyIntent({ kind: "selection", text: "canary", intent: "related" });
      held.release();
      await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
      await flush();
      expect(janitor(shadow())).toBeNull();
      expect(runs(sent).filter((m) => m["lane"] === "janitor")).toHaveLength(0);
    });

    // A → B → A: the first A's late answer must not land on the second A's lane —
    // a sequence, not a ref comparison, is what guarantees that.
    it("asking A, then B, then A again ignores the first A's late answer", async () => {
      const releases: Array<(v: unknown) => void> = [];
      const sent = script({
        resolve: () => OFFERING(["janitor"]),
        agentRun: () =>
          new Promise((r) => {
            releases.push(r);
          }),
      });
      await settled();
      applyIntent(stillUsed("i-0aaa111"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(1));
      applyIntent(stillUsed("i-0bbb222"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(2));
      applyIntent(stillUsed("i-0aaa111"));
      await vi.waitFor(() => expect(runs(sent)).toHaveLength(3));
      releases[0]?.({
        kind: "agent-state",
        lane: "janitor",
        state: toldBy("FIRST A"),
      });
      await flush();
      await flush();
      expect(janitor(shadow())?.textContent).not.toContain("FIRST A");
      releases[2]?.({
        kind: "agent-state",
        lane: "janitor",
        state: toldBy("SECOND A"),
      });
      await flush();
      await flush();
      expect(janitor(shadow())?.textContent).toContain("SECOND A");
    });

    it("a single-page-app navigation clears it", async () => {
      window.history.pushState({}, "", "/acme/web/pull/482");
      const sent = script({ resolve: () => ({ ...FOUND, offeredLanes: ["why", "janitor"] }) });
      await settled();
      applyIntent(stillUsed(REF));
      await vi.waitFor(() => expect(janitor(shadow())).not.toBeNull());
      window.history.pushState({}, "", "/acme/web/pull/517");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "resolve")).toHaveLength(2));
      await flush();
      expect(janitor(shadow())).toBeNull();
    });
  });

  describe("a summoned lane", () => {
    const UNRECOGNISED_OFFERING = (lanes: readonly string[]) => ({
      ...UNRECOGNISED,
      outcome: { kind: "not-indexed", fetchable: false },
      offeredLanes: lanes,
    });
    const huddle = (root: ShadowRoot): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>('details[data-lane="huddle"]');

    it("is not rendered until summoned", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      script({ resolve: () => UNRECOGNISED_OFFERING(["glossary", "huddle"]) });
      const root = await settled();
      expect(huddle(root)).toBeNull();
    });

    it("on a page no recogniser knows: summoning expands it and asks once", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      const sent = script({ resolve: () => UNRECOGNISED_OFFERING(["glossary", "huddle"]) });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "huddle" });
      await vi.waitFor(() => expect(ofKind(sent, "agent-run")).toHaveLength(1));
      expect(ofKind(sent, "agent-run")[0]).toMatchObject({ lane: "huddle" });
      expect(ofKind(sent, "agent-run")[0]).not.toHaveProperty("itemId");
      expect(huddle(root)?.open).toBe(true);
      expect(huddle(root)?.querySelector("summary")?.textContent).toContain(
        "What has my team been doing?",
      );
      expect(focusedLane()).toBe("huddle");
    });

    it("a gateway that does not offer it: summoning runs nothing", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      const sent = script({ resolve: () => UNRECOGNISED_OFFERING(["glossary"]) });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "huddle" });
      await flush();
      expect(ofKind(sent, "agent-run")).toHaveLength(0);
      expect(huddle(root)).toBeNull();
    });

    // The guard on the other side of the same rule: a PAGE lane is never summoned.
    it("a page lane intent on an unrecognised page expands nothing", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      const sent = script({ resolve: () => UNRECOGNISED_OFFERING(["impact", "huddle"]) });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "impact" });
      await flush();
      expect(ofKind(sent, "agent-run")).toHaveLength(0);
      expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    });

    it("a single-page-app navigation clears it, like a term", async () => {
      const sent = script({
        resolve: () => ({ ...FOUND, offeredLanes: ["why", "huddle"] }),
      });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "huddle" });
      await vi.waitFor(() => expect(huddle(root)).not.toBeNull());
      window.history.pushState({}, "", "/acme/web/pull/517");
      applyIntent({ kind: "lane", lane: "why" });
      await vi.waitFor(() => expect(ofKind(sent, "resolve")).toHaveLength(2));
      await flush();
      expect(huddle(shadow() as ShadowRoot)).toBeNull();
    });

    it("closing the panel forgets it", async () => {
      window.history.pushState({}, "", "/wiki/runbooks");
      script({ resolve: () => UNRECOGNISED_OFFERING(["huddle"]) });
      const root = await settled();
      applyIntent({ kind: "lane", lane: "huddle" });
      await vi.waitFor(() => expect(huddle(root)).not.toBeNull());
      callHook("__nimbusClose");
      await flush();
      const reopened = await settled();
      expect(huddle(reopened)).toBeNull();
    });
  });

  it("teardown with a parked intent, then the resolve settling, sends nothing", async () => {
    const held = heldResolve();
    const sent = script({ resolve: held.resolve });
    await loadPanel();
    applyIntent({ kind: "lane", lane: "impact" });
    callHook("__nimbusClose");
    held.release();
    await flush();
    await flush();
    expect(ofKind(sent, "agent-run")).toHaveLength(0);
  });

  it("a selection/define into an open panel runs glossary with the new term, expanded", async () => {
    const sent = script();
    const root = await settled();
    applyIntent({ kind: "selection", text: "alpha", intent: "define" });
    await flush();
    const glossary = (): HTMLDetailsElement | null =>
      root.querySelector<HTMLDetailsElement>('details[data-lane="glossary"]');
    glossary()?.querySelector("summary")?.click();
    await flush();
    expect(glossary()?.open).toBe(false);
    applyIntent({ kind: "selection", text: "beta", intent: "define" });
    await flush();
    expect(ofKind(sent, "agent-run").map((m) => m["term"])).toEqual(["alpha", "beta"]);
    expect(glossary()?.open).toBe(true);
    expect(glossary()?.querySelector("summary")?.textContent).toContain("beta");
  });

  describe("focus", () => {
    it("a lane intent focuses that lane's summary, and keeps it through the answer's repaint", async () => {
      script();
      await settled();
      applyIntent({ kind: "lane", lane: "impact" });
      await flush();
      expect(shadow()?.textContent).toContain("Answer for impact");
      expect(focused()).toBe("nimbus-related__lane-title");
      expect(focusedLane()).toBe("impact");
    });

    it("a define focuses the glossary lane's summary", async () => {
      script();
      await settled();
      applyIntent({ kind: "selection", text: "widget", intent: "define" });
      await flush();
      expect(focused()).toBe("nimbus-related__lane-title");
      expect(focusedLane()).toBe("glossary");
    });

    it("related focuses Related's summary", async () => {
      script();
      await settled();
      applyIntent({ kind: "related" });
      expect(focused()).toBe("nimbus-related__lane-title");
      expect(focusedLane()).toBe("related");
    });

    it("candidates focuses the first candidate button", async () => {
      script({ resolve: () => AMBIGUOUS });
      await settled();
      applyIntent({ kind: "candidates" });
      expect(focused()).toBe("nimbus-related__candidate");
      expect(shadow()?.activeElement?.textContent).toContain("One");
    });

    it("candidates with no list falls back to the header", async () => {
      script();
      await settled();
      applyIntent({ kind: "candidates" });
      expect(focused()).toBe("nimbus-related__heading");
    });

    it("deploy focuses the section heading and scrolls it into view", async () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      script();
      const root = await settled();
      await vi.waitFor(() => expect(root.querySelector(".nimbus-deploy__title")).not.toBeNull());
      applyIntent({ kind: "deploy" });
      expect(focused()).toBe("nimbus-deploy__title");
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.contexts[0]).toBe(root.querySelector(".nimbus-deploy__title"));
    });

    // Parked on a fresh mount: released after the header's paint, and the
    // related answer's repaint that follows must not throw focus away.
    it("a parked candidates intent keeps focus on its button through the related repaint", async () => {
      const held = heldResolve(AMBIGUOUS);
      const sent = script({ resolve: held.resolve });
      await loadPanel();
      applyIntent({ kind: "candidates" });
      held.release();
      await vi.waitFor(() => expect(ofKind(sent, "related")).toHaveLength(1));
      await flush();
      expect(focused()).toBe("nimbus-related__candidate");
      expect(shadow()?.activeElement?.textContent).toContain("One");
    });

    it("a parked deploy intent keeps focus on the section heading through the related repaint", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      const held = heldResolve();
      const sent = script({ resolve: held.resolve });
      await loadPanel();
      applyIntent({ kind: "deploy" });
      held.release();
      await vi.waitFor(() => expect(ofKind(sent, "related")).toHaveLength(1));
      await flush();
      expect(focused()).toBe("nimbus-deploy__title");
    });

    it("deploy on a surface without the section falls back to the header", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      script({ resolve: () => UNRECOGNISED });
      await settled();
      applyIntent({ kind: "deploy" });
      expect(focused()).toBe("nimbus-related__heading");
    });
  });

  describe("the state hook", () => {
    it("reports the pinned URL and recognition, and the candidate the user picked", async () => {
      script({ resolve: () => AMBIGUOUS });
      const root = await settled();
      expect(callHook(PANEL_STATE_HOOK)).toEqual({
        pinnedUrl: window.location.href,
        pinnedRecognition: AMBIGUOUS.recognition,
        chosenId: null,
      });
      root.querySelector<HTMLButtonElement>("button.nimbus-related__candidate")?.click();
      await flush();
      expect(callHook(PANEL_STATE_HOOK)).toEqual({
        pinnedUrl: window.location.href,
        pinnedRecognition: AMBIGUOUS.recognition,
        chosenId: "a",
      });
    });

    it("reports a null recognition before the resolve lands", async () => {
      const held = heldResolve();
      script({ resolve: held.resolve });
      await loadPanel();
      expect(
        (callHook(PANEL_STATE_HOOK) as { pinnedRecognition: unknown }).pinnedRecognition,
      ).toBeNull();
      held.release();
    });
  });
});

describe("the panel body's five permanent hosts (Phase 1.1, N8.1, N8.2)", () => {
  const PR482 = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #482",
    resolveUrl: "https://github.com/acme/web/pull/482",
    scope: "acme/web",
    origin: "https://github.com",
  };
  const ISSUE = {
    ok: true,
    product: "github",
    kind: "issue",
    label: "GitHub issue",
    ref: "acme/web #9",
    resolveUrl: "https://github.com/acme/web/issues/9",
  };
  const INCIDENT = {
    ok: true,
    product: "pagerduty",
    kind: "incident",
    label: "PagerDuty incident",
    ref: "Q1ABC23",
    resolveUrl: "https://acme.pagerduty.com/incidents/Q1ABC23",
    origin: "https://acme.pagerduty.com",
  };
  const SENTRY_ISSUE = {
    ok: true,
    product: "sentry",
    kind: "issue",
    label: "Sentry issue",
    ref: "4711",
    resolveUrl: "https://acme.sentry.io/issues/4711/",
    origin: "https://acme.sentry.io",
  };
  const MONTECARLO_ALERT = {
    ok: true,
    product: "montecarlo",
    kind: "issue",
    label: "Monte Carlo alert",
    ref: "f83867b6-8f25-428b-807c-08518f63384c",
    resolveUrl: "https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c-08518f63384c",
    origin: "https://getmontecarlo.com",
  };
  const TABLE: Record<string, unknown> = {
    "/pull/482": PR482,
    "/issues/9": ISSUE,
    "/incidents/Q1ABC23": INCIDENT,
    "/issues/4711": SENTRY_ISSUE,
    "/alerts/f83867b6": MONTECARLO_ALERT,
  };

  function recognitionFor(url: string): unknown {
    const hit = Object.entries(TABLE).find(([path]) => url.includes(path));
    return hit?.[1] ?? { ok: false, reason: "unrecognised-path" };
  }

  let preflights = 0;
  let prereviews = 0;
  let incidents = 0;

  async function mountOn(path: string): Promise<ShadowRoot> {
    preflights = 0;
    prereviews = 0;
    incidents = 0;
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") {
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
      if (m.kind === "deploy-preflight") {
        preflights += 1;
        return { kind: "deploy-preflight", ok: false, reason: "unreachable" };
      }
      if (m.kind === "prereview") {
        prereviews += 1;
        return { kind: "prereview", ok: false, reason: "server_error" };
      }
      if (m.kind === "incident") {
        incidents += 1;
        return { kind: "incident", ok: false, reason: "server_error" };
      }
      return { kind: "related", ok: true, items: [] };
    });
    window.history.pushState({}, "", path);
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");
    return root;
  }

  function bodyOf(root: ShadowRoot): HTMLElement {
    const body = root.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null) throw new Error("panel body not found");
    return body;
  }

  /** Moves the tab to `path` and clicks the notice's Re-read. */
  async function rereadTo(root: ShadowRoot, path: string): Promise<void> {
    window.history.pushState({}, "", path);
    await advanceTimers(600);
    const button = root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button");
    if (button === null) throw new Error("the navigation notice never appeared");
    button.click();
    await advanceTimers(0);
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the same five hosts through repaints and a re-read", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const body = bodyOf(root);
    const hosts = [...body.children];
    expect(hosts).toHaveLength(5);
    expect(hosts[0]?.classList.contains("nimbus-related__shell")).toBe(true);

    window.history.pushState({}, "", "/acme/web/issues/9");
    await advanceTimers(600); // a navAway repaint
    expect([...body.children]).toEqual(hosts);

    const button = root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button");
    button?.click();
    await advanceTimers(0);
    expect([...body.children]).toEqual(hosts);
  });

  it("clears the deploy host off a deploy page and re-mounts it on the way back", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const body = bodyOf(root);
    const deployHost = body.children[1] as HTMLElement;
    await vi.waitFor(() => expect(deployHost.textContent).not.toBe(""));
    expect(preflights).toBe(1);

    await rereadTo(root, "/acme/web/issues/9");
    expect(body.children[1]).toBe(deployHost);
    expect(deployHost.childNodes).toHaveLength(0);
    expect(deployHost.className).toBe("");

    await rereadTo(root, "/acme/web/pull/482");
    await vi.waitFor(() => expect(preflights).toBe(2));
    expect(body.children[1]).toBe(deployHost);
    await vi.waitFor(() => expect(deployHost.textContent).not.toBe(""));
  });

  it("mounts the pre-review host on a PR, clears it elsewhere, and re-asks on the way back", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const body = bodyOf(root);
    const prereviewHost = body.children[2] as HTMLElement;
    await vi.waitFor(() => expect(prereviewHost.textContent).toContain("Pre-review"));
    expect(prereviews).toBe(1);

    await rereadTo(root, "/acme/web/issues/9");
    expect(body.children[2]).toBe(prereviewHost);
    expect(prereviewHost.childNodes).toHaveLength(0);
    expect(prereviews).toBe(1);

    await rereadTo(root, "/acme/web/pull/482");
    await vi.waitFor(() => expect(prereviews).toBe(2));
    expect(body.children[2]).toBe(prereviewHost);
  });

  it("mounts the incident host on a PagerDuty incident and leaves it empty on a PR", async () => {
    const root = await mountOn("/incidents/Q1ABC23");
    const body = bodyOf(root);
    const incidentHost = body.children[3] as HTMLElement;
    await vi.waitFor(() => expect(incidentHost.textContent).toContain("Incident record"));
    expect(incidents).toBe(1);
    expect(prereviews).toBe(0);
    expect((body.children[2] as HTMLElement).childNodes).toHaveLength(0);

    await rereadTo(root, "/acme/web/pull/482");
    expect(body.children[3]).toBe(incidentHost);
    expect(incidentHost.childNodes).toHaveLength(0);
    expect(incidents).toBe(1);

    await rereadTo(root, "/incidents/Q1ABC23");
    await vi.waitFor(() => expect(incidents).toBe(2));
    expect(body.children[3]).toBe(incidentHost);
  });

  it("mounts the incident host on a Sentry issue, and a GitHub issue never asks (N8.7)", async () => {
    // Both are `issue` recognitions: only the registry's `incidentRecordKind`
    // tells them apart, so a gate on `kind` alone would fail one side.
    const root = await mountOn("/issues/4711");
    const body = bodyOf(root);
    const incidentHost = body.children[3] as HTMLElement;
    await vi.waitFor(() => expect(incidentHost.textContent).toContain("Incident record"));
    expect(incidents).toBe(1);

    await rereadTo(root, "/acme/web/issues/9");
    expect(body.children[3]).toBe(incidentHost);
    expect(incidentHost.childNodes).toHaveLength(0);
    expect(incidents).toBe(1);
  });

  it("mounts the incident host on a Monte Carlo alert, and empties it off one (N8.8)", async () => {
    const root = await mountOn("/alerts/f83867b6-8f25-428b-807c-08518f63384c");
    const body = bodyOf(root);
    const incidentHost = body.children[3] as HTMLElement;
    await vi.waitFor(() => expect(incidentHost.textContent).toContain("Incident record"));
    expect(incidents).toBe(1);

    await rereadTo(root, "/settings/notifications");
    expect(body.children[3]).toBe(incidentHost);
    expect(incidentHost.childNodes).toHaveLength(0);
    expect(incidents).toBe(1);
  });

  it("a PR page never asks for an incident record", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const incidentHost = bodyOf(root).children[3] as HTMLElement;
    await vi.waitFor(() => expect(prereviews).toBe(1));
    expect(incidentHost.childNodes).toHaveLength(0);
    expect(incidents).toBe(0);
  });

  it("a control in the ask host keeps its focus and value through a repaint", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const askHost = bodyOf(root).children[4] as HTMLElement;
    const input = document.createElement("input");
    askHost.append(input);
    input.value = "half a question";
    input.focus();
    expect(root.activeElement).toBe(input);

    window.history.pushState({}, "", "/acme/web/issues/9");
    await advanceTimers(600); // a navAway repaint
    expect(root.querySelector(".nimbus-related__navaway")).not.toBeNull();
    expect(input.isConnected).toBe(true);
    expect(root.activeElement).toBe(input);
    expect(input.value).toBe("half a question");
  });

  it("an Escape that is part of an IME composition does not close the panel", async () => {
    await mountOn("/acme/web/pull/482");
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }),
    );
    expect(host()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(host()).toBeNull();
  });
});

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

describe("the panel saves a PDF's text, on a trusted click", () => {
  const PDF_URL = "https://example.com/spec.pdf";
  const SUCCESS = { status: "created" as const, pages: 3, truncated: false };
  const GAP = { label: "chrome", required: "pdf", granted: ["clip", "briefs"] };
  const COMMAND = "nimbus clip scopes chrome --set clip,briefs,pdf";
  const SAVED_BOOKMARK = { kind: "clip", ok: true, status: "created", bookmarked: true };
  const QUEUED_BOOKMARK = { kind: "clip", ok: false, reason: "unreachable", queued: true };
  const FAILED_BOOKMARK = { kind: "clip", ok: false, reason: "server_error" };
  const UNRECOGNISED = {
    kind: "resolve",
    ok: true,
    recognition: { ok: false, reason: "unknown-host" },
    outcome: { kind: "not-indexed", fetchable: false },
  };

  interface Deferred {
    readonly promise: Promise<unknown>;
    resolve: (v: unknown) => void;
  }
  function deferred(): Deferred {
    let resolve: (v: unknown) => void = () => undefined;
    const promise = new Promise<unknown>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  let navCount = 0;

  /** Every non-`related` message the panel sent, in order. */
  let messages: Array<Record<string, unknown>>;
  const kinds = (k: string): Array<Record<string, unknown>> =>
    messages.filter((m) => m["kind"] === k);

  /**
   * Mounts an unrecognised page's panel (it offers Save a copy) whose
   * `capture` answers each entry of `capture` in turn and whose
   * `clip-pdf-page` answers each entry of `clipPdf` in turn — an entry may be
   * a promise, to hold a reply in flight.
   */
  async function mountPdf(script: {
    readonly capture: unknown[];
    readonly clipPdf?: unknown[];
  }): Promise<HTMLElement> {
    messages = [];
    const counters: Record<string, number> = {};
    const next = (k: string, list: readonly unknown[]): unknown => {
      const i = counters[k] ?? 0;
      counters[k] = i + 1;
      return list[Math.min(i, list.length - 1)];
    };
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as Record<string, unknown>;
      if (m["kind"] === "related") {
        return { kind: "related", ok: true, items: [] };
      }
      messages.push(m);
      if (m["kind"] === "resolve") {
        return UNRECOGNISED;
      }
      if (m["kind"] === "capture") {
        return next("capture", script.capture);
      }
      if (m["kind"] === "clip-pdf-page") {
        return next("clip-pdf-page", script.clipPdf ?? []);
      }
      return undefined;
    });
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null || body === undefined) {
      throw new Error("panel body not found");
    }
    return body;
  }

  const pdfArm = (preview: boolean): unknown => ({
    kind: "capture",
    ok: true,
    pdf: { url: PDF_URL },
    preview,
  });
  const refused = (reason: string, extra: Record<string, unknown> = {}): unknown => ({
    kind: "clip-pdf",
    ok: false,
    reason,
    ...extra,
  });
  const refusalText = (): string | null | undefined =>
    shadow()?.querySelector(".nimbus-related__capture-refusal")?.textContent;

  it("an untrusted click on Save a copy sends nothing", async () => {
    const panel = await mountPdf({ capture: [pdfArm(true)] });
    const btn = panel.querySelector<HTMLButtonElement>("button.nimbus-related__capture");
    expect(btn).not.toBeNull();
    btn?.click();
    await flush();
    expect(kinds("capture")).toHaveLength(0);
  });

  it("an untrusted click on Update this copy sends nothing", async () => {
    const CAPTURED = {
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product: "github",
        kind: "pr",
        label: "GitHub PR",
        ref: "acme/web #1",
        resolveUrl: "https://github.com/acme/web/pull/1",
      },
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "nimbus:clip:1",
          service: "nimbus",
          type: "web_clip",
          title: "Spec",
          url: PDF_URL,
          modifiedAt: 1_700_000_000_000,
        },
      },
    };
    const sent: string[] = [];
    const panel = await mountPanelWithScript(sent, { resolve: [CAPTURED] });
    const update = panel.querySelector<HTMLButtonElement>("button.nimbus-related__recapture");
    expect(update).not.toBeNull();
    update?.click();
    await flush();
    expect(sent).not.toContain("capture");
  });

  it("preview on shows the PDF confirm, and an untrusted Send sends nothing", async () => {
    const panel = await mountPdf({ capture: [pdfArm(true)], clipPdf: [] });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(PDF_CONFIRM_TEXT);
    expect(headerText()).toContain(PDF_URL);
    expect(panel.querySelector(".preview__pdf")).not.toBeNull();
    panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send")?.click();
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(0);
  });

  it("Send posts clip-pdf-page with the pinned URL, and nothing else", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(true)],
      clipPdf: [{ kind: "clip-pdf", ok: true, success: SUCCESS }],
    });
    clickCapture(panel);
    await flush();
    clickPreviewSend(panel);
    await flush();
    expect(kinds("clip-pdf-page")).toEqual([
      { kind: "clip-pdf-page", expectedUrl: window.location.href },
    ]);
    expect(kinds("clip")).toHaveLength(0);
  });

  it("preview off posts clip-pdf-page at once", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [{ kind: "clip-pdf", ok: true, success: SUCCESS }],
    });
    clickCapture(panel);
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(1);
  });

  it("says the PDF is downloading while in flight, and a second click sends nothing", async () => {
    const held = deferred();
    const panel = await mountPdf({ capture: [pdfArm(true)], clipPdf: [held.promise] });
    const offer = panel.querySelector<HTMLButtonElement>("button.nimbus-related__capture");
    clickCapture(panel);
    await flush();
    const send = panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    trustedClick(send);
    await flush();
    expect(headerText()).toContain(PDF_DOWNLOADING_TEXT);
    trustedClick(send);
    trustedClick(offer);
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(1);
    expect(kinds("capture")).toHaveLength(1);
    held.resolve({ kind: "clip-pdf", ok: true, success: SUCCESS });
    await flush();
  });

  it("Cancel on the PDF confirm releases the latch and sends nothing", async () => {
    const panel = await mountPdf({ capture: [pdfArm(true)], clipPdf: [] });
    clickCapture(panel);
    await flush();
    const send = panel.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    clickPreviewCancel(panel);
    await flush();
    expect(headerText()).not.toContain(PDF_CONFIRM_TEXT);
    trustedClick(send);
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(0);
    clickCapture(panel);
    await flush();
    expect(kinds("capture")).toHaveLength(2);
  });

  it("a re-read during the wait discards the late reply", async () => {
    const held = deferred();
    const panel = await mountPdf({ capture: [pdfArm(false)], clipPdf: [held.promise] });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(PDF_DOWNLOADING_TEXT);
    // A fresh path each time: jsdom's location outlives a test.
    navCount += 1;
    window.history.pushState({}, "", `/pdf-elsewhere-${navCount}`);
    applyIntent({ kind: "related" });
    await vi.waitFor(() => expect(kinds("resolve").length).toBeGreaterThan(1));
    await flush();
    expect(headerText()).not.toContain(PDF_DOWNLOADING_TEXT);
    const resolves = kinds("resolve").length;
    held.resolve({ kind: "clip-pdf", ok: true, success: SUCCESS });
    await flush();
    expect(headerText()).not.toContain(pdfSuccessLine(SUCCESS));
    expect(kinds("resolve")).toHaveLength(resolves);
    // The latch went with the old page: the new page's offer is live.
    clickCapture(shadow() ?? panel);
    await flush();
    expect(kinds("capture")).toHaveLength(2);
  });

  it("a re-read while the PDF confirm is up clears it", async () => {
    const panel = await mountPdf({ capture: [pdfArm(true)], clipPdf: [] });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(PDF_CONFIRM_TEXT);
    // A fresh path each time: jsdom's location outlives a test.
    navCount += 1;
    window.history.pushState({}, "", `/pdf-elsewhere-${navCount}`);
    applyIntent({ kind: "related" });
    await vi.waitFor(() => expect(kinds("resolve").length).toBeGreaterThan(1));
    await flush();
    expect(headerText()).not.toContain(PDF_CONFIRM_TEXT);
  });

  it("closing the panel during the wait discards the late reply", async () => {
    const held = deferred();
    const panel = await mountPdf({ capture: [pdfArm(false)], clipPdf: [held.promise] });
    clickCapture(panel);
    await flush();
    const resolves = kinds("resolve").length;
    const closePanel = (host() as unknown as { __nimbusClose?: () => void } | null)?.__nimbusClose;
    closePanel?.();
    held.resolve({ kind: "clip-pdf", ok: true, success: SUCCESS });
    await flush();
    expect(kinds("resolve")).toHaveLength(resolves);
  });

  it("closing the panel while capture is in flight with preview off never starts a download", async () => {
    const held = deferred();
    const panel = await mountPdf({ capture: [held.promise], clipPdf: [] });
    clickCapture(panel);
    await flush();
    const closePanel = (host() as unknown as { __nimbusClose?: () => void } | null)?.__nimbusClose;
    closePanel?.();
    held.resolve(pdfArm(false));
    await flush();
    expect(kinds("clip-pdf-page")).toHaveLength(0);
  });

  it("success shows the PDF success line, then re-resolves", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [{ kind: "clip-pdf", ok: true, success: SUCCESS }],
    });
    const resolves = kinds("resolve").length;
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(pdfSuccessLine(SUCCESS));
    expect(kinds("resolve").length).toBeGreaterThan(resolves);
  });

  test.each([
    ["saved", SAVED_BOOKMARK],
    ["queued", QUEUED_BOOKMARK],
  ])("a %s bookmark stays on the header line, with no re-resolve", async (_name, bookmark) => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [refused("not_pdf", { bookmark })],
    });
    const resolves = kinds("resolve").length;
    clickCapture(panel);
    await flush();
    const expected = pdfFailureLine("not_pdf", bookmark as Parameters<typeof pdfFailureLine>[1]);
    expect(headerText()).toContain(expected);
    expect(refusalText()).toBeUndefined();
    expect(kinds("resolve")).toHaveLength(resolves);
  });

  test.each([
    ["busy", refused("busy")],
    ["a failed bookmark", refused("not_pdf", { bookmark: FAILED_BOOKMARK })],
    ["no bookmark at all", refused("fetch_failed")],
  ])("nothing saved (%s) is a refusal beneath a live offer", async (_name, reply) => {
    const panel = await mountPdf({ capture: [pdfArm(false)], clipPdf: [reply] });
    clickCapture(panel);
    await flush();
    const r = reply as { reason: Parameters<typeof pdfFailureLine>[0]; bookmark?: unknown };
    const expected = pdfFailureLine(
      r.reason,
      (r.bookmark ?? null) as Parameters<typeof pdfFailureLine>[1],
    );
    expect(refusalText()).toContain(expected);
    expect(panel.querySelector("button.nimbus-related__capture")).not.toBeNull();
    clickCapture(panel);
    await flush();
    expect(kinds("capture")).toHaveLength(2);
  });

  it("insufficient_scope with a saved bookmark: the line and the command on the header", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [refused("insufficient_scope", { bookmark: SAVED_BOOKMARK, scopeGap: GAP })],
    });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain(
      pdfFailureLine("insufficient_scope", {
        kind: "clip",
        ok: true,
        status: "created",
        bookmarked: true,
      }),
    );
    expect(headerText()).toContain(COMMAND);
  });

  it("insufficient_scope with a failed bookmark: the line and the command in the refusal", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [refused("insufficient_scope", { scopeGap: GAP })],
    });
    clickCapture(panel);
    await flush();
    expect(refusalText()).toContain(pdfFailureLine("insufficient_scope", null));
    expect(refusalText()).toContain(COMMAND);
  });

  it("insufficient_scope without a scope gap shows the line alone", async () => {
    const panel = await mountPdf({
      capture: [pdfArm(false)],
      clipPdf: [refused("insufficient_scope")],
    });
    clickCapture(panel);
    await flush();
    expect(refusalText()).toBe(pdfFailureLine("insufficient_scope", null));
  });

  it("a non-PDF capture still shows today's preview, not the PDF confirm", async () => {
    const panel = await mountPdf({
      capture: [
        {
          kind: "capture",
          ok: true,
          capture: {
            url: "https://wiki.example.com/runbook",
            title: "Runbook",
            mode: "article",
            body: "Body.",
            readableFound: true,
          },
          preview: {
            fields: [{ label: "Title", value: "Runbook" }],
            excerpt: "Body.",
            bodyLength: 5,
            truncated: false,
          },
        },
      ],
    });
    clickCapture(panel);
    await flush();
    expect(headerText()).toContain("Runbook");
    expect(panel.querySelector(".preview__pdf")).toBeNull();
    expect(panel.querySelector("button.nimbus-related__fetch-send")).not.toBeNull();
  });
});
