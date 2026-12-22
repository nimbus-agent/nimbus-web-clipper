// Guards for the service-binding check, egress-ledger and DORA messages.

import { describe, expect, test } from "vitest";
import { DORA_RANGES, STATS_METRIC_IDS } from "../../../src/shared/dora.ts";
import {
  isDoraMetricsRequest,
  isDoraMetricsResponse,
  isEgressProveRequest,
  isEgressVerifyRequest,
  isEgressWindowRequest,
  isEgressWindowSuccess,
  isMetricsStatsRequest,
  isMetricsStatsResponse,
  isOpenDoraRequest,
  isServiceBindingsCheckResponse,
} from "../../../src/shared/messages.ts";
import { MAX_SERVICE_ID_LEN } from "../../../src/shared/services.ts";

describe("isServiceBindingsCheckResponse", () => {
  const ROW = {
    binding: {
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
      serviceId: "web",
    },
    status: { state: "agrees" },
  };

  test("accepts a well-formed check response", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [ROW],
      }),
    ).toBe(true);
  });

  test("rejects rows whose binding or status is not validated", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: { nope: 1 }, status: { state: "agrees" } }],
      }),
    ).toBe(false);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "vibes" } }],
      }),
    ).toBe(false);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "disagrees" } }],
      }),
    ).toBe(false);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "unchecked", reason: "whatever" } }],
      }),
    ).toBe(false);
  });

  test("rejects a bare array of rows without validating them", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: ["not a row"],
      }),
    ).toBe(false);
  });

  test("rejects an arbitrary string for the closed failure reason", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: false,
        reason: "because",
      }),
    ).toBe(false);
  });

  test("accepts every well-formed status state", () => {
    const base = ROW.binding;
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: base, status: { state: "unclaimed" } }],
      }),
    ).toBe(true);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: base, status: { state: "disagrees", proposedServiceId: "checkout" } }],
      }),
    ).toBe(true);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: base, status: { state: "ambiguous", candidates: ["web", "checkout"] } }],
      }),
    ).toBe(true);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding: base, status: { state: "unchecked", reason: "unreachable" } }],
      }),
    ).toBe(true);
  });

  test("rejects ambiguous candidates that are not all strings", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "ambiguous", candidates: ["web", 7] } }],
      }),
    ).toBe(false);
  });

  // The same contract as `isServiceResolutionOutcome` in deploy.test.ts, on the status that
  // reaches the Options table. It carries no `serviceId`, so membership does not
  // apply here — only the bound and the arity.
  test("rejects a disagrees whose proposed id exceeds the route's bound", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [
          {
            ...ROW,
            status: { state: "disagrees", proposedServiceId: "x".repeat(MAX_SERVICE_ID_LEN + 1) },
          },
        ],
      }),
    ).toBe(false);
    // An id AT the bound still passes — the rejection above is the bound, not
    // some earlier clause catching the fixture first.
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [
          {
            ...ROW,
            status: { state: "disagrees", proposedServiceId: "x".repeat(MAX_SERVICE_ID_LEN) },
          },
        ],
      }),
    ).toBe(true);
  });

  test("rejects an ambiguous status with fewer than two candidates", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ ...ROW, status: { state: "ambiguous", candidates: ["web"] } }],
      }),
    ).toBe(false);
  });

  test("accepts both closed ok:false reasons", () => {
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: false,
        reason: "not_paired",
      }),
    ).toBe(true);
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: false,
        reason: "server_error",
      }),
    ).toBe(true);
  });
});

describe("egress ledger request guards", () => {
  // `before`/`since`/`until` are ledger ids a PAGE script sends: absent, or a
  // non-negative integer. Anything else must be refused at the boundary rather
  // than reaching a gateway query string.
  test("isEgressWindowRequest accepts no cursor and a non-negative integer cursor", () => {
    expect(isEgressWindowRequest({ kind: "egress-window" })).toBe(true);
    expect(isEgressWindowRequest({ kind: "egress-window", before: 0 })).toBe(true);
    expect(isEgressWindowRequest({ kind: "egress-window", before: 55 })).toBe(true);
  });

  test("isEgressWindowRequest refuses a cursor that is negative, fractional or a string", () => {
    expect(isEgressWindowRequest({ kind: "egress-window", before: -1 })).toBe(false);
    expect(isEgressWindowRequest({ kind: "egress-window", before: 1.5 })).toBe(false);
    expect(isEgressWindowRequest({ kind: "egress-window", before: "55" })).toBe(false);
  });

  test("isEgressWindowRequest refuses the sibling kinds and non-objects", () => {
    expect(isEgressWindowRequest({ kind: "egress-verify" })).toBe(false);
    expect(isEgressWindowRequest({ kind: "egress-prove" })).toBe(false);
    expect(isEgressWindowRequest(null)).toBe(false);
    expect(isEgressWindowRequest("egress-window")).toBe(false);
  });

  test("isEgressVerifyRequest accepts only its own kind", () => {
    expect(isEgressVerifyRequest({ kind: "egress-verify" })).toBe(true);
    expect(isEgressVerifyRequest({ kind: "egress-window" })).toBe(false);
    expect(isEgressVerifyRequest({ kind: "egress-prove" })).toBe(false);
    expect(isEgressVerifyRequest(null)).toBe(false);
  });

  test("isEgressProveRequest accepts an open window and a bounded one", () => {
    expect(isEgressProveRequest({ kind: "egress-prove" })).toBe(true);
    expect(isEgressProveRequest({ kind: "egress-prove", since: 0, until: 9 })).toBe(true);
  });

  test("isEgressProveRequest checks BOTH bounds independently", () => {
    // One good bound beside one bad one isolates each clause: a guard that only
    // looked at `since` would pass the second fixture, and vice versa.
    expect(isEgressProveRequest({ kind: "egress-prove", since: -1, until: 9 })).toBe(false);
    expect(isEgressProveRequest({ kind: "egress-prove", since: 0, until: 2.5 })).toBe(false);
    expect(isEgressProveRequest({ kind: "egress-window", since: 0 })).toBe(false);
    expect(isEgressProveRequest(undefined)).toBe(false);
  });
});

