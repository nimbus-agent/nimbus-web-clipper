/** The pairing and connection stages: discover, pair, unpair and the keyboard shortcuts. */

import { getAllCommands } from "../../browser/commands.ts";
import { isFirefoxRuntime, sendMessage } from "../../browser/runtime.ts";
import {
  type DiscoverResponse,
  isConnectionResponse,
  type PairResponse,
} from "../../shared/messages.ts";
import { applyStages, healthLine, stagesFrom } from "../setup-view.ts";
import { renderShortcuts, shortcutRows, shortcutsHint } from "../shortcuts-view.ts";

const PAIR_MESSAGES: Record<string, string> = {
  bad_origin: "Enter a 127.0.0.1 / localhost URL.",
  pairing_failed: "Code wrong or expired — run `nimbus clip pair` again.",
  unreachable: "Can't reach Nimbus — is the gateway running?",
  server_error: "Nimbus had an error during pairing.",
};

/**
 * What is wrong with a gateway URL that carries more than an address, or null.
 *
 * `http://127.0.0.1:7474/v1/health` passes the loopback check and then fails at
 * the gateway as a route that does not exist, which read "Nimbus had an error
 * during pairing". The fault is in what was typed, so it is said here, with the
 * address to type instead.
 */
export function gatewayUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null; // not a URL at all: the pairing answer says so
  }
  // `localhost:7474` parses with `localhost:` as its scheme, `7474` as its path and no origin, so
  // it would be answered with an address of "null". Only an http(s) URL has an address to give
  // back; anything else is left to the pairing answer, which asks for a 127.0.0.1 / localhost URL.
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  const extra = url.pathname !== "/" || url.search !== "" || url.hash !== "";
  return extra ? `Enter only the gateway's address, with nothing after it: ${url.origin}` : null;
}

function isPairResponse(v: unknown): v is PairResponse {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "pair";
}

function setStatus(text: string): void {
  const el = document.getElementById("pairing-status");
  if (el !== null) {
    el.textContent = text;
  }
}

let unpairArmed = false;
/** Whether the last connection read said this browser is paired. */
let paired = false;

/** Unpair is offered only while there is a pairing to remove. */
function syncUnpairEnabled(): void {
  const unpair = document.getElementById("unpair");
  if (unpair instanceof HTMLButtonElement) {
    unpair.disabled = !paired;
  }
}

export function disarmUnpair(): void {
  unpairArmed = false;
  const unpair = document.getElementById("unpair");
  const cancel = document.getElementById("unpair-cancel");
  if (unpair instanceof HTMLButtonElement) {
    unpair.textContent = "Unpair this browser";
  }
  if (cancel instanceof HTMLElement) {
    cancel.hidden = true;
  }
}

function renderConnection(res: unknown): void {
  if (!isConnectionResponse(res)) {
    return;
  }
  applyStages(document, stagesFrom(res));
  const health = document.getElementById("health-line");
  if (health !== null) {
    health.textContent = healthLine(res, Date.now());
  }
  const status = document.getElementById("connection-status");
  if (status !== null) {
    // Stage 2's detail line stays as it was; healthLine above carries the state.
    status.textContent = res.paired ? `Paired as "${res.label}".` : "";
  }
  paired = res.paired;
  syncUnpairEnabled();
  if (!res.paired) {
    disarmUnpair();
  }
  const trustOrigin = document.getElementById("trust-origin");
  if (trustOrigin !== null) {
    trustOrigin.textContent = res.paired ? res.origin : "your local gateway (not paired yet)";
  }
}

export async function refreshConnection(): Promise<void> {
  try {
    renderConnection(await sendMessage({ kind: "connection-status" }));
  } catch {
    // The message channel rejected (service worker asleep or erroring) —
    // leave the shipped HTML defaults in place (stages 2 and 3 locked) rather
    // than throwing away the render. Without this, a silent failure here
    // would leave every stage rendering fully active — including Unpair and
    // page-access controls — on a profile the extension never confirmed was
    // paired.
  }
}

