// @vitest-environment jsdom
// The definition lane for a selected term.

import { describe, expect, it, vi } from "vitest";
import {
  applyIntent,
  flush,
  harness,
  headerText,
  loadPanel,
  mountPanelWithResolve,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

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
