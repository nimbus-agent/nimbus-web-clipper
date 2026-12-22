// What a run can be about: items, files, summoned lanes and resources.

import { beforeEach, describe, expect, it } from "vitest";
import { getRun, putRun } from "../../../src/background/agent-run-store.ts";
import type { DecisionsFindings, GapNote } from "../../../src/shared/findings.ts";
import { installChromeMock } from "../helpers/chrome-mock.ts";
import { NOW, realKey } from "./store-fixtures.ts";

describe("agent-run-store", () => {
  beforeEach(() => {
    installChromeMock();
  });

  it("round-trips a file subject through storage", async () => {
    // The guard, not the key, is the gap: makeKey/subjectValue already handle `file`,
    // so this fails only on the read back — silently, and only on the storage path.
    const subject = { kind: "file" as const, repo: "acme/web", refAndPath: "main/src/index.ts" };
    await putRun(
      {
        subject,
        lane: "impact",
        runId: "run_file_impact",
        state: { kind: "done", brief: "B" },
        expiresAtMs: NOW + 1000,
      },
      NOW,
    );
    expect(await getRun(subject, "impact", NOW)).toMatchObject({ runId: "run_file_impact" });
  });

  it("round-trips a summoned subject through storage", async () => {
    await putRun(
      {
        subject: { kind: "summoned" },
        lane: "huddle",
        runId: "run_huddle",
        state: { kind: "done", brief: "B" },
        expiresAtMs: NOW + 1000,
      },
      NOW,
    );
    expect(await getRun({ kind: "summoned" }, "huddle", NOW)).toMatchObject({
      runId: "run_huddle",
    });
  });

  it("keys two files in one repo separately", async () => {
    // subjectValue joins repo and coordinate with the key separator precisely so one
    // file's cached run cannot be served for another.
    const a = { kind: "file" as const, repo: "acme/web", refAndPath: "main/src/a.ts" };
    const b = { kind: "file" as const, repo: "acme/web", refAndPath: "main/src/b.ts" };
    await putRun(
      {
        subject: a,
        lane: "impact",
        runId: "run_a",
        state: { kind: "done", brief: "A" },
        expiresAtMs: NOW + 1000,
      },
      NOW,
    );
    await putRun(
      {
        subject: b,
        lane: "impact",
        runId: "run_b",
        state: { kind: "done", brief: "B" },
        expiresAtMs: NOW + 1000,
      },
      NOW,
    );
    expect((await getRun(a, "impact", NOW))?.runId).toBe("run_a");
    expect((await getRun(b, "impact", NOW))?.runId).toBe("run_b");
  });

  describe("run subjects", () => {
    it("keeps an item subject and a service subject with the same text apart", async () => {
      const item = { kind: "item" as const, id: "jenkins" };
      const service = { kind: "service" as const, service: "jenkins" };
      await putRun(
        {
          subject: item,
          lane: "impact",
          runId: "r1",
          state: { kind: "done", brief: "I" },
          expiresAtMs: NOW + 1000,
        },
        NOW,
      );
      await putRun(
        {
          subject: service,
          lane: "impact",
          runId: "r2",
          state: { kind: "done", brief: "S" },
          expiresAtMs: NOW + 1000,
        },
        NOW,
      );
      // Same lane on both writes — `kind` is the ONLY thing distinguishing the
      // two keys here. A `makeKey` that ignored `subject.kind` and keyed only
      // on value+lane would collide these two ("jenkins" + "impact" twice) and
      // this assertion would catch it.
      expect((await getRun(item, "impact", NOW))?.runId).toBe("r1");
      expect((await getRun(service, "impact", NOW))?.runId).toBe("r2");
    });

    it("shares one entry across two instances of the same service", async () => {
      // Two self-hosted Jenkins dashboards produce the SAME subject, so the
      // second visit replays the first answer instead of spending a second run.
      // `service` is a flat connector id — both instances are one scope.
      const subject = { kind: "service" as const, service: "jenkins" };
      await putRun(
        {
          subject,
          lane: "expert",
          runId: "r1",
          state: { kind: "done", brief: "B" },
          expiresAtMs: NOW + 1000,
        },
        NOW,
      );
      expect((await getRun(subject, "expert", NOW))?.runId).toBe("r1");
    });

    describe("findings sanitisation", () => {
      it("a stored run with malformed findings survives and replays as prose", async () => {
        // readGuarded DISCARDS any entry whose guard returns false (keyed-store.ts).
        // Validating findings at the entry level would therefore throw away the whole
        // run, including a perfectly good brief. That is the regression this pins.
        chrome.storage.local.set({
          agentRuns: {
            [realKey("item", "i1", "why")]: {
              subject: { kind: "item", id: "i1" },
              lane: "why",
              runId: "r1",
              state: {
                kind: "done",
                brief: "good text",
                findings: { kind: "why", findings: [42] },
              },
              expiresAtMs: NOW + 60_000,
              writtenAtMs: NOW,
            },
          },
        });
        const found = await getRun({ kind: "item", id: "i1" }, "why", NOW);
        expect(found?.state).toEqual({ kind: "done", brief: "good text" });
      });

      it("valid gaps and synthesis survive a malformed findings payload", async () => {
        chrome.storage.local.set({
          agentRuns: {
            [realKey("item", "i2", "why")]: {
              subject: { kind: "item", id: "i2" },
              lane: "why",
              runId: "r2",
              state: {
                kind: "done",
                brief: "b",
                gaps: [{ category: "empty_index", detail: "d" }],
                synthesis: { attempted: false, reason: "disabled" },
                findings: { kind: "why", findings: [42] },
              },
              expiresAtMs: NOW + 60_000,
              writtenAtMs: NOW,
            },
          },
        });
        const found = await getRun({ kind: "item", id: "i2" }, "why", NOW);
        expect(found?.state).toEqual({
          kind: "done",
          brief: "b",
          gaps: [{ category: "empty_index", detail: "d" }],
          synthesis: { attempted: false, reason: "disabled" },
        });
      });

      it("findings past the byte bound are dropped, brief and synthesis kept", async () => {
        const big = Array.from({ length: 400 }, (_, i) => ({
          lane: "ticket" as const,
          title: "t".repeat(80),
          detail: "d".repeat(80),
          url: null,
          occurredAt: i,
          entityId: null,
        }));
        await putRun(
          {
            subject: { kind: "item", id: "i3" },
            lane: "why",
            runId: "r3",
            state: {
              kind: "done",
              brief: "b",
              synthesis: { attempted: false, reason: "disabled" },
              findings: {
                kind: "why",
                findings: big,
                subject: null,
                changeSubject: null,
                itemSubject: null,
              },
            },
            expiresAtMs: NOW + 60_000,
          },
          NOW,
        );
        const found = await getRun({ kind: "item", id: "i3" }, "why", NOW);
        expect(found?.state).toEqual({
          kind: "done",
          brief: "b",
          synthesis: { attempted: false, reason: "disabled" },
        });
      });

      // The regression `laneFindingsFrom`'s own idempotence test also pins
      // (test/unit/findings-guards/): `sanitiseState` re-runs the lane's guard
      // over the STORED projection on every `getRun`, not the wire object. A
      // decisions guard that could parse the wire but not its own projection
      // would strip these findings right back out on this very read — the
      // existing tests in this block only covered *malformed* and *oversized*
      // findings, which is exactly why nothing caught that bug.
      it("round-trips an itemUrls map alongside findings", async () => {
        const findings: DecisionsFindings = {
          kind: "decisions",
          entries: [],
          truncatedSources: 0,
        };
        await putRun(
          {
            subject: { kind: "item", id: "i-urls" },
            lane: "expert",
            runId: "r-urls",
            state: {
              kind: "done",
              brief: "b",
              findings: { kind: "expert", ranked: [] },
              itemUrls: { "github:acme/web#1": "https://github.com/acme/web/pull/1" },
            },
            expiresAtMs: NOW + 60_000,
          },
          NOW,
        );
        const found = await getRun({ kind: "item", id: "i-urls" }, "expert", NOW);
        expect(found?.state).toEqual({
          kind: "done",
          brief: "b",
          findings: { kind: "expert", ranked: [] },
          itemUrls: { "github:acme/web#1": "https://github.com/acme/web/pull/1" },
        });
        // Sanity — findings unrelated to itemUrls, used only above to keep this
        // test self-contained about the DecisionsFindings import already present.
        expect(findings.truncatedSources).toBe(0);
      });

      it("a run stored before this shipped (no itemUrls key at all) reads back with no map — same as a gateway that could not resolve", async () => {
        chrome.storage.local.set({
          agentRuns: {
            [realKey("item", "i-old", "expert")]: {
              subject: { kind: "item", id: "i-old" },
              lane: "expert",
              runId: "r-old",
              state: {
                kind: "done",
                brief: "b",
                findings: { kind: "expert", ranked: [] },
                // no itemUrls key at all — the pre-this-phase shape.
              },
              expiresAtMs: NOW + 60_000,
              writtenAtMs: NOW,
            },
          },
        });
        const found = await getRun({ kind: "item", id: "i-old" }, "expert", NOW);
        expect(found?.state).toEqual({
          kind: "done",
          brief: "b",
          findings: { kind: "expert", ranked: [] },
        });
        expect(found?.state.kind === "done" ? found.state.itemUrls : undefined).toBeUndefined();
      });

      it("a malformed stored itemUrls (non-string value) is dropped, findings and brief kept", async () => {
        chrome.storage.local.set({
          agentRuns: {
            [realKey("item", "i-bad-urls", "expert")]: {
              subject: { kind: "item", id: "i-bad-urls" },
              lane: "expert",
              runId: "r-bad",
              state: {
                kind: "done",
                brief: "b",
                findings: { kind: "expert", ranked: [] },
                itemUrls: { "github:acme/web#1": 42 },
              },
              expiresAtMs: NOW + 60_000,
              writtenAtMs: NOW,
            },
          },
        });
        const found = await getRun({ kind: "item", id: "i-bad-urls" }, "expert", NOW);
        expect(found?.state).toEqual({
          kind: "done",
          brief: "b",
          findings: { kind: "expert", ranked: [] },
        });
      });

      it("findings plus an itemUrls map that together exceed the byte bound drop BOTH, brief kept — the existing over-budget behaviour, now counting the map too", async () => {
        // Findings alone are small; the map alone pushes the combined total
        // past MAX_FINDINGS_BYTES (16 KiB). If only `findings` were measured
        // (the pre-Task-3 behaviour) this would be kept in full.
        const evidence = Array.from({ length: 30 }, (_, i) => ({
          itemId: `github:acme/web#${i}`,
          type: "pr_authored" as const,
          serviceId: "github",
          title: "t",
          modifiedAt: i,
          weight: 0.1,
        }));
        const itemUrls: Record<string, string> = {};
        for (const e of evidence) {
          itemUrls[e.itemId] = `https://github.com/acme/web/pull/${e.itemId}${"x".repeat(700)}`;
        }
        await putRun(
          {
            subject: { kind: "item", id: "i-big-urls" },
            lane: "expert",
            runId: "r-big",
            state: {
              kind: "done",
              brief: "b",
              synthesis: { attempted: false, reason: "disabled" },
              findings: {
                kind: "expert",
                ranked: [
                  {
                    personId: "person:1",
                    displayName: "Ada",
                    score: 0.9,
                    confidence: "high",
                    evidence,
                  },
                ],
              },
              itemUrls,
            },
            expiresAtMs: NOW + 60_000,
          },
          NOW,
        );
        const found = await getRun({ kind: "item", id: "i-big-urls" }, "expert", NOW);
        expect(found?.state).toEqual({
          kind: "done",
          brief: "b",
          synthesis: { attempted: false, reason: "disabled" },
        });
      });

      // The opposite pairing to the case above: GAPS present, synthesis absent.
      // The strip keeps `gaps` (they are the reader's account of what is
      // missing) and must not invent a `synthesis` key the run never had.
      it("an over-budget run keeps its gaps and gains no synthesis key", async () => {
        const gaps: GapNote[] = [{ category: "empty_index", detail: "nothing indexed yet" }];
        await putRun(
          {
            subject: { kind: "item", id: "i-big-gaps" },
            lane: "expert",
            runId: "r-gaps",
            state: {
              kind: "done",
              brief: "b",
              gaps,
              findings: {
                kind: "expert",
                ranked: [
                  {
                    personId: "person:1",
                    displayName: "x".repeat(20_000),
                    score: 0.9,
                    confidence: "high",
                    evidence: [],
                  },
                ],
              },
            },
            expiresAtMs: NOW + 60_000,
          },
          NOW,
        );
        const found = await getRun({ kind: "item", id: "i-big-gaps" }, "expert", NOW);
        expect(found?.state).toEqual({ kind: "done", brief: "b", gaps });
        expect(Object.keys(found?.state ?? {}).sort()).toEqual(["brief", "gaps", "kind"]);
      });

      it("valid decisions findings survive a put -> get round trip", async () => {
        const findings: DecisionsFindings = {
          kind: "decisions",
          entries: [
            {
              id: "d1",
              statement: "Use WAL mode for the index database.",
              rationale: "Concurrent readers during a sync pass.",
              alternatives: ["Rollback journal"],
              confidence: 0.9,
              decidedAt: 1_700_000_000_000,
              hasAdr: true,
              extractionSource: "snippet",
              evidence: [
                {
                  kind: "pr",
                  entityId: "e1",
                  itemId: "github:acme/web#7",
                  label: "Adopt SQLite WAL",
                  url: "https://example.test/pr/7",
                  occurredAt: 1_700_000_000_000,
                },
              ],
            },
          ],
          truncatedSources: 3,
        };
        await putRun(
          {
            subject: { kind: "service", service: "github" },
            lane: "decisions",
            runId: "r4",
            state: { kind: "done", brief: "b", findings },
            expiresAtMs: NOW + 60_000,
          },
          NOW,
        );
        const found = await getRun({ kind: "service", service: "github" }, "decisions", NOW);
        expect(found?.state).toEqual({ kind: "done", brief: "b", findings });
      });
    });

    it("drops a stored entry written in the old itemId shape", async () => {
      // The pre-subject shape. Dropping it costs at most one re-run: this store
      // is a ten-minute cache, not durable state. Written through
      // `chrome.storage.local.set` directly, exactly as this file's existing
      // "drops a malformed X" tests do.
      chrome.storage.local.set({
        agentRuns: {
          [realKey("item", "abc", "impact")]: {
            itemId: "abc",
            lane: "impact",
            runId: "r1",
            state: { kind: "done", brief: "B" },
            expiresAtMs: NOW + 1000,
            writtenAtMs: NOW,
          },
        },
      });
      expect(await getRun({ kind: "item", id: "abc" }, "impact", NOW)).toBeNull();
    });
  });
});
