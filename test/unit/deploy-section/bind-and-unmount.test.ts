// @vitest-environment jsdom
// Binding a service from the section, and taking the section down.

import { describe, expect, test, vi } from "vitest";
import {
  mountDeploySection,
  unmountDeploySection,
} from "../../../src/panel/deploy/deploy-section.ts";
import { ctx, flush, okEnvelope } from "./fixtures.ts";

describe("mountDeploySection", () => {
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
