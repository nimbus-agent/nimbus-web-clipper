// The injected palette under jsdom: how to load it, send it trusted events and read its
// rows, with the recognitions and resolve answers it is opened with.

import { afterEach, beforeEach, expect, vi } from "vitest";
import {
  PANEL_HOST_ID,
  PANEL_STATE_HOOK,
  type PaletteInit,
  type PanelHostState,
} from "../../../src/shared/panel-host.ts";
import type { Recognition } from "../../../src/shared/types.ts";
import { type ChromeHarness, installChromeMock } from "../helpers/chrome-mock.ts";

// palette-in-page.ts is an injected content script: importing it defines
// `globalThis.__nimbusPalette`. Re-injection (a second press of the command) is
// simulated by resetting the module registry and re-importing, which is what
// the browser does when `executeScript({files:["palette.js"]})` runs again.
export const MODULE_PATH = "../../../src/palette/palette-in-page.ts";
export const HOST_ID = "nimbus-palette-host";

export type PaletteFn = (init: PaletteInit) => void;

export const PR: Recognition = {
  ok: true,
  product: "github",
  kind: "pr",
  label: "GitHub PR",
  ref: "acme/web #1",
  resolveUrl: "https://github.com/acme/web/pull/1",
  scope: "acme/web",
  origin: "https://github.com",
} as Recognition;

export const ISSUE: Recognition = {
  ok: true,
  product: "jira",
  kind: "issue",
  label: "Jira issue",
  ref: "ABC-1",
  resolveUrl: "https://acme.atlassian.net/browse/ABC-1",
} as Recognition;

export const NONE: Recognition = { ok: false, reason: "unknown-host" } as Recognition;

export const ITEM = {
  id: "i1",
  service: "github",
  type: "pr",
  title: "Add thing",
  url: "https://github.com/acme/web/pull/1",
  modifiedAt: 1_700_000_000_000,
};

export const RESOLVED_PR = {
  kind: "resolve",
  ok: true,
  recognition: PR,
  outcome: { kind: "found", matchKind: "exact", item: ITEM },
  offeredLanes: ["impact", "expert"],
};

export const AMBIGUOUS_ISSUE = {
  kind: "resolve",
  ok: true,
  recognition: ISSUE,
  outcome: {
    kind: "ambiguous",
    fetchable: false,
    truncated: false,
    candidates: [
      { id: "a", service: "jira", type: "issue", title: "One", url: null },
      { id: "b", service: "jira", type: "issue", title: "Two", url: null },
    ],
  },
};

export const UNRECOGNISED = {
  kind: "resolve",
  ok: true,
  recognition: NONE,
  outcome: { kind: "not-indexed", fetchable: false },
};

export let harness: ChromeHarness;

// ---------------------------------------------------------------------------
// Trusted events. `isTrusted` is [Unforgeable]: jsdom stamps `false` on every
// event script dispatches, so a dispatched event can never reach past the
// palette's `!isTrusted` guard. The listeners the palette registers are
// captured here instead, and invoked with a hand-built event carrying
// `isTrusted: true` — the one field the guard reads. The order mirrors real
// propagation for a key press: window capture, document capture, then the
// target's own listeners; `stopImmediatePropagation` ends it.
// ---------------------------------------------------------------------------
export interface Recorded {
  readonly target: EventTarget;
  readonly type: string;
  readonly listener: EventListener;
  readonly capture: boolean;
  readonly signal: AbortSignal | undefined;
}
export const recorded: Recorded[] = [];

export function live(target: EventTarget, type: string, capture?: boolean): Recorded[] {
  return recorded.filter(
    (r) =>
      r.target === target &&
      r.type === type &&
      (capture === undefined || r.capture === capture) &&
      r.signal?.aborted !== true,
  );
}

export interface FakeEvent {
  readonly isTrusted: boolean;
  readonly preventDefault: ReturnType<typeof vi.fn>;
  readonly stopPropagation: ReturnType<typeof vi.fn>;
  readonly stopImmediatePropagation: () => void;
  stopped: boolean;
  [key: string]: unknown;
}

export function fakeEvent(props: Record<string, unknown>): FakeEvent {
  const ev: FakeEvent = {
    isTrusted: true,
    isComposing: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    stopped: false,
    stopImmediatePropagation: () => {
      ev.stopped = true;
    },
    ...props,
  };
  return ev;
}

export function deliver(listeners: Recorded[], ev: FakeEvent): void {
  for (const r of listeners) {
    if (ev.stopped) {
      return;
    }
    r.listener(ev as unknown as Event);
  }
}

/** A trusted event on one target's own listeners. */
export function fire(
  target: EventTarget,
  type: string,
  props: Record<string, unknown> = {},
): FakeEvent {
  const ev = fakeEvent({ type, target, ...props });
  deliver(live(target, type), ev);
  return ev;
}

