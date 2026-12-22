// What a terminal agent poll result stores: findings, item links, failures and scope gaps.

import { describe, expect, test, vi } from "vitest";
import type { StoredRun } from "../../../src/background/agent-run-store.ts";
import {
  AGENT_POLL_ALARM,
  CONNECTION_KEY,
  conn,
  harness,
  installWorkerHooks,
  jsonRes,
  load,
  settle,
} from "./worker-harness.ts";

installWorkerHooks();

describe("agent run polling — survives eviction", () => {
  const NOW = 1_700_000_000_000;

  /** Point globalThis.fetch at a handler keyed by URL, recording nothing itself —
   *  callers push into their own `polls` array from inside `handler`. */
  function stubFetch(handler: (url: string) => Response): ReturnType<typeof vi.fn> {
    const fn = vi.fn(async (url: string | URL | Request) => handler(String(url)));
    globalThis.fetch = fn;
    return fn;
  }

  /** Fire the alarm and let its fire-and-forget promise chain settle — same
   *  shape as the "alarm route" describe block above. */
  async function fireAlarm(name: string): Promise<void> {
    harness.emitAlarm(name);
    await settle();
  }

  /**
   * Boot the worker with Date faked at NOW, then pair it.
   *
   * Date is faked (not setTimeout — the poll loop's real setTimeout still needs
   * to interoperate with settle()'s real macrotask ticks) so `Date.now()` inside
   * the SW lines up with the fixed `expiresAtMs` values these tests seed.
   */
  async function loadPairedAtNow(): Promise<void> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await load();
    harness.storage.set(CONNECTION_KEY, conn);
  }

  /**
   * Persist a RUNNING run for gh-1/impact directly through the store, bypassing
   * agent-run — whose module is the SAME fresh instance load() just imported.
   *
   * This is the closest this harness gets to modelling "the worker was evicted":
   * module state (activeAgentPolls, any in-flight setTimeout) is gone, storage
   * is not.
   */
  async function seedRunningRun(
    at: { expiresAtMs?: number; writtenAtMs?: number } = {},
  ): Promise<void> {
    const { putRun } = await import("../../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "impact",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: at.expiresAtMs ?? NOW + 60_000,
      },
      at.writtenAtMs ?? NOW,
    );
  }

  /** What `seedRunningRun`'s run looks like now — null once it has been cleared
   *  or has aged out. */
  async function seededRun(): Promise<StoredRun | null> {
    const { getRun } = await import("../../../src/background/agent-run-store.ts");
    return getRun({ kind: "item", id: "gh-1" }, "impact", NOW);
  }

  // `terminalLaneState` (service-worker.ts) is "the one place `unknown`
  // becomes typed", and it wires `gaps` and `synthesis` from two DIFFERENT
  // places on the wire response: `gaps` is read OUT OF the `findings` object
  // (`gapsOfBrief`), while `synthesis` is a SIBLING field of `findings`, not
  // nested inside it. Seeds its own `why` run rather than reusing
  // `seedRunningRun` — that helper is hardcoded to the `impact` lane, which has
  // no `LaneFindings` arm and so could never exercise this narrowing.
  test("a done why-lane poll result narrows findings, gaps and synthesis onto LaneState", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "why",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    stubFetch(() =>
      jsonRes(200, {
        status: "done",
        brief: "answered",
        // `gaps` lives INSIDE the wire `findings` object (it rides
        // `AgentBriefBase` on every agent's brief) — not beside it.
        findings: {
          kind: "why",
          gaps: [{ category: "empty_index", detail: "nothing indexed" }],
          findings: [
            {
              lane: "authorship",
              title: "Asaf",
              detail: "wrote it",
              url: "https://github.com/acme/web/pull/1",
              occurredAt: null,
              entityId: null,
            },
          ],
          subject: null,
          changeSubject: null,
          itemSubject: null,
        },
        // `synthesis` is a SIBLING of `findings` on the wire response, never
        // nested inside it.
        synthesis: { attempted: true, used: true, model: "local-fixture", remote: false },
      }),
    );

    await fireAlarm(AGENT_POLL_ALARM);

    const found = await getRun({ kind: "item", id: "gh-1" }, "why", NOW);
    expect(found?.state).toEqual({
      kind: "done",
      brief: "answered",
      gaps: [{ category: "empty_index", detail: "nothing indexed" }],
      findings: {
        kind: "why",
        findings: [
          {
            lane: "authorship",
            title: "Asaf",
            detail: "wrote it",
            url: "https://github.com/acme/web/pull/1",
            occurredAt: null,
            entityId: null,
          },
        ],
        subject: null,
        changeSubject: null,
        itemSubject: null,
      },
      synthesis: { attempted: true, used: true, model: "local-fixture", remote: false },
    });
  });

  // Task 3: a completed `expert`/`catchup` run resolves its evidence ids
  // against `/v1/items/resolve-ids` and persists the resulting map alongside
  // findings — WITHOUT the poll result's own store write waiting on it (see
  // this phase's design spec §2 and §5, and this file's own report for the
  // ordering trade-off).
  test("a done expert-lane poll result resolves its evidence ids and persists itemUrls", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "expert",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    const resolveIdsCalls: string[] = [];
    stubFetch((url) => {
      if (url.includes("/v1/agents/runs/")) {
        return jsonRes(200, {
          status: "done",
          brief: "answered",
          findings: {
            kind: "expert",
            gaps: [],
            ranked: [
              {
                personId: "person:1",
                displayName: "Ada",
                score: 0.9,
                confidence: "high",
                evidence: [
                  {
                    itemId: "github:acme/web#1",
                    type: "pr_authored",
                    serviceId: "github",
                    title: "t1",
                    modifiedAt: 1,
                    weight: 0.5,
                  },
                ],
              },
            ],
          },
        });
      }
      resolveIdsCalls.push(url);
      return jsonRes(200, {
        items: [{ id: "github:acme/web#1", url: "https://github.com/acme/web/pull/1" }],
      });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(resolveIdsCalls.some((u) => u.includes("/v1/items/resolve-ids"))).toBe(true);
    const found = await getRun({ kind: "item", id: "gh-1" }, "expert", NOW);
    expect(found?.state).toMatchObject({
      kind: "done",
      brief: "answered",
      itemUrls: { "github:acme/web#1": "https://github.com/acme/web/pull/1" },
    });
  });

  test("a done why-lane poll result never calls resolve-ids — why is not one of the two linkable lanes", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "why",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    const resolveIdsCalls: string[] = [];
    stubFetch((url) => {
      if (url.includes("/v1/items/resolve-ids")) {
        resolveIdsCalls.push(url);
        return jsonRes(200, { items: [] });
      }
      return jsonRes(200, {
        status: "done",
        brief: "answered",
        findings: {
          kind: "why",
          gaps: [],
          findings: [],
          subject: null,
          changeSubject: null,
          itemSubject: null,
        },
      });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(resolveIdsCalls).toEqual([]);
    const found = await getRun({ kind: "item", id: "gh-1" }, "why", NOW);
    expect(found?.state.kind === "done" ? "itemUrls" in found.state : undefined).toBe(false);
  });

  test("a stale poll result is terminal and does not auto-re-invoke", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    const invokeCalls: string[] = [];
    stubFetch((url) => {
      if (url.includes("/v1/agents/runs/")) {
        return new Response(null, { status: 410 });
      }
      invokeCalls.push(url);
      return jsonRes(202, { runId: "should-not-happen" });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "stale",
    });
    expect(invokeCalls).toEqual([]);
  });

  // The wire's `failed` status is a NORMAL terminal outcome (transport worked,
  // gateway healthy, the agent itself couldn't answer) — `agent_failed`, never
  // `server_error`, which is reserved for a genuinely failed CALL. The
  // gateway's free-text explanation carries through as `detail`.
  test("the agent's own failed run maps to agent_failed, carrying the gateway's detail", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    stubFetch(() => jsonRes(200, { status: "failed", failureReason: "no LLM configured" }));

    await fireAlarm(AGENT_POLL_ALARM);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "agent_failed",
      detail: "no LLM configured",
    });
  });

  // A blank failureReason omits `detail` entirely — never a written
  // `detail: undefined` — since toEqual treats an explicit undefined as equal
  // and would let that regress silently.
  test("a blank failureReason stores agent_failed with no detail key at all", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    stubFetch(() => jsonRes(200, { status: "failed", failureReason: "" }));

    await fireAlarm(AGENT_POLL_ALARM);

    const state = (await seededRun())?.state;
    expect(state).toEqual({ kind: "failed", reason: "agent_failed" });
    expect(state !== undefined && "detail" in state).toBe(false);
  });

  // "Nothing to link" is a NORMAL answer from resolve-ids, not a failure: the
  // map is not written at all rather than written empty.
  test("a resolve-ids answer with no rows attaches no itemUrls at all", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "expert",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    const resolveIdsCalls: string[] = [];
    stubFetch((url) => {
      if (url.includes("/v1/agents/runs/")) {
        return jsonRes(200, {
          status: "done",
          brief: "answered",
          findings: {
            kind: "expert",
            gaps: [],
            ranked: [
              {
                personId: "person:1",
                displayName: "Ada",
                score: 0.9,
                confidence: "high",
                evidence: [
                  {
                    itemId: "github:acme/web#1",
                    type: "pr_authored",
                    serviceId: "github",
                    title: "t1",
                    modifiedAt: 1,
                    weight: 0.5,
                  },
                ],
              },
            ],
          },
        });
      }
      resolveIdsCalls.push(url);
      return jsonRes(200, { items: [] });
    });

    await fireAlarm(AGENT_POLL_ALARM);

    expect(resolveIdsCalls.some((u) => u.includes("/v1/items/resolve-ids"))).toBe(true);
    const found = await getRun({ kind: "item", id: "gh-1" }, "expert", NOW);
    expect(found?.state).toMatchObject({ kind: "done", brief: "answered" });
    expect(found?.state.kind === "done" && "itemUrls" in found.state).toBe(false);
  });

  // The attach is detached from the poll on purpose (see its call site in
  // service-worker.ts), so nothing awaits it. A storage write that fails while
  // ATTACHING the map must therefore be swallowed there: the brief was stored
  // before the attach began and stays the reader's answer, and the failure must
  // not escape as an unhandled rejection from the worker.
  test("an itemUrls attach whose storage write fails is swallowed, and the stored brief stands", async () => {
    await loadPairedAtNow();
    const { putRun, getRun } = await import("../../../src/background/agent-run-store.ts");
    await putRun(
      {
        subject: { kind: "item", id: "gh-1" },
        lane: "expert",
        runId: "r1",
        state: { kind: "running", runId: "r1" },
        expiresAtMs: NOW + 60_000,
      },
      NOW,
    );
    stubFetch((url) =>
      url.includes("/v1/agents/runs/")
        ? jsonRes(200, {
            status: "done",
            brief: "answered",
            findings: {
              kind: "expert",
              gaps: [],
              ranked: [
                {
                  personId: "person:1",
                  displayName: "Ada",
                  score: 0.9,
                  confidence: "high",
                  evidence: [
                    {
                      itemId: "github:acme/web#1",
                      type: "pr_authored",
                      serviceId: "github",
                      title: "t1",
                      modifiedAt: 1,
                      weight: 0.5,
                    },
                  ],
                },
              ],
            },
          })
        : jsonRes(200, {
            items: [{ id: "github:acme/web#1", url: "https://github.com/acme/web/pull/1" }],
          }),
    );
    // Fail exactly the write that attaches the map. Every other write lands in
    // the same backing map the harness's own storageSet writes to — the done
    // state the poll stores first among them, so `mockRejectedValueOnce` would
    // fail the wrong write.
    let attachWrites = 0;
    harness.storageSet.mockImplementation(async (items: Record<string, unknown>) => {
      if (JSON.stringify(items).includes('"itemUrls"')) {
        attachWrites += 1;
        throw new Error("QUOTA_BYTES quota exceeded");
      }
      for (const [key, value] of Object.entries(items)) {
        harness.storage.set(key, value);
      }
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      await fireAlarm(AGENT_POLL_ALARM);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    // The failing write really was made — this is not a run that never got there.
    expect(attachWrites).toBe(1);
    expect(unhandled).toEqual([]);
    const found = await getRun({ kind: "item", id: "gh-1" }, "expert", NOW);
    expect(found?.state).toMatchObject({ kind: "done", brief: "answered" });
    expect(found?.state.kind === "done" && "itemUrls" in found.state).toBe(false);
  });

  // A terminal 403 carries the scope the owner must grant; the stored state
  // names the device too, so the panel can print the exact command.
  test("a terminal insufficient_scope poll result stores the gap with the device label", async () => {
    await loadPairedAtNow();
    await seedRunningRun();
    stubFetch(() =>
      jsonRes(403, { error: "insufficient_scope", required: "agents", granted: ["clip"] }),
    );

    await fireAlarm(AGENT_POLL_ALARM);

    expect((await seededRun())?.state).toEqual({
      kind: "failed",
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "agents", granted: ["clip"] },
    });
  });
});
