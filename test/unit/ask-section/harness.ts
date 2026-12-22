// The ask section mounted on a detached host, with its worker and timers faked.

import { beforeEach, vi } from "vitest";
import { createAskSection } from "../../../src/panel/ask/ask-section.ts";
import type { BriefReport } from "../../../src/shared/brief-report.ts";
import type { ExtensionRequest } from "../../../src/shared/messages.ts";

export const PAGE_URL = "https://github.com/acme/web/pull/482";
export const PAGE = {
  url: PAGE_URL,
  title: "Add retry budget",
  questions: ["What does this change do?", "What could this change break?"],
};
export const REPORT: BriefReport = {
  summary: "It adds a retry budget.",
  findings: [],
  conflicts: [],
  gaps: [],
  synthesis: { model: "llama3", remote: false },
};

export function storedRun(phase: unknown, extra: Record<string, unknown> = {}) {
  return {
    id: "b1",
    question: "q",
    declared: [{ url: PAGE_URL, title: "T" }],
    phase,
    expiresAtMs: 1,
    surface: "panel",
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Trusted events. `isTrusted` is [Unforgeable] — jsdom stamps `false` on every
// dispatched event — so, as the palette's tests do, the section's listeners on
// its host are recorded and invoked with a hand-built event carrying
// `isTrusted: true`. Untrusted events are dispatched for real.
// ---------------------------------------------------------------------------
export type Listener = (event: Event) => void;

export let host: HTMLElement;
export let outside: HTMLElement;
export let listeners: Map<string, Listener[]>;
export let send: ReturnType<typeof vi.fn>;
export let replies: Map<string, (msg: Record<string, unknown>) => unknown>;
export let timers: Array<{ fn: () => void; ms: number; cancelled: boolean }>;
export let rereads: number;

export function trusted(type: string, target: Element): void {
  const event = {
    type,
    target,
    isTrusted: true,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
  } as unknown as Event;
  for (const l of listeners.get(type) ?? []) {
    l(event);
  }
}

export function q<T extends HTMLElement = HTMLElement>(sel: string): T {
  const found = host.querySelector<T>(sel);
  if (found === null) throw new Error(`missing ${sel}`);
  return found;
}

export function sent(kind: string): Array<Record<string, unknown>> {
  return send.mock.calls
    .map((c) => c[0] as Record<string, unknown>)
    .filter((m) => m["kind"] === kind);
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

/** Fires every live timer once, as one interval tick. */
export async function tick(): Promise<void> {
  for (const t of timers.filter((x) => !x.cancelled)) {
    t.fn();
  }
  await flush();
}

export function make() {
  return createAskSection(host, {
    send: send as unknown as (msg: ExtensionRequest) => Promise<unknown>,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return () => {
        t.cancelled = true;
      };
    },
    page: () => PAGE,
    reread: () => {
      rereads += 1;
    },
  });
}

export async function mounted(latest: unknown = { run: null }) {
  replies.set("brief-panel-latest", () => latest);
  const section = make();
  section.mount();
  await flush();
  return section;
}

export async function typeQuestion(text: string): Promise<void> {
  const box = q<HTMLTextAreaElement>('[data-ask="question"]');
  box.value = text;
  trusted("input", box);
  await flush();
}

/** A detached host with its listeners recorded, and a worker fake, before each test. */
export function useAskHooks(): void {
  beforeEach(() => {
    document.body.replaceChildren();
    outside = document.createElement("div");
    host = document.createElement("div");
    outside.append(host);
    document.body.append(outside);
    listeners = new Map();
    const add = host.addEventListener.bind(host);
    vi.spyOn(host, "addEventListener").mockImplementation((type, listener, options) => {
      if (typeof listener === "function") {
        listeners.set(type, [...(listeners.get(type) ?? []), listener as Listener]);
      }
      add(type, listener, options);
    });
    replies = new Map();
    timers = [];
    rereads = 0;
    send = vi.fn(async (msg: Record<string, unknown>) => {
      const reply = replies.get(String(msg["kind"]));
      return reply === undefined ? undefined : reply(msg);
    });
  });
}
