// src/palette/palette-in-page.ts
// Injected as dist/<target>/palette.js. Defines globalThis.__nimbusPalette(init);
// the worker calls it after injecting this file (two-step, like cue.js and
// toast.js). The rows and the key reducer are pure, in palette-view.ts; this file
// and palette-in-page/ are only the DOM, the listeners and the one message a
// choice sends.
//
// NO module-level mutable state, on purpose: every press of the command re-runs
// `executeScript({files:["palette.js"]})`, which re-evaluates this bundle, so a
// top-level `let` would be reset by a second press while the first palette is
// still open. Everything a palette owns lives in `mount`'s closure, and the only
// thing that survives a re-evaluation is the host's `__nimbusClose` expando.
import { sendMessage } from "../browser/runtime.ts";
import type { ExtensionRequest } from "../shared/messages.ts";
import { type PaletteInit, samePage } from "../shared/panel-host.ts";
import { buildDom, HOST_ID, type PaletteHost, renderList } from "./palette-in-page/dom.ts";
import { type Palette, wire } from "./palette-in-page/events.ts";
import { readOpenPanel, resolvedFrom } from "./palette-in-page/lanes.ts";
import {
  type CloseHow,
  closeHowFor,
  refocus,
  restoreSelection,
  saveSelection,
} from "./palette-in-page/page-state.ts";
import {
  type PaletteAction,
  type PaletteEvent,
  type PaletteInput,
  type PaletteRow,
  type PaletteState,
  paletteRows,
  reducePalette,
} from "./palette-view.ts";

/** Same cadence as the panel's and the cue's: an SPA navigation fires no load
 *  event, and a palette offering lanes for the page you just left is wrong. */
const NAV_CHECK_MS = 500;

/** The send for a chosen row. Fire-and-forget: a rejection has nowhere to be
 *  reported (noConsole, and this is someone else's page). */
function send(action: PaletteAction): void {
  sendMessage(requestFor(action)).catch(() => undefined);
}

/** The one message each row kind sends. No tab id in any of them: the worker
 *  takes the tab from the sender, so a hostile page cannot name another. */
function requestFor(action: PaletteAction): ExtensionRequest {
  switch (action.kind) {
    case "intent":
      return { kind: "palette-intent", intent: action.intent };
    case "quick-clip":
      return { kind: "quick-clip", mode: action.mode };
    case "ask-page":
      return { kind: "ask-page" };
  }
}

/**
 * Mount a palette, synchronously: no `await` before the host is appended and
 * `__nimbusClose` is set, so a second press finds this host and toggles it
 * cleanly. Returns the step that starts resolve — run only after mount returns.
 */
function mount(init: PaletteInit): () => Promise<void> {
  const saved = saveSelection();
  const focusedAtMount = document.activeElement;
  const panel = readOpenPanel(init.recognition);
  const dom = buildDom(panel.present);
  const controller = new AbortController();
  const mountedUrl = window.location.href;
  let resolved: PaletteInput["resolved"] = { kind: "pending" };
  let state: PaletteState = { filter: "", activeId: null, touched: false };
  let closed = false;
  let navTimer: ReturnType<typeof setInterval> | undefined;

  const rows = (): readonly PaletteRow[] =>
    paletteRows({ recognition: init.recognition, selectionText: saved.text, resolved });
  const dispatch = (event: PaletteEvent): void => {
    state = reducePalette(state, event, rows());
    renderList(dom.list, dom.input, rows(), state);
  };
  const close = (how: CloseHow): boolean => {
    if (closed) {
      return false;
    }
    closed = true;
    // Listeners first: removing a focused host must not re-enter via focusout.
    controller.abort();
    clearInterval(navTimer);
    dom.host.remove();
    if (how !== "leave") {
      restoreSelection(saved);
    }
    if (how === "dismiss" || how === "clip-page") {
      refocus(focusedAtMount);
    }
    return true;
  };
  const run = (action: PaletteAction): void => {
    // The host is gone and the selection back BEFORE the worker hears anything:
    // quick-clip reads the page selection, and so does a freshly mounted panel.
    if (close(closeHowFor(action))) {
      send(action);
    }
  };
  const palette: Palette = {
    dom,
    signal: controller.signal,
    rows,
    state: () => state,
    dispatch,
    close,
    run,
  };
  wire(palette);

  document.documentElement.append(dom.host);
  dom.host.__nimbusClose = () => {
    close("dismiss");
  };
  dispatch({ kind: "rows-changed" });
  // Started BEFORE the focus call: a page focus trap answering our `focusin` by
  // refocusing its own element closes this palette from inside `focus()`, and a
  // timer started after that close would never be cleared.
  navTimer = setInterval(() => {
    // Belt and braces: a tick after close stops the timer rather than leaking it.
    if (closed) {
      clearInterval(navTimer);
      return;
    }
    // The page can detach our host without going through close(); a timer that
    // never self-terminates is not acceptable on someone else's page.
    // The fragment is ignored (`samePage`): a scroll-spy page rewrites its hash
    // with `replaceState` as the user scrolls, which is not a navigation.
    if (!dom.host.isConnected || !samePage(window.location.href, mountedUrl)) {
      close("dismiss");
    }
  }, NAV_CHECK_MS);
  dom.input.focus();

  return async () => {
    let next: PaletteInput["resolved"];
    try {
      const res = await sendMessage({
        kind: "resolve",
        pageUrl: mountedUrl,
        title: document.title,
      });
      next = resolvedFrom(res, panel.chosenId, saved.text);
    } catch {
      next = { kind: "failed" };
    }
    if (closed) {
      return;
    }
    resolved = next;
    dispatch({ kind: "rows-changed" });
  };
}

/**
 * The entry point. A host counts as ours only if it carries the `__nimbusClose`
 * expando this module sets — set from the isolated world, so a page cannot forge
 * it. Ours means toggle: close it and stop. Anything else under the id is a
 * decoy, removed (every match, as the cue does) before a fresh mount, so a
 * planted `<div id="nimbus-palette-host">` cannot swallow the first press.
 */
function togglePalette(init: PaletteInit): void {
  let ownClose: (() => void) | null = null;
  for (const el of document.querySelectorAll(`#${HOST_ID}`)) {
    const close = (el as PaletteHost).__nimbusClose;
    if (ownClose === null && typeof close === "function") {
      ownClose = close;
    } else {
      el.remove();
    }
  }
  if (ownClose !== null) {
    ownClose();
    return;
  }
  const startResolve = mount(init);
  void startResolve();
}

(globalThis as unknown as { __nimbusPalette?: (init: PaletteInit) => void }).__nimbusPalette =
  togglePalette;
