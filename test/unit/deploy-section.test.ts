// @vitest-environment jsdom
// test/unit/deploy-section.test.ts
import { describe, expect, test, vi } from "vitest";
import {
  deployBelongsOnSurface,
  mountDeploySection,
  unmountDeploySection,
} from "../../src/panel/deploy/deploy-section.ts";

const okEnvelope = {
  service: "web",
  target_ref: "main",
  computed_at: "2026-09-10T00:00:00.000Z",
  verdict: "ok",
  checks: {
    active_p1_incidents: { count: 0, findings: [], gap: null },
    failing_ci_runs: { count: 0, findings: [], gap: null },
    merge_conflicts: { count: 0, findings: [], gap: null },
  },
};

const ctx = {
  product: "github",
  origin: "https://github.com",
  scope: "acme/web",
  targetRef: "feat/x",
} as const;
const flush = () => new Promise((r) => setTimeout(r, 0));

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

  const unbound = {
    kind: "deploy-preflight",
    ok: false,
    reason: "unbound",
    resolution: { kind: "unclaimed" },
    guessServiceId: "web",
  };

  function submit(host: HTMLElement): void {
    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
  }

  // The first mount usually precedes resolve: the page's branch arrives with
  // the resolve answer, so the key must change when it does and the section
  // re-asks with it — otherwise the verdict stays on the default branch.
  test("a mount with no targetRef asks without one, and a branch arriving re-asks with it", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => ({
      kind: "deploy-preflight",
      ok: true,
      serviceId: "web",
      refBasis: "page",
      preflight: okEnvelope,
    }));
    const { targetRef: _dropped, ...noItem } = ctx;
    mountDeploySection(host, noItem, send);
    await flush();
    mountDeploySection(host, noItem, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      kind: "deploy-preflight",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
    });

    mountDeploySection(host, ctx, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({
      kind: "deploy-preflight",
      product: "github",
      origin: "https://github.com",
      scope: "acme/web",
      targetRef: "feat/x",
    });
  });

  test.each([
    ["unreachable", "Nimbus could not be reached to bind that service."],
    ["server_error", "Nimbus hit an error binding that service — try again."],
    ["malformed", "Nimbus sent back something this panel couldn't parse."],
  ])("a bind refused as %s says so and keeps the form", async (reason, sentence) => {
    const host = document.createElement("div");
    const send = vi
      .fn()
      .mockResolvedValueOnce(unbound)
      .mockResolvedValueOnce({ kind: "service-bind", ok: false, reason });
    mountDeploySection(host, ctx, send);
    await flush();
    submit(host);
    await flush();
    expect(host.textContent).toContain(sentence);
    expect(host.querySelector("form")).not.toBeNull();
  });

  test("submitting an empty service id sends nothing", async () => {
    const host = document.createElement("div");
    const send = vi.fn().mockResolvedValueOnce(unbound);
    mountDeploySection(host, ctx, send);
    await flush();
    const input = host.querySelector("input");
    if (input !== null) input.value = "   ";
    submit(host);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("a bind answer the section cannot read renders the malformed note, not a verdict", async () => {
    const host = document.createElement("div");
    const send = vi
      .fn()
      .mockResolvedValueOnce(unbound)
      .mockResolvedValueOnce({ kind: "service-bind", ok: "maybe" });
    mountDeploySection(host, ctx, send);
    await flush();
    submit(host);
    await flush();
    expect(host.textContent).toContain("Nimbus sent back something this panel couldn't parse.");
    expect(send).toHaveBeenCalledTimes(2);
  });

  // The section moved to another page while a bind or an ask was in flight.
  // Whatever comes back for the OLD page — an answer or a rejection — renders
  // nothing over the new one, and a landed bind does not re-ask for it.
  test("a bind answer landing after the section moved on is dropped", async () => {
    const host = document.createElement("div");
    let answerBind: (value: unknown) => void = () => {};
    const send = vi.fn((msg: unknown): Promise<unknown> => {
      const m = msg as { kind: string; scope?: string };
      if (m.kind === "service-bind") {
        return new Promise((resolve) => {
          answerBind = resolve;
        });
      }
      return Promise.resolve(
        m.scope === "acme/other"
          ? {
              kind: "deploy-preflight",
              ok: true,
              serviceId: "other",
              refBasis: "page",
              preflight: { ...okEnvelope, service: "other" },
            }
          : unbound,
      );
    });
    mountDeploySection(host, ctx, send);
    await flush();
    submit(host);
    await flush();
    mountDeploySection(host, { ...ctx, scope: "acme/other" }, send);
    await flush();
    const callsBefore = send.mock.calls.length;

    answerBind({ kind: "service-bind", ok: true });
    await flush();

    expect(send).toHaveBeenCalledTimes(callsBefore);
    expect(host.textContent).toMatch(/Clear to deploy other/);
  });

  test("a rejected bind or ask for a page the section left renders nothing", async () => {
    const host = document.createElement("div");
    let failBind: (reason: unknown) => void = () => {};
    let failAsk: (reason: unknown) => void = () => {};
    let asks = 0;
    const send = vi.fn((msg: unknown): Promise<unknown> => {
      const m = msg as { kind: string; scope?: string };
      if (m.kind === "service-bind") {
        return new Promise((_resolve, reject) => {
          failBind = reject;
        });
      }
      asks += 1;
      if (asks === 1) {
        return Promise.resolve(unbound);
      }
      if (m.scope === "acme/second") {
        return new Promise((_resolve, reject) => {
          failAsk = reject;
        });
      }
      return Promise.resolve({
        kind: "deploy-preflight",
        ok: true,
        serviceId: "third",
        refBasis: "page",
        preflight: { ...okEnvelope, service: "third" },
      });
    });
    mountDeploySection(host, ctx, send);
    await flush();
    submit(host);
    await flush();
    mountDeploySection(host, { ...ctx, scope: "acme/second" }, send);
    await flush();
    mountDeploySection(host, { ...ctx, scope: "acme/third" }, send);
    await flush();
    expect(host.textContent).toMatch(/Clear to deploy third/);

    failBind(new Error("message channel closed"));
    failAsk(new Error("message channel closed"));
    await flush();

    expect(host.textContent).toMatch(/Clear to deploy third/);
    expect(host.textContent).not.toMatch(/could not reach/i);
  });

  test("a bound verdict offers the DORA page for the BOUND id, via open-dora", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async (msg: unknown) =>
      (msg as { kind: string }).kind === "deploy-preflight"
        ? {
            kind: "deploy-preflight",
            ok: true,
            serviceId: "web-ci",
            refBasis: "page",
            preflight: okEnvelope,
          }
        : undefined,
    );
    mountDeploySection(host, ctx, send);
    await flush();
    const link = host.querySelector<HTMLButtonElement>(".nimbus-deploy__dora-link");
    expect(link?.textContent).toBe("Delivery metrics for web-ci →");
    link?.click();
    expect(send).toHaveBeenCalledWith({ kind: "open-dora", serviceId: "web-ci" });
  });
});

