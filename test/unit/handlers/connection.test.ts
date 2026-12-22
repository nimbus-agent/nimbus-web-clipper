// Pairing, unpairing, connection status and gateway discovery.

import { describe, expect, it, test } from "vitest";
import {
  handleConnectionStatus,
  handleDiscover,
  handlePair,
  handleUnpair,
} from "../../../src/background/handlers.ts";
import type { Connection } from "../../../src/shared/types.ts";

describe("handlePair", () => {
  test("rejects a non-loopback origin without calling the gateway", async () => {
    let called = false;
    const res = await handlePair(
      {
        confirmPair: async () => {
          called = true;
          return { ok: true, token: "t", label: "l" };
        },
        setConnection: async () => undefined,
        clearRuns: async () => undefined,
        nowMs: () => 1,
      },
      { kind: "pair", origin: "http://evil.com", code: "1" },
    );
    expect(res).toEqual({ kind: "pair", ok: false, reason: "bad_origin" });
    expect(called).toBe(false);
  });
  test("on 200 stores the connection and returns the label (never the token)", async () => {
    let stored: Connection | null = null;
    const res = await handlePair(
      {
        confirmPair: async () => ({ ok: true, token: "tok-xyz", label: "chrome" }),
        setConnection: async (c) => {
          stored = c;
        },
        clearRuns: async () => undefined,
        nowMs: () => 100,
      },
      { kind: "pair", origin: "http://127.0.0.1:8765", code: "429173" },
    );
    expect(res).toEqual({ kind: "pair", ok: true, label: "chrome" });
    expect(JSON.stringify(res)).not.toContain("tok-xyz");
    expect(stored).toEqual({
      origin: "http://127.0.0.1:8765",
      token: "tok-xyz",
      label: "chrome",
      pairedAt: 100,
    });
  });
  test("propagates a pairing failure", async () => {
    const res = await handlePair(
      {
        confirmPair: async () => ({ ok: false, reason: "pairing_failed" }),
        setConnection: async () => undefined,
        clearRuns: async () => undefined,
        nowMs: () => 1,
      },
      { kind: "pair", origin: "http://127.0.0.1:8765", code: "000000" },
    );
    expect(res).toEqual({ kind: "pair", ok: false, reason: "pairing_failed" });
  });

  test("a successful pair clears cached agent runs after storing the connection", async () => {
    let setConnectionCalls = 0;
    let clearRunsCalls = 0;
    const res = await handlePair(
      {
        confirmPair: async () => ({ ok: true, token: "tok-xyz", label: "chrome" }),
        setConnection: async () => {
          setConnectionCalls += 1;
        },
        clearRuns: async () => {
          clearRunsCalls += 1;
        },
        nowMs: () => 100,
      },
      { kind: "pair", origin: "http://127.0.0.1:8765", code: "429173" },
    );
    expect(res).toEqual({ kind: "pair", ok: true, label: "chrome" });
    expect(setConnectionCalls).toBe(1);
    expect(clearRunsCalls).toBe(1);
  });

  test("a failed pair does not clear cached agent runs", async () => {
    let setConnectionCalls = 0;
    let clearRunsCalls = 0;
    const res = await handlePair(
      {
        confirmPair: async () => ({ ok: false, reason: "pairing_failed" }),
        setConnection: async () => {
          setConnectionCalls += 1;
        },
        clearRuns: async () => {
          clearRunsCalls += 1;
        },
        nowMs: () => 1,
      },
      { kind: "pair", origin: "http://127.0.0.1:8765", code: "000000" },
    );
    expect(res).toEqual({ kind: "pair", ok: false, reason: "pairing_failed" });
    expect(setConnectionCalls).toBe(0);
    expect(clearRunsCalls).toBe(0);
  });

  // The pairing is already durably stored when the cache clear runs; a stale
  // cache is a lesser problem than telling the user pairing failed when it
  // worked, so a rejecting clear must not turn success into a throw.
  test("a rejecting clearRuns still reports the pairing it stored", async () => {
    let stored: Connection | null = null;
    const res = await handlePair(
      {
        confirmPair: async () => ({ ok: true, token: "tok-xyz", label: "chrome" }),
        setConnection: async (c) => {
          stored = c;
        },
        clearRuns: async () => {
          throw new Error("QUOTA_BYTES quota exceeded");
        },
        nowMs: () => 100,
      },
      { kind: "pair", origin: "http://127.0.0.1:8765", code: "429173" },
    );
    expect(res).toEqual({ kind: "pair", ok: true, label: "chrome" });
    expect(stored).toEqual({
      origin: "http://127.0.0.1:8765",
      token: "tok-xyz",
      label: "chrome",
      pairedAt: 100,
    });
  });
});

