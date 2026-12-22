// Storing and reading runs: keys, expiry, caps, concurrent writes and malformed entries.

import { beforeEach, describe, expect, it } from "vitest";
import {
  AGENT_RUN_CACHE_TTL_MS,
  clearRuns,
  getRun,
  listRunning,
  MAX_STORED_RUNS,
  MAX_STORED_TERM_RUNS,
  putRun,
} from "../../../src/background/agent-run-store.ts";
import { installChromeMock } from "../helpers/chrome-mock.ts";
import { NOW, realKey } from "./store-fixtures.ts";

const run = (itemId: string, lane: "impact" | "expert", expiresAtMs: number) => ({
  subject: { kind: "item" as const, id: itemId },
  lane,
  runId: `run_${itemId}_${lane}`,
  state: { kind: "done" as const, brief: "B" },
  expiresAtMs,
});

describe("agent-run-store", () => {
  beforeEach(() => {
    installChromeMock();
  });

  it("round-trips a run", async () => {
    await putRun(run("i1", "impact", NOW + 1000), NOW);
    expect(await getRun({ kind: "item", id: "i1" }, "impact", NOW)).toMatchObject({
      runId: "run_i1_impact",
    });
  });

  it("keys by item AND lane — two lanes on one item do not collide", async () => {
    await putRun(run("i1", "impact", NOW + 1000), NOW);
    await putRun(run("i1", "expert", NOW + 1000), NOW);
    expect((await getRun({ kind: "item", id: "i1" }, "impact", NOW))?.runId).toBe("run_i1_impact");
    expect((await getRun({ kind: "item", id: "i1" }, "expert", NOW))?.runId).toBe("run_i1_expert");
  });

  // The cache must never outlive the gateway's own run TTL: a brief we still hold
  // after the gateway has forgotten it cannot be re-polled.
  it("drops an entry past its expiry on read", async () => {
    await putRun(run("i1", "impact", NOW + 1000), NOW);
    expect(await getRun({ kind: "item", id: "i1" }, "impact", NOW + 1001)).toBeNull();
  });

  it("mirrors the gateway's 10-minute run TTL", () => {
    expect(AGENT_RUN_CACHE_TTL_MS).toBe(10 * 60_000);
  });

  it("caps entries at the gateway's own retained-run count, evicting oldest first", async () => {
    expect(MAX_STORED_RUNS).toBe(16);
    for (let i = 0; i < MAX_STORED_RUNS + 2; i++) {
      await putRun(run(`i${i}`, "impact", NOW + 60_000), NOW + i);
    }
    expect(await getRun({ kind: "item", id: "i0" }, "impact", NOW)).toBeNull();
    expect(await getRun({ kind: "item", id: "i1" }, "impact", NOW)).toBeNull();
    expect(
      await getRun({ kind: "item", id: `i${MAX_STORED_RUNS + 1}` }, "impact", NOW),
    ).not.toBeNull();
  });

  describe("the term subject", () => {
    const termRun = (t: string, expiresAtMs = NOW + 60_000) => ({
      subject: { kind: "term" as const, term: t },
      lane: "glossary" as const,
      runId: `run_${t}`,
      state: { kind: "done" as const, brief: `about ${t}` },
      expiresAtMs,
    });

    // Without its own arm, a second term would replay the first term's answer —
    // exactly the failure the discriminated subject exists to prevent.
    it("keeps two terms apart", async () => {
      await putRun(termRun("canary"), NOW);
      await putRun(termRun("blast radius"), NOW + 1);
      expect(await getRun({ kind: "term", term: "canary" }, "glossary", NOW)).toMatchObject({
        runId: "run_canary",
      });
      expect(await getRun({ kind: "term", term: "blast radius" }, "glossary", NOW)).toMatchObject({
        runId: "run_blast radius",
      });
    });

    it("cannot collide with an item or a service of the same value", async () => {
      await putRun(termRun("github"), NOW);
      expect(await getRun({ kind: "service", service: "github" }, "glossary", NOW)).toBeNull();
      expect(await getRun({ kind: "item", id: "github" }, "glossary", NOW)).toBeNull();
    });

    // The asymmetry this budget exists for: terms are unbounded in cardinality,
    // items and services are not, so an unbounded subject must never evict a
    // bounded one.
    it("evicts the oldest TERM before touching an item, once past its own budget", async () => {
      expect(MAX_STORED_TERM_RUNS).toBe(6);
      await putRun(run("keep-me", "impact", NOW + 60_000), NOW);
      for (let i = 0; i < MAX_STORED_TERM_RUNS + 1; i++) {
        await putRun(termRun(`t${i}`), NOW + 10 + i);
      }
      // The item written FIRST — and therefore the oldest entry in the store —
      // survives, because the seventh term displaced the first term instead.
      expect(await getRun({ kind: "item", id: "keep-me" }, "impact", NOW)).not.toBeNull();
      expect(await getRun({ kind: "term", term: "t0" }, "glossary", NOW)).toBeNull();
      expect(await getRun({ kind: "term", term: "t1" }, "glossary", NOW)).not.toBeNull();
      expect(
        await getRun({ kind: "term", term: `t${MAX_STORED_TERM_RUNS}` }, "glossary", NOW),
      ).not.toBeNull();
    });

    it("holds its full budget when nothing else is stored", async () => {
      for (let i = 0; i < MAX_STORED_TERM_RUNS; i++) {
        await putRun(termRun(`t${i}`), NOW + i);
      }
      for (let i = 0; i < MAX_STORED_TERM_RUNS; i++) {
        expect(await getRun({ kind: "term", term: `t${i}` }, "glossary", NOW)).not.toBeNull();
      }
    });

    // A resource id is as unbounded as a term — anything selectable — so it shares
    // the term's sub-budget and, like a term, never evicts an item.
    it("counts resource subjects against the selection budget, never evicting an item", async () => {
      await putRun(run("keep-me", "impact", NOW + 60_000), NOW);
      const resourceRun = (ref: string) => ({
        subject: { kind: "resource" as const, ref },
        lane: "janitor" as const,
        runId: `r_${ref}`,
        state: { kind: "done" as const, brief: "B" },
        expiresAtMs: NOW + 60_000,
      });
      await putRun(termRun("t0"), NOW + 1);
      for (let i = 0; i < MAX_STORED_TERM_RUNS; i++) {
        await putRun(resourceRun(`i-000${i}`), NOW + 10 + i);
      }
      expect(await getRun({ kind: "item", id: "keep-me" }, "impact", NOW)).not.toBeNull();
      expect(await getRun({ kind: "term", term: "t0" }, "glossary", NOW)).toBeNull();
      expect(await getRun({ kind: "resource", ref: "i-0000" }, "janitor", NOW)).not.toBeNull();
    });

    it("drops a malformed resource subject on read", async () => {
      chrome.storage.local.set({
        agentRuns: {
          [realKey("resource", "i-0abc", "janitor")]: {
            subject: { kind: "resource" },
            lane: "janitor",
            runId: "r",
            state: { kind: "done", brief: "B" },
            expiresAtMs: NOW + 1000,
            writtenAtMs: NOW,
          },
        },
      });
      expect(await getRun({ kind: "resource", ref: "i-0abc" }, "janitor", NOW)).toBeNull();
    });

    it("round-trips a resource subject", async () => {
      const subject = { kind: "resource" as const, ref: "arn:aws:s3:::x" };
      await putRun(
        {
          subject,
          lane: "janitor",
          runId: "rr",
          state: { kind: "done", brief: "B" },
          expiresAtMs: NOW + 1000,
        },
        NOW,
      );
      expect(await getRun(subject, "janitor", NOW)).toMatchObject({ runId: "rr" });
    });

    it("drops a malformed term subject on read", async () => {
      chrome.storage.local.set({
        agentRuns: {
          [realKey("term", "canary", "glossary")]: {
            subject: { kind: "term" },
            lane: "glossary",
            runId: "r",
            state: { kind: "done", brief: "B" },
            expiresAtMs: NOW + 1000,
            writtenAtMs: NOW,
          },
        },
      });
      expect(await getRun({ kind: "term", term: "canary" }, "glossary", NOW)).toBeNull();
    });
  });

  it("lists only running entries, and only unexpired ones", async () => {
    await putRun(
      { ...run("i1", "impact", NOW + 1000), state: { kind: "running", runId: "r1" } },
      NOW,
    );
    await putRun(run("i2", "impact", NOW + 1000), NOW); // done
    await putRun({ ...run("i3", "impact", NOW - 1), state: { kind: "running", runId: "r3" } }, NOW);
    const out = await listRunning(NOW);
    expect(out.map((r) => (r.subject.kind === "item" ? r.subject.id : "not-an-item"))).toEqual([
      "i1",
    ]);
  });

  it("survives malformed stored data rather than throwing", async () => {
    // Storage is external input: a hand-edited or partially-written value must not
    // take the panel down.
    chrome.storage.local.set({ agentRuns: { nonsense: 42 } });
    expect(await getRun({ kind: "item", id: "i1" }, "impact", NOW)).toBeNull();
    expect(await listRunning(NOW)).toEqual([]);
  });

  it("serializes concurrent putRun calls (no lost update)", async () => {
    // Both calls are invoked synchronously, so without a single-writer lock both
    // reads would see the same empty snapshot and each write a single entry — the
    // result would be one lane persisted, never both. This is the store's primary
    // use case: two lanes on one item expanded together, or a poll's `done`
    // landing while a fresh lane-start writes `running`.
    const p1 = putRun(run("i1", "impact", NOW + 1000), NOW);
    const p2 = putRun(run("i1", "expert", NOW + 1000), NOW);
    await Promise.all([p1, p2]);
    expect((await getRun({ kind: "item", id: "i1" }, "impact", NOW))?.runId).toBe("run_i1_impact");
    expect((await getRun({ kind: "item", id: "i1" }, "expert", NOW))?.runId).toBe("run_i1_expert");
  });

  it("round-trips a failed state carrying a scopeGap and a detail", async () => {
    await putRun(
      {
        ...run("i1", "impact", NOW + 1000),
        state: {
          kind: "failed",
          reason: "insufficient_scope",
          scopeGap: { label: "chrome", required: "agents", granted: ["clip"] },
          detail: "no LLM configured",
        },
      },
      NOW,
    );
    expect((await getRun({ kind: "item", id: "i1" }, "impact", NOW))?.state).toEqual({
      kind: "failed",
      reason: "insufficient_scope",
      scopeGap: { label: "chrome", required: "agents", granted: ["clip"] },
      detail: "no LLM configured",
    });
  });

  // Storage is external input (the same rule the malformed-data test above pins):
  // a hand-edited or partially-written `scopeGap`/`detail` must drop the whole
  // entry on read, not pass a malformed shape through to a caller that trusts
  // `getRun`'s return type.
  it("drops a failed entry whose stored scopeGap is malformed", async () => {
    chrome.storage.local.set({
      agentRuns: {
        [realKey("item", "i1", "impact")]: {
          subject: { kind: "item", id: "i1" },
          lane: "impact",
          runId: "r1",
          state: {
            kind: "failed",
            reason: "insufficient_scope",
            scopeGap: { label: "chrome", required: "agents" }, // missing granted
          },
          expiresAtMs: NOW + 1000,
          writtenAtMs: NOW,
        },
      },
    });
    expect(await getRun({ kind: "item", id: "i1" }, "impact", NOW)).toBeNull();
  });

  it("drops a failed entry whose stored detail is not a string", async () => {
    chrome.storage.local.set({
      agentRuns: {
        [realKey("item", "i1", "impact")]: {
          subject: { kind: "item", id: "i1" },
          lane: "impact",
          runId: "r1",
          state: { kind: "failed", reason: "agent_failed", detail: 42 },
          expiresAtMs: NOW + 1000,
          writtenAtMs: NOW,
        },
      },
    });
    expect(await getRun({ kind: "item", id: "i1" }, "impact", NOW)).toBeNull();
  });

  // The store's OWN `done` rule — the one arm it does not share with the SW→panel
  // boundary: `brief` is the only thing a stored `done` run must carry.
  it("drops a done entry with no brief", async () => {
    chrome.storage.local.set({
      agentRuns: {
        [realKey("item", "i1", "impact")]: {
          subject: { kind: "item", id: "i1" },
          lane: "impact",
          runId: "r1",
          state: { kind: "done" },
          expiresAtMs: NOW + 1000,
          writtenAtMs: NOW,
        },
      },
    });
    expect(await getRun({ kind: "item", id: "i1" }, "impact", NOW)).toBeNull();
  });

  it("does not leak the internal write-order tag across the public boundary", async () => {
    await putRun(run("i1", "impact", NOW + 1000), NOW);
    expect(await getRun({ kind: "item", id: "i1" }, "impact", NOW)).not.toHaveProperty(
      "writtenAtMs",
    );
    await putRun(
      { ...run("i2", "impact", NOW + 1000), state: { kind: "running", runId: "r2" } },
      NOW,
    );
    const [running] = await listRunning(NOW);
    expect(running).not.toHaveProperty("writtenAtMs");
  });

  it("clears every stored run", async () => {
    await putRun(
      {
        subject: { kind: "service", service: "github" },
        lane: "catchup",
        runId: "r1",
        state: { kind: "done", brief: "B" },
        expiresAtMs: NOW + 1000,
      },
      NOW,
    );
    await clearRuns();
    expect(await getRun({ kind: "service", service: "github" }, "catchup", NOW)).toBeNull();
  });

  it("keeps a summoned excellence run and a summoned huddle run under distinct keys", async () => {
    for (const [lane, runId] of [
      ["huddle", "run_huddle"],
      ["excellence", "run_excellence"],
    ] as const) {
      await putRun(
        {
          subject: { kind: "summoned" },
          lane,
          runId,
          state: { kind: "done", brief: "B" },
          expiresAtMs: NOW + 1000,
        },
        NOW,
      );
    }
    expect(await getRun({ kind: "summoned" }, "huddle", NOW)).toMatchObject({
      runId: "run_huddle",
    });
    expect(await getRun({ kind: "summoned" }, "excellence", NOW)).toMatchObject({
      runId: "run_excellence",
    });
  });

  it("drops a stored entry whose subject kind it does not know", async () => {
    chrome.storage.local.set({
      agentRuns: {
        [realKey("nope", "", "huddle")]: {
          subject: { kind: "nope" },
          lane: "huddle",
          runId: "r1",
          state: { kind: "done", brief: "B" },
          expiresAtMs: NOW + 1000,
          writtenAtMs: NOW,
        },
      },
    });
    expect(await listRunning(NOW)).toEqual([]);
    expect(await getRun({ kind: "nope" } as never, "huddle", NOW)).toBeNull();
  });

  // ONE summoned run can exist (its subject has no fields), so a larger budget for it
  // adds a bounded 48 KB to the store's worst case — and a team of ten, five items a
  // group, does not fit in 16 KB.
  it("keeps a team-sized huddle answer that a page lane's budget would drop", async () => {
    // Distinct, newest first: the shape the guard leaves, so its re-run on read
    // (`sanitiseState`) changes nothing.
    const five = () =>
      Array.from({ length: 5 }, (_, i) => ({
        title: "t".repeat(80),
        snippet: "s".repeat(140),
        service: "github",
        modifiedAt: 10 - i,
      }));
    const contribution = {
      who: "Ada",
      prs: five(),
      tickets: five(),
      incidents: five(),
      omitted: { prs: 0, tickets: 0, incidents: 0 },
    };
    const findings = {
      kind: "huddle" as const,
      query: { sinceMs: 1 },
      contributions: Array.from({ length: 10 }, () => contribution),
    };
    expect(new TextEncoder().encode(JSON.stringify(findings)).length).toBeGreaterThan(16 * 1024);
    await putRun(
      {
        subject: { kind: "summoned" },
        lane: "huddle",
        runId: "r",
        state: { kind: "done", brief: "B", findings },
        expiresAtMs: NOW + 1000,
      },
      NOW,
    );
    const got = await getRun({ kind: "summoned" }, "huddle", NOW);
    expect(got?.state.kind === "done" && got.state.findings).toEqual(findings);
  });
});
