// Routing for deploy readiness, the pre-review brief, the incident record and the egress ledger.

import { describe, expect, test, vi } from "vitest";
import type { Connection } from "../../../src/shared/types.ts";
import {
  CONNECTION_KEY,
  conn,
  harness,
  installWorkerHooks,
  jsonRes,
  load,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

describe("C10 routing", () => {
  test("routes deploy-preflight and answers on the port", async () => {
    await load();
    const res = await harness.emitMessage({
      kind: "deploy-preflight",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
    });
    expect(res).toMatchObject({ kind: "deploy-preflight" });
  });

  test("routes service-bindings-list", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "service-bindings-list" });
    expect(res).toMatchObject({ kind: "service-bindings-list", ok: true });
  });

  test("a malformed deploy-preflight is refused, not routed", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "deploy-preflight", product: "nope", scope: "" });
    expect(res).toBeUndefined();
  });

  test("service-bindings-list: a storage read failure → ok:false, not a fabricated empty list", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    const res = await harness.emitMessage({ kind: "service-bindings-list" });
    expect(res).toEqual({ kind: "service-bindings-list", ok: false });
  });

  test("routes service-bind", async () => {
    await load();
    const res = await harness.emitMessage({
      kind: "service-bind",
      binding: {
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
        serviceId: "svc-1",
      },
    });
    expect(res).toMatchObject({ kind: "service-bind" });
  });

  test("routes service-unbind", async () => {
    await load();
    const res = await harness.emitMessage({
      kind: "service-unbind",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
    });
    expect(res).toEqual({ kind: "service-bind", ok: true });
  });

  test("routes service-bindings-check, which needs a pairing", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "service-bindings-check" });
    expect(res).toEqual({ kind: "service-bindings-check", ok: false, reason: "not_paired" });
  });

  // Each route's first await is a storage read; a failing one must come back as
  // that route's own closed `server_error`, never an unhandled rejection that
  // leaves the panel waiting on a reply that never arrives.
  test.each([
    [
      "deploy-preflight",
      {
        kind: "deploy-preflight",
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
      },
      { kind: "deploy-preflight", ok: false, reason: "server_error" },
    ],
    [
      "service-bind",
      {
        kind: "service-bind",
        binding: {
          product: "github",
          origin: "https://github.com",
          scope: "acme/web",
          serviceId: "svc-1",
        },
      },
      { kind: "service-bind", ok: false, reason: "server_error" },
    ],
    [
      "service-unbind",
      {
        kind: "service-unbind",
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
      },
      { kind: "service-bind", ok: false, reason: "server_error" },
    ],
    [
      "service-bindings-check",
      { kind: "service-bindings-check" },
      { kind: "service-bindings-check", ok: false, reason: "server_error" },
    ],
  ])("%s: a storage read failure → server_error", async (_kind, message, expected) => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage(message)).toEqual(expected);
  });
});

describe("N8.1 pre-review routing", () => {
  const PR = "https://github.com/acme/web/pull/482";

  test("prereview on a PR page posts the resolveUrl to the gateway", async () => {
    // Before `load`: the worker's deps capture `fetch` at import.
    globalThis.fetch = vi.fn(async () => jsonRes(429, {}));
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({ kind: "prereview", pageUrl: PR });
    expect(res).toEqual({ kind: "prereview", ok: false, reason: "rate_limited" });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://127.0.0.1:8765/v1/prereview");
    expect(JSON.parse(String(init.body))).toEqual({ url: PR });
  });

  test("prereview off a PR page answers not_a_pr_page without a request", async () => {
    globalThis.fetch = vi.fn();
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({ kind: "prereview", pageUrl: "https://example.com/" });
    expect(res).toEqual({ kind: "prereview", ok: false, reason: "not_a_pr_page" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a malformed prereview is refused, not routed", async () => {
    await load();
    expect(await harness.emitMessage({ kind: "prereview", pageUrl: "" })).toBeUndefined();
  });

  test("prereview: a storage read failure → server_error", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "prereview", pageUrl: PR })).toEqual({
      kind: "prereview",
      ok: false,
      reason: "server_error",
    });
  });

  test("prereview-dismiss persists the flag and answers ok", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "prereview-dismiss" });
    expect(res).toEqual({ kind: "prereview-dismiss", ok: true });
    expect(harness.storage.get("prereview-hint-dismissed")).toBe(true);
  });

  test("prereview-dismiss: a storage write failure answers ok:false", async () => {
    await load();
    harness.storageSet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "prereview-dismiss" })).toEqual({
      kind: "prereview-dismiss",
      ok: false,
    });
  });
});

