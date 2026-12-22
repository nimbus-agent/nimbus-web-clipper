// A route whose store cannot be read still answers: the panel and the composer
// are never left with an open message channel.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { briefRoutes, passageRoutes } from "../../src/background/service-worker/brief-routes.ts";
import type { RequestKind, Route } from "../../src/background/service-worker/routing.ts";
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

const routes: Partial<Record<RequestKind, Route<never>>> = { ...briefRoutes, ...passageRoutes };

async function reply(message: { readonly kind: RequestKind }): Promise<unknown> {
  const respond = vi.fn();
  const held = routes[message.kind]?.run(message, respond, { tabId: 1 });
  expect(held).toBe(true);
  await vi.waitFor(() => expect(respond).toHaveBeenCalled());
  return respond.mock.calls[0]?.[0];
}

const failed = { kind: "failed", reason: "server_error" };

describe("a failing brief route", () => {
  it.each([
    [{ kind: "brief-log" }, failed],
    [{ kind: "brief-log-clear" }, failed],
    [{ kind: "passage-clear" }, { ok: false }],
    [{ kind: "passage-drop", url: "https://example.com/a" }, { ok: false }],
  ] as const)("answers %o", async (message, expected) => {
    expect(await reply(message)).toEqual(expected);
  });
});
