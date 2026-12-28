// Guards for the deploy-readiness messages.

import { describe, expect, test } from "vitest";
import {
  isDeployPreflightRequest,
  isDeployPreflightResponse,
  isServiceBindingsListResponse,
  isServiceBindRequest,
  isServiceBindResponse,
  isServiceUnbindRequest,
} from "../../../src/shared/messages.ts";
import { MAX_BRANCH_LEN, MAX_SERVICE_ID_LEN } from "../../../src/shared/services.ts";

describe("C10 deploy messages", () => {
  const ORIGIN = "https://github.com";

  test("a well-formed preflight request is accepted", () => {
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
      }),
    ).toBe(true);
  });
  test("a message of another kind is not a preflight request, whatever fields it has", () => {
    const fields = { product: "github", origin: ORIGIN, scope: "acme/web" };
    expect(isDeployPreflightRequest({ kind: "service-bind", ...fields })).toBe(false);
    expect(isDeployPreflightRequest(null)).toBe(false);
  });
  test("a missing or empty origin is rejected — it is part of the binding identity", () => {
    expect(
      isDeployPreflightRequest({ kind: "deploy-preflight", product: "github", scope: "acme/web" }),
    ).toBe(false);
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "github",
        origin: "",
        scope: "acme/web",
      }),
    ).toBe(false);
  });
  test("an over-long targetRef still passes — the handler, not the guard, falls it back", () => {
    const req = (targetRef: string) => ({
      kind: "deploy-preflight",
      product: "github",
      origin: ORIGIN,
      scope: "acme/web",
      targetRef,
    });
    expect(isDeployPreflightRequest(req("b".repeat(MAX_BRANCH_LEN)))).toBe(true);
    expect(isDeployPreflightRequest(req("b".repeat(MAX_BRANCH_LEN + 1)))).toBe(true);
  });
  test("an optional targetRef is accepted, a non-string one is not", () => {
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
        targetRef: "main",
      }),
    ).toBe(true);
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
        targetRef: 7,
      }),
    ).toBe(false);
  });
  test("an unknown product is rejected at the boundary", () => {
    expect(
      isDeployPreflightRequest({
        kind: "deploy-preflight",
        product: "nope",
        origin: ORIGIN,
        scope: "a",
      }),
    ).toBe(false);
  });
  test("a bind request must carry a valid binding", () => {
    expect(
      isServiceBindRequest({
        kind: "service-bind",
        binding: { product: "github", origin: ORIGIN, scope: "acme/web", serviceId: "web" },
      }),
    ).toBe(true);
    expect(isServiceBindRequest({ kind: "service-bind", binding: { product: "github" } })).toBe(
      false,
    );
    // A binding with no origin is exactly the ambiguity this field exists to
    // remove — the shared `isServiceBinding` guard must refuse it here too.
    expect(
      isServiceBindRequest({
        kind: "service-bind",
        binding: { product: "github", scope: "acme/web", serviceId: "web" },
      }),
    ).toBe(false);
  });
  test("an unbind request carries product, origin and scope", () => {
    expect(
      isServiceUnbindRequest({
        kind: "service-unbind",
        product: "github",
        origin: ORIGIN,
        scope: "acme/web",
      }),
    ).toBe(true);
  });
  test("an unbind request with a missing or empty origin is rejected", () => {
    expect(
      isServiceUnbindRequest({ kind: "service-unbind", product: "github", scope: "acme/web" }),
    ).toBe(false);
    expect(
      isServiceUnbindRequest({
        kind: "service-unbind",
        product: "github",
        origin: "",
        scope: "acme/web",
      }),
    ).toBe(false);
  });
  test("a refusal response names a reason from the closed set", () => {
    expect(
      isDeployPreflightResponse({ kind: "deploy-preflight", ok: false, reason: "unreachable" }),
    ).toBe(true);
    expect(
      isDeployPreflightResponse({ kind: "deploy-preflight", ok: false, reason: "invented" }),
    ).toBe(false);
  });
  test("a bind response reports unknown_service", () => {
    expect(
      isServiceBindResponse({ kind: "service-bind", ok: false, reason: "unknown_service" }),
    ).toBe(true);
  });
  test("a bindings-list response filters corrupt rows", () => {
    expect(
      isServiceBindingsListResponse({
        kind: "service-bindings-list",
        ok: true,
        bindings: [{ product: "github", origin: ORIGIN, scope: "a", serviceId: "b" }],
      }),
    ).toBe(true);
    expect(
      isServiceBindingsListResponse({
        kind: "service-bindings-list",
        ok: true,
        bindings: [{ product: "nope" }],
      }),
    ).toBe(false);
  });
  test("a bindings-list response accepts an honest ok:false, but not one carrying a corrupt binding", () => {
    expect(isServiceBindingsListResponse({ kind: "service-bindings-list", ok: false })).toBe(true);
    expect(
      isServiceBindingsListResponse({
        kind: "service-bindings-list",
        ok: true,
        bindings: [{ product: "nope" }],
      }),
    ).toBe(false);
  });
});

