// src/panel/panel-view.ts
// Pure DOM builders for the related-items panel. Every gateway-provided string is
// written via textContent (never innerHTML) — the indexed content is
// attacker-influenceable, so plain-text rendering is the XSS backstop.
export {
  renderCapturePreview,
  renderFetchPreview,
  renderPdfConfirm,
} from "./panel-view/confirm.ts";
export { renderError } from "./panel-view/elements.ts";
export { renderHeader } from "./panel-view/header.ts";
export { headerStatusLine } from "./panel-view/header-status.ts";
export { renderHit, renderHits } from "./panel-view/hits.ts";
export { renderLane, renderLaneBody } from "./panel-view/lane.ts";
export { renderShell } from "./panel-view/shell.ts";
export type { HeaderState, Lane, PanelState } from "./panel-view/state.ts";
