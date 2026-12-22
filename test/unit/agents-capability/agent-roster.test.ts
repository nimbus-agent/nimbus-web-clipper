// fetchAgentRoster and meetsFloor.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AgentRoster,
  fetchAgentRoster,
  ITEM_ARM_FLOOR,
  meetsFloor,
} from "../../../src/background/agents-capability.ts";

function stubFetch(status: number, body: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

const deps = (doFetch: typeof fetch) => ({
  origin: "http://127.0.0.1:7474",
  token: "t",
  doFetch,
});

describe("fetchAgentRoster", () => {
  it("returns the published names on 200", async () => {
    const roster = await fetchAgentRoster(deps(stubFetch(200, { agents: ["why", "impact"] })));
    expect(roster).toEqual({ names: ["why", "impact"], version: null });
  });

  it("treats a 404 as a gateway older than the route, and says nothing about it", async () => {
    expect(await fetchAgentRoster(deps(stubFetch(404, { error: "not_found" })))).toEqual({
      unavailable: true,
    });
  });

  it("treats an auth failure as unlearned, not as an empty roster", async () => {
    // The lanes themselves report a token problem far more precisely than a
    // roster read can; here it means only that we did not learn the set.
    for (const status of [401, 403, 500]) {
      expect(await fetchAgentRoster(deps(stubFetch(status, {})))).toEqual({ unavailable: true });
    }
  });

  it("treats a malformed body as unavailable, NEVER as an empty roster", async () => {
    // An empty roster would withhold every lane. Not knowing must leave the
    // panel exactly as it renders today.
    for (const body of [{ agents: "nope" }, {}, { agents: [1, 2] }, null]) {
      expect(await fetchAgentRoster(deps(stubFetch(200, body)))).toEqual({ unavailable: true });
    }
  });

  it("treats an unreachable gateway as unavailable", async () => {
    const throwing = (() => Promise.reject(new Error("boom"))) as unknown as typeof fetch;
    expect(await fetchAgentRoster(deps(throwing))).toEqual({ unavailable: true });
  });

  it("calls doFetch unbound, as the real global fetch requires", async () => {
    // Chrome's `fetch` throws "Illegal invocation" when called with any `this`
    // other than the global scope — and the worker passes `fetch` itself. A
    // `deps.doFetch(...)` method call binds `this` to `deps`, the throw is caught
    // as `unavailable`, and no roster is ever read. This double refuses a bound
    // call the same way, so the read only succeeds if it is made unbound.
    const strict = function (this: unknown): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        return Promise.reject(new TypeError("Illegal invocation"));
      }
      return Promise.resolve(new Response(JSON.stringify({ agents: ["oncall"] })));
    } as unknown as typeof fetch;
    expect(await fetchAgentRoster(deps(strict))).toEqual({ names: ["oncall"], version: null });
  });
});

/**
 * The roster read is bounded: a wedged gateway must not hold the panel's lane
 * decision open forever. Both doubles below end only when the request's own
 * signal aborts, the way a real `fetch` does — so each test fails if the read
 * stops passing that signal, or stops waiting on it. 10s is
 * `ROSTER_TIMEOUT_MS` in `agents-capability.ts`.
 */
describe("fetchAgentRoster — the timeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Settles the roster read under fake timers and reports when it settled. */
  async function settleAfterTimeout(doFetch: typeof fetch): Promise<AgentRoster> {
    vi.useFakeTimers();
    const pending = fetchAgentRoster(deps(doFetch));
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const out = await pending;
    expect(vi.getTimerCount()).toBe(0);
    return out;
  }

  it("gives up on a gateway whose headers never arrive", async () => {
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      })) as unknown as typeof fetch;
    expect(await settleAfterTimeout(hanging)).toEqual({ unavailable: true });
  });

  // The timer stays armed across the body read, not only the wait for headers.
  it("gives up on a 200 whose body never finishes", async () => {
    const hangingBody = (async (_url: string, init?: RequestInit) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"agents":'));
            init?.signal?.addEventListener("abort", () => {
              controller.error(new DOMException("aborted", "AbortError"));
            });
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;
    expect(await settleAfterTimeout(hangingBody)).toEqual({ unavailable: true });
  });
});

