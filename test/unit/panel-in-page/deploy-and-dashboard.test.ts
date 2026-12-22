// @vitest-environment jsdom
// The deploy-readiness section and the service dashboard panel.

import { describe, expect, it, vi } from "vitest";
import {
  flush,
  harness,
  headerText,
  loadPanel,
  mountPanelWithResolve,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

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
