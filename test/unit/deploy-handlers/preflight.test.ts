// handleDeployPreflight.

import { describe, expect, test, vi } from "vitest";
import { handleDeployPreflight } from "../../../src/background/deploy-handlers.ts";
import { MAX_BRANCH_LEN, type ServiceBinding } from "../../../src/shared/services.ts";
import { deps, envelope, jsonRes, ORIGIN } from "./handler-deps.ts";

const req = {
  kind: "deploy-preflight",
  product: "github",
  origin: ORIGIN,
  scope: "acme/web",
} as const;

describe("handleDeployPreflight", () => {
  test("an unbound scope refuses with the slug guess as the seed", async () => {
    const r = await handleDeployPreflight(req, deps());
    expect(r).toEqual({
      kind: "deploy-preflight",
      ok: false,
      reason: "unbound",
      guessServiceId: "web",
      resolution: { kind: "silent" },
    });
  });

  test("no paired gateway origin is unreachable, not unbound", async () => {
    const r = await handleDeployPreflight(req, deps({ getConnection: async () => null }));
    expect(r).toEqual({ kind: "deploy-preflight", ok: false, reason: "unreachable" });
  });

  // The page's branch arrives on the request as `targetRef` — the panel reads
  // it off the resolve answer's `item.branch`. The worker reads no item itself.
  describe("refBasis — what the CI check was actually asked about", () => {
    const bound = (defaultBranch?: string): ServiceBinding => ({
      product: "github",
      origin: ORIGIN,
      scope: "acme/web",
      serviceId: "web",
      ...(defaultBranch === undefined ? {} : { defaultBranch }),
    });

    const ask = async (binding: ServiceBinding, targetRef?: string) => {
      const doFetch = vi.fn(async (_url: string) => jsonRes(envelope()));
      const r = await handleDeployPreflight(
        { ...req, ...(targetRef === undefined ? {} : { targetRef }) },
        deps({
          getBindings: async () => [binding],
          doFetch: doFetch as unknown as typeof fetch,
        }),
      );
      const urls = doFetch.mock.calls.map((c) => c[0]);
      return { r, urls, sent: urls.find((u) => u.includes("/v1/preflight/deploy")) };
    };

    test("the page's branch is sent as target_ref and is the page's", async () => {
      const { r, sent, urls } = await ask(bound("main"), "feat/x");
      expect(sent).toContain("target_ref=feat%2Fx");
      expect(r).toMatchObject({ ok: true, refBasis: "page" });
      // One request: the preflight. No item read, tokenless or otherwise.
      expect(urls).toHaveLength(1);
    });

    test("no targetRef falls to the binding's default, and says so", async () => {
      const { r, sent, urls } = await ask(bound("release"));
      expect(sent).toContain("target_ref=release");
      expect(r).toMatchObject({ ok: true, refBasis: "default_branch" });
      expect(urls.some((u) => u.includes("/v1/items/"))).toBe(false);
    });

    test("an EMPTY targetRef is no ref at all — the binding's default answers", async () => {
      const { r, sent } = await ask(bound("release"), "");
      expect(sent).toContain("target_ref=release");
      expect(r).toMatchObject({ ok: true, refBasis: "default_branch" });
    });

    // The guard bounds it too; this is the second lock. An over-long ref would
    // reach `fetchPreflight` and come back `malformed`, losing the whole verdict
    // for want of one ref-scoped check.
    test("an over-long targetRef falls to the binding's default, never `malformed`", async () => {
      const { r, sent } = await ask(bound("release"), "b".repeat(MAX_BRANCH_LEN + 1));
      expect(sent).toContain("target_ref=release");
      expect(r).toMatchObject({ ok: true, refBasis: "default_branch" });
    });

    // The literal HEAD matches no branch, so the gateway's zero means "not looked at".
    test("no branch from anywhere is `none`, not a checked ref", async () => {
      const { r, sent } = await ask(bound());
      expect(sent).toContain("target_ref=HEAD");
      expect(r).toMatchObject({ ok: true, refBasis: "none" });
    });

    test("a whitespace-only default branch is `none`", async () => {
      const { r } = await ask(bound("   "));
      expect(r).toMatchObject({ ok: true, refBasis: "none" });
    });

    // Whichever rung supplied the literal, it still matches no branch.
    test.each([
      ["a stored default branch", "HEAD", undefined],
      ["the request", "main", "HEAD"],
    ])("a literal HEAD from %s is `none`", async (_label, defaultBranch, targetRef) => {
      const { r, sent } = await ask(bound(defaultBranch), targetRef);
      expect(sent).toContain("target_ref=HEAD");
      expect(r).toMatchObject({ ok: true, refBasis: "none" });
    });
  });

  // The bug this fix closes: a binding for the SAME product/scope on a
  // DIFFERENT self-hosted origin must never answer this request — that would
  // silently render one instance's verdict on the other instance's page.
  test("a binding on a different origin is treated as unbound, not reused", async () => {
    const r = await handleDeployPreflight(
      { ...req, origin: "https://jenkins.prod.local" },
      deps({
        getBindings: async () => [
          {
            product: "github",
            origin: "https://jenkins.dev.local",
            scope: "acme/web",
            serviceId: "web",
          },
        ],
      }),
    );
    expect(r).toEqual({
      kind: "deploy-preflight",
      ok: false,
      reason: "unbound",
      guessServiceId: "web",
      resolution: { kind: "silent" },
    });
  });

  test("with neither branch nor defaultBranch it still asks — two checks answer regardless", async () => {
    const doFetch = vi.fn(async () => jsonRes(envelope()));
    const r = await handleDeployPreflight(
      req,
      deps({
        getBindings: async () => [
          { product: "github", origin: ORIGIN, scope: "acme/web", serviceId: "web" },
        ],
        doFetch: doFetch as unknown as typeof fetch,
      }),
    );
    expect(r.ok).toBe(true);
    expect(doFetch).toHaveBeenCalled();
  });

  test("an unbound repo with one claimant resolves to it", async () => {
    const out = await handleDeployPreflight(
      req,
      deps({
        resolveService: async () => ({
          ok: true,
          value: { service: "checkout", ambiguous: false, candidates: ["checkout"] },
        }),
      }),
    );
    expect(out).toMatchObject({
      ok: false,
      reason: "unbound",
      guessServiceId: "web",
      resolution: { kind: "resolved", serviceId: "checkout" },
    });
  });

  test("two claimants become ambiguous, seeded from service not candidates[0]", async () => {
    const out = await handleDeployPreflight(
      req,
      deps({
        resolveService: async () => ({
          ok: true,
          // `service` deliberately is NOT `candidates[0]` here: `parseServiceResolution`
          // only requires `service` to be a MEMBER of `candidates`, not the first one.
          // Upstream happens to always send them equal, which is exactly why this
          // fixture must not — a wire-realistic ordering would pass even if the
          // implementation wrongly seeded from `candidates[0]`.
          value: { service: "checkout", ambiguous: true, candidates: ["cart", "checkout"] },
        }),
      }),
    );
    expect(out).toMatchObject({
      resolution: { kind: "ambiguous", serviceId: "checkout", candidates: ["cart", "checkout"] },
    });
  });

  test("no claimant is unclaimed, and the guess survives", async () => {
    const out = await handleDeployPreflight(
      req,
      deps({
        resolveService: async () => ({
          ok: true,
          value: { service: null, ambiguous: false, candidates: [] },
        }),
      }),
    );
    expect(out).toMatchObject({ guessServiceId: "web", resolution: { kind: "unclaimed" } });
  });

  test("a 403 becomes forbidden, with the device label attached for the command", async () => {
    const out = await handleDeployPreflight(
      req,
      deps({
        resolveService: async () => ({
          ok: false,
          reason: "insufficient_scope",
          scopeGap: { required: "resolve", granted: ["clip"] },
        }),
      }),
    );
    expect(out).toMatchObject({
      resolution: {
        kind: "forbidden",
        scopeGap: { label: "laptop", required: "resolve", granted: ["clip"] },
      },
    });
  });

  test.each([
    "unsupported",
    "unauthorized",
    "rate_limited",
    "unreachable",
    "server_error",
  ] as const)("%s is silent — the guess, and no sentence", async (reason) => {
    const out = await handleDeployPreflight(
      req,
      deps({
        resolveService: async () => ({ ok: false, reason }),
      }),
    );
    expect(out).toMatchObject({ guessServiceId: "web", resolution: { kind: "silent" } });
  });

  test("a product with no URN provider is silent without a request", async () => {
    let called = false;
    const out = await handleDeployPreflight(
      { ...req, product: "jira", origin: "https://jira.acme.com", scope: "PROJ" },
      deps({
        resolveService: async () => {
          called = true;
          return { ok: false, reason: "unsupported" };
        },
      }),
    );
    expect(called).toBe(false);
    expect(out).toMatchObject({ resolution: { kind: "silent" } });
  });

  // `resolutionFor`'s doc comment promises it never throws, and the `unbound`
  // answer it decorates is correct with or without a resolution. Unguarded,
  // a rejection here would escape `handleDeployPreflight` entirely and the
  // panel would render a `server_error` refusal in place of the bind form the
  // user needs — so the promise is defended, not merely asserted. Its sibling
  // `handleServiceBindingsCheck` already wraps the same injected dep in
  // `Promise.allSettled`; this is the other half of that symmetry.
  test("a THROWING resolveService is silent, not a thrown preflight", async () => {
    const out = await handleDeployPreflight(
      req,
      deps({
        resolveService: async () => {
          throw new Error("boom");
        },
      }),
    );
    expect(out).toMatchObject({
      ok: false,
      reason: "unbound",
      guessServiceId: "web",
      resolution: { kind: "silent" },
    });
  });

  test("nothing paired refuses before resolving", async () => {
    const out = await handleDeployPreflight(req, deps({ getConnection: async () => null }));
    expect(out).toEqual({ kind: "deploy-preflight", ok: false, reason: "unreachable" });
  });

  // A 403 whose body carried no parseable scope detail is still `forbidden` —
  // the user can still be told to grant a scope — but with no invented gap.
  test("a 403 with no scope detail is forbidden with NO scopeGap key", async () => {
    const out = await handleDeployPreflight(
      req,
      deps({ resolveService: async () => ({ ok: false, reason: "insufficient_scope" }) }),
    );
    expect(out).toMatchObject({ reason: "unbound", resolution: { kind: "forbidden" } });
    const resolution = (out as { resolution?: Record<string, unknown> }).resolution;
    expect(resolution).toEqual({ kind: "forbidden" });
  });

  const bound = [
    { product: "github", origin: ORIGIN, scope: "acme/web", serviceId: "web" },
  ] as const;

  test("a bound scope whose preflight read fails reports THAT reason", async () => {
    const doFetch = vi.fn(async () => jsonRes({ error: "boom" }, 500));
    const out = await handleDeployPreflight(
      req,
      deps({
        getBindings: async () => [...bound],
        doFetch: doFetch as unknown as typeof fetch,
      }),
    );
    expect(out).toEqual({ kind: "deploy-preflight", ok: false, reason: "server_error" });
  });
});