export async function refreshShortcuts(): Promise<void> {
  const list = document.getElementById("shortcut-list");
  const hint = document.getElementById("shortcut-hint");
  if (list === null || hint === null) {
    return;
  }
  // Read directly from the browser seam, not through the service worker: Options
  // is an extension page with its own access to chrome.commands, so a message
  // round-trip would add a failure mode without adding information.
  //
  // The try/catch is REQUIRED, not decoration. This is called as
  // `void refreshShortcuts()`, which attaches no rejection handler — a rejecting
  // `getAllCommands` would surface as an unhandled rejection and fail the Vitest
  // run. Same rule `refreshConnection` above already follows.
  try {
    list.replaceChildren(renderShortcuts(document, shortcutRows(await getAllCommands())));
  } catch {
    // An empty list, not a half-rendered one. The hint below still renders, so a
    // user who cannot see their bindings is at least told where to go and set them.
    list.replaceChildren();
  }
  // Outside the try on purpose: isFirefoxRuntime has its own catch and cannot
  // throw, and the hint is the more useful half when the binding read failed.
  hint.textContent = shortcutsHint(isFirefoxRuntime());
}

export async function pair(): Promise<void> {
  const originEl = document.getElementById("origin");
  const codeEl = document.getElementById("code");
  if (!(originEl instanceof HTMLInputElement) || !(codeEl instanceof HTMLInputElement)) {
    return;
  }
  const origin = originEl.value.trim();
  const code = codeEl.value.trim();
  if (origin === "" || code === "") {
    setStatus("Enter both the gateway URL and the pairing code.");
    return;
  }
  const problem = gatewayUrlProblem(origin);
  if (problem !== null) {
    setStatus(problem);
    return;
  }
  setStatus("Pairing…");
  try {
    const res = await sendMessage({ kind: "pair", origin, code });
    if (!isPairResponse(res)) {
      setStatus("Unexpected response.");
      return;
    }
    if (res.ok) {
      codeEl.value = "";
      setStatus("");
      await refreshConnection();
    } else {
      setStatus(PAIR_MESSAGES[res.reason] ?? "Pairing failed.");
    }
  } catch {
    // The message channel rejected — recover the status rather than sticking on "Pairing…".
    setStatus("Couldn't reach the extension — please try again.");
  }
}

function isDiscoverResponse(v: unknown): v is DiscoverResponse {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "discover";
}

function setDiscoverStatus(text: string): void {
  const el = document.getElementById("discover-status");
  if (el !== null) {
    el.textContent = text;
  }
}

export async function discover(): Promise<void> {
  const originEl = document.getElementById("origin");
  if (!(originEl instanceof HTMLInputElement)) {
    return;
  }
  setDiscoverStatus("Looking…");
  try {
    const res = await sendMessage({ kind: "discover" });
    if (!isDiscoverResponse(res)) {
      setDiscoverStatus("Unexpected response.");
      return;
    }
    if (res.origin === null) {
      setDiscoverStatus("No gateway found. Start Nimbus, or enter its URL below.");
      return;
    }
    originEl.value = res.origin;
    setDiscoverStatus(`Found Nimbus at ${res.origin}.`);
  } catch {
    setDiscoverStatus("Couldn't reach the extension — please try again.");
  }
}

export async function onUnpairClick(): Promise<void> {
  const unpair = document.getElementById("unpair");
  const cancel = document.getElementById("unpair-cancel");
  if (!unpairArmed) {
    unpairArmed = true;
    if (unpair instanceof HTMLButtonElement) {
      unpair.textContent = "Click again to confirm unpair";
    }
    if (cancel instanceof HTMLElement) {
      cancel.hidden = false;
    }
    return;
  }
  // Confirmed. Show an in-flight state and disable the buttons; do NOT pre-disarm
  // (resetting the button text first would briefly flash the normal paired panel
  // before the section is hidden). renderConnection performs the final transition —
  // its not-paired branch calls disarmUnpair() to reset the button text + cancel.
  if (unpair instanceof HTMLButtonElement) {
    unpair.textContent = "Unpairing…";
    unpair.disabled = true;
  }
  if (cancel instanceof HTMLButtonElement) {
    cancel.disabled = true;
  }
  try {
    renderConnection(await sendMessage({ kind: "unpair" }));
  } catch {
    // The message channel itself rejected (e.g. the SW didn't respond) — the unpair
    // didn't happen, so reset the button and leave the paired panel as-is rather than
    // sticking on a disabled "Unpairing…".
    disarmUnpair();
  } finally {
    // Back to what the pairing state says: enabled again only if still paired.
    syncUnpairEnabled();
    if (cancel instanceof HTMLButtonElement) {
      cancel.disabled = false;
    }
  }
}