/** A trusted key press: window capture → document capture → the input. */
export function press(key: string, props: Record<string, unknown> = {}): FakeEvent {
  const ev = fakeEvent({ type: "keydown", key, target: input(), ...props });
  deliver(live(window, "keydown", true), ev);
  deliver(live(document, "keydown", true), ev);
  const target = input();
  if (target !== null) {
    deliver(live(target, "keydown"), ev);
  }
  return ev;
}

export async function load(): Promise<PaletteFn> {
  vi.resetModules();
  await import(MODULE_PATH);
  const fn = (globalThis as { __nimbusPalette?: PaletteFn }).__nimbusPalette;
  if (fn === undefined) {
    throw new Error("palette script did not define __nimbusPalette");
  }
  return fn;
}

export function hosts(): Element[] {
  return [...document.querySelectorAll(`#${HOST_ID}`)];
}
export function root(): ShadowRoot | null {
  return document.getElementById(HOST_ID)?.shadowRoot ?? null;
}
export function input(): HTMLInputElement | null {
  return root()?.querySelector("input") ?? null;
}
export function dialog(): HTMLElement | null {
  return root()?.querySelector<HTMLElement>("[role=dialog]") ?? null;
}
export function listbox(): HTMLElement | null {
  return root()?.querySelector<HTMLElement>("[role=listbox]") ?? null;
}
export function rowTitles(): string[] {
  return [...(root()?.querySelectorAll(".nimbus-palette__title") ?? [])].map(
    (el) => el.textContent ?? "",
  );
}
export function rowEl(title: string): HTMLElement {
  const el = [...(root()?.querySelectorAll<HTMLElement>("[role=option]") ?? [])].find(
    (o) => o.querySelector(".nimbus-palette__title")?.textContent === title,
  );
  if (el === undefined) {
    throw new Error(`no row titled ${title}`);
  }
  return el;
}
export function activeTitle(): string | null {
  return root()?.querySelector("[aria-selected=true] .nimbus-palette__title")?.textContent ?? null;
}

/** Answer `resolve` with `res`; record every other message (and the page
 *  selection at the moment it was sent) for the assertions. */
export const sent: Array<{ message: unknown; selection: string; hostPresent: boolean }> = [];
export function respond(res: unknown): void {
  harness.sendMessage.mockImplementation(async (message: unknown) => {
    if ((message as { kind?: string }).kind === "resolve") {
      return res;
    }
    sent.push({
      message,
      selection: window.getSelection()?.toString() ?? "",
      hostPresent: hosts().length > 0,
    });
    return undefined;
  });
}

export async function settle(): Promise<void> {
  await vi.waitFor(() => {
    expect(rowTitles()).not.toContain("Looking up this page…");
  });
}

export function typeFilter(text: string): void {
  const el = input();
  if (el === null) {
    throw new Error("no input");
  }
  el.value = text;
  fire(el, "input");
}

export function record(on: EventTarget): void {
  const originalAdd = on.addEventListener;
  vi.spyOn(on, "addEventListener").mockImplementation(function (
    this: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (typeof listener === "function") {
      const opts = typeof options === "object" ? options : { capture: options === true };
      recorded.push({
        target: this,
        type,
        listener,
        capture: opts.capture === true,
        signal: opts.signal,
      });
    }
    return originalAdd.call(this, type, listener, options);
  });
}

export function plantPanel(state: {
  pinnedUrl: string;
  chosenId: string | null;
  pinnedRecognition?: Recognition | null;
}): HTMLElement {
  const panel = document.createElement("div") as unknown as HTMLElement & Record<string, unknown>;
  panel.id = PANEL_HOST_ID;
  const full: PanelHostState = { pinnedRecognition: null, ...state };
  panel[PANEL_STATE_HOOK] = () => full;
  document.documentElement.append(panel);
  return panel;
}

/** A fresh page and chrome fake with listeners recorded; anything left open is closed after. */
export function usePaletteHooks(): void {
  beforeEach(() => {
    harness = installChromeMock();
    document.body.innerHTML = "";
    for (const el of document.documentElement.querySelectorAll(`#${HOST_ID}, #${PANEL_HOST_ID}`)) {
      el.remove();
    }
    window.getSelection()?.removeAllRanges();
    recorded.length = 0;
    sent.length = 0;
    record(EventTarget.prototype);
    // jsdom gives `window` its OWN addEventListener rather than inheriting
    // EventTarget.prototype's, so the prototype spy alone never sees it.
    record(window);
  });

  afterEach(() => {
    // Close anything a test left open, so its window listener cannot leak.
    for (const el of hosts()) {
      const close = (el as HTMLElement & { __nimbusClose?: () => void }).__nimbusClose;
      if (typeof close === "function") {
        close();
      }
      el.remove();
    }
    harness.restore();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
}
