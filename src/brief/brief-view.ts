// src/brief/brief-view.ts
// Pure rendering for the brief page. No chrome.* here and no fetch — the page's
// only job is to draw what the worker sends.
//
// Every node is built with createElement and every string set via textContent.
// Never innerHTML: a report's summary, finding text, citation titles and quotes
// are model output derived from page content, so all of it is untrusted.
import type { BriefState } from "../background/brief-handlers.ts";
import { el } from "../shared/dom.ts";
import { briefFailureText } from "./brief-failure.ts";
import { renderSkipped, saveErrorText } from "./brief-view/notices.ts";
import { renderReport } from "./brief-view/report.ts";

export {
  applyPickLimit,
  type ComposerModel,
  type ComposerRow,
  composerRows,
  pickId,
  renderComposer,
  sourceCountText,
} from "./brief-view/composer.ts";
export { type BriefSaveView, itemTypeLabel, renderBriefReport } from "./brief-view/report.ts";

export function renderState(root: HTMLElement, state: BriefState): void {
  root.replaceChildren();
  if (state.kind === "idle") {
    return;
  }
  if (state.kind === "feeding") {
    root.appendChild(el("p", `Reading pages — ${state.received} of ${state.expected}.`));
    return;
  }
  if (state.kind === "running") {
    root.appendChild(el("p", "Your gateway is writing the brief."));
    return;
  }
  if (state.kind === "failed") {
    root.appendChild(el("h2", "Couldn't finish this brief"));
    root.appendChild(el("p", briefFailureText(state.reason, "page"), "brief__error"));
    if (state.hint !== undefined) {
      root.appendChild(el("p", state.hint, "brief__note"));
    }
    renderSkipped(root, state.skipped ?? []);
    return;
  }
  if (state.kind === "save-failed") {
    // Only reached when the page has no retained `done` state to merge into —
    // normally a save failure arrives here as a `done` state carrying
    // `saveError`, with the report intact. See brief.ts's `lastDone`.
    root.appendChild(el("h2", "Couldn't save this brief"));
    root.appendChild(el("p", saveErrorText(state.reason), "brief__error"));
    return;
  }
  renderReport(root, state);
}
