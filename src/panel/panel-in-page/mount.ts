// The panel's shell: the shadow root, the header and close button, the document
// listeners and the teardown that detaches them.

import {
  PANEL_HOST_ID,
  PANEL_INTENT_HOOK,
  PANEL_STATE_HOOK,
  type PanelHostState,
  type PanelIntent,
} from "../../shared/panel-host.ts";
import { createPanel } from "./panel-controller.ts";
import { STYLES } from "./styles.ts";

export interface NimbusHost extends HTMLElement {
  __nimbusClose?: () => void;
  /**
   * How the service worker hands an intent (a menu selection, a palette choice)
   * to an ALREADY-OPEN panel. Named by `PANEL_INTENT_HOOK`
   * (shared/panel-host.ts) — the worker looks it up by that string, so the two
   * must not drift.
   *
   * The worker cannot deliver by re-injecting `panel.js`: that entry is a
   * self-toggle and would close the panel the user is trying to use.
   */
  [PANEL_INTENT_HOOK]?: (intent: PanelIntent) => void;
  /** What the panel reports about itself, read in the page. Named by
   *  `PANEL_STATE_HOOK` (shared/panel-host.ts). */
  [PANEL_STATE_HOOK]?: () => PanelHostState;
}

export function mount(): void {
  const host = document.createElement("div") as NimbusHost;
  host.id = PANEL_HOST_ID;
  const root = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = STYLES;

  const panel = document.createElement("section");
  panel.className = "nimbus-related";
  // A non-modal landmark, NOT role="dialog": the user reads the page alongside the
  // panel, so focus is intentionally not trapped (a trap would fight that).
  panel.setAttribute("role", "complementary");
  panel.setAttribute("aria-label", "Related items in Nimbus");

  const header = document.createElement("header");
  header.className = "nimbus-related__header";
  const heading = document.createElement("h1");
  heading.className = "nimbus-related__heading";
  heading.textContent = "Related in Nimbus";
  // Focusable by script only: it is the focus target an intent falls back to
  // (`applyIntent`), and `.focus()` on a non-focusable element does nothing.
  heading.tabIndex = -1;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "nimbus-related__close";
  close.textContent = "✕";
  close.setAttribute("aria-label", "Close");
  header.append(heading, close);

  const body = document.createElement("div");
  body.className = "nimbus-related__body";
  const view = createPanel(body, heading);
  view.paint();

  panel.append(header, body);
  root.append(style, panel);
  document.documentElement.append(host);

  // One AbortController detaches every listener on teardown — no orphans on toggle.
  const controller = new AbortController();
  const { signal } = controller;
  const teardown = (): void => {
    controller.abort();
    view.stopPolling();
    view.stopAsk();
    host.remove();
  };
  host.__nimbusClose = teardown;
  host[PANEL_INTENT_HOOK] = view.applyIntent;
  host[PANEL_STATE_HOOK] = view.state;
  close.addEventListener("click", teardown, { signal });
  // Capture phase + stopPropagation so host apps (Docs/Jira/GitHub) don't also act on Esc.
  document.addEventListener(
    "keydown",
    (event) => {
      // Not while composing: an IME uses Escape to cancel its candidate list,
      // and that must not also close the panel under a half-typed question.
      if (event.key === "Escape" && !event.isComposing) {
        event.stopPropagation();
        event.preventDefault();
        teardown();
      }
    },
    { signal, capture: true },
  );
  // popstate covers back/forward, which the interval would otherwise only notice
  // up to NAV_CHECK_MS later. It does NOT cover pushState — that is what the
  // interval is for (see NAV_CHECK_MS).
  window.addEventListener(
    "popstate",
    () => {
      view.checkNavigation().catch(() => undefined);
    },
    { signal },
  );
  // The interval skips hidden tabs, so this is what makes the notice correct at
  // the moment the user switches back and looks at the panel.
  document.addEventListener(
    "visibilitychange",
    () => {
      view.checkNavigation().catch(() => undefined);
    },
    { signal },
  );

  // A selection live on the page at mount is one the panel can see, so it takes
  // it: the glossary lane appears, collapsed, naming the term. No intent, so
  // nothing is asked — this is the convenience path, not the contract. The
  // context menu is the reliable one, because a click into the panel collapses
  // the page selection and this read would then find nothing.
  const selected = window.getSelection()?.toString() ?? "";
  if (selected !== "") {
    view.applySelection(selected, null);
  }

  // Land keyboard/screen-reader users inside the panel (focus only — no trap).
  close.focus();
  // Header now GATES Related: `loadRelated` reads `shownHeader()` — which is
  // only meaningful once `header` has been assigned — SYNCHRONOUSLY, before its
  // own first `await`, so firing the two in parallel sent every related request
  // with no `itemId` at all (the header was still `{kind:"loading"}`). Chained
  // instead of run side by side — one extra loopback round-trip before Related
  // starts, in exchange for Related actually being about the item the header
  // names. `loadHeader` never rejects (it catches its own send failure and
  // paints an error header), so this `.then` is reached on every mount; the
  // `.catch` below is fail-closed insurance, same as every other detached call
  // in this codebase (see service-worker.ts): there is no console in src/ and
  // nowhere to report an unexpected rejection, so swallowing it beats an
  // unhandled rejection in the host page.
  view
    .loadHeader()
    .then(() => view.loadRelated())
    .catch(() => undefined);
}
