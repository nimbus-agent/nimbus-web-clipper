import { isCaptureResult } from "../shared/messages.ts";
import {
  PANEL_HOST_ID,
  PANEL_INTENT_HOOK,
  type PaletteInit,
  type PanelIntent,
} from "../shared/panel-host.ts";
import {
  readTranscriptLangPref,
  TRANSCRIPT_LANG_KEY,
  type TranscriptLangPref,
} from "../shared/transcript-lang.ts";
import type { CaptureResult, CaptureShape, CueState, ToastState } from "../shared/types.ts";
import { storageGet } from "./storage.ts";

/** The owner's transcript language; an unreadable store reads as the default. */
async function readTranscriptLang(): Promise<TranscriptLangPref> {
  return storageGet(TRANSCRIPT_LANG_KEY)
    .then(readTranscriptLangPref)
    .catch(() => "browser");
}

/**
 * Inject the bundled capture.js (which sets globalThis.__nimbusCapture), then call it
 * via a tiny func injection whose completion value is the promise that global
 * returns; executeScript resolves it to the CaptureResult. The two-step
 * keeps the heavy Readability bundle out of the func body (func cannot carry imports).
 *
 * `shape` reaches the page only for an `article` capture — a selection is the
 * selection whatever the remembered default. The page is untrusted: a valid
 * `shape` it returns is DROPPED and the shape this call requested is attached
 * instead (article only; a selection result carries none), while an invalid one
 * makes `isCaptureResult` reject the whole result — so a hostile page can only
 * spoil its own clip. The popup calls this directly, so this is where the shape
 * is set for every caller.
 *
 * `opts.interactive` (default `true`) goes to the page as a third argument on
 * an `article` capture: `false` lets the transcript readers use only what the
 * page already shows — no click, no track switch, no wait (a research brief).
 * An interactive capture also carries `transcriptLang`, the stored setting
 * (`"browser"` when unset or unreadable); a non-interactive one reads no storage.
 * A `transcript` marker is kept on an article result and dropped from a
 * selection one, as `shape` is: a selection is never a transcript.
 *
 * A result whose `mode` is not the one asked for is refused like any other
 * unusable result: it is not the capture this call requested.
 */
export async function runCapture(
  tabId: number,
  mode: "article" | "selection",
  shape: CaptureShape = "readable",
  opts?: { readonly interactive?: boolean },
): Promise<CaptureResult> {
  const interactive = opts?.interactive ?? true;
  const pageOpts =
    mode === "article" && interactive
      ? { interactive, transcriptLang: await readTranscriptLang() }
      : { interactive };
  await chrome.scripting.executeScript({ target: { tabId }, files: ["capture.js"] });
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    // Rest-spread so a selection call passes exactly one argument, not a
    // trailing `undefined` the page could tell apart. The page global is async;
    // executeScript resolves the promise it returns.
    func: (...a: unknown[]) =>
      (globalThis as unknown as { __nimbusCapture: (...a: unknown[]) => unknown }).__nimbusCapture(
        ...a,
      ),
    args: mode === "article" ? [mode, shape, pageOpts] : [mode],
  });
  const value = results[0]?.result;
  if (!isCaptureResult(value) || value.mode !== mode) {
    throw new Error("capture failed");
  }
  const { shape: _ignored, transcript, fallback, ...rest } = value;
  if (mode === "selection") {
    return rest;
  }
  return {
    ...rest,
    shape,
    ...(transcript === undefined ? {} : { transcript }),
    // The full shape is the whole page by request, never a fallback to it.
    ...(fallback === undefined || shape === "full" ? {} : { fallback }),
  };
}

/**
 * The page's own `document.contentType`, or null when it cannot be read (a
 * restricted page, a tab without host access, a closed tab). The `func` is
 * serialised into the page, so it references nothing from this bundle.
 */
export async function probeContentType(tabId: number): Promise<string | null> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.contentType,
    });
    const value: unknown = results[0]?.result;
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/** Inject the bundled panel.js into a tab. The script self-toggles on re-injection. */
export async function injectPanel(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["panel.js"] });
}

/**
 * Call the open panel's intent hook. Resolves `false` when there is no panel in
 * the tab — the caller's cue to mount one.
 *
 * Looked up by element id and property NAME rather than by importing anything
 * from the panel: `func` bodies are serialised and evaluated in the PAGE, with
 * no access to this bundle's imports. `shared/panel-host.ts` is what keeps the
 * two spellings from drifting.
 */
async function callIntentHook(tabId: number, intent: PanelIntent): Promise<boolean> {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: (hostId: string, hookName: string, it: PanelIntent) => {
      // Every match, not getElementById's first: a page can plant a decoy under
      // the id ahead of the real host, and missing the hook here would re-inject
      // the self-toggling panel.js — closing the very panel being handed this.
      for (const host of document.querySelectorAll(`#${hostId}`)) {
        const hook = (host as HTMLElement & Record<string, unknown>)[hookName];
        if (typeof hook === "function") {
          (hook as (i: PanelIntent) => void)(it);
          return true;
        }
      }
      return false;
    },
    args: [PANEL_HOST_ID, PANEL_INTENT_HOOK, intent],
  });
  return results[0]?.result === true;
}

/**
 * Hand an intent (a menu selection, or a palette choice) to the panel in this
 * tab, opening one if none is there.
 *
 * NOT `injectPanel`: `panel.js` is a self-toggle, so injecting it to deliver an
 * intent would CLOSE the panel whenever one was already open — precisely when
 * the user is most likely to be using these entries. So: try the hook, and mount
 * only on a miss. The freshly mounted panel is then handed the same intent
 * rather than being left to read the page, because by then the click may already
 * have collapsed the selection.
 */
export async function deliverIntent(tabId: number, intent: PanelIntent): Promise<void> {
  if (await callIntentHook(tabId, intent)) {
    return;
  }
  await injectPanel(tabId);
  await callIntentHook(tabId, intent);
}

/** Inject toast.js then call its global with the state (two-step, like runCapture). */
export async function showToast(tabId: number, state: ToastState): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["toast.js"] });
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (s: ToastState) =>
      (globalThis as unknown as { __nimbusToast: (x: ToastState) => void }).__nimbusToast(s),
    args: [state],
  });
}

/** Inject cue.js then call its global with the state (two-step, like showToast). */
export async function showCue(tabId: number, state: CueState): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["cue.js"] });
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (s: CueState) =>
      (globalThis as unknown as { __nimbusCue: (x: CueState) => void }).__nimbusCue(s),
    args: [state],
  });
}

/** Inject palette.js then call its global with the init (two-step, like showCue). */
export async function showPalette(tabId: number, init: PaletteInit): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["palette.js"] });
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (i: PaletteInit) =>
      (globalThis as unknown as { __nimbusPalette: (x: PaletteInit) => void }).__nimbusPalette(i),
    args: [init],
  });
}
