/** The shell: header or confirm step, the notices, then the lanes. */

import { paragraph } from "../../shared/dom.ts";
import type { ResolveCandidate } from "../../shared/types.ts";
import { renderCapturePreview, renderFetchPreview, renderPdfConfirm } from "./confirm.ts";
import { actionButton, appendCaptureLine } from "./elements.ts";
import { renderHeader } from "./header.ts";
import { renderLane } from "./lane.ts";
import type { PanelState } from "./state.ts";

/**
 * The "you've moved on" notice. Coexists with every `HeaderState` arm — see
 * `PanelState.navAway` — so it is rendered by `renderShell` as a sibling of the
 * header, never as a branch inside `renderHeader`.
 */
function renderNavAway(
  doc: Document,
  navAway: { readonly pinnedRef: string | null; readonly onReread: () => void },
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-related__navaway";
  // The panel's subject no longer matches the tab, and nothing else announces it.
  box.setAttribute("role", "status");
  box.append(paragraph(doc, "nimbus-related__navaway-lead", "You've moved on."));
  box.append(
    paragraph(
      doc,
      "nimbus-related__status",
      navAway.pinnedRef === null
        ? "This panel is still about the page you opened it on."
        : `This panel is still about ${navAway.pinnedRef}.`,
    ),
  );
  box.append(actionButton(doc, "nimbus-related__action", "Re-read page", navAway.onReread));
  return box;
}

/**
 * A capture refusal. Coexists with every `HeaderState` arm, exactly like
 * `renderNavAway` below — rendered by `renderShell` as a sibling of the
 * header, never as a branch inside `renderHeader`, so the header (and its
 * capture offer) is never the thing a refusal replaces.
 *
 * No button of its own, unlike `renderNavAway`: the retry already lives in
 * the header above it — clicking "Save a copy to Nimbus" (or "Update this
 * copy") again is the retry, so this needs nothing but the message.
 */
function renderCaptureRefusal(
  doc: Document,
  refusal: NonNullable<PanelState["captureRefusal"]>,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-related__capture-refusal";
  box.setAttribute("role", "status");
  appendCaptureLine(doc, box, refusal.message, refusal.scopeGap);
  return box;
}

/**
 * The one element at the top of the shell: a pending confirm step if there is
 * one — fetch takes precedence over capture, the order the ternary chain this
 * replaced already had, then the PDF confirm (never on screen with the capture
 * preview: one `capture` answer sets one or the other) — otherwise the header
 * itself.
 */
function renderShellTop(
  doc: Document,
  state: PanelState,
  onChoose?: (c: ResolveCandidate) => void,
  onFetch?: (action: "fetch" | "resolve") => void,
  onCapture?: () => void,
  onRecapture?: () => void,
): HTMLElement {
  if (state.fetchPreview !== undefined) {
    return renderFetchPreview(
      doc,
      state.fetchPreview.target,
      state.fetchPreview.onSend,
      state.fetchPreview.onCancel,
    );
  }
  if (state.capturePreview !== undefined) {
    return renderCapturePreview(
      doc,
      state.capturePreview.preview,
      state.capturePreview.onSend,
      state.capturePreview.onCancel,
    );
  }
  if (state.pdfConfirm !== undefined) {
    return renderPdfConfirm(
      doc,
      state.pdfConfirm.url,
      state.pdfConfirm.onSend,
      state.pdfConfirm.onCancel,
    );
  }
  return renderHeader(doc, state.header, onChoose, onFetch, onCapture, onRecapture);
}

export function renderShell(
  doc: Document,
  state: PanelState,
  onChoose?: (c: ResolveCandidate) => void,
  onFetch?: (action: "fetch" | "resolve") => void,
  onCapture?: () => void,
  onRecapture?: () => void,
): HTMLElement {
  const shell = doc.createElement("div");
  shell.className = "nimbus-related__shell";
  shell.append(renderShellTop(doc, state, onChoose, onFetch, onCapture, onRecapture));
  if (state.captureRefusal !== undefined) {
    shell.append(renderCaptureRefusal(doc, state.captureRefusal));
  }
  if (state.notice !== undefined) {
    const notice = doc.createElement("p");
    notice.className = "nimbus-related__status nimbus-panel__notice";
    notice.setAttribute("role", "status");
    // A live region inserted already holding its text is not reliably announced,
    // so the panel also moves focus here (`applyStillUsed`) — which a screen
    // reader always reads. -1: focusable from script, not a Tab stop.
    notice.tabIndex = -1;
    notice.textContent = state.notice;
    shell.append(notice);
  }
  if (state.navAway !== undefined) {
    shell.append(renderNavAway(doc, state.navAway));
  }
  for (const lane of state.lanes) {
    shell.append(renderLane(doc, lane));
  }
  return shell;
}
