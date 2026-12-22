// A panel pinned to pull request #482 in a tab that can move to another page.

import { expect, vi } from "vitest";
import { harness, headerText, loadPanel, shadow } from "./harness.ts";

export const PR482 = {
  ok: true,
  product: "github",
  kind: "pr",
  label: "GitHub PR",
  ref: "acme/web #482",
  resolveUrl: "https://github.com/acme/web/pull/482",
};
export const PR517 = {
  ...PR482,
  ref: "acme/web #517",
  resolveUrl: "https://github.com/acme/web/pull/517",
};

export function resolvedFor(recognition: unknown): unknown {
  return {
    kind: "resolve",
    ok: true,
    recognition,
    outcome: {
      kind: "found",
      matchKind: "exact",
      item: {
        id: "it-1",
        service: "github",
        type: "pr",
        title: "Add retry budget",
        url: "https://github.com/acme/web/pull/482",
        modifiedAt: Date.now(),
      },
    },
  };
}

/** Mounts on #482 with `recognise` answered from a URL→recognition table. */
export async function mountWatching(table: Record<string, unknown>): Promise<ShadowRoot> {
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    const m = message as { kind?: string; pageUrl?: string };
    if (m.kind === "resolve") return resolvedFor(PR482);
    if (m.kind === "recognise") {
      const hit = Object.entries(table).find(([path]) => (m.pageUrl ?? "").includes(path));
      return {
        kind: "recognition",
        ok: true,
        recognition: hit?.[1] ?? { ok: false, reason: "unrecognised-path" },
      };
    }
    return { kind: "related", ok: true, items: [] };
  });
  window.history.pushState({}, "", "/acme/web/pull/482");
  await loadPanel();
  await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
  const root = shadow();
  if (root === null) throw new Error("panel shadow root not found");
  return root;
}

export function notice(root: ShadowRoot): Element | null {
  return root.querySelector(".nimbus-related__navaway");
}