describe("isEgressWindowSuccess", () => {
  const ok = {
    kind: "egress-window",
    ok: true,
    partition: { ours: [], others: [], unattributable: [] },
    ourLabel: "chrome",
    outcomes: {},
    rowsTotal: 0,
    rowsTruncated: false,
  };

  test("accepts a well-formed window", () => {
    expect(isEgressWindowSuccess(ok)).toBe(true);
  });

  test("refuses null — typeof null is 'object', which once reached res.kind and threw", () => {
    expect(isEgressWindowSuccess(null)).toBe(false);
  });

  test("refuses the failure arm and a success with no partition", () => {
    expect(isEgressWindowSuccess({ kind: "egress-window", ok: false, reason: "unsupported" })).toBe(
      false,
    );
    expect(isEgressWindowSuccess({ ...ok, partition: undefined })).toBe(false);
  });

  test.each(["ours", "others", "unattributable"])(
    "refuses a partition whose %s bucket is not an array",
    (bucket) => {
      const partition: Record<string, unknown> = { ours: [], others: [], unattributable: [] };
      partition[bucket] = {};
      expect(isEgressWindowSuccess({ ...ok, partition })).toBe(false);
    },
  );

  test("refuses a non-boolean rowsTruncated and a non-object outcomes", () => {
    expect(isEgressWindowSuccess({ ...ok, rowsTruncated: "no" })).toBe(false);
    expect(isEgressWindowSuccess({ ...ok, outcomes: null })).toBe(false);
  });
});

describe("DORA request guards", () => {
  test("accept every real range and metric", () => {
    for (const range of DORA_RANGES) {
      expect(isDoraMetricsRequest({ kind: "dora-metrics", serviceId: "web", range })).toBe(true);
      for (const metric of STATS_METRIC_IDS) {
        expect(
          isMetricsStatsRequest({ kind: "metrics-stats", serviceId: "web", range, metric }),
        ).toBe(true);
      }
    }
  });

  test("reject a string outside the lists — the type-narrow, runtime-wide trap", () => {
    expect(isDoraMetricsRequest({ kind: "dora-metrics", serviceId: "web", range: "30d" })).toBe(
      false,
    );
    expect(
      isMetricsStatsRequest({
        kind: "metrics-stats",
        serviceId: "web",
        range: "13w",
        metric: "lead_time",
      }),
    ).toBe(false);
  });

  test("reject an unsendable service id", () => {
    expect(isDoraMetricsRequest({ kind: "dora-metrics", serviceId: "", range: "13w" })).toBe(false);
    expect(isOpenDoraRequest({ kind: "open-dora", serviceId: "x".repeat(65) })).toBe(false);
    expect(isOpenDoraRequest({ kind: "open-dora", serviceId: "web" })).toBe(true);
  });
});

describe("DORA response guards", () => {
  const result = {
    service: "web",
    since_ms: 1,
    computed_at: "2026-09-10T00:00:00.000Z",
    metrics: Object.fromEntries(
      ["deployment_frequency", "lead_time_for_changes", "change_failure_rate", "mttr"].map((k) => [
        k,
        { value: 1, unit: "ratio", sample: 3, gap: null },
      ]),
    ),
  };

  test("an ok reply must carry a parseable envelope for the service asked about", () => {
    expect(isDoraMetricsResponse({ kind: "dora-metrics", ok: true, result }, "web")).toBe(true);
    expect(isDoraMetricsResponse({ kind: "dora-metrics", ok: true, result }, "other")).toBe(false);
  });

  test("a refusal must name a known reason", () => {
    expect(
      isDoraMetricsResponse({ kind: "dora-metrics", ok: false, reason: "unreachable" }, "web"),
    ).toBe(true);
    expect(
      isDoraMetricsResponse({ kind: "dora-metrics", ok: false, reason: "unsupported" }, "web"),
    ).toBe(false);
    expect(
      isMetricsStatsResponse(
        { kind: "metrics-stats", ok: false, reason: "unsupported" },
        "web",
        "mttr",
      ),
    ).toBe(true);
    expect(
      isMetricsStatsResponse({ kind: "metrics-stats", ok: false, reason: "nope" }, "web", "mttr"),
    ).toBe(false);
  });

  test("both reads can say the browser is not paired", () => {
    expect(
      isDoraMetricsResponse({ kind: "dora-metrics", ok: false, reason: "not_paired" }, "web"),
    ).toBe(true);
    expect(
      isMetricsStatsResponse(
        { kind: "metrics-stats", ok: false, reason: "not_paired" },
        "web",
        "mttr",
      ),
    ).toBe(true);
  });
});