describe("N8.2 incident-record routing", () => {
  const INCIDENT = "https://acmeco.pagerduty.com/incidents/PT4KHLK";

  test("incident on a PagerDuty incident page asks the gateway with the resolveUrl", async () => {
    // Before `load`: the worker's deps capture `fetch` at import.
    globalThis.fetch = vi.fn(async () => jsonRes(429, {}));
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({ kind: "incident", pageUrl: INCIDENT });
    expect(res).toEqual({ kind: "incident", ok: false, reason: "rate_limited" });
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const sent = new URL(url);
    expect(`${sent.origin}${sent.pathname}`).toBe("http://127.0.0.1:8765/v1/incidents");
    expect(sent.searchParams.get("url")).toBe(INCIDENT);
    expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${conn.token}`);
  });

  test("incident off an incident page answers not_an_incident_page without a request", async () => {
    globalThis.fetch = vi.fn();
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({
      kind: "incident",
      pageUrl: "https://github.com/acme/web/pull/482",
    });
    expect(res).toEqual({ kind: "incident", ok: false, reason: "not_an_incident_page" });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a 401 from the incident route marks the pairing stale", async () => {
    globalThis.fetch = vi.fn(async () => jsonRes(401, { error: "unauthorized" }));
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({ kind: "incident", pageUrl: INCIDENT });
    expect(res).toEqual({ kind: "incident", ok: false, reason: "unauthorized" });
    await settle();
    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
  });

  test("a 401 on the popup's opening lookup says so and marks the pairing stale", async () => {
    // The first request a revoked browser makes when its popup opens: it used to answer `none`,
    // so the pairing looked fine until a clip had been previewed and sent.
    globalThis.fetch = vi.fn(async () => jsonRes(401, { error: "unauthorized" }));
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({
      kind: "clip-lookup",
      pageUrl: "https://blog.example.com/post",
    });
    expect(res).toEqual({ kind: "clip-lookup", state: "unauthorized" });
    await settle();
    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBe(true);
  });

  test("a lookup 401 that lands after a re-pair leaves the new pairing unmarked", async () => {
    // The popup sends a revoked browser to Options, so "re-paired while the lookup was in
    // flight" is a real order. The mark is pinned to the token the request was sent with.
    const fresh = { ...conn, token: "tok-new", pairedAt: 2 };
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn(async () => {
      harness.storage.set(CONNECTION_KEY, fresh);
      return jsonRes(401, { error: "unauthorized" });
    });
    const res = await harness.emitMessage({
      kind: "clip-lookup",
      pageUrl: "https://blog.example.com/post",
    });
    expect(res).toEqual({ kind: "clip-lookup", state: "unauthorized" });
    await settle();
    expect(harness.storage.get(CONNECTION_KEY)).toEqual(fresh);
  });

  test("a lookup the gateway cannot answer for another reason leaves the pairing alone", async () => {
    globalThis.fetch = vi.fn(async () => jsonRes(403, { error: "insufficient_scope" }));
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const res = await harness.emitMessage({
      kind: "clip-lookup",
      pageUrl: "https://blog.example.com/post",
    });
    expect(res).toEqual({ kind: "clip-lookup", state: "none" });
    await settle();
    expect((harness.storage.get(CONNECTION_KEY) as Connection).stale).toBeUndefined();
  });

  test("a malformed incident request is refused, not routed", async () => {
    await load();
    expect(await harness.emitMessage({ kind: "incident", pageUrl: "" })).toBeUndefined();
  });

  test("incident: a storage read failure → server_error", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "incident", pageUrl: INCIDENT })).toEqual({
      kind: "incident",
      ok: false,
      reason: "server_error",
    });
  });

  test("incidents-hint-dismiss persists the flag and answers ok", async () => {
    await load();
    const res = await harness.emitMessage({ kind: "incidents-hint-dismiss" });
    expect(res).toEqual({ kind: "incidents-hint-dismiss", ok: true });
    expect(harness.storage.get("incidents-hint-dismissed")).toBe(true);
  });

  test("incidents-hint-dismiss: a storage write failure answers ok:false", async () => {
    await load();
    harness.storageSet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "incidents-hint-dismiss" })).toEqual({
      kind: "incidents-hint-dismiss",
      ok: false,
    });
  });
});

describe("egress routing", () => {
  test.each(["egress-window", "egress-verify", "egress-prove"])(
    "%s: not paired answers not_paired under its own kind, without a request",
    async (kind) => {
      await load();
      globalThis.fetch = vi.fn();
      expect(await harness.emitMessage({ kind })).toEqual({
        kind,
        ok: false,
        reason: "not_paired",
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  test("egress-verify: a paired read returns the gateway's verdict, broken chain included", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn(async () =>
      jsonRes(200, { ok: false, verifiedRows: 40, brokenAt: 41, reason: "hash mismatch" }),
    );
    const res = await harness.emitMessage({ kind: "egress-verify" });
    expect(res).toEqual({
      kind: "egress-verify",
      ok: true,
      verdict: { intact: false, brokenAt: 41, verifiedRows: 40, reason: "hash mismatch" },
    });
    const [url] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(url).toBe("http://127.0.0.1:8765/v1/egress/verify");
  });

  test("egress-prove: a paired read passes the window through and returns the proof", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    const proof = {
      digest: "abc",
      sigB64: "c2ln",
      pubkeyB64: "cHVi",
      rowsTotal: 3,
      rowsTruncated: false,
    };
    globalThis.fetch = vi.fn(async () => jsonRes(200, proof));
    const res = await harness.emitMessage({ kind: "egress-prove", since: 3, until: 9 });
    expect(res).toEqual({ kind: "egress-prove", ok: true, proof });
    const [url] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(url).toContain("/v1/egress/prove?");
    expect(url).toContain("since=3");
    expect(url).toContain("until=9");
  });

  test("egress-window: a gateway without the route answers unsupported", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn(async () => jsonRes(404, { error: "not_found" }));
    expect(await harness.emitMessage({ kind: "egress-window" })).toEqual({
      kind: "egress-window",
      ok: false,
      reason: "unsupported",
    });
  });

  // The prefix branch hands every `egress-*` kind to the fan-out; the real
  // guards inside it decide. A kind none of them accepts — or a well-known kind
  // whose payload fails its guard — is answered under the REQUEST'S own kind,
  // and never reaches the gateway.
  test("an egress-* message no guard accepts answers server_error under its own kind", async () => {
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
    globalThis.fetch = vi.fn();
    expect(await harness.emitMessage({ kind: "egress-nonsense" })).toEqual({
      kind: "egress-nonsense",
      ok: false,
      reason: "server_error",
    });
    expect(await harness.emitMessage({ kind: "egress-window", before: -1 })).toEqual({
      kind: "egress-window",
      ok: false,
      reason: "server_error",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test("a storage failure answers server_error under the request's own kind", async () => {
    await load();
    harness.storageGet.mockRejectedValueOnce(new Error("boom"));
    expect(await harness.emitMessage({ kind: "egress-verify" })).toEqual({
      kind: "egress-verify",
      ok: false,
      reason: "server_error",
    });
  });

  test("a message that is not an object reaches no route at all", async () => {
    await load();
    globalThis.fetch = vi.fn();
    for (const message of [null, "egress-window", 42]) {
      expect(await harness.emitMessage(message)).toBeUndefined();
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
