// Fake dependencies for the brief handlers: a client that succeeds, two named tabs and an in-memory run store.
import { vi } from "vitest";
import type { BriefDeps } from "../../../src/background/brief-handlers.ts";
import type { BriefReport } from "../../../src/shared/brief-report.ts";

export const REPORT: BriefReport = {
  summary: "They disagree about retries.",
  findings: [{ text: "A retries; B does not.", citations: [{ kind: "source", title: "A" }] }],
  conflicts: [],
  gaps: [],
  synthesis: { model: "llama3", remote: false },
};

export function capture(url: string, title = "T", body = "body text") {
  return {
    ok: true as const,
    capture: { url, title, body, mode: "article" as const, readableFound: true },
  };
}

/** One candidate tab, titled `Tab <id>` unless told otherwise. */
export function tab(id: number, url: string, title = `Tab ${id}`) {
  return { id, url, title };
}

export function client(over: Partial<BriefDeps["client"]> = {}): BriefDeps["client"] {
  return {
    createBrief: vi.fn(() => Promise.resolve({ ok: true, id: "b1", expected: 2 })),
    feedBriefSource: vi.fn(() => Promise.resolve({ ok: true, received: 1, expected: 2 })),
    runBrief: vi.fn(() => Promise.resolve({ ok: true })),
    getBrief: vi.fn(() => Promise.resolve({ ok: true, status: "done", report: REPORT })),
    saveBrief: vi.fn(() => Promise.resolve({ ok: true, itemId: "i1" })),
    ...over,
  } as unknown as BriefDeps["client"];
}

export function deps(over: Partial<BriefDeps> = {}): BriefDeps {
  const stored = new Map<string, unknown>();
  return {
    now: () => 1000,
    listTabs: () =>
      Promise.resolve({
        named: [
          { id: 1, url: "https://example.com/a", title: "A" },
          { id: 2, url: "https://example.com/b", title: "B" },
        ],
        hiddenCount: 0,
        enumerationFailed: false,
      }),
    origins: () => Promise.resolve([]),
    capture: (tabId: number) =>
      Promise.resolve(
        capture(`https://example.com/${tabId === 1 ? "a" : "b"}`, tabId === 1 ? "A" : "B"),
      ),
    passages: () => Promise.resolve([]),
    forgetPassages: () => Promise.resolve(),
    connection: () => Promise.resolve({ origin: "http://127.0.0.1:7474", token: "t" }),
    client: client(),
    store: {
      get: vi.fn((id: string) => Promise.resolve((stored.get(id) ?? null) as never)),
      put: vi.fn((run: { id: string }) => {
        stored.set(run.id, run);
        return Promise.resolve();
      }),
    },
    log: { append: vi.fn(() => Promise.resolve()), update: vi.fn(() => Promise.resolve()) },
    onState: vi.fn(),
    pairingGeneration: () => 0,
    ...over,
  } as unknown as BriefDeps;
}

export const start = {
  kind: "brief-start" as const,
  question: "q",
  picks: [
    { kind: "tab" as const, id: 1 },
    { kind: "tab" as const, id: 2 },
  ],
  useIndex: false,
};