describe("unmountDeploySection (Phase 1.1)", () => {
  const unbound = {
    kind: "deploy-preflight",
    ok: false,
    reason: "unbound",
    resolution: { kind: "unclaimed" },
    guessServiceId: "web",
  };
  const verdict = {
    kind: "deploy-preflight",
    ok: true,
    serviceId: "web",
    refBasis: "page",
    preflight: okEnvelope,
  };
  const preflights = (send: ReturnType<typeof vi.fn>) =>
    send.mock.calls.filter((c) => (c[0] as { kind: string }).kind === "deploy-preflight");

  /** A send whose service-bind call waits for `release`; every preflight is unbound first. */
  function gatedBind() {
    let release: (v: unknown) => void = () => undefined;
    const bindAnswer = new Promise((r) => {
      release = r;
    });
    let asked = 0;
    const send = vi.fn((msg: unknown) => {
      if ((msg as { kind?: unknown }).kind === "service-bind") {
        return bindAnswer;
      }
      asked += 1;
      return Promise.resolve(asked === 1 ? unbound : verdict);
    });
    return { send, release: (v: unknown) => release(v) };
  }

  test("empties the host and drops the section's class", async () => {
    const host = document.createElement("div");
    mountDeploySection(
      host,
      ctx,
      vi.fn(async () => verdict),
    );
    await flush();
    unmountDeploySection(host);
    expect(host.childNodes).toHaveLength(0);
    expect(host.className).toBe("");
  });

  test("a same-ctx mount after unmount asks again and renders", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => verdict);
    mountDeploySection(host, ctx, send);
    await flush();
    unmountDeploySection(host);
    mountDeploySection(host, ctx, send);
    await flush();
    expect(preflights(send)).toHaveLength(2);
    expect(host.textContent).toMatch(/Clear to deploy web/);
  });

  test("a bind that lands after unmount sends no follow-up ask", async () => {
    const host = document.createElement("div");
    const { send, release } = gatedBind();
    mountDeploySection(host, ctx, send);
    await flush();
    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    unmountDeploySection(host);
    release({ kind: "service-bind", ok: true });
    await flush();
    await flush();
    expect(preflights(send)).toHaveLength(1);
    expect(host.childNodes).toHaveLength(0);
  });

  test("a bind that lands after a same-ctx remount neither asks nor paints", async () => {
    const host = document.createElement("div");
    const { send, release } = gatedBind();
    mountDeploySection(host, ctx, send);
    await flush();
    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    unmountDeploySection(host);
    mountDeploySection(host, ctx, send); // asks once more: verdict
    await flush();
    const before = host.innerHTML;
    release({ kind: "service-bind", ok: true });
    await flush();
    await flush();
    expect(preflights(send)).toHaveLength(2);
    expect(host.innerHTML).toBe(before);
  });

  test("mounting the same ctx twice without unmount stays idempotent", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async () => verdict);
    mountDeploySection(host, ctx, send);
    mountDeploySection(host, ctx, send);
    await flush();
    expect(preflights(send)).toHaveLength(1);
  });
});