describe("handleUnpair", () => {
  test("clears the connection and returns { paired: false }", async () => {
    let cleared = false;
    const res = await handleUnpair({
      clearConnection: async () => {
        cleared = true;
      },
      clearRuns: async () => undefined,
    });
    expect(cleared).toBe(true);
    expect(res).toEqual({ kind: "connection", paired: false });
  });

  it("forgets cached agent runs on unpair", async () => {
    let cleared = 0;
    const res = await handleUnpair({
      clearConnection: async () => undefined,
      clearRuns: async () => {
        cleared += 1;
      },
    });
    expect(cleared).toBe(1);
    expect(res).toEqual({ kind: "connection", paired: false });
  });
});

describe("handleConnectionStatus", () => {
  const conn = {
    origin: "http://127.0.0.1:7474",
    token: "tok",
    label: "chrome",
    pairedAt: 10,
    lastClipAt: 20,
  };

  test("unpaired needs no probe and no queue read", async () => {
    let probed = false;
    const res = await handleConnectionStatus({
      getConnection: async () => null,
      getQueueDepth: async () => 5,
      probeReachable: async () => {
        probed = true;
        return true;
      },
    });
    expect(res).toEqual({ kind: "connection", paired: false });
    expect(probed).toBe(false);
  });

  test("paired reports depth, reachability and the last clip", async () => {
    const res = await handleConnectionStatus({
      getConnection: async () => conn,
      getQueueDepth: async () => 3,
      probeReachable: async () => true,
    });
    expect(res).toEqual({
      kind: "connection",
      paired: true,
      label: "chrome",
      origin: "http://127.0.0.1:7474",
      pairedAt: 10,
      lastClipAt: 20,
      queueDepth: 3,
      reachable: true,
      stale: false,
    });
  });

  test("the token never crosses the boundary", async () => {
    const res = await handleConnectionStatus({
      getConnection: async () => conn,
      getQueueDepth: async () => 0,
      probeReachable: async () => true,
    });
    expect(JSON.stringify(res)).not.toContain("tok");
  });

  test("a stored stale flag is reported as stale", async () => {
    const res = await handleConnectionStatus({
      getConnection: async () => ({ ...conn, stale: true }),
      getQueueDepth: async () => 0,
      probeReachable: async () => true,
    });
    expect(res).toMatchObject({ paired: true, stale: true });
  });

  test("an unreachable gateway is reported, not thrown", async () => {
    const res = await handleConnectionStatus({
      getConnection: async () => conn,
      getQueueDepth: async () => 0,
      probeReachable: async () => false,
    });
    expect(res).toMatchObject({ paired: true, reachable: false });
  });
});

describe("handleDiscover", () => {
  test("returns the first candidate that answers", async () => {
    const res = await handleDiscover({
      probeReachable: async (origin) => origin === "http://127.0.0.1:7474",
    });
    expect(res).toEqual({ kind: "discover", origin: "http://127.0.0.1:7474" });
  });

  test("probes sequentially and stops at the first hit", async () => {
    const seen: string[] = [];
    await handleDiscover({
      probeReachable: async (origin) => {
        seen.push(origin);
        return true;
      },
    });
    expect(seen).toEqual(["http://127.0.0.1:7474"]);
  });

  test("falls through to the second candidate", async () => {
    const seen: string[] = [];
    const res = await handleDiscover({
      probeReachable: async (origin) => {
        seen.push(origin);
        return origin === "http://localhost:7474";
      },
    });
    expect(seen).toEqual(["http://127.0.0.1:7474", "http://localhost:7474"]);
    expect(res).toEqual({ kind: "discover", origin: "http://localhost:7474" });
  });

  test("nothing answers → null, so Options keeps the manual field", async () => {
    const res = await handleDiscover({ probeReachable: async () => false });
    expect(res).toEqual({ kind: "discover", origin: null });
  });

  test("a throwing probe does not cost the next candidate its turn", async () => {
    const seen: string[] = [];
    const res = await handleDiscover({
      probeReachable: async (origin) => {
        seen.push(origin);
        if (origin === "http://127.0.0.1:7474") {
          throw new Error("boom");
        }
        return true;
      },
    });
    expect(seen).toEqual(["http://127.0.0.1:7474", "http://localhost:7474"]);
    expect(res).toEqual({ kind: "discover", origin: "http://localhost:7474" });
  });

  test("every probe throwing is a miss, not a rejection", async () => {
    const res = await handleDiscover({
      probeReachable: async () => {
        throw new Error("boom");
      },
    });
    expect(res).toEqual({ kind: "discover", origin: null });
  });
});
