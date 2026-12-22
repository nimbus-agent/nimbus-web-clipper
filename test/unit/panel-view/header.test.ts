// @vitest-environment jsdom
// The recognition header: freshness, scope, ambiguity and how its status line agrees with it.

import { afterEach, beforeEach, describe, expect, it, test } from "vitest";
import { type HeaderState, headerStatusLine, renderHeader } from "../../../src/panel/panel-view.ts";
import type { ResolvedItem } from "../../../src/shared/types.ts";
import { recordClickListeners, stopRecordingClickListeners } from "../helpers/trusted-click.ts";
import { errorsFromClicking, ITEM, NOW } from "./fixtures.ts";

// Save a copy, Update this copy and every confirm's Send act only on a trusted
// click (`requireTrusted`); jsdom's `.click()` is untrusted, so those controls
// are clicked through `trustedClick`.
beforeEach(() => {
  recordClickListeners();
});

afterEach(() => {
  stopRecordingClickListeners();
});

const item: ResolvedItem = {
  id: "i1",
  service: "bitbucket",
  type: "pr",
  title: "Cache the index between runs",
  url: "https://bitbucket.org/acme/web/pull-requests/482",
  modifiedAt: 1_700_000_000_000,
};

describe("renderHeader", () => {
  test("loading — the state before the one resolve round trip returns", () => {
    const el = renderHeader(document, { kind: "loading" });
    expect(el.textContent).toContain("Checking Nimbus");
  });
  test("unrecognised — says so and points at Options", () => {
    const el = renderHeader(document, { kind: "unrecognised" });
    expect(el.textContent).toContain("Not a recognised Nimbus surface");
    expect(el.textContent).toContain("Options");
  });
  test("resolved — names the indexed item and links it", () => {
    const el = renderHeader(document, {
      kind: "resolved",
      surface: "Bitbucket PR · acme/web #482",
      item,
      matchKind: "exact",
      nowMs: item.modifiedAt,
    });
    expect(el.textContent).toContain("Cache the index between runs");
    expect(el.querySelector("a")?.getAttribute("href")).toBe(item.url);
    expect(el.querySelector("a")?.getAttribute("rel")).toBe("noopener noreferrer");
  });
  test("resolved with a javascript: url renders no anchor", () => {
    const el = renderHeader(document, {
      kind: "resolved",
      surface: "s",
      item: { ...item, url: "javascript:alert(1)" },
      matchKind: "exact",
      nowMs: item.modifiedAt,
    });
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("Cache the index between runs");
  });
  test("not-indexed — honest miss, no loose hits implied", () => {
    const el = renderHeader(document, {
      kind: "not-indexed",
      surface: "Jira issue · PLAT-9",
      product: "jira",
      fetchable: false,
    });
    expect(el.textContent).toContain("Not indexed");
  });
  test("error — shows the message and keeps the surface line", () => {
    const el = renderHeader(document, {
      kind: "error",
      surface: "GitHub PR · acme/web #1",
      message: "This Nimbus gateway can't resolve pages yet.",
    });
    expect(el.textContent).toContain("GitHub PR · acme/web #1");
    expect(el.textContent).toContain("can't resolve pages yet");
  });
  test("error with no surface still renders the message", () => {
    const el = renderHeader(document, { kind: "error", surface: null, message: "Boom" });
    expect(el.textContent).toContain("Boom");
  });
  test("XSS backstop — an item title is inert text", () => {
    const el = renderHeader(document, {
      kind: "resolved",
      surface: "s",
      item: { ...item, url: null, title: "<img src=x onerror=alert(1)>" },
      matchKind: "exact",
      nowMs: item.modifiedAt,
    });
    expect(el.querySelector("img")).toBeNull();
  });
});

