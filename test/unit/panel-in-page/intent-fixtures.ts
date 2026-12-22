// The resolve answers and the scripted worker the palette and menu intents are tested against.

import { expect, vi } from "vitest";
import { flush, harness, headerText, loadPanel, shadow } from "./harness.ts";

export const PR = {
  ok: true,
  product: "github",
  kind: "pr",
  label: "GitHub PR",
  ref: "acme/web #482",
  resolveUrl: "https://github.com/acme/web/pull/482",
  scope: "acme/web",
  origin: "https://github.com",
} as const;
export const ITEM = {
  id: "github:acme/web#482",
  service: "github",
  type: "pr",
  title: "Add retry budget",
  url: "https://github.com/acme/web/pull/482",
  modifiedAt: 1_700_000_000_000,
};
export const FOUND = {
  kind: "resolve",
  ok: true,
  recognition: PR,
  outcome: { kind: "found", matchKind: "exact", item: ITEM },
};
export const AMBIGUOUS = {
  kind: "resolve",
  ok: true,
  recognition: {
    ok: true,
    product: "github",
    kind: "issue",
    label: "GitHub issue",
    ref: "acme/web #9",
    resolveUrl: "https://github.com/acme/web/issues/9",
  },
  outcome: {
    kind: "ambiguous",
    fetchable: false,
    truncated: false,
    candidates: [
      { id: "a", service: "github", type: "issue", title: "One", url: null },
      { id: "b", service: "github", type: "issue", title: "Two", url: null },
    ],
  },
};
export const UNRECOGNISED = {
  kind: "resolve",
  ok: true,
  recognition: { ok: false, reason: "unknown-host" },
};
export const DONE = (lane: unknown) => ({
  kind: "agent-state",
  lane,
  state: { kind: "done", brief: `Answer for ${String(lane)}` },
});

export type Msg = Record<string, unknown>;
export interface Answers {
  readonly resolve?: (m: Msg) => unknown;
  readonly agentRun?: (m: Msg) => unknown;
  readonly agentState?: (m: Msg) => unknown;
  readonly recognise?: (m: Msg) => unknown;
}

/** The recogniser's answer for a URL: `/pull/<n>` (and any sub-tab under it)
 *  is PR #n, so a sub-tab is the same item and another number is not. */
export function recogniseByUrl(m: Msg): unknown {
  const n = /\/pull\/(\d+)/.exec(String(m["pageUrl"]))?.[1];
  const recognition =
    n === undefined
      ? { ok: false, reason: "unknown-host" }
      : {
          ...PR,
          ref: `acme/web #${n}`,
          resolveUrl: `https://github.com/acme/web/pull/${n}`,
        };
  return { kind: "recognition", ok: true, recognition };
}

/** Script every message kind the panel sends, recording each in `sent`. */
export function script(answers: Answers = {}): Msg[] {
  const sent: Msg[] = [];
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    const m = message as Msg;
    sent.push(m);
    switch (m["kind"]) {
      case "resolve":
        return answers.resolve === undefined ? FOUND : answers.resolve(m);
      case "agent-run":
        return answers.agentRun === undefined ? DONE(m["lane"]) : answers.agentRun(m);
      case "related":
        return { kind: "related", ok: true, items: [] };
      case "deploy-preflight":
        return { kind: "deploy-preflight", ok: false, reason: "unreachable" };
      case "recognise":
        return (answers.recognise ?? recogniseByUrl)(m);
      case "agent-state":
        if (answers.agentState !== undefined) {
          return answers.agentState(m);
        }
        return { kind: "agent-state", lane: m["lane"], state: { kind: "collapsed" } };
      default:
        return { kind: "agent-state", lane: m["lane"], state: { kind: "collapsed" } };
    }
  });
  return sent;
}

/** A resolve held open until the test releases it. */
export function heldResolve(answer: unknown = FOUND): {
  readonly resolve: () => Promise<unknown>;
  readonly release: () => void;
} {
  let release: () => void = () => undefined;
  return {
    resolve: () =>
      new Promise((r) => {
        release = () => r(answer);
      }),
    release: () => release(),
  };
}

export const ofKind = (sent: Msg[], kind: string): Msg[] => sent.filter((m) => m["kind"] === kind);

export async function settled(): Promise<ShadowRoot> {
  await loadPanel();
  await vi.waitFor(() => {
    expect(headerText()).not.toContain("Checking Nimbus");
  });
  await flush();
  const root = shadow();
  if (root === null) {
    throw new Error("no panel");
  }
  return root;
}

/** The class of whatever holds focus inside the panel's shadow root. */
export function focused(): string {
  return shadow()?.activeElement?.className ?? "(nothing)";
}

export function focusedLane(): string | null | undefined {
  return shadow()?.activeElement?.closest("[data-lane]")?.getAttribute("data-lane");
}
