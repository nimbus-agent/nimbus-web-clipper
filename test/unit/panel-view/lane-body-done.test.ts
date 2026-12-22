// @vitest-environment jsdom
// A finished lane's body: prose, typed findings, gaps and Re-run.

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { renderLaneBody } from "../../../src/panel/panel-view.ts";
import { recordClickListeners, stopRecordingClickListeners } from "../helpers/trusted-click.ts";
import { errorsFromClicking, NOW } from "./fixtures.ts";

// Save a copy, Update this copy and every confirm's Send act only on a trusted
// click (`requireTrusted`); jsdom's `.click()` is untrusted, so those controls
// are clicked through `trustedClick`.
beforeEach(() => {
  recordClickListeners();
});

afterEach(() => {
  stopRecordingClickListeners();
});

describe("renderLaneBody", () => {
  test("a done state without findings renders the prose brief, as before", () => {
    const el = renderLaneBody(document, { kind: "done", brief: "prose text" }, NOW);
    expect(el.querySelector("pre.nimbus-related__brief")?.textContent).toBe("prose text");
    expect(el.querySelector(".nimbus-findings")).toBeNull();
  });

  test("gaps and provenance render even when findings are absent", () => {
    // The sibling-not-child decision, pinned: a lane that fell back to prose can
    // still say why it is empty and whether a model wrote it.
    const el = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "prose",
        gaps: [{ category: "empty_index", detail: "Nothing indexed." }],
        synthesis: { attempted: true, used: true, model: "llama3", remote: false },
      },
      NOW,
    );
    expect(el.querySelector("pre.nimbus-related__brief")).not.toBeNull();
    expect(el.textContent).toContain("Nothing indexed.");
    expect(el.textContent).toContain("llama3");
  });

  test("structured findings replace the prose body", () => {
    const el = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "prose",
        findings: {
          kind: "why",
          findings: [
            {
              lane: "ticket",
              title: "T",
              detail: "d",
              url: null,
              occurredAt: null,
              entityId: null,
            },
          ],
          subject: null,
          changeSubject: null,
          itemSubject: null,
        },
      },
      NOW,
    );
    expect(el.querySelector("pre.nimbus-related__brief")).toBeNull();
    expect(el.querySelector(".nimbus-findings")).not.toBeNull();
  });

  test("a done state with glossary findings renders the structured view, not prose", () => {
    const el = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "prose",
        findings: {
          kind: "glossary",
          entries: [],
          matchedVia: null,
          suggestions: ["peak"],
        },
      },
      NOW,
    );
    expect(el.querySelector("pre.nimbus-related__brief")).toBeNull();
    expect(el.querySelector(".nimbus-findings")).not.toBeNull();
    expect(el.textContent?.toLowerCase()).toContain("did you mean");
  });

  test("a done state with decisions findings renders the structured view, not prose", () => {
    const el = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "prose",
        findings: { kind: "decisions", entries: [], truncatedSources: 0 },
      },
      NOW,
    );
    expect(el.querySelector("pre.nimbus-related__brief")).toBeNull();
    expect(el.querySelector(".nimbus-findings__empty")).not.toBeNull();
  });

  // The four structured arms the cases above do not reach. Each fixture names
  // something only its OWN renderer prints, so a dispatch to the wrong renderer
  // (or back to the prose fallback) fails here rather than passing on a shared
  // container class.
  test.each([
    [
      "expert",
      {
        kind: "expert",
        ranked: [
          {
            personId: "person:1",
            displayName: "Ada Lovelace",
            evidence: [],
            score: 0.91,
            confidence: "high",
          },
        ],
      },
      "Ada Lovelace",
    ],
    [
      "impact",
      {
        kind: "impact",
        startEntityId: "entity:123",
        affected: [
          {
            category: "service",
            affectedItemId: "entity:456",
            affectedTitle: "Checkout API",
            serviceId: "pay-svc-9",
            hops: 1,
            pathSummary: "Checkout API depends directly on payments-api",
          },
        ],
      },
      "Checkout API",
    ],
    [
      "catchup",
      {
        kind: "catchup",
        selfPersonId: "person:1",
        involvement: {
          ownedServices: [],
          activeRepos: [],
          incidentServices: [],
          collaboratorPersonIds: [],
        },
        sections: [
          {
            serviceId: "billing-service",
            totalItemsInWindow: 1,
            items: [
              {
                itemId: "github:acme/web#9",
                title: "Cut the release branch",
                modifiedAt: NOW - 3_600_000,
                relevanceScore: 0.7,
                relevanceReasons: [],
              },
            ],
          },
        ],
      },
      "Cut the release branch",
    ],
    [
      "ownership",
      {
        kind: "ownership",
        target: {
          kind: "source_file",
          displayPath: "src/index.ts",
          owners: [{ externalId: "person:1", label: "Grace Hopper", share: 0.6, resolved: true }],
          ownerCount: null,
          ownersAboveFloor: null,
          truncated: null,
        },
        parentDirectory: null,
        coverage: {
          lastPassAt: NOW - 3_600_000,
          lastDurationMs: 4200,
          rootsTotal: 3,
          rootsCovered: 3,
          rootsWithRemote: 2,
          filesCovered: 120,
          filesExcluded: 4,
          servicesBound: 2,
          ownersEmitted: 9,
          entitiesReaped: 1,
        },
      },
      "Grace Hopper",
    ],
  ] as const)(
    "a done state with %s findings renders that lane's own view, not prose",
    (_kind, findings, shows) => {
      const state = { kind: "done", brief: "prose", findings } as unknown as Parameters<
        typeof renderLaneBody
      >[1];
      const el = renderLaneBody(document, state, NOW);
      expect(el.querySelector("pre.nimbus-related__brief")).toBeNull();
      expect(el.textContent).toContain(shows);
      expect(el.textContent).not.toContain("prose");
    },
  );

  // `itemUrls` is threaded to the two lanes whose ids the worker resolves —
  // a dispatch that dropped the map would render these titles as plain text.
  test("the itemUrls map reaches the expert and catchup renderers as links", () => {
    const expert = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "prose",
        findings: {
          kind: "expert",
          ranked: [
            {
              personId: "person:1",
              displayName: "Ada Lovelace",
              evidence: [
                {
                  itemId: "github:acme/web#7",
                  type: "pr_authored",
                  serviceId: "github",
                  title: "Adopt SQLite WAL",
                  modifiedAt: NOW - 86_400_000,
                  weight: 0.6,
                },
              ],
              score: 0.91,
              confidence: "high",
            },
          ],
        },
        itemUrls: { "github:acme/web#7": "https://github.com/acme/web/pull/7" },
      },
      NOW,
    );
    expect(expert.querySelector<HTMLAnchorElement>("a")?.href).toBe(
      "https://github.com/acme/web/pull/7",
    );

    const catchup = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "prose",
        findings: {
          kind: "catchup",
          selfPersonId: null,
          involvement: {
            ownedServices: [],
            activeRepos: [],
            incidentServices: [],
            collaboratorPersonIds: [],
          },
          sections: [
            {
              serviceId: "billing-service",
              totalItemsInWindow: 1,
              items: [
                {
                  itemId: "github:acme/web#9",
                  title: "Cut the release branch",
                  modifiedAt: NOW - 3_600_000,
                  relevanceScore: 0.7,
                  relevanceReasons: [],
                },
              ],
            },
          ],
        },
        itemUrls: { "github:acme/web#9": "https://github.com/acme/web/pull/9" },
      },
      NOW,
    );
    expect(catchup.querySelector<HTMLAnchorElement>("a")?.href).toBe(
      "https://github.com/acme/web/pull/9",
    );
  });

  // The huddle view renders no gaps of its own; the lane body appends them once.
  // ...and claims no "No activity" about teammates nobody could ask.
  test("a team catch-up with no paired teammates says so exactly once", () => {
    const gap = "no paired peers — run `nimbus team pair`";
    const el = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "prose",
        findings: { kind: "huddle", query: { sinceMs: 86_400_000 }, contributions: [] },
        // The category the gateway really sends (`pushFederationReachGaps`).
        gaps: [{ category: "missing_connector", detail: gap }],
      },
      NOW,
    );
    expect(el.textContent?.split(gap)).toHaveLength(2);
    expect(el.textContent).not.toContain("No activity");
    expect(el.querySelector("pre.nimbus-related__brief")).toBeNull();
  });

  test("an excellence answer renders through its own view, not the prose fallback", () => {
    const el = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "prose",
        findings: {
          kind: "excellence",
          generatedAt: NOW,
          query: { windowDays: 30 },
          services: [{ id: "pay-service", declared: true, owners: [] }],
          change: { ok: false, reason: "no change data" },
          dora: { ok: false, reason: "no DORA data" },
          flags: { ok: false, reason: "no flag data" },
          incidents: { ok: false, reason: "no incident data" },
          omitted: { services: 0, changeRows: 0, incidents: 0, staleKeys: 0, flagLines: 0 },
        },
      },
      NOW,
    );
    expect(el.textContent).toContain("pay-service");
    expect(el.querySelector("pre.nimbus-related__brief")).toBeNull();
  });

  test("an EMPTY gaps list renders no gaps box at all", () => {
    const el = renderLaneBody(document, { kind: "done", brief: "prose", gaps: [] }, NOW);
    expect(el.querySelector(".nimbus-findings__gaps")).toBeNull();
    expect(el.querySelector("pre.nimbus-related__brief")?.textContent).toBe("prose");
  });

  test.each(["server_error", "agent_failed"] as const)(
    "Re-run on a %s lane reports its click",
    (reason) => {
      const seen: string[] = [];
      const el = renderLaneBody(document, { kind: "failed", reason }, NOW, () => seen.push(reason));
      (el.querySelector("button") as HTMLButtonElement).click();
      expect(seen).toEqual([reason]);
    },
  );

  test("a Re-run rendered without a handler is present and inert", () => {
    const el = renderLaneBody(document, { kind: "failed", reason: "stale" }, NOW);
    const rerun = el.querySelector<HTMLButtonElement>("button");
    expect(rerun?.textContent).toBe("Re-run");
    expect(errorsFromClicking(rerun)).toEqual([]);
  });
});
