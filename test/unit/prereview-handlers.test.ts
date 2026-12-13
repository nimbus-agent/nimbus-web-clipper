// test/unit/prereview-handlers.test.ts
import { describe, expect, test, vi } from "vitest";
import { PREREVIEW_BRIEF } from "../../scripts/screenshots/gateway-fixtures.ts";
import type { PrereviewClientResult } from "../../src/background/prereview-client.ts";
import {
  handlePrereview,
  handlePrereviewDismiss,
  type PrereviewDeps,
} from "../../src/background/prereview-handlers.ts";
import { type PrereviewBrief, parsePrereviewBrief } from "../../src/shared/prereview.ts";

const CONN = { origin: "http://127.0.0.1:7474", token: "tok", label: "laptop", pairedAt: 1 };
const PR_URL = "https://github.com/acme/web/pull/482/files";
const BRIEF: PrereviewBrief = (() => {
  const brief = parsePrereviewBrief(PREREVIEW_BRIEF);
  if (brief === null) throw new Error("fixture brief must parse");
  return brief;
})();

const GAP = { required: "prereview", granted: ["clip", "briefs"] };

function deps(over: Partial<PrereviewDeps> = {}): PrereviewDeps {
  return {
    getConnection: async () => CONN,
    getOrigins: async () => [],
    isHintDismissed: async () => false,
    setHintDismissed: async () => undefined,
    post: vi.fn(async (): Promise<PrereviewClientResult> => ({ ok: true, brief: BRIEF })),
    doFetch: vi.fn() as unknown as typeof fetch,
    ...over,
  };
}

describe("handlePrereview", () => {
  test.each([
    ["an unconfigured origin", "https://intranet.example/acme/web/pull/1"],
    ["an unrecognised GitHub issue path", "https://github.com/acme/web/issues/12"],
    ["a recognised GitHub page that is not a PR", "https://github.com/acme/web/blob/main/a.ts"],
    ["a non-URL", "not a url"],
  ])("%s → not_a_pr_page, the gateway is never asked", async (_name, pageUrl) => {
    const d = deps();
    const res = await handlePrereview({ kind: "prereview", pageUrl }, d);
    expect(res).toEqual({ kind: "prereview", ok: false, reason: "not_a_pr_page" });
    expect(d.post).not.toHaveBeenCalled();
  });

  test("no connection → unpaired, the gateway is never asked", async () => {
    const d = deps({ getConnection: async () => null });
    const res = await handlePrereview({ kind: "prereview", pageUrl: PR_URL }, d);
    expect(res).toEqual({ kind: "prereview", ok: false, reason: "unpaired" });
    expect(d.post).not.toHaveBeenCalled();
  });

  test("a PR page posts the recognised resolveUrl and passes the brief through", async () => {
    const d = deps();
    const res = await handlePrereview({ kind: "prereview", pageUrl: PR_URL }, d);
    expect(d.post).toHaveBeenCalledWith(CONN.origin, CONN.token, PR_URL, d.doFetch);
    expect(res).toEqual({ kind: "prereview", ok: true, brief: BRIEF });
  });

  test("a configured self-hosted origin is honoured", async () => {
    const d = deps({
      getOrigins: async () => [{ origin: "https://git.corp.example", product: "github" }],
    });
    const url = "https://git.corp.example/acme/web/pull/7";
    await handlePrereview({ kind: "prereview", pageUrl: url }, d);
    expect(d.post).toHaveBeenCalledWith(CONN.origin, CONN.token, url, d.doFetch);
  });

  test("a miss passes through as unresolved", async () => {
    const d = deps({
      post: vi.fn(
        async (): Promise<PrereviewClientResult> => ({
          ok: false,
          reason: "unresolved",
          miss: "not_indexed",
        }),
      ),
    });
    const res = await handlePrereview({ kind: "prereview", pageUrl: PR_URL }, d);
    expect(res).toEqual({
      kind: "prereview",
      ok: false,
      reason: "unresolved",
      miss: "not_indexed",
    });
  });

  test.each([
    "unsupported",
    "unauthorized",
    "rate_limited",
    "unreachable",
    "timeout",
    "server_error",
    "malformed",
  ] as const)("a client %s passes through", async (reason) => {
    const d = deps({
      post: vi.fn(async (): Promise<PrereviewClientResult> => ({ ok: false, reason })),
    });
    const res = await handlePrereview({ kind: "prereview", pageUrl: PR_URL }, d);
    expect(res).toEqual({ kind: "prereview", ok: false, reason });
  });

  test.each([true, false])(
    "insufficient_scope labels the gap and reports dismissed=%s — and still asked",
    async (dismissed) => {
      const d = deps({
        isHintDismissed: async () => dismissed,
        post: vi.fn(
          async (): Promise<PrereviewClientResult> => ({
            ok: false,
            reason: "insufficient_scope",
            scopeGap: GAP,
          }),
        ),
      });
      const res = await handlePrereview({ kind: "prereview", pageUrl: PR_URL }, d);
      expect(d.post).toHaveBeenCalledTimes(1);
      expect(res).toEqual({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed,
        scopeGap: { label: "laptop", ...GAP },
      });
    },
  );

  test("insufficient_scope without a gap carries no scopeGap key", async () => {
    const d = deps({
      post: vi.fn(
        async (): Promise<PrereviewClientResult> => ({ ok: false, reason: "insufficient_scope" }),
      ),
    });
    const res = await handlePrereview({ kind: "prereview", pageUrl: PR_URL }, d);
    expect(res).toEqual({
      kind: "prereview",
      ok: false,
      reason: "insufficient_scope",
      dismissed: false,
    });
    expect(Object.hasOwn(res, "scopeGap")).toBe(false);
  });

  test("an unreadable dismissal pref shows the hint, never server_error", async () => {
    const d = deps({
      isHintDismissed: async () => {
        throw new Error("storage");
      },
      post: vi.fn(
        async (): Promise<PrereviewClientResult> => ({ ok: false, reason: "insufficient_scope" }),
      ),
    });
    const res = await handlePrereview({ kind: "prereview", pageUrl: PR_URL }, d);
    expect(res).toEqual({
      kind: "prereview",
      ok: false,
      reason: "insufficient_scope",
      dismissed: false,
    });
  });

  test("a rejecting post → server_error", async () => {
    const d = deps({
      post: vi.fn(async (): Promise<PrereviewClientResult> => {
        throw new Error("boom");
      }),
    });
    const res = await handlePrereview({ kind: "prereview", pageUrl: PR_URL }, d);
    expect(res).toEqual({ kind: "prereview", ok: false, reason: "server_error" });
  });
});

describe("handlePrereviewDismiss", () => {
  test("persists the dismissal and answers ok", async () => {
    const setHintDismissed = vi.fn(async () => undefined);
    const res = await handlePrereviewDismiss(deps({ setHintDismissed }));
    expect(setHintDismissed).toHaveBeenCalledWith(true);
    expect(res).toEqual({ kind: "prereview-dismiss", ok: true });
  });

  test("a failed write answers ok:false instead of rejecting", async () => {
    const setHintDismissed = vi.fn(async () => {
      throw new Error("quota");
    });
    const res = await handlePrereviewDismiss(deps({ setHintDismissed }));
    expect(res).toEqual({ kind: "prereview-dismiss", ok: false });
  });
});
