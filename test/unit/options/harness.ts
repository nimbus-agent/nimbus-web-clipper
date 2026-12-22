// The Options page under jsdom: the markup fixture, a chrome fake to boot it against and
// the element lookups the tests read the page with.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach } from "vitest";
import type { ConnectionResponse } from "../../../src/shared/messages.ts";
import { type ChromeHarness, installChromeMock } from "../helpers/chrome-mock.ts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const html = readFileSync(resolve(ROOT, "src/options/options.html"), "utf8");

// Mirrors src/options/options.html's element ids.
export const FIXTURE = `
  <section id="stage-connect">
    <button id="discover" type="button">Find my gateway</button>
    <output id="discover-status"></output>
    <input id="origin" type="text" />
    <input id="code" type="text" />
    <button id="pair" type="button">Pair this browser</button>
    <output id="pairing-status"></output>
  </section>
  <section id="stage-connection">
    <output id="health-line"></output>
    <output id="connection-status"></output>
    <button id="unpair" type="button">Unpair this browser</button>
    <button id="unpair-cancel" type="button" hidden>Cancel</button>
    <div id="shortcut-list"></div>
    <p id="shortcut-hint"></p>
  </section>
  <section id="stage-sites">
    <input id="surface-origin" type="text" />
    <select id="surface-product"></select>
    <button id="surface-add" type="button">Add surface</button>
    <output id="surface-status"></output>
    <div id="surface-list"></div>
  </section>
  <section id="stage-trust">
    <span id="trust-origin"></span>
    <span id="trust-hosts"></span>
    <span id="trust-ledger"></span>
    <button id="trust-ledger-open" type="button">Open Activity</button>
    <input id="preview-toggle" type="checkbox" checked />
    <input id="index-toggle" type="checkbox" />
    <input id="prereview-hint-toggle" type="checkbox" checked />
    <input id="incidents-hint-toggle" type="checkbox" checked />
    <label for="transcript-lang">Transcript language</label>
    <select id="transcript-lang"></select>
    <span id="transcript-lang-hint"></span>
  </section>
`;

export const unpaired: ConnectionResponse = { kind: "connection", paired: false };
export const paired: ConnectionResponse = {
  kind: "connection",
  paired: true,
  label: "MacBook",
  origin: "http://127.0.0.1:7474",
  pairedAt: Date.UTC(2026, 5, 27, 12, 0, 0),
  queueDepth: 0,
  reachable: true,
  stale: false,
};

export let harness: ChromeHarness;

/** Drain pending promise chains chained after refreshSurfaces(). A single
 * macrotask tick does not reliably drain the awaits in refreshSurfaces() →
 * surfaceRows() → (getAmbientHosts() + hasOrigin() per row) → render → write,
 * so the assertion would race the DOM update. Multiple rounds ensure every
 * layer of chained awaits gets a turn. */
export async function flush(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

export function el(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`missing #${id}`);
  }
  return found;
}

export function input(id: string): HTMLInputElement {
  const found = el(id);
  if (!(found instanceof HTMLInputElement)) {
    throw new Error(`#${id} is not an input`);
  }
  return found;
}

export function button(id: string): HTMLButtonElement {
  const found = el(id);
  if (!(found instanceof HTMLButtonElement)) {
    throw new Error(`#${id} is not a button`);
  }
  return found;
}

export function select(id: string): HTMLSelectElement {
  const found = el(id);
  if (!(found instanceof HTMLSelectElement)) {
    throw new Error(`#${id} is not a select`);
  }
  return found;
}

/**
 * Click the surface-row control for exactly one origin.
 *
 * Matches `data-origin` by EQUALITY, never by substring. A substring match on a
 * host is the pattern CodeQL flags as `js/incomplete-url-substring-sanitization`
 * — "github.com" is a substring of "evil-github.com.example" too — and although
 * these are test selectors rather than a security check, the exact match is also
 * the more precise selector: built-in rows carry their label verbatim
 * ("github.com", "*.atlassian.net") and stored rows carry their full origin.
 *
 * Throws on a miss rather than no-opping. `find(...)?.click()` silently does
 * nothing when a selector breaks, which turns "the row moved" into a confusing
 * assertion failure somewhere else.
 */
export function clickFor(action: string, origin: string): void {
  const match = [...document.querySelectorAll(`[data-action="${action}"]`)].find(
    (node) => node instanceof HTMLElement && node.dataset["origin"] === origin,
  );
  if (!(match instanceof HTMLElement)) {
    throw new Error(`no [data-action="${action}"] control for origin ${origin}`);
  }
  match.click();
}

/**
 * Seeds the fixture DOM and fires DOMContentLoaded — assumes the chrome mock
 * (and any harness state a test wants pre-seeded, e.g. `harness.grantedOrigins`
 * or `harness.storage`) is already installed by the caller.
 */
export async function bootOptions(): Promise<void> {
  document.body.innerHTML = FIXTURE;
  document.dispatchEvent(new Event("DOMContentLoaded"));
  await flush();
}

/** Installs the chrome mock, seeds the fixture DOM, and fires DOMContentLoaded. */
export async function boot(initialConnection: unknown = unpaired): Promise<void> {
  freshChrome();
  harness.sendMessage.mockResolvedValue(initialConnection);
  await bootOptions();
}

/**
 * Boot Options with a reply table keyed by message kind.
 *
 * `boot()` above answers EVERY message with one value, which is enough for the
 * connection panel but not for a page that also asks for a discovery result and
 * a disclosure log. `#brief-log` and `#open-brief` are appended rather than
 * added to FIXTURE so the assertions of the tests that use `boot()` keep counting the
 * messages they already count.
 */
export async function bootWithReplies(table: Record<string, unknown>): Promise<void> {
  freshChrome();
  harness.sendMessage.mockImplementation(async (m: unknown) => {
    const kind = (m as { kind?: string }).kind ?? "";
    return kind in table ? table[kind] : unpaired;
  });
  document.body.innerHTML = `${FIXTURE}<section id="stage-briefs"><button id="open-brief" type="button">Open</button><div id="brief-log"></div></section>`;
  document.dispatchEvent(new Event("DOMContentLoaded"));
  await flush();
}

/** A new chrome fake, for a test that seeds it before booting the page. */
export function freshChrome(): void {
  harness = installChromeMock();
}

/** Disarms the unpair button and removes the chrome fake after each test. */
export function useOptionsHooks(): void {
  afterEach(() => {
    // options.ts is imported once for the whole file, and unpairArmed is a
    // module-level singleton — deterministically disarm it so its state doesn't
    // leak into the next test regardless of whether that test itself confirms
    // or cancels the unpair flow.
    const cancel = document.getElementById("unpair-cancel");
    if (cancel instanceof HTMLButtonElement) {
      cancel.click();
    }
    // A test that only reads options.html installs no fake.
    (harness as ChromeHarness | undefined)?.restore();
  });
}