describe("DeployPreflightResponse ok arm", () => {
  const ok = (refBasis: unknown) => ({
    kind: "deploy-preflight",
    ok: true,
    serviceId: "web",
    ...(refBasis === undefined ? {} : { refBasis }),
    preflight: {
      service: "web",
      target_ref: "main",
      computed_at: "2026-09-10T00:00:00.000Z",
      verdict: "ok",
      checks: {
        active_p1_incidents: { count: 0, findings: [], gap: null },
        failing_ci_runs: { count: 0, findings: [], gap: null },
        merge_conflicts: { count: 0, findings: [], gap: null },
      },
    },
  });

  test.each(["page", "default_branch", "none"])("accepts refBasis %s", (basis) => {
    expect(isDeployPreflightResponse(ok(basis))).toBe(true);
  });

  // The worker sends its PARSED result (camelCase, tagged ids), so the guard
  // must check that shape — re-running the wire parser over it would skip
  // `risk` entirely and hand the renderer whatever arrived.
  const parsedRisk = {
    level: "high",
    why: "High risk.",
    factors: [
      {
        id: { known: true, value: "change_velocity" },
        level: "high",
        evidence: "6 in 24h",
        evaluated: true,
      },
      {
        id: { known: false, value: "moon_phase" },
        level: "unrecognised",
        evidence: "e",
        evaluated: true,
      },
      {
        id: { known: true, value: "time_of_week" },
        level: "unknown",
        evidence: "no time zone configured",
        evaluated: false,
      },
    ],
    unreadableFactors: 0,
    failAt: "high",
    verdictEscalated: true,
  };
  const withParsedRisk = (risk: unknown) => {
    const base = ok("page");
    return { ...base, preflight: { ...base.preflight, risk } };
  };

  test("accepts a preflight carrying a well-formed parsed risk", () => {
    expect(isDeployPreflightResponse(withParsedRisk(parsedRisk))).toBe(true);
    expect(isDeployPreflightResponse(withParsedRisk({ ...parsedRisk, failAt: null }))).toBe(true);
  });

  test.each([
    ["the wire shape", { level: "high", why: "w", factors: [], verdict_escalated: true }],
    ["factors not an array", { ...parsedRisk, factors: "nope" }],
    ["an unknown level", { ...parsedRisk, level: "dire" }],
    ["a bad failAt", { ...parsedRisk, failAt: "low" }],
    ["a negative unreadable count", { ...parsedRisk, unreadableFactors: -1 }],
    ["a string verdictEscalated", { ...parsedRisk, verdictEscalated: "yes" }],
    [
      "a factor with a bare string id",
      { ...parsedRisk, factors: [{ ...parsedRisk.factors[0], id: "x" }] },
    ],
    [
      "a factor with an unknown known id",
      {
        ...parsedRisk,
        factors: [{ ...parsedRisk.factors[0], id: { known: true, value: "moon" } }],
      },
    ],
    [
      "a factor missing evaluated",
      {
        ...parsedRisk,
        factors: [{ id: { known: true, value: "system_state" }, level: "low", evidence: "e" }],
      },
    ],
    [
      "an unevaluated factor carrying a level",
      {
        ...parsedRisk,
        factors: [
          {
            id: { known: true, value: "system_state" },
            level: "low",
            evidence: "e",
            evaluated: false,
          },
        ],
      },
    ],
    [
      "a numeric factor level",
      { ...parsedRisk, factors: [{ ...parsedRisk.factors[0], level: 1 }] },
    ],
    [
      "an unfamiliar factor id past the cap",
      {
        ...parsedRisk,
        factors: [{ ...parsedRisk.factors[0], id: { known: false, value: "z".repeat(65) } }],
      },
    ],
    ["null", null],
    ["a string", "high"],
  ])("rejects a preflight whose parsed risk is %s", (_label, risk) => {
    expect(isDeployPreflightResponse(withParsedRisk(risk))).toBe(false);
  });

  // A verdict that cannot say what it checked must not render as if it could.
  test.each([undefined, "", "invented", 1, null])("rejects refBasis %s", (basis) => {
    expect(isDeployPreflightResponse(ok(basis))).toBe(false);
  });
});

