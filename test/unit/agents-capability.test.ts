// test/unit/agents-capability.test.ts
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AgentRoster,
  existenceRequired,
  fetchAgentRoster,
  ITEM_ARM_FLOOR,
  itemArmPolicy,
  meetsFloor,
  offeredLanes,
  offeredOnAnyPage,
} from "../../src/background/agents-capability.ts";
import { AGENT_LANES } from "../../src/shared/types.ts";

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

describe("offeredLanes", () => {
  const roster = (names: string[], version: string | null): AgentRoster => ({ names, version });

  // Not knowing must leave the panel exactly as it renders WITHOUT a roster read.
  // On a surface where no lane needs the item arm that is the whole answer: filter
  // nothing, and send no field. Same degradation the connector-health gate makes
  // when GET /v1/connectors is absent.
  it("returns null when the roster could not be read on a surface with no required lane", () => {
    expect(offeredLanes({ unavailable: true }, "pr")).toBeNull();
    expect(offeredLanes({ unavailable: true }, "home")).toBeNull();
  });

  // The other half of the same rule, and the half a failed read used to get
  // backwards: on `issue` / `incident` "as it renders without a roster read" means
  // WITHOUT the three lanes whose arm only a gateway at the floor serves — which is
  // exactly what those pages rendered before the item lanes existed. Returning null
  // here would make the more ignorant state the more permissive one, offering the
  // three to the gateways least able to serve them. On an incident `oncall` is
  // withheld too — it is existence-required there (see the describe further down).
  it("withholds only the required lanes when the roster could not be read on an item surface", () => {
    expect(offeredLanes({ unavailable: true }, "issue")).toEqual([
      "glossary",
      // Kept on an issue: `oncall` is existence-required only on an incident, and
      // `offeredLanes` never applies `LANE_RULES` — `lanesFor` drops it here.
      "oncall",
      "impact",
      "catchup",
      "decisions",
    ]);
    expect(offeredLanes({ unavailable: true }, "incident")).toEqual([
      "glossary",
      "impact",
      "catchup",
      "decisions",
    ]);
  });

  it("withholds a lane the gateway does not publish", () => {
    const offered = offeredLanes(roster(["why", "impact"], "7.6.0"), "pr");
    expect(offered).toContain("why");
    expect(offered).not.toContain("expert");
  });

  // The pr lanes send prUrl / fileOrPrUrl / topicOrFile — arms every gateway has
  // served for releases. They must not be gated on a floor they never needed.
  it("does not floor-gate a pr lane", () => {
    expect(offeredLanes(roster(["why", "impact", "expert"], null), "pr")).toEqual([
      "impact",
      "expert",
      "why",
    ]);
  });

  it("withholds an item-arm lane when the gateway reports no version", () => {
    expect(offeredLanes(roster(["why", "expert", "ownership"], null), "issue")).toEqual([]);
  });

  it("withholds an item-arm lane below the floor", () => {
    expect(offeredLanes(roster(["why", "expert", "ownership"], "7.4.0"), "incident")).toEqual([]);
  });

  it("offers the item-arm lanes at the floor and above", () => {
    expect(offeredLanes(roster(["why", "expert", "ownership"], "7.6.0"), "issue")).toEqual([
      "expert",
      "why",
      "ownership",
    ]);
  });

  // A development build satisfies any floor — the people building these lanes are
  // the ones who most need them on, and the e2e job that proves them runs against
  // exactly such a build.
  it("offers the item-arm lanes to a development build", () => {
    expect(offeredLanes(roster(["why"], "0.0.0-dev"), "issue")).toEqual(["why"]);
  });

  // Order is AGENT_LANES order, which is render order. Note what this does NOT
  // do: `offeredLanes` never applies `LANE_RULES`, so a full roster on a `pr`
  // page returns every published lane, `catchup` and `ownership` included.
  // Whether a lane belongs on this surface is `lanesFor`'s question, and asking
  // it in two places is how the two answers start to disagree.
  it("preserves render order and applies no surface rule", () => {
    expect(offeredLanes(roster([...AGENT_LANES], "7.6.0"), "pr")).toEqual([
      "glossary",
      "oncall",
      "huddle",
      "excellence",
      "janitor",
      "impact",
      "expert",
      "why",
      "catchup",
      "decisions",
      "ownership",
    ]);
  });
});

describe("itemArmPolicy", () => {
  it("requires the item arm on the two item surfaces", () => {
    for (const lane of ["why", "expert", "ownership"] as const) {
      for (const kind of ["issue", "incident"] as const) {
        expect(itemArmPolicy(lane, kind)).toBe("item-required");
      }
    }
  });

  it("prefers — never requires — the item arm for expert on a pull request", () => {
    // The distinction this table exists for. `expert` on a PR has shipped on
    // topicOrFile for releases; flooring it would withhold a WORKING lane from every
    // gateway below 7.7.0 to remove a wording problem.
    expect(itemArmPolicy("expert", "pr")).toBe("item-preferred");
  });

  it("leaves why on a pull request alone", () => {
    // It sends prUrl, an arm every released gateway serves. A cross-product of
    // {why,expert,ownership} x {issue,incident,pr} would have floored it by accident.
    expect(itemArmPolicy("why", "pr")).toBeNull();
  });

  it("has no policy for any file lane", () => {
    for (const lane of AGENT_LANES) {
      expect(itemArmPolicy(lane, "file")).toBeNull();
    }
  });
});

