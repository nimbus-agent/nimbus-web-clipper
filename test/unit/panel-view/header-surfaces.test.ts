// @vitest-environment jsdom
// The headers for a service, a file and a captured copy, and the offer to save one.

import { afterEach, beforeEach, describe, expect, it, test } from "vitest";
import { renderHeader } from "../../../src/panel/panel-view.ts";
import {
  recordClickListeners,
  stopRecordingClickListeners,
  trustedClick,
} from "../helpers/trusted-click.ts";

// Save a copy, Update this copy and every confirm's Send act only on a trusted
// click (`requireTrusted`); jsdom's `.click()` is untrusted, so those controls
// are clicked through `trustedClick`.
beforeEach(() => {
  recordClickListeners();
});

afterEach(() => {
  stopRecordingClickListeners();
});

describe("the service header", () => {
  const NOW = 1_700_000_000_000;
  const base = {
    kind: "service" as const,
    surface: "Jenkins dashboard",
    product: "jenkins" as const,
    nowMs: NOW,
  };
  // `unknown` — the state an older gateway (or an unreadable answer) reports —
  // is the regression guard: it must render byte-identical to what this header
  // rendered before Task 4 existed. Written first, and asserted last below by
  // the exact-content check, so a change to `gatePolicy`'s `unknown` row cannot
  // silently regress the one output every user on an unpaired-with-health
  // gateway is actually looking at today.
  const state = { ...base, connector: { state: "unknown" as const } };

  it("names the surface and states the scope", () => {
    const el = renderHeader(document, state);
    expect(el.textContent).toContain("Jenkins dashboard");
    expect(el.textContent).toContain("across all indexed Jenkins builds");
  });

  it("offers no fetch button, no freshness line and no item link", () => {
    const el = renderHeader(document, state);
    expect(el.querySelector("button")).toBeNull();
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).not.toContain("Updated");
    expect(el.textContent).not.toContain("Not indexed");
  });

  it("renders exactly the surface line and the scope line — no note, no age line", () => {
    // No assertion here names the instance host directly, because the `service`
    // arm carries no host field — `{surface, product}` only — so a host is
    // unrenderable by construction; there is nothing to withhold. This exact-
    // content check is what would catch a regression that reintroduced one: any
    // extra line (a host, a freshness line, a stray label) fails it, unlike a
    // substring check against a fixture that never contained a host to begin
    // with.
    const el = renderHeader(document, state);
    const lines = [...el.children].map((c) => c.textContent);
    expect(lines).toEqual([
      "Jenkins dashboard",
      "Nimbus can answer across all indexed Jenkins builds.",
    ]);
  });

  it("a healthy connector renders the same two lines as unknown, and no note", () => {
    const el = renderHeader(document, { ...base, connector: { state: "healthy" } });
    const lines = [...el.children].map((c) => c.textContent);
    expect(lines).toEqual([
      "Jenkins dashboard",
      "Nimbus can answer across all indexed Jenkins builds.",
    ]);
  });

  it("a healthy connector with a sync time renders its age line", () => {
    // The doc comment on `appendServiceHeader` used to claim `healthy` renders "no
    // age" — false: the age gate keys only on the state not being `unknown`, so a
    // healthy connector with a `lastSuccessfulSyncMs` renders it too. The other
    // healthy test above uses a connector with no sync time, so this case was
    // previously unpinned.
    const el = renderHeader(document, {
      ...base,
      connector: { state: "healthy", lastSuccessfulSyncMs: NOW - 3 * 60_000 },
    });
    expect(el.textContent).toContain("Synced 3 min ago");
  });

  it("a degraded connector keeps the scope line and adds a caveat naming the product", () => {
    const el = renderHeader(document, { ...base, connector: { state: "degraded" } });
    expect(el.textContent).toContain("Nimbus can answer across all indexed Jenkins builds.");
    expect(el.textContent).toContain("Jenkins");
    expect(el.textContent).toMatch(/degraded/i);
    expect(el.textContent).not.toContain("Synced");
  });

  it("a degraded connector with a sync time adds the age line too", () => {
    const el = renderHeader(document, {
      ...base,
      connector: { state: "degraded", lastSuccessfulSyncMs: NOW - 3 * 60_000 },
    });
    expect(el.textContent).toContain("Synced 3 min ago");
  });

  it("a rate-limited connector keeps the lanes and names the specific caveat", () => {
    const el = renderHeader(document, { ...base, connector: { state: "rate_limited" } });
    expect(el.textContent).toContain("Nimbus can answer across all indexed Jenkins builds.");
    expect(el.textContent).toContain(
      "Jenkins is rate-limiting Nimbus, so recent items may be missing.",
    );
  });

  it("a paused connector keeps the lanes and names the specific caveat", () => {
    const el = renderHeader(document, { ...base, connector: { state: "paused" } });
    expect(el.textContent).toContain("Nimbus can answer across all indexed Jenkins builds.");
    expect(el.textContent).toContain("Syncing Jenkins is paused, so recent items may be missing.");
  });

  it("rate_limited and paused read differently from each other and from degraded", () => {
    // Policy-level tests only assert lanes===true and note!==null for this trio —
    // this is the coverage that would catch the three notes getting swapped.
    const degraded = renderHeader(document, {
      ...base,
      connector: { state: "degraded" },
    }).textContent;
    const rateLimited = renderHeader(document, {
      ...base,
      connector: { state: "rate_limited" },
    }).textContent;
    const paused = renderHeader(document, { ...base, connector: { state: "paused" } }).textContent;
    expect(new Set([degraded, rateLimited, paused]).size).toBe(3);
  });

  it("an unknown connector renders no age line even when the gateway supplied a sync time", () => {
    // `unknown` covers both an older gateway and an unrecognised eighth state —
    // `parseConnectorHealth` keeps a real `lastSuccessfulSync` even while
    // coercing the state to `unknown`, and the byte-identical-to-today guarantee
    // must not depend on which fields that far end happened to send.
    const el = renderHeader(document, {
      ...base,
      connector: { state: "unknown", lastSuccessfulSyncMs: NOW - 3 * 60_000 },
    });
    const lines = [...el.children].map((c) => c.textContent);
    expect(lines).toEqual([
      "Jenkins dashboard",
      "Nimbus can answer across all indexed Jenkins builds.",
    ]);
    expect(el.textContent).not.toContain("Synced");
  });

  it("an unconfigured connector withholds the scope line and renders only the note", () => {
    const el = renderHeader(document, { ...base, connector: { state: "not_configured" } });
    const lines = [...el.children].map((c) => c.textContent);
    expect(lines).toHaveLength(2); // surface line + the one note
    expect(el.textContent).not.toContain("Nimbus can answer");
    expect(el.textContent).toMatch(/never synced/i);
  });

  it("a withheld state renders no age line even when the gateway supplied a sync time", () => {
    const el = renderHeader(document, {
      ...base,
      connector: { state: "unauthenticated", lastSuccessfulSyncMs: NOW - 3 * 60_000 },
    });
    expect(el.textContent).not.toContain("Synced");
    expect(el.textContent).not.toContain("min ago");
  });

  it("not_configured and unauthenticated read differently", () => {
    const a = renderHeader(document, {
      ...base,
      connector: { state: "not_configured" },
    }).textContent;
    const b = renderHeader(document, {
      ...base,
      connector: { state: "unauthenticated" },
    }).textContent;
    expect(a).not.toBe(b);
  });
});

