// The guard conditions that the happy-path fixtures of the other suites never reach.

import { describe, expect, test } from "vitest";
import {
  isBriefStartRequest,
  isCaptureResponse,
  isClipRequest,
  isDeployPreflightResponse,
  isFetchResponse,
  isRecognitionResponse,
  isResolveRequest,
  isResolveResponse,
  isServiceBindingsCheckResponse,
  isServiceBindingsListResponse,
  isServiceBindResponse,
} from "../../../src/shared/messages.ts";

describe("guard rungs the happy-path fixtures above never reach", () => {
  const recognition = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "a/b #1",
    resolveUrl: "https://github.com/a/b/pull/1",
  };

  test("isCaptureResponse refuses null and the wrong kind before reading `ok`", () => {
    expect(isCaptureResponse(null)).toBe(false);
    expect(isCaptureResponse({ kind: "clip", ok: false, reason: "empty" })).toBe(false);
  });

  test("a selection-mode capture round-trips the clip guard; an unknown mode does not", () => {
    const capture = {
      url: "https://x.test/a",
      title: "T",
      mode: "selection",
      body: "b",
      readableFound: false,
    };
    expect(isClipRequest({ kind: "clip", capture, tags: [] })).toBe(true);
    expect(isClipRequest({ kind: "clip", capture: { ...capture, mode: "page" }, tags: [] })).toBe(
      false,
    );
  });

  test("isResolveRequest accepts a string title and refuses a non-string one", () => {
    expect(isResolveRequest({ kind: "resolve", pageUrl: "https://x/y", title: "T" })).toBe(true);
    expect(isResolveRequest({ kind: "resolve", pageUrl: "https://x/y", title: 7 })).toBe(false);
  });

  test("a recognition's optional scope must be a string when present", () => {
    const wrap = (r: unknown) =>
      isRecognitionResponse({ kind: "recognition", ok: true, recognition: r });
    expect(wrap({ ...recognition, scope: "acme/web" })).toBe(true);
    expect(wrap({ ...recognition, scope: 7 })).toBe(false);
  });

  test("a resolve answer whose file is not an object is refused, not narrowed", () => {
    const base = {
      kind: "resolve",
      ok: true,
      recognition,
      outcome: { kind: "not-indexed", fetchable: false },
    };
    expect(isResolveResponse({ ...base, file: { kind: "unsupported" } })).toBe(true);
    expect(isResolveResponse({ ...base, file: "found" })).toBe(false);
    expect(isResolveResponse({ ...base, file: null })).toBe(false);
  });

  test("isFetchResponse refuses a non-object, the wrong kind, a bad recognition and a null outcome", () => {
    expect(isFetchResponse(null)).toBe(false);
    expect(
      isFetchResponse({ kind: "resolve", ok: true, recognition, outcome: { kind: "unfetchable" } }),
    ).toBe(false);
    expect(
      isFetchResponse({
        kind: "fetch",
        ok: true,
        recognition: { ok: true },
        outcome: { kind: "unfetchable" },
      }),
    ).toBe(false);
    expect(isFetchResponse({ kind: "fetch", ok: true, recognition, outcome: null })).toBe(false);
  });

  test("a brief pick that is not an object is refused", () => {
    const base = { kind: "brief-start", question: "q", useIndex: false };
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "tab", id: 1 }] })).toBe(true);
    expect(isBriefStartRequest({ ...base, picks: [null] })).toBe(false);
    expect(isBriefStartRequest({ ...base, picks: [1] })).toBe(false);
  });

  test("a forbidden resolution carries an optional, well-formed scopeGap", () => {
    const base = { kind: "deploy-preflight", ok: false, reason: "unbound", guessServiceId: "w" };
    expect(isDeployPreflightResponse({ ...base, resolution: { kind: "forbidden" } })).toBe(true);
    expect(
      isDeployPreflightResponse({
        ...base,
        resolution: {
          kind: "forbidden",
          scopeGap: { label: "chrome", required: "resolve", granted: ["clip"] },
        },
      }),
    ).toBe(true);
    expect(
      isDeployPreflightResponse({
        ...base,
        resolution: { kind: "forbidden", scopeGap: { label: "chrome" } },
      }),
    ).toBe(false);
  });

  test("isDeployPreflightResponse refuses null, a missing ok and a non-string reason", () => {
    expect(isDeployPreflightResponse(null)).toBe(false);
    expect(isDeployPreflightResponse({ kind: "deploy-preflight", reason: "unreachable" })).toBe(
      false,
    );
    expect(isDeployPreflightResponse({ kind: "deploy-preflight", ok: false, reason: 7 })).toBe(
      false,
    );
  });

  test("isServiceBindingsListResponse refuses a non-object and the wrong kind", () => {
    expect(isServiceBindingsListResponse(null)).toBe(false);
    expect(isServiceBindingsListResponse({ kind: "service-bind", ok: true, bindings: [] })).toBe(
      false,
    );
  });

  test("isServiceBindResponse accepts `malformed` — the fourth member of its closed set", () => {
    expect(isServiceBindResponse({ kind: "service-bind", ok: false, reason: "malformed" })).toBe(
      true,
    );
    expect(isServiceBindResponse({ kind: "service-bind", ok: false, reason: "rate_limited" })).toBe(
      false,
    );
  });

  test("a check row whose status is not an object is refused, and so is a non-object reply", () => {
    const binding = {
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
      serviceId: "web",
    };
    expect(
      isServiceBindingsCheckResponse({
        kind: "service-bindings-check",
        ok: true,
        rows: [{ binding, status: null }],
      }),
    ).toBe(false);
    expect(isServiceBindingsCheckResponse(null)).toBe(false);
    expect(isServiceBindingsCheckResponse("service-bindings-check")).toBe(false);
  });
});