describe("offeredLanes and the floor", () => {
  const roster = (version: string | null) => ({ names: [...AGENT_LANES], version });

  it("withholds item-required lanes below the floor", () => {
    expect(offeredLanes(roster(null), "issue")).not.toContain("why");
  });

  it("never withholds expert on a pull request, at any version", () => {
    for (const v of [null, "7.0.0", "7.5.0", "7.8.1"]) {
      expect(offeredLanes(roster(v), "pr")).toContain("expert");
    }
  });

  it("returns null on an unreadable roster for the file surface", () => {
    // "Do not filter" — no file lane needs the item arm. Safe ONLY because the probe
    // in handleResolve gates the lanes upstream of this; if that gate is ever removed,
    // this returns all three against a gateway we know nothing about.
    expect(offeredLanes({ unavailable: true }, "file")).toBeNull();
  });
});

// C11.2: `oncall` is served by no older gateway at all, so on an incident an
// unreadable roster must withhold it — but unlike the item-arm lanes it needs no
// version floor, only the roster's say-so. The gate is per (lane, surface).
describe("offeredLanes and the existence-required oncall lane", () => {
  const roster = (names: string[], version: string | null): AgentRoster => ({ names, version });

  it("names oncall on an incident as its only existence-required pair", () => {
    expect(existenceRequired("oncall", "incident")).toBe(true);
    for (const kind of ["pr", "build", "issue", "home", "doc", "file"] as const) {
      expect(existenceRequired("oncall", kind), kind).toBe(false);
    }
    for (const lane of AGENT_LANES.filter((l) => l !== "oncall")) {
      expect(existenceRequired(lane, "incident"), lane).toBe(false);
    }
  });

  it("withholds oncall on an incident when the roster is unavailable", () => {
    const offered = offeredLanes({ unavailable: true }, "incident");
    expect(offered).not.toBeNull();
    expect(offered).not.toContain("oncall");
    for (const lane of ["why", "expert", "ownership"] as const) {
      expect(offered).not.toContain(lane);
    }
  });

  it("offers oncall when published, even with no version", () => {
    expect(offeredLanes(roster(["oncall", "why"], null), "incident")).toContain("oncall");
  });

  it("does not offer oncall when the roster omits it", () => {
    expect(offeredLanes(roster(["why", "expert"], "7.9.0"), "incident")).not.toContain("oncall");
  });

  // The invariant the per-surface keying protects: a surface with neither kind of
  // required lane renders exactly as it did with no roster read at all.
  it.each(["pr", "home", "file", "build", "doc"] as const)(
    "an unavailable roster still returns null on %s",
    (kind) => {
      expect(offeredLanes({ unavailable: true }, kind)).toBeNull();
    },
  );
});

// An unrecognised page has no SurfaceKind, so `offeredLanes` cannot answer for it;
// this is the answer the palette and panel read there, and the one place a
// summoned lane (`huddle` or `excellence`) is most likely to be asked for.
describe("offeredOnAnyPage", () => {
  it("withholds only the fail-closed lanes when the roster could not be read", () => {
    expect(offeredOnAnyPage({ unavailable: true })).toEqual(
      AGENT_LANES.filter(
        (lane) => lane !== "huddle" && lane !== "excellence" && lane !== "janitor",
      ),
    );
  });

  it("offers exactly the published lanes, in render order", () => {
    expect(offeredOnAnyPage({ names: ["glossary", "huddle"], version: null })).toEqual([
      "glossary",
      "huddle",
    ]);
  });

  it("ignores a published name no lane answers to", () => {
    expect(offeredOnAnyPage({ names: ["standup", "huddle"], version: "9.0.0" })).toEqual([
      "huddle",
    ]);
  });
});

// A summoned lane fails closed: on a surface whose unavailable roster still yields a
// LIST (an item surface), that list must not quietly include it.
describe("offeredLanes and a summoned lane", () => {
  it.each(["issue", "incident"] as const)(
    "withholds huddle on %s when the roster is unavailable",
    (kind) => {
      expect(offeredLanes({ unavailable: true }, kind)).not.toContain("huddle");
    },
  );

  it.each(["issue", "incident"] as const)(
    "withholds excellence on %s when the roster is unavailable",
    (kind) => {
      expect(offeredLanes({ unavailable: true }, kind)).not.toContain("excellence");
    },
  );

  it("offers excellence only when published, with no floor", () => {
    expect(offeredLanes({ names: ["excellence"], version: null }, "issue")).toEqual(["excellence"]);
    expect(offeredLanes({ names: ["huddle"], version: "9.0.0" }, "issue")).not.toContain(
      "excellence",
    );
    expect(offeredOnAnyPage({ names: ["glossary"], version: null })).not.toContain("excellence");
  });

  it("offers huddle when published, with no floor", () => {
    expect(offeredLanes({ names: ["huddle"], version: null }, "issue")).toEqual(["huddle"]);
  });
});

describe("offeredLanes and a resource lane", () => {
  it.each(["issue", "incident"] as const)(
    "withholds janitor on %s when the roster is unavailable",
    (kind) => {
      expect(offeredLanes({ unavailable: true }, kind)).not.toContain("janitor");
    },
  );
});
