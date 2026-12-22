// @vitest-environment jsdom
// Which pages get the section, and mounting it: verdict, bind form and stale answers.

import { describe, expect, test, vi } from "vitest";
import {
  deployBelongsOnSurface,
  mountDeploySection,
} from "../../../src/panel/deploy/deploy-section.ts";
import { ctx, flush, okEnvelope } from "./fixtures.ts";

describe("deployBelongsOnSurface", () => {
  test("pr and build only", () => {
    expect(deployBelongsOnSurface("pr")).toBe(true);
    expect(deployBelongsOnSurface("build")).toBe(true);
  });
  // home has NO scope at all (homeMatch's ref is ""), so there is nothing to
  // key a binding by. file has both coordinates and is excluded on judgment.
  test("home, file, issue, doc and incident are excluded", () => {
    for (const k of ["home", "file", "issue", "doc", "incident"] as const) {
      expect(deployBelongsOnSurface(k), k).toBe(false);
    }
  });
});

describe("mountDeploySection", () => {
  test("its heading is focusable by script, so a palette can land focus on it", () => {
    const host = document.createElement("div");
    mountDeploySection(
      host,
      ctx,
      vi.fn(() => new Promise(() => undefined)),
    );
    expect(host.querySelector<HTMLElement>(".nimbus-deploy__title")?.tabIndex).toBe(-1);
  });

  test("renders the verdict once the worker answers", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({
      kind: "deploy-preflight",
      ok: true,
      serviceId: "web",
      refBasis: "page",
      preflight: okEnvelope,
    }));
    mountDeploySection(host, ctx, send);
    await flush();
    expect(host.textContent).toMatch(/Clear to deploy web/);
  });

  test("an unbound scope shows the bind form seeded with the guess", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({
      kind: "deploy-preflight",
      ok: false,
      reason: "unbound",
      resolution: { kind: "unclaimed" },
      guessServiceId: "web",
    }));
    mountDeploySection(host, ctx, send);
    await flush();
    const input = host.querySelector("input");
    expect(input?.value).toBe("web");
  });

  test("submitting the form binds, then re-asks without a page refresh", async () => {
    const host = document.createElement("div");
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        resolution: { kind: "unclaimed" },
        guessServiceId: "web",
      })
      .mockResolvedValueOnce({ kind: "service-bind", ok: true })
      .mockResolvedValueOnce({
        kind: "deploy-preflight",
        ok: true,
        serviceId: "web",
        refBasis: "page",
        preflight: okEnvelope,
      });
    mountDeploySection(host, ctx, send);
    await flush();
    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    await flush();
    expect(send).toHaveBeenNthCalledWith(2, {
      kind: "service-bind",
      binding: {
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
        serviceId: "web",
      },
    });
    expect(host.textContent).toMatch(/Clear to deploy web/);
  });

  test("a refused bind names the config block and keeps the form", async () => {
    const host = document.createElement("div");
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        resolution: { kind: "unclaimed" },
        guessServiceId: "nope",
      })
      .mockResolvedValueOnce({ kind: "service-bind", ok: false, reason: "unknown_service" });
    mountDeploySection(host, ctx, send);
    await flush();
    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(host.textContent).toContain("[metrics.dora.");
    expect(host.querySelector("form")).not.toBeNull();
  });

  // The case the brief calls out by name: a user picks one of several
  // candidates, the gateway refuses the bind, and the OTHER candidates must
  // not vanish with it — they'd otherwise have to reopen the panel to get
  // back a list the client was already holding. `serviceId` is deliberately
  // not `candidates[0]` (Task 6's fixture convention), so nothing here can
  // pass by coincidentally reading the first candidate as the answer.
  test("a refused bind on an ambiguous resolution keeps the candidate chips", async () => {
    const host = document.createElement("div");
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        resolution: { kind: "ambiguous", serviceId: "checkout", candidates: ["cart", "checkout"] },
        guessServiceId: "checkout",
      })
      .mockResolvedValueOnce({ kind: "service-bind", ok: false, reason: "unknown_service" });
    mountDeploySection(host, ctx, send);
    await flush();
    expect(host.querySelectorAll('[role="group"] button')).toHaveLength(2);

    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(host.querySelectorAll('[role="group"] button')).toHaveLength(2);
    expect(host.textContent).toContain("[metrics.dora.");
  });

  // The round trip behind the view-level rule: the user picks a candidate that
  // is NOT the gateway's nomination, the bind is refused, and the form must
  // still read what they chose. Repainting it with `resolution.serviceId`
  // would make the next click bind `checkout` — a service they never selected
  // — while looking like a retry of `cart`.
  test("a refused bind keeps the candidate the user selected in the input", async () => {
    const host = document.createElement("div");
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        resolution: { kind: "ambiguous", serviceId: "checkout", candidates: ["checkout", "cart"] },
        guessServiceId: "checkout",
      })
      .mockResolvedValueOnce({ kind: "service-bind", ok: false, reason: "unknown_service" });
    mountDeploySection(host, ctx, send);
    await flush();

    const chips = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="group"] button'));
    chips[1]?.click();
    expect(host.querySelector("input")?.value).toBe("cart");

    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();

    expect(send).toHaveBeenNthCalledWith(2, {
      kind: "service-bind",
      binding: {
        product: "github",
        origin: "https://github.com",
        scope: "acme/web",
        serviceId: "cart",
      },
    });
    expect(host.querySelector("input")?.value).toBe("cart");
  });

  test("an unreachable gateway says so and renders no verdict", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({
      kind: "deploy-preflight",
      ok: false,
      reason: "unreachable",
    }));
    mountDeploySection(host, ctx, send);
    await flush();
    expect(host.textContent).toMatch(/could not reach/i);
  });

  test("passes the page's branch through to the worker as targetRef", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({
      kind: "deploy-preflight",
      ok: true,
      serviceId: "web",
      refBasis: "page",
      preflight: okEnvelope,
    }));
    mountDeploySection(host, ctx, send);
    await flush();
    expect(send).toHaveBeenCalledWith({
      kind: "deploy-preflight",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
      targetRef: "feat/x",
    });
  });

  // paint() runs on every ambient tick, related load and lane transition. A
  // section that re-asked on each one would fire redundant requests and, worse,
  // wipe out whatever the user was typing into the bind input.
  test("re-mounting with an unchanged ctx does not re-ask", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({
      kind: "deploy-preflight",
      ok: true,
      serviceId: "web",
      refBasis: "page",
      preflight: okEnvelope,
    }));
    mountDeploySection(host, ctx, send);
    await flush();
    mountDeploySection(host, ctx, send);
    mountDeploySection(host, ctx, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("re-mounting with a changed scope DOES re-ask", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({
      kind: "deploy-preflight",
      ok: true,
      serviceId: "web",
      refBasis: "page",
      preflight: okEnvelope,
    }));
    mountDeploySection(host, ctx, send);
    await flush();
    mountDeploySection(host, { ...ctx, scope: "acme/other" }, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
  });

  test("a slow response for a superseded ctx does not overwrite the newer mount", async () => {
    const host = document.createElement("div");
    let resolveStale: ((value: unknown) => void) | undefined;
    const send = vi.fn((msg: unknown): Promise<unknown> => {
      const scope =
        typeof msg === "object" && msg !== null && "scope" in msg
          ? (msg as { scope: unknown }).scope
          : undefined;
      // The FIRST ctx's request never resolves on its own — it only resolves
      // once this test explicitly triggers it below, deliberately after the
      // second mount has already repainted.
      if (scope === "acme/web") {
        return new Promise((resolve) => {
          resolveStale = resolve;
        });
      }
      return Promise.resolve({
        kind: "deploy-preflight",
        ok: true,
        serviceId: "other",
        refBasis: "page",
        preflight: { ...okEnvelope, service: "other" },
      });
    });
    mountDeploySection(host, ctx, send);
    await flush();
    mountDeploySection(host, { ...ctx, scope: "acme/other" }, send);
    await flush();
    expect(host.textContent).toMatch(/Clear to deploy other/);
    // The stale first request now resolves, late, for a page nobody is
    // looking at anymore.
    resolveStale?.({
      kind: "deploy-preflight",
      ok: true,
      serviceId: "web",
      refBasis: "page",
      preflight: okEnvelope,
    });
    await flush();
    expect(host.textContent).toMatch(/Clear to deploy other/);
    expect(host.textContent).not.toMatch(/Clear to deploy web/);
  });

  test("a repaint does not clobber half-typed input in the bind form", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({
      kind: "deploy-preflight",
      ok: false,
      reason: "unbound",
      resolution: { kind: "unclaimed" },
      guessServiceId: "web",
    }));
    mountDeploySection(host, ctx, send);
    await flush();
    const input = host.querySelector("input");
    if (input !== null) input.value = "payments-api";
    mountDeploySection(host, ctx, send);
    await flush();
    expect(host.querySelector("input")?.value).toBe("payments-api");
  });

  test("a response that fails its guard is treated as malformed, not rendered", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({ kind: "deploy-preflight", ok: true, serviceId: "web" }));
    mountDeploySection(host, ctx, send);
    await flush();
    expect(host.textContent).not.toMatch(/Clear to deploy/);
  });

  // A rejected `send` means the message channel closed before an answer
  // arrived — most often the MV3 service worker restarting mid-call — so
  // nothing was ever parsed. Rendering the malformed note would point the user
  // at the wrong cause; the `unreachable` refusal already exists for this.
  test("a rejected ask() reports unreachable, not malformed", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => {
      throw new Error("message channel closed");
    });
    mountDeploySection(host, ctx, send);
    await flush();
    expect(host.textContent).toMatch(/could not reach/i);
    expect(host.textContent).not.toMatch(/couldn't parse/i);
  });

  test("a rejected bind submit reports unreachable, not malformed", async () => {
    const host = document.createElement("div");
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "deploy-preflight",
        ok: false,
        reason: "unbound",
        resolution: { kind: "unclaimed" },
        guessServiceId: "web",
      })
      .mockRejectedValueOnce(new Error("message channel closed"));
    mountDeploySection(host, ctx, send);
    await flush();
    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(host.textContent).toMatch(/could not reach/i);
    expect(host.textContent).not.toMatch(/couldn't parse/i);
  });
});
