// A paired worker with one collected passage, and a gateway that answers the five brief routes.
import { afterEach, beforeEach, vi } from "vitest";
import { type ChromeHarness, installChromeMock } from "../helpers/chrome-mock.ts";
import { settle } from "./brief-fixtures.ts";

export const ORIGIN = "http://127.0.0.1:8765";

export const BRIEF_POLL_ALARM = "nimbus-brief-poll";

export const PAGE = "https://example.com/a";

export const START = {
  kind: "brief-start",
  question: "What changed?",
  picks: [{ kind: "passages", url: PAGE }],
  useIndex: false,
};

const originalFetch = globalThis.fetch;

export let harness: ChromeHarness;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * The five brief routes, answered in order. Each GET of the run consumes the
 * next entry of `polls` (the last repeats); `gate`, when given, holds the GET
 * at that index until released.
 */
export function stubGateway(
  polls: readonly unknown[],
  gate?: { at: number; until: Promise<void> },
) {
  let pollIndex = 0;
  const gets: string[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    if (method === "POST" && u === `${ORIGIN}/v1/briefs`) {
      return json(200, { id: "b1", expected: 1 });
    }
    if (u === `${ORIGIN}/v1/briefs/b1/sources`) {
      return json(200, { received: 1, expected: 1 });
    }
    if (u === `${ORIGIN}/v1/briefs/b1/run`) {
      return json(200, {});
    }
    if (u === `${ORIGIN}/v1/briefs/b1/save`) {
      return json(200, { itemId: "brief-item-1" });
    }
    if (method === "GET" && u === `${ORIGIN}/v1/briefs/b1`) {
      const index = pollIndex;
      pollIndex += 1;
      gets.push(u);
      if (gate !== undefined && gate.at === index) {
        await gate.until;
      }
      return json(200, polls[Math.min(index, polls.length - 1)]);
    }
    return json(404, {});
  }) as unknown as typeof fetch;
  return gets;
}

/** Every `brief-state` the worker broadcast, in order. */
export function broadcasts(): Array<{ kind: string }> {
  return harness.sendMessage.mock.calls
    .map((c) => c[0] as { kind?: string; state?: { kind: string } })
    .filter((m) => m.kind === "brief-state" && m.state !== undefined)
    .map((m) => m.state as { kind: string });
}

export async function bootPaired(): Promise<void> {
  harness.storage.set("connection", {
    origin: ORIGIN,
    token: "tok",
    label: "chrome",
    pairedAt: 1,
  });
  harness.storage.set("passages", [{ url: PAGE, title: "A", text: "collected words", at: 100 }]);
  await import("../../../src/background/service-worker.ts");
  await settle();
  vi.useFakeTimers();
}

/** Registers the fresh mock and the teardown. Call inside the describe. */
export function installBriefPollHooks(): void {
  beforeEach(() => {
    harness = installChromeMock();
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    harness.restore();
  });
}
