// Binding, unbinding and checking a service.

import { describe, expect, test, vi } from "vitest";
import type { ServiceResolveResult } from "../../../src/background/deploy-client.ts";
import {
  handleServiceBind,
  handleServiceBindingsCheck,
  handleServiceUnbind,
} from "../../../src/background/deploy-handlers.ts";
import type { ServiceBinding } from "../../../src/shared/services.ts";
import { deps, envelope, jsonRes, ORIGIN } from "./handler-deps.ts";

const unknownEnvelope = envelope({
  verdict: "warn",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: "unknown_service" },
    failing_ci_runs: { count: 0, findings: [], gap: "unknown_service" },
    merge_conflicts: { count: 0, findings: [], gap: "unknown_service" },
  },
});

describe("handleServiceBind", () => {
  const bindReq = {
    kind: "service-bind",
    binding: { product: "github", origin: ORIGIN, scope: "acme/web", serviceId: "web" },
  } as const;

  test("saves a binding the gateway recognises", async () => {
    const putBinding = vi.fn(async () => undefined);
    const r = await handleServiceBind(bindReq, deps({ putBinding }));
    expect(r).toEqual({ kind: "service-bind", ok: true });
    expect(putBinding).toHaveBeenCalledWith(bindReq.binding);
  });

  // `isServiceBinding` is a shape CHECK — it accepts extra properties — so a
  // handler that stored `req.binding` would let a content script write whatever
  // it liked into a storage quota shared with the clip queue. What is persisted
  // is rebuilt from the five fields the type declares.
  test("persists a reconstructed binding, never the request's own object", async () => {
    const putBinding = vi.fn(async (_entry: ServiceBinding) => undefined);
    const hostile = {
      kind: "service-bind",
      binding: {
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
        serviceId: "web",
        defaultBranch: "main",
        junk: "x".repeat(1024),
        nested: { more: "junk" },
      },
    } as unknown as Parameters<typeof handleServiceBind>[0];
    const r = await handleServiceBind(hostile, deps({ putBinding }));
    expect(r).toEqual({ kind: "service-bind", ok: true });
    const stored = putBinding.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(stored).toEqual({
      product: "github",
      origin: ORIGIN,
      scope: "acme/web",
      serviceId: "web",
      defaultBranch: "main",
    });
    expect(Object.keys(stored)).not.toContain("junk");
    expect(Object.keys(stored)).not.toContain("nested");
  });

  // exactOptionalPropertyTypes: an ABSENT defaultBranch must stay absent, not
  // become an explicit `undefined` the guard would then have to tolerate.
  test("omits defaultBranch entirely when the request carried none", async () => {
    const putBinding = vi.fn(async (_entry: ServiceBinding) => undefined);
    await handleServiceBind(bindReq, deps({ putBinding }));
    const stored = putBinding.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(["origin", "product", "scope", "serviceId"]);
  });

  test("refuses — and does NOT save — an id the gateway has never heard of", async () => {
    const putBinding = vi.fn(async () => undefined);
    const r = await handleServiceBind(
      bindReq,
      deps({
        putBinding,
        doFetch: (async () => jsonRes(unknownEnvelope)) as unknown as typeof fetch,
      }),
    );
    expect(r).toEqual({ kind: "service-bind", ok: false, reason: "unknown_service" });
    expect(putBinding).not.toHaveBeenCalled();
  });

  test("SAVES a service that exists but has no repos bound — a different problem", async () => {
    const putBinding = vi.fn(async () => undefined);
    const noRepos = envelope({
      verdict: "warn",
      checks: {
        active_p1_incidents: { count: 0, findings: [], gap: "no_pagerduty_mapping" },
        failing_ci_runs: { count: 0, findings: [], gap: "no_repos" },
        merge_conflicts: { count: 0, findings: [], gap: "no_repos" },
      },
    });
    const r = await handleServiceBind(
      bindReq,
      deps({ putBinding, doFetch: (async () => jsonRes(noRepos)) as unknown as typeof fetch }),
    );
    expect(r).toEqual({ kind: "service-bind", ok: true });
    expect(putBinding).toHaveBeenCalled();
  });

  test("an unreachable gateway does not save a binding it could not check", async () => {
    const putBinding = vi.fn(async () => undefined);
    const r = await handleServiceBind(
      bindReq,
      deps({
        putBinding,
        doFetch: (async () => {
          throw new TypeError("failed to fetch");
        }) as unknown as typeof fetch,
      }),
    );
    expect(r).toEqual({ kind: "service-bind", ok: false, reason: "unreachable" });
    expect(putBinding).not.toHaveBeenCalled();
  });
});

describe("handleServiceUnbind", () => {
  test("drops the named binding", async () => {
    const dropBinding = vi.fn(async () => undefined);
    const r = await handleServiceUnbind(
      { kind: "service-unbind", product: "github", origin: ORIGIN, scope: "acme/web" },
      deps({ dropBinding }),
    );
    expect(r).toEqual({ kind: "service-bind", ok: true });
    expect(dropBinding).toHaveBeenCalledWith(ORIGIN, "github", "acme/web");
  });

  // The regression this fix closes: dropping a binding on one self-hosted
  // instance must not touch the other instance's binding for the same scope.
  test("passes the request's origin through, not just product and scope", async () => {
    const dropBinding = vi.fn(async () => undefined);
    await handleServiceUnbind(
      {
        kind: "service-unbind",
        product: "jenkins",
        origin: "https://jenkins.dev.local",
        scope: "platform/web",
      },
      deps({ dropBinding }),
    );
    expect(dropBinding).toHaveBeenCalledWith(
      "https://jenkins.dev.local",
      "jenkins",
      "platform/web",
    );
  });
});

