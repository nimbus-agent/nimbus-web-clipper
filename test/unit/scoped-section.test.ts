// @vitest-environment jsdom
// test/unit/scoped-section.test.ts
// The generic controller's branches its two wrappers' suites do not reach.
// Everything else — key, re-ask latch, dismissal — is covered through
// prereview-section.test.ts and incident-section.test.ts.
import { describe, expect, test } from "vitest";
import {
  mountScopedSection,
  type ScopedCtx,
  type ScopedSectionSpec,
  unmountScopedSection,
} from "../../src/panel/scoped-section.ts";

type Ok = { readonly ok: true };
type Fail = { readonly ok: false; readonly reason: string };

const ctx: ScopedCtx = {
  origin: "https://example.test",
  product: "github",
  ref: "acme/web#1",
  pageUrl: "https://example.test/acme/web/pull/1",
};

function para(doc: Document, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.textContent = text;
  return p;
}

const spec: ScopedSectionSpec<Ok, Fail> = {
  ns: "scoped-test",
  request: (c) => ({ kind: "test", pageUrl: c.pageUrl }),
  dismissRequest: { kind: "test-dismiss" },
  isResponse: (v): v is Ok | Fail => typeof v === "object" && v !== null && "ok" in v,
  isDismissResponse: (v): v is { ok: boolean } => typeof v === "object" && v !== null,
  failure: (reason) => ({ ok: false, reason }),
  isNotIndexed: () => false,
  renderFrame: (doc) => {
    const section = doc.createElement("section");
    const body = doc.createElement("div");
    section.append(body);
    return { section, body };
  },
  renderLoading: (doc) => para(doc, "loading"),
  renderOk: (doc) => para(doc, "answer"),
  renderFailure: (doc, res) => para(doc, `failed: ${res.reason}`),
};

describe("mountScopedSection", () => {
  test("a rejected send paints `unreachable` while current", async () => {
    const host = document.createElement("div");
    let reject: (e: unknown) => void = () => undefined;
    const send = () => new Promise<unknown>((_, r) => (reject = r));
    mountScopedSection(host, ctx, send, spec);
    reject(new Error("closed"));
    await new Promise((r) => setTimeout(r, 0));
    expect(host.textContent).toBe("failed: unreachable");
  });

  test("a rejected send after unmount paints nothing", async () => {
    const host = document.createElement("div");
    let reject: (e: unknown) => void = () => undefined;
    const send = () => new Promise<unknown>((_, r) => (reject = r));
    mountScopedSection(host, ctx, send, spec);
    unmountScopedSection(host, spec.ns);
    reject(new Error("closed"));
    await new Promise((r) => setTimeout(r, 0));
    expect(host.textContent).toBe("");
  });
});