describe("meetsFloor", () => {
  it("accepts a released gateway at or above the floor", () => {
    expect(meetsFloor("2.19.0", "2.19.0")).toBe(true);
    expect(meetsFloor("2.20.1", "2.19.0")).toBe(true);
    expect(meetsFloor("3.0.0", "2.19.0")).toBe(true);
  });

  it("rejects an older release", () => {
    expect(meetsFloor("2.18.0", "2.19.0")).toBe(false);
    expect(meetsFloor("2.18.9", "2.19.0")).toBe(false);
    expect(meetsFloor("1.99.99", "2.19.0")).toBe(false);
  });

  it("accepts a development build", () => {
    // Otherwise the lanes are off for exactly the people building them, and in
    // the e2e job that exists to prove they work.
    expect(meetsFloor("0.0.0", "2.19.0")).toBe(true);
    expect(meetsFloor("0.0.0-dev", "2.19.0")).toBe(true);
  });

  it("accepts a prerelease of the floor", () => {
    expect(meetsFloor("2.19.0-rc.1", "2.19.0")).toBe(true);
  });

  it("ignores build metadata, which semver excludes from precedence", () => {
    expect(meetsFloor("2.19.0+build.1234", "2.19.0")).toBe(true);
    expect(meetsFloor("2.19.0-beta.2+build.1234", "2.19.0")).toBe(true);
    // And a naive parse would read `0+build.1` as a patch number rather than 0.
    expect(meetsFloor("2.18.0+build.99", "2.19.0")).toBe(false);
  });

  it("fails closed on anything it cannot parse", () => {
    for (const v of [null, "garbage", "2.19", "2.19.x", "", "v2.19.0"]) {
      expect(meetsFloor(v, "2.19.0"), String(v)).toBe(false);
    }
  });

  it("names a floor that is a real semver", () => {
    expect(meetsFloor(ITEM_ARM_FLOOR, ITEM_ARM_FLOOR)).toBe(true);
  });

  // Every case above differs from the floor in its major or minor part, so the
  // patch comparison — the last rung before "exactly the floor" — never ran.
  it("compares the patch when major and minor agree", () => {
    expect(meetsFloor("2.19.1", "2.19.0")).toBe(true);
    expect(meetsFloor("2.19.0", "2.19.1")).toBe(false);
    expect(meetsFloor("2.19.0-rc.1", "2.19.1")).toBe(false);
  });

  it("fails closed on an unparseable FLOOR, not just an unparseable version", () => {
    expect(meetsFloor("2.19.0", "2.19")).toBe(false);
    expect(meetsFloor("9.9.9", "latest")).toBe(false);
  });
});

describe("fetchAgentRoster — the token never leaves loopback", () => {
  it("refuses a non-loopback origin without issuing the request", async () => {
    // The request carries the bearer token, so the interesting assertion is not the
    // return value but that `doFetch` is never reached at all.
    let called = 0;
    const spy = (async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    for (const origin of [
      "https://evil.example",
      "http://127.0.0.1.attacker.com",
      "https://127.0.0.1:7474",
      "http://[::1]:7474".replace("[::1]", "example.com"),
    ]) {
      expect(await fetchAgentRoster({ origin, token: "t", doFetch: spy })).toEqual({
        unavailable: true,
      });
    }
    expect(called).toBe(0);
  });

  it("still allows the real loopback origins", async () => {
    for (const origin of ["http://127.0.0.1:7474", "http://localhost:7474"]) {
      const roster = await fetchAgentRoster({
        origin,
        token: "t",
        doFetch: stubFetch(200, { agents: ["why"] }),
      });
      expect(roster, origin).toEqual({ names: ["why"], version: null });
    }
  });
});

it("carries the version the gateway published", async () => {
  const roster = await fetchAgentRoster({
    origin: "http://127.0.0.1:7474",
    token: "t",
    doFetch: stubFetch(200, { agents: ["why"], version: "7.6.0" }),
  });
  expect(roster).toEqual({ names: ["why"], version: "7.6.0" });
});

// A gateway that serves the route but predates the field. NOT `unavailable`:
// we learned the names, and withholding every lane because we did not learn a
// version would be a much bigger claim than the one fact we are missing.
it("reads a roster with no version as names plus a null version", async () => {
  const roster = await fetchAgentRoster({
    origin: "http://127.0.0.1:7474",
    token: "t",
    doFetch: stubFetch(200, { agents: ["why"] }),
  });
  expect(roster).toEqual({ names: ["why"], version: null });
});

// A non-string version is a wire answer we do not understand. Fail closed on the
// FIELD (null), not on the whole roster — same reasoning as the missing-field case.
it("treats a non-string version as absent", async () => {
  const roster = await fetchAgentRoster({
    origin: "http://127.0.0.1:7474",
    token: "t",
    doFetch: stubFetch(200, { agents: ["why"], version: 7.6 }),
  });
  expect(roster).toEqual({ names: ["why"], version: null });
});