describe("handleServiceBindingsCheck", () => {
  const B = (scope: string, serviceId: string) => ({
    product: "github" as const,
    origin: "https://github.com",
    scope,
    serviceId,
  });

  test("classifies each binding independently, and one failure does not sink the rest", async () => {
    const answers: Record<string, ServiceResolveResult> = {
      "github:acme/agree": {
        ok: true,
        value: { service: "agree", ambiguous: false, candidates: ["agree"] },
      },
      "github:acme/stale": {
        ok: true,
        value: { service: "moved", ambiguous: false, candidates: ["moved"] },
      },
      "github:acme/none": { ok: true, value: { service: null, ambiguous: false, candidates: [] } },
      "github:acme/two": {
        ok: true,
        value: { service: "a", ambiguous: true, candidates: ["a", "b"] },
      },
      "github:acme/boom": { ok: false, reason: "rate_limited" },
    };
    const out = await handleServiceBindingsCheck(
      deps({
        getBindings: async () => [
          B("acme/agree", "agree"),
          B("acme/stale", "old"),
          B("acme/none", "x"),
          B("acme/two", "a"),
          B("acme/boom", "z"),
        ],
        resolveService: async (_o, _t, urn) => answers[urn] ?? { ok: false, reason: "unsupported" },
      }),
    );

    expect(out.ok).toBe(true);
    const states = out.ok ? out.rows.map((r) => r.status) : [];
    expect(states[0]).toEqual({ state: "agrees" });
    expect(states[1]).toEqual({ state: "disagrees", proposedServiceId: "moved" });
    expect(states[2]).toEqual({ state: "unclaimed" });
    expect(states[3]).toEqual({ state: "ambiguous", candidates: ["a", "b"] });
    expect(states[4]).toEqual({ state: "unchecked", reason: "rate_limited" });
  });

  test("a binding whose product has no URN provider is unchecked WITHOUT a request", async () => {
    // `called` is the point of this test. The default `resolveService` also
    // answers `unsupported`, so asserting only the status would pass even if the
    // URN guard were deleted — the test would prove nothing about the branch it
    // exists to cover.
    let called = false;
    const out = await handleServiceBindingsCheck(
      deps({
        getBindings: async () => [
          { product: "jira", origin: "https://jira.acme.com", scope: "PROJ", serviceId: "x" },
        ],
        resolveService: async () => {
          called = true;
          return { ok: false, reason: "unsupported" };
        },
      }),
    );
    expect(called).toBe(false);
    expect(out.ok && out.rows[0]?.status).toEqual({ state: "unchecked", reason: "unsupported" });
  });

  test("nothing paired is not_paired, with no requests made", async () => {
    let called = false;
    const out = await handleServiceBindingsCheck(
      deps({
        getConnection: async () => null,
        getBindings: async () => [B("acme/web", "web")],
        resolveService: async () => {
          called = true;
          return { ok: false, reason: "unsupported" };
        },
      }),
    );
    expect(called).toBe(false);
    expect(out).toEqual({ kind: "service-bindings-check", ok: false, reason: "not_paired" });
  });

  test("a rejected resolve is unchecked rather than a thrown check", async () => {
    const out = await handleServiceBindingsCheck(
      deps({
        getBindings: async () => [B("acme/web", "web")],
        resolveService: async () => {
          throw new Error("boom");
        },
      }),
    );
    expect(out.ok && out.rows[0]?.status).toEqual({ state: "unchecked", reason: "server_error" });
  });

  // Distinguishes `Promise.allSettled` from `Promise.all`: a genuine REJECTION
  // (not merely a resolved `{ ok: false }`) on one binding, alongside siblings
  // that resolve normally to DIFFERENT non-unchecked states. `Promise.all`
  // would reject the whole batch on the throw, so the check itself would throw
  // instead of returning `{ ok: true, rows: [...] }` — and even if only the
  // thrown row's status were asserted, that alone would not show the siblings
  // survived.
  test("a thrown resolve among several does not sink the siblings' answers", async () => {
    const out = await handleServiceBindingsCheck(
      deps({
        getBindings: async () => [
          B("acme/agree", "agree"),
          B("acme/boom", "z"),
          B("acme/stale", "old"),
        ],
        resolveService: async (_o, _t, urn) => {
          if (urn === "github:acme/boom") {
            throw new Error("boom");
          }
          return urn === "github:acme/agree"
            ? { ok: true, value: { service: "agree", ambiguous: false, candidates: ["agree"] } }
            : { ok: true, value: { service: "moved", ambiguous: false, candidates: ["moved"] } };
        },
      }),
    );
    expect(out.ok).toBe(true);
    const states = out.ok ? out.rows.map((r) => r.status) : [];
    expect(states[0]).toEqual({ state: "agrees" });
    expect(states[1]).toEqual({ state: "unchecked", reason: "server_error" });
    expect(states[2]).toEqual({ state: "disagrees", proposedServiceId: "moved" });
  });
});