describe("renderHeader — freshness and match confidence", () => {
  it("shows the surface, a linked title and the indexed age on an exact match", () => {
    const el = renderHeader(document, {
      kind: "resolved",
      surface: "GitHub PR · a/b #1",
      item: ITEM,
      matchKind: "exact",
      nowMs: NOW,
    });
    expect(el.textContent).toContain("GitHub PR · a/b #1");
    expect(el.textContent).toContain("Fix the flake");
    expect(el.textContent).toContain("Updated 3 min ago");
    // The value is the ITEM's last-modified time from the gateway, not when the row
    // was written — so the label must not say "Indexed".
    expect(el.textContent).not.toContain("Indexed");
    // An exact match makes no hedge.
    expect(el.textContent).not.toContain("Closest match");
    const link = el.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://github.com/a/b/pull/1");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("does not hedge a query_stripped match — the query is not identity here", () => {
    const el = renderHeader(document, {
      kind: "resolved",
      surface: "S",
      item: ITEM,
      matchKind: "query_stripped",
      nowMs: NOW,
    });
    expect(el.textContent).not.toContain("Closest match");
  });

  it("marks a path_trimmed match as the weaker claim it is", () => {
    const el = renderHeader(document, {
      kind: "resolved",
      surface: "S",
      item: ITEM,
      matchKind: "path_trimmed",
      nowMs: NOW,
    });
    expect(el.textContent).toContain("Closest match");
  });

  it("renders a title-only line when the item has no url", () => {
    const el = renderHeader(document, {
      kind: "resolved",
      surface: "S",
      item: { ...ITEM, url: null },
      matchKind: "exact",
      nowMs: NOW,
    });
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("Fix the flake");
  });

  it("renders gateway strings as text, never as markup", () => {
    const el = renderHeader(document, {
      kind: "resolved",
      surface: "S",
      item: { ...ITEM, title: "<img src=x onerror=alert(1)>" },
      matchKind: "exact",
      nowMs: NOW,
    });
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("renderHeader — needs-scope", () => {
  it("names the command that grants the scope instead of blaming the gateway", () => {
    const el = renderHeader(document, {
      kind: "needs-scope",
      surface: "GitHub PR · a/b #1",
      scopeGap: { label: "chrome", required: "resolve", granted: ["clip", "briefs"] },
    });
    expect(el.textContent).toContain("GitHub PR · a/b #1");
    expect(el.textContent).toContain("nimbus clip scopes chrome --set clip,briefs,resolve");
    // It is a grant the owner has not made — not an error, and not a re-pair.
    expect(el.textContent).not.toContain("error");
    expect(el.textContent?.toLowerCase()).not.toContain("re-pair");
  });

  it("renders the real label and the full resulting scope set", () => {
    const el = renderHeader(document, {
      kind: "needs-scope",
      surface: "GitHub PR · a/b #1",
      scopeGap: { label: "chrome", required: "resolve", granted: ["clip", "briefs"] },
    });
    expect(el.textContent).toContain("nimbus clip scopes chrome --set clip,briefs,resolve");
    // The literal placeholder does not paste, and an ellipsis is not valid CLI syntax.
    expect(el.textContent).not.toContain("<label>");
    expect(el.textContent).not.toContain("...");
  });

  it("falls back to generic guidance when the 403 carried no scope detail", () => {
    const el = renderHeader(document, {
      kind: "needs-scope",
      surface: "S",
      scopeGap: null,
    });
    expect(el.textContent).toContain("nimbus clip scopes");
    expect(el.textContent).not.toContain("--set");
  });

  // SECURITY end-to-end: full 403 detail is present, but the label is unsafe to
  // paste into a shell. The render layer must fall back to the SAME generic
  // guidance as a null scopeGap — echoing neither the label nor a `--set` list.
  it("falls back to generic guidance, and leaks neither label nor --set, when the label is unsafe", () => {
    const el = renderHeader(document, {
      kind: "needs-scope",
      surface: "S",
      scopeGap: { label: "chrome; rm -rf ~", required: "resolve", granted: ["clip", "briefs"] },
    });
    expect(el.textContent).toContain(
      "Grant it on the gateway: run nimbus clip status to find this device, then nimbus clip scopes.",
    );
    expect(el.textContent).not.toContain("chrome; rm -rf ~");
    expect(el.textContent).not.toContain("--set");
  });
});

describe("renderHeader — ambiguous", () => {
  const candidates = [
    { id: "a", service: "jira", type: "issue", title: "One", url: "https://j.test/a" },
    { id: "b", service: "jira", type: "issue", title: "Two", url: null },
  ];

  it("offers one button per candidate and reports the choice", () => {
    const chosen: string[] = [];
    const el = renderHeader(
      document,
      { kind: "ambiguous", surface: "Jira issue · ABC-1", candidates, truncated: false },
      (c) => chosen.push(c.id),
    );
    const buttons = el.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.textContent).toContain("One");
    (buttons[1] as HTMLButtonElement).click();
    expect(chosen).toEqual(["b"]);
  });

  it("shows NO chooser when truncated — upstream sends no list, so there is nothing honest to offer", () => {
    const el = renderHeader(document, {
      kind: "ambiguous",
      surface: "Jira issue · ABC-1",
      candidates: [],
      truncated: true,
    });
    expect(el.querySelectorAll("button")).toHaveLength(0);
    expect(el.textContent).toContain("Too many matches");
  });

  // A caller that only wants the picture (no handler) still gets every
  // candidate, and a click on one is inert rather than a throw.
  it("renders an inert chooser when no handler is supplied", () => {
    const el = renderHeader(document, {
      kind: "ambiguous",
      surface: "Jira issue · ABC-1",
      candidates,
      truncated: false,
    });
    const buttons = el.querySelectorAll<HTMLButtonElement>("button.nimbus-related__candidate");
    expect(buttons).toHaveLength(2);
    expect(errorsFromClicking(buttons[0])).toEqual([]);
  });
});

describe("renderHeader — chosen", () => {
  it("shows the chosen candidate without claiming a freshness it does not have", () => {
    const el = renderHeader(document, {
      kind: "chosen",
      surface: "Jira issue · ABC-1",
      candidate: { id: "a", service: "jira", type: "issue", title: "One", url: "https://j.test/a" },
    });
    expect(el.textContent).toContain("One");
    expect(el.textContent).not.toContain("Updated");
    expect(el.querySelectorAll("button")).toHaveLength(0);
  });
});

describe("headerStatusLine parity", () => {
  const candidate = { id: "a", service: "jira", type: "issue", title: "One", url: null };
  const resolvedItem: ResolvedItem = {
    id: "i",
    service: "github",
    type: "pr",
    title: "T",
    url: "https://x.test/",
    modifiedAt: 1_700_000_000_000,
  };
  const NOW_MS = 1_700_000_060_000;
  const withStatus: Record<string, HeaderState> = {
    error: { kind: "error", surface: "GitHub PR · a/b #1", message: "Couldn't connect to Nimbus." },
    "needs-scope": { kind: "needs-scope", surface: "GitHub PR · a/b #1", scopeGap: null },
    "not-indexed": {
      kind: "not-indexed",
      surface: "GitHub PR · a/b #1",
      product: "github",
      fetchable: true,
    },
    "file with banner": { kind: "file", surface: "GitHub file", banner: "A miss sentence." },
    "truncated ambiguous": {
      kind: "ambiguous",
      surface: "Jira issue · ABC-1",
      candidates: [],
      truncated: true,
    },
  };

  it.each(Object.entries(withStatus))(
    "%s: equals the first status line renderHeader shows",
    (_n, state) => {
      const first = renderHeader(document, state).querySelector(".nimbus-related__status");
      const text = headerStatusLine(state);
      expect(text).not.toBeNull();
      expect(text).toBe(first?.textContent);
    },
  );

  const noLine: Record<string, HeaderState> = {
    loading: { kind: "loading" },
    unrecognised: { kind: "unrecognised" },
    captured: { kind: "captured", item: resolvedItem, ageNowMs: NOW_MS },
    service: {
      kind: "service",
      surface: "GitHub dashboard",
      product: "github",
      connector: { state: "unknown" },
      nowMs: NOW_MS,
    },
    "file without banner": { kind: "file", surface: "GitHub file" },
    resolved: {
      kind: "resolved",
      surface: "GitHub PR",
      item: resolvedItem,
      matchKind: "exact",
      nowMs: NOW_MS,
    },
    chosen: { kind: "chosen", surface: "s", candidate },
    "untruncated ambiguous": {
      kind: "ambiguous",
      surface: "s",
      candidates: [candidate],
      truncated: false,
    },
    fetching: { kind: "fetching", surface: "s", product: "github" },
    "fetch-blocked": {
      kind: "fetch-blocked",
      surface: "s",
      product: "github",
      reason: "unfetchable",
      scopeGap: null,
    },
  };

  it.each(Object.entries(noLine))("%s: has no line", (_n, state) => {
    expect(headerStatusLine(state)).toBeNull();
  });
});
