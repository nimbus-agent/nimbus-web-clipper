// A panel mounted on a resolved pull request (or on a miss), with the agent lanes scripted.

import { expect, vi } from "vitest";
import type { AgentLane, LaneState } from "../../../src/shared/types.ts";
import { harness, headerText, loadPanel, shadow } from "./harness.ts";

export const recognition = {
  ok: true,
  product: "github",
  kind: "pr",
  label: "GitHub PR",
  ref: "acme/web #1",
  resolveUrl: "https://github.com/acme/web/pull/1",
} as const;

export const resolvedItem = {
  id: "i1",
  service: "github",
  type: "pr",
  title: "Add thing",
  url: "https://github.com/acme/web/pull/1",
  modifiedAt: 1_700_000_000_000,
};

export const resolvedResponse = {
  kind: "resolve",
  ok: true,
  recognition,
  outcome: { kind: "found", matchKind: "exact", item: resolvedItem },
};

export const missResponse = {
  kind: "resolve",
  ok: true,
  recognition,
  outcome: { kind: "not-indexed", fetchable: false },
};

/**
 * Mounts the panel against a RESOLVED header — the only header kinds
 * (`resolved`/`chosen`) that render the two agent lanes — and records each
 * "agent-run"/"agent-state" message KIND sent into `sent`, in order.
 *
 * `initial` seeds the answer to a lane's FIRST "agent-run"/"agent-state" call
 * (defaulting to a generic `done`, for a lane not under test in a given
 * test). `runSequence`, when given, instead drives a whole SEQUENCE of
 * per-lane answers — consumed in order per lane, repeating the last entry
 * once exhausted — for a test that watches a lane progress through several
 * states across both the initial run and subsequent polls.
 */
export async function mountResolvedPanel(
  sent: string[],
  initial: Partial<Record<AgentLane, LaneState>> = {},
  runSequence?: readonly LaneState[],
): Promise<HTMLElement> {
  const counters: Partial<Record<AgentLane, number>> = {};
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    const kind = (message as { kind?: string }).kind;
    if (kind === "resolve") {
      return resolvedResponse;
    }
    if (kind === "related") {
      return { kind: "related", ok: true, items: [] };
    }
    if (kind !== "agent-run" && kind !== "agent-state") {
      throw new Error(`mountResolvedPanel: unscripted message kind ${String(kind)}`);
    }
    sent.push(kind);
    const lane = (message as { lane: AgentLane }).lane;
    if (runSequence !== undefined) {
      const i = counters[lane] ?? 0;
      counters[lane] = i + 1;
      const state = runSequence[Math.min(i, runSequence.length - 1)];
      return { kind: "agent-state", lane, state };
    }
    const state: LaneState = initial[lane] ?? { kind: "done", brief: "ok" };
    return { kind: "agent-state", lane, state };
  });

  await loadPanel();
  await vi.waitFor(() => {
    expect(headerText()).not.toContain("Checking Nimbus");
  });
  const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
  if (body === null || body === undefined) {
    throw new Error("panel body not found");
  }
  return body;
}

/** Mounts the panel against a MISS header — there is no single resolved item
 *  to ask an agent about, so neither lane is offered at all. */
export async function mountMissPanel(): Promise<HTMLElement> {
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    const kind = (message as { kind?: string }).kind;
    if (kind === "resolve") {
      return missResponse;
    }
    if (kind === "related") {
      return { kind: "related", ok: true, items: [] };
    }
    throw new Error(`mountMissPanel: unscripted message kind ${String(kind)}`);
  });

  await loadPanel();
  await vi.waitFor(() => {
    expect(headerText()).not.toContain("Checking Nimbus");
  });
  const body = shadow()?.querySelector<HTMLElement>(".nimbus-related__body");
  if (body === null || body === undefined) {
    throw new Error("panel body not found");
  }
  return body;
}
