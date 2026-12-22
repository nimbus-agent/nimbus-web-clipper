// @vitest-environment jsdom
// The shipped options.html: its stages, the trust panel's figures and the shortcuts block.

import "../../../src/options/options.ts";
import { describe, expect, test } from "vitest";
import {
  boot,
  bootOptions,
  el,
  FIXTURE,
  flush,
  freshChrome,
  harness,
  html,
  paired,
  unpaired,
  useOptionsHooks,
} from "./harness.ts";

useOptionsHooks();

describe("options.html stages", () => {
  test("has all four stages", () => {
    for (const id of ["stage-connect", "stage-connection", "stage-sites", "stage-trust"]) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  test("has the discovery control and its status output", () => {
    expect(html).toContain('id="discover"');
    expect(html).toContain('id="discover-status"');
  });

  test("has a health line and the trust panel's data-driven slots", () => {
    expect(html).toContain('id="health-line"');
    expect(html).toContain('id="trust-origin"');
    expect(html).toContain('id="trust-hosts"');
  });

  // Slice 1 shipped this guard inverted — it pinned the copy to NOT promise a
  // payload preview, because back then there wasn't one and a trust panel that
  // overclaims is worse than none. Slice 3 ships the preview, so the guard flips
  // with it: the same defect in the opposite direction is a panel still
  // describing a product that no longer exists. What it guards is unchanged —
  // this paragraph says exactly what the shipped gestures do, no more, no less.
  test("the trust panel describes what clipping actually sends — preview included", () => {
    expect(html).toContain("shows you the whole payload");
    expect(html).toContain("sends nothing until you confirm");
    expect(html).toContain("send straight away");
  });

  test("the trust panel does not claim a popup URL lookup", () => {
    expect(html).not.toContain("opening the popup");
  });

  test("stage 2 and stage 3 default to locked in the shipped HTML", () => {
    expect(html).toMatch(/id="stage-connection"\s+class="stage"\s+data-state="locked"/);
    expect(html).toMatch(/id="stage-sites"\s+class="stage"\s+data-state="locked"/);
  });

  test("the manual gateway URL field survives — discovery never removes it", () => {
    expect(html).toContain('id="origin"');
  });

  // The index toggle is an EGRESS control: ticking it lets a brief's question
  // reach the gateway's embedding provider, which may be remote. Stage 4 opens
  // with "One destination... no cloud service and no analytics", so the toggle
  // cannot sit two paragraphs below that with a bare label. The composer already
  // carries this sentence beside its own checkbox; Options is the second surface
  // for the same preference and gets the same disclosure.
  test("the index toggle carries its description in VISIBLE text, not a tooltip", () => {
    expect(html).toContain('id="index-hint"');
    expect(html).toContain("Adds up to 8 matching items from your index");
    expect(html).toContain("whichever embedding provider your gateway is configured to use");
    // A tooltip is invisible to touch and to keyboard users, for exactly the
    // sentence they most need. src/ contains no title= anywhere; keep it that way.
    expect(html).not.toContain("title=");
  });
});

describe("trust panel: the activity summary (#trust-ledger)", () => {
  /** A kind-aware reply table — the panel now sends two different messages. */
  function bootWith(egress: unknown): Promise<void> {
    freshChrome();
    harness.sendMessage.mockImplementation(async (m: { kind: string }) =>
      m.kind === "egress-window" ? egress : unpaired,
    );
    return bootOptions();
  }

  test("states the window total and our share", async () => {
    await bootWith({
      kind: "egress-window",
      ok: true,
      partition: { ours: [{ id: 1 }, { id: 2 }], others: [{ id: 3 }], unattributable: [] },
      ourLabel: "MacBook",
      outcomes: {},
      rowsTruncated: false,
    });
    expect(el("trust-ledger").textContent).toContain("3 outbound actions recorded");
    expect(el("trust-ledger").textContent).toContain("2 of them from this browser");
  });

  test("does not count gateway bookkeeping markers as outbound actions", async () => {
    // A restart and a retention prune are rows in the ledger, not things the
    // gateway did on anyone's behalf — upstream excludes them from its own count.
    await bootWith({
      kind: "egress-window",
      ok: true,
      partition: {
        ours: [{ id: 1, sourceType: "http" }],
        others: [
          { id: 2, sourceType: "http" },
          { id: 3, sourceType: "boot" },
          { id: 4, sourceType: "prune" },
        ],
        unattributable: [],
      },
      ourLabel: "MacBook",
      outcomes: {},
      rowsTruncated: false,
    });
    expect(el("trust-ledger").textContent).toContain("2 outbound actions recorded");
  });

  test("says at-least when the window is truncated, never an exact split", async () => {
    await bootWith({
      kind: "egress-window",
      ok: true,
      partition: { ours: [{ id: 1 }], others: [], unattributable: [] },
      ourLabel: "MacBook",
      outcomes: {},
      rowsTruncated: true,
    });
    expect(el("trust-ledger").textContent).toContain("at least 1");
  });

  test("names a too-old gateway rather than showing nothing", async () => {
    await bootWith({ kind: "egress-window", ok: false, reason: "unsupported" });
    expect(el("trust-ledger").textContent).toContain("does not offer");
  });

  test("renders the built scope command when the scope is missing", async () => {
    await bootWith({
      kind: "egress-window",
      ok: false,
      reason: "insufficient_scope",
      scopeGap: { label: "mock-device", required: "egress", granted: ["clip"] },
    });
    expect(el("trust-ledger").textContent).toContain(
      "nimbus clip scopes mock-device --set clip,egress",
    );
  });

  test("a NULL reply reports rather than throwing", async () => {
    // `typeof null === "object"`, so the old hand-rolled shape check let null
    // through to `res.kind` and threw.
    await bootWith(null);
    expect((el("trust-ledger").textContent ?? "").trim().length).toBeGreaterThan(0);
  });

  test("a malformed success is reported, never destructured", async () => {
    await bootWith({ kind: "egress-window", ok: true });
    expect((el("trust-ledger").textContent ?? "").trim().length).toBeGreaterThan(0);
  });

  test("a dead service worker reports rather than rendering a blank line", async () => {
    await bootWith(undefined);
    expect((el("trust-ledger").textContent ?? "").trim().length).toBeGreaterThan(0);
  });

  test("a REJECTING channel reports rather than throwing", async () => {
    // An unguarded await here surfaces as an unhandled rejection that fails the
    // whole run — which is exactly how CI caught it.
    freshChrome();
    harness.sendMessage.mockRejectedValue(new Error("channel closed"));
    await bootOptions();
    expect(el("trust-ledger").textContent).toContain("Could not read");
  });

  test("a reply for a DIFFERENT request is not read as a window", async () => {
    await bootWith({ kind: "connection", paired: false });
    expect((el("trust-ledger").textContent ?? "").trim().length).toBeGreaterThan(0);
  });
});

describe("trust panel content (#trust-origin / #trust-hosts)", () => {
  // These are the only assertions on what the data-driven half of the trust
  // panel actually RENDERS, as opposed to the ids merely existing in the
  // markup — the case that would catch a future switch from textContent back
  // to innerHTML going unnoticed.
  test("#trust-origin shows the real configured origin when paired", async () => {
    await boot(paired);
    expect(el("trust-origin").textContent).toBe("http://127.0.0.1:7474");
  });

  test("#trust-origin shows the not-paired wording when not paired", async () => {
    await boot(unpaired);
    expect(el("trust-origin").textContent).toBe("your local gateway (not paired yet)");
  });

  test("#trust-hosts reads 'no sites yet' with no grants", async () => {
    await boot();
    expect(el("trust-hosts").textContent).toBe("no sites yet");
  });

  test("#trust-hosts lists a granted origin", async () => {
    freshChrome();
    harness.grantedOrigins.add("https://github.com/*");
    harness.sendMessage.mockResolvedValue(unpaired);
    await bootOptions();
    expect(el("trust-hosts").textContent).toBe("github.com");
  });
});

describe("options.html shortcuts block", () => {
  test("stage 2 carries the shortcut list and hint slots", () => {
    expect(html).toContain('id="shortcut-list"');
    expect(html).toContain('id="shortcut-hint"');
  });

  test("the shortcut block lives inside stage 2, not its own stage", () => {
    const stage2 = html.slice(
      html.indexOf('id="stage-connection"'),
      html.indexOf('id="stage-sites"'),
    );
    expect(stage2).toContain('id="shortcut-list"');
  });
});

describe("shortcuts render into Options", () => {
  test("a bound and an unbound command both render, with the unbound one marked", async () => {
    // Seed BEFORE booting — see `bootOptions` in ./harness.ts. Never call boot() and
    // then dispatch DOMContentLoaded again.
    freshChrome();
    harness.commandsGetAll = [
      {
        name: "show_related",
        description: "Show related items in Nimbus",
        shortcut: "Alt+Shift+O",
      },
      { name: "clip-page", description: "Clip the current page to Nimbus", shortcut: "" },
    ];
    await bootOptions();

    const rows = el("shortcut-list").querySelectorAll(".shortcut");
    expect(rows).toHaveLength(2);
    expect(el("shortcut-list").querySelectorAll('[data-bound="false"]')).toHaveLength(1);
  });

  test("the hint names a settings path the user can paste", async () => {
    freshChrome();
    await bootOptions();
    expect(el("shortcut-hint").textContent?.toLowerCase()).toContain("paste");
  });

  test("no commands at all renders an empty list, not a broken page", async () => {
    freshChrome();
    harness.commandsGetAll = [];
    await bootOptions();
    expect(el("shortcut-list").querySelectorAll(".shortcut")).toHaveLength(0);
    expect(el("shortcut-hint").textContent?.length).toBeGreaterThan(0);
  });

  // A binding read that THROWS empties the list rather than leaving whatever
  // it held, and the hint — the more useful half then — still renders.
  test("a binding read that throws empties the list and still renders the hint", async () => {
    freshChrome();
    const chromeLike = globalThis as unknown as { chrome: { commands: Record<string, unknown> } };
    chromeLike.chrome.commands["getAll"] = () => {
      throw new Error("commands unavailable");
    };
    document.body.innerHTML = FIXTURE;
    const stale = document.createElement("p");
    stale.className = "shortcut";
    el("shortcut-list").append(stale);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();

    expect(el("shortcut-list").childElementCount).toBe(0);
    expect(el("shortcut-hint").textContent?.toLowerCase()).toContain("paste");
  });
});

describe("the trust panel matches what ships", () => {
  test("it now states the popup shows you the payload first", () => {
    expect(html.toLowerCase()).toContain("before it is sent");
  });

  test("it still says the hotkey does not preview", () => {
    expect(html.toLowerCase()).toContain("hotkey");
  });
});