describe("the file header", () => {
  it("names the surface and no more, on a hit", () => {
    const el = renderHeader(document, { kind: "file", surface: "GitHub file" });
    const lines = [...el.children].map((c) => c.textContent);
    expect(lines).toEqual(["GitHub file"]);
  });

  it.each([
    [
      "remote_not_tracked",
      "Nimbus has no local checkout of `acme/web`, so it cannot answer about its files.",
    ],
    ["file_not_indexed", "Nimbus has a checkout of `acme/web`, but this file is not in its index."],
  ])("renders its own sentence for %s", (_reason, sentence) => {
    const el = renderHeader(document, { kind: "file", surface: "GitHub file", banner: sentence });
    expect(el.textContent).toContain(sentence);
  });
});

describe("the captured-copy header", () => {
  const NOW = 1_700_000_000_000;
  const item = {
    id: "nimbus:clip:1",
    service: "nimbus",
    type: "web_clip",
    title: "Runbook",
    url: "https://wiki.example.com/runbook",
    modifiedAt: NOW - 3 * 24 * 60 * 60 * 1000,
  };

  test("names the item and says it is a copy you saved", () => {
    const el = renderHeader(document, { kind: "captured", item, ageNowMs: NOW });
    expect(el.textContent).toContain("Runbook");
    expect(el.textContent).toContain("Updated 3 days ago");
    expect(el.textContent?.toLowerCase()).toContain("copy");
  });

  test("renders NO surface line — an unrecognised page has no surface", () => {
    const el = renderHeader(document, { kind: "captured", item, ageNowMs: NOW });
    expect(el.querySelector(".nimbus-related__surface")).toBeNull();
  });

  test("offers Update this copy", () => {
    let called = false;
    const el = renderHeader(
      document,
      { kind: "captured", item, ageNowMs: NOW },
      undefined,
      undefined,
      undefined,
      () => {
        called = true;
      },
    );
    const btn = el.querySelector(".nimbus-related__recapture") as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    trustedClick(btn);
    expect(called).toBe(true);
  });

  test("a captured title is never treated as markup", () => {
    const el = renderHeader(document, {
      kind: "captured",
      item: { ...item, title: "<img src=x onerror=alert(1)>" },
      ageNowMs: NOW,
    });
    expect(el.querySelector("img")).toBeNull();
  });
});

describe("the capture offer", () => {
  test("an unrecognised page offers capture and keeps the Options hint", () => {
    let called = false;
    const el = renderHeader(document, { kind: "unrecognised" }, undefined, undefined, () => {
      called = true;
    });
    expect(el.textContent).toContain("Options");
    const btn = el.querySelector(".nimbus-related__capture") as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    trustedClick(btn);
    expect(called).toBe(true);
  });

  test("a fetchable miss shows the fetch button and NO capture button", () => {
    const el = renderHeader(document, {
      kind: "not-indexed",
      surface: "GitHub pull request",
      product: "github",
      fetchable: true,
    });
    expect(el.querySelector(".nimbus-related__fetch")).not.toBeNull();
    expect(el.querySelector(".nimbus-related__capture")).toBeNull();
  });
});
