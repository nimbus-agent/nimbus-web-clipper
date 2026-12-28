// A route whose store cannot be read still answers: the panel and the composer
// are never left with an open message channel.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { briefRoutes, passageRoutes } from "../../src/background/service-worker/brief-routes.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

let harness: ChromeHarness;

beforeEach(() => {
  harness = installChromeMock();
  harness.storageGet.mockRejectedValue(new Error("storage unavailable"));
  harness.storageSet.mockRejectedValue(new Error("storage unavailable"));
});

afterEach(() => {
  harness.restore();
});

const routes = { ...briefRoutes, ...passageRoutes };

async function reply(message: { readonly kind: keyof typeof routes }): Promise<unknown> {
  const respond = vi.fn();
  const sender = { tabId: 1, isExtensionPage: true };
  const held = routes[message.kind].run(message, respond, sender);
  expect(held).toBe(true);
  await vi.waitFor(() => expect(respond).toHaveBeenCalled());
  return respond.mock.calls[0]?.[0];
}

const failed = { kind: "failed", reason: "server_error" };

describe("a brief route handed something that is no message", () => {
  it.each(["brief-tabs", "brief-start", "brief-state"] as const)(
    "%s declines it and never replies",
    (kind) => {
      const respond = vi.fn();
      const held = briefRoutes[kind].run(null, respond, { tabId: 1, isExtensionPage: true });
      expect(held).toBeNull();
      expect(respond).not.toHaveBeenCalled();
    },
  );
});

describe("a failing brief route", () => {
  it.each([
    [{ kind: "brief-log" }, failed],
    [{ kind: "brief-log-clear" }, failed],
    [{ kind: "passage-clear" }, { ok: false }],
    [{ kind: "passage-drop", url: "https://example.com/a" }, { ok: false }],
  ] as const)("answers %o", async (message, expected) => {
    expect(await reply(message)).toEqual(expected);
  });

  it("answers the panel's Ask with server_error", async () => {
    const pageUrl = "https://example.com/a";
    harness.tabsGet.mockResolvedValue({ url: pageUrl });
    const respond = vi.fn();
    const message = { kind: "brief-panel-start", question: "why?", useIndex: false, pageUrl };
    briefRoutes["brief-panel-start"].run(message, respond, { tabId: 1, isExtensionPage: false });
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith(failed));
  });

  it("answers the panel's read of its latest answer with server_error", async () => {
    const pageUrl = "https://example.com/a";
    harness.tabsGet.mockResolvedValue({ url: pageUrl });
    const respond = vi.fn();
    const message = { kind: "brief-panel-latest", pageUrl };
    briefRoutes["brief-panel-latest"].run(message, respond, { tabId: 1, isExtensionPage: false });
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith(failed));
  });
});