describe("DeployPreflightResponse unbound arm", () => {
  test("accepts an unbound refusal carrying a resolution", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        guessServiceId: "web",
        resolution: { kind: "resolved", serviceId: "checkout" },
      }),
    ).toBe(true);
  });

  test("rejects an unbound refusal with no resolution, or no guess", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        guessServiceId: "web",
      }),
    ).toBe(false);
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        resolution: { kind: "silent" },
      }),
    ).toBe(false);
  });

  test("rejects an unknown resolution kind rather than narrowing to it", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        guessServiceId: "w",
        resolution: { kind: "probably-fine" },
      }),
    ).toBe(false);
  });

  test("ambiguous must carry both a serviceId and candidates", () => {
    const base = { kind: "deploy-preflight", ok: false, reason: "unbound", guessServiceId: "w" };
    expect(
      isDeployPreflightResponse({
        ...base,
        resolution: { kind: "ambiguous", serviceId: "a", candidates: ["a", "b"] },
      }),
    ).toBe(true);
    expect(
      isDeployPreflightResponse({ ...base, resolution: { kind: "ambiguous", serviceId: "a" } }),
    ).toBe(false);
    expect(
      isDeployPreflightResponse({
        ...base,
        resolution: { kind: "ambiguous", candidates: ["a"] },
      }),
    ).toBe(false);
  });

  // LOAD-BEARING: this guard and `parseServiceResolution` validate ONE shape at
  // two boundaries — the wire body and the `chrome.runtime` message derived from
  // it. While the guard only asked `typeof === "string"`, a message the wire
  // parser would have rejected still reached the panel, which rendered the
  // impossible thing it described: an "ambiguous" picker with a single chip, or
  // a seed no chip can re-select after a refused bind.
  describe("a resolution must clear the same bar the wire parser sets", () => {
    const base = { kind: "deploy-preflight", ok: false, reason: "unbound", guessServiceId: "w" };
    const tooLong = "x".repeat(MAX_SERVICE_ID_LEN + 1);

    test("rejects an empty service id on resolved", () => {
      expect(
        isDeployPreflightResponse({ ...base, resolution: { kind: "resolved", serviceId: "" } }),
      ).toBe(false);
    });

    test("rejects a service id longer than the route's own bound", () => {
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "resolved", serviceId: tooLong },
        }),
      ).toBe(false);
      // Bounded, not merely non-empty: the longest ACCEPTED id proves the
      // rejection above is the bound firing and not an off-by-one elsewhere.
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "resolved", serviceId: tooLong.slice(1) },
        }),
      ).toBe(true);
    });

    // "Ambiguous" with one candidate is not ambiguity — it is a picker offering
    // the user a single choice. Everything else in this fixture is well-formed:
    // the id is bounded and IS the only candidate, so only the arity clause can
    // reject it.
    test("rejects ambiguous with fewer than two candidates", () => {
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "ambiguous", serviceId: "a", candidates: ["a"] },
        }),
      ).toBe(false);
    });

    // The seed the form shows must be one of the chips beside it, or the user
    // cannot get back to it after a refused bind. Two bounded candidates here,
    // so only the membership clause can reject it.
    test("rejects an ambiguous serviceId that is not among its candidates", () => {
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "ambiguous", serviceId: "cart", candidates: ["checkout", "web"] },
        }),
      ).toBe(false);
    });

    test("rejects an over-long candidate", () => {
      expect(
        isDeployPreflightResponse({
          ...base,
          resolution: { kind: "ambiguous", serviceId: "a", candidates: ["a", tooLong] },
        }),
      ).toBe(false);
    });
  });

  test("a non-unbound refusal carries no resolution and still parses", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unreachable",
      }),
    ).toBe(true);
  });
});
