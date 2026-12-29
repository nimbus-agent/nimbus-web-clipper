// The panel's stylesheet. Inlined so the panel is fully self-contained:
// `:host { all: initial }` drops inherited page styles; only our own --nimbus-*
// tokens are referenced, with a dark set behind prefers-color-scheme (custom
// props survive `all: initial`).

import { ASK_CSS } from "../ask/ask-css.ts";
import { DEPLOY_CSS } from "../deploy/deploy-css.ts";
import { FINDINGS_CSS } from "../findings/findings-css.ts";
import { INCIDENT_CSS } from "../incident/incident-css.ts";
import { PREREVIEW_CSS } from "../prereview/prereview-css.ts";

/**
 * Notes on the rules below. They live here because the stylesheet is injected
 * into every page as written, comments included.
 *
 * - `__capture-refusal`: a capture refusal is appended BENEATH the header rather
 *   than replacing it (capture-slot.ts). No border of its own: it reads as a
 *   continuation of the header/offer above it, not a separate section.
 * - `__brief`: `:host { all: initial }` gives <pre> no useful defaults (browser UA
 *   styles for <pre> don't survive it), so the brief's wrapping, font and spacing
 *   are set explicitly rather than relied on.
 * - `__lane-body`: the single inset for an agent lane's body: 16px horizontal,
 *   matching the panel's other insets (`__lane-title`, `__header-state`), plus a
 *   little room top and bottom. The nested override zeroes `__status`'s OWN 16px
 *   padding — without it a status line inside a lane body would get 32px while
 *   the pre and button below it, which have none, would sit flush against the
 *   panel edge.
 * - `.preview__*`: the confirm-fetch preview's field rows (shared/preview-view.ts),
 *   whose classes carry no styling of their own — the popup gets its equivalent
 *   from popup.css, but this Shadow DOM has no external stylesheet.
 * - `.preview__pdf`: the PDF confirm (shared/pdf-view.ts) is two paragraphs, which
 *   `all: initial` leaves with no margin between them.
 * - `__fetch-actions`: Send and Cancel are stacked full-width, never side by side —
 *   this is a narrow right-edge overlay, the reason `__candidates` stacks too.
 */
export const STYLES = `
:host {
  all: initial;
  --nimbus-bg: #ffffff;
  --nimbus-fg: #1a1a1a;
  --nimbus-muted: #666666;
  --nimbus-border: rgba(0, 0, 0, 0.12);
  --nimbus-accent: #2d6cdf;
}
@media (prefers-color-scheme: dark) {
  :host {
    --nimbus-bg: #1e1e1e;
    --nimbus-fg: #eaeaea;
    --nimbus-muted: #a0a0a0;
    --nimbus-border: rgba(255, 255, 255, 0.16);
    --nimbus-accent: #6ea8ff;
  }
}
.nimbus-related {
  position: fixed;
  top: 0;
  right: 0;
  width: 340px;
  height: 100vh;
  box-sizing: border-box;
  background: var(--nimbus-bg);
  color: var(--nimbus-fg);
  font-family: system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.4;
  border-left: 1px solid var(--nimbus-border);
  box-shadow: -2px 0 12px rgba(0, 0, 0, 0.18);
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
}
.nimbus-related__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--nimbus-border);
}
.nimbus-related__heading { margin: 0; font-size: 14px; font-weight: 600; }
.nimbus-related__close {
  all: unset;
  cursor: pointer;
  padding: 2px 8px;
  font-size: 16px;
  color: var(--nimbus-muted);
}
.nimbus-related__body { overflow-y: auto; padding: 8px 0; }
.nimbus-related__list { list-style: none; margin: 0; padding: 0; }
.nimbus-related__item { padding: 10px 16px; border-bottom: 1px solid var(--nimbus-border); }
.nimbus-related__title { display: block; font-weight: 600; color: var(--nimbus-accent); text-decoration: none; }
.nimbus-related__snippet { margin: 4px 0 0; color: var(--nimbus-muted); }
.nimbus-related__group-head { margin: 10px 0 4px; padding: 0 16px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; opacity: .6; }
.nimbus-related__kind { display: inline-block; padding: 0 5px; border-radius: 3px; font-size: 10px; background: rgba(127,127,127,.18); }
.nimbus-related__age { margin: 2px 0 0; font-size: 11px; opacity: .55; }
.nimbus-related__status { padding: 16px; color: var(--nimbus-muted); overflow-wrap: anywhere; }
.nimbus-related__shell { display: flex; flex-direction: column; }
.nimbus-related__header-state { padding: 12px 16px; border-bottom: 1px solid var(--nimbus-border); }
.nimbus-related__header-state .nimbus-related__status { padding: 4px 0 0; }
.nimbus-related__navaway { padding: 10px 16px 12px; border-bottom: 1px solid var(--nimbus-border); }
.nimbus-related__navaway .nimbus-related__status { padding: 2px 0 4px; }
.nimbus-related__capture-refusal { padding: 0 16px 10px; }
.nimbus-related__capture-refusal .nimbus-related__status { padding: 0; }
.nimbus-related__navaway-lead { margin: 0; font-weight: 600; }
.nimbus-related__surface { margin: 0; font-weight: 600; }
.nimbus-related__header-item { margin: 4px 0 0; }
.nimbus-related__header-item a { color: var(--nimbus-accent); text-decoration: none; }
.nimbus-related__lane { border-bottom: 1px solid var(--nimbus-border); }
.nimbus-related__lane-title { cursor: pointer; padding: 10px 16px; font-weight: 600; }
.nimbus-related__candidates { list-style: none; margin: 4px 0 0; padding: 0; }
.nimbus-related__candidate {
  background: none; border: none; padding: 4px 0; cursor: pointer;
  color: var(--nimbus-accent); font: inherit; text-align: left;
}
.nimbus-related__candidate:hover { text-decoration: underline; }
.nimbus-related__action {
  background: none; border: none; padding: 4px 0; cursor: pointer;
  color: var(--nimbus-accent); font: inherit; text-align: left;
}
.nimbus-related__action:hover { text-decoration: underline; }
.nimbus-related__recapture { margin-top: 6px; font-size: 11px; opacity: .75; }
.nimbus-related__brief {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  margin: 0;
}
.nimbus-related__lane-body { padding: 4px 16px 12px; }
.nimbus-related__lane-body .nimbus-related__status { padding: 0; }
.preview__row { display: flex; gap: 8px; padding: 2px 0; overflow-wrap: anywhere; }
.preview__label { flex: 0 0 5.5em; color: var(--nimbus-muted); }
.preview__value { word-break: break-all; }
.preview__body { margin-top: 6px; max-height: 8em; overflow-y: auto; white-space: pre-wrap; color: var(--nimbus-muted); }
.preview__note { margin: 4px 0 0; font-size: 12px; color: var(--nimbus-muted); }
.preview__pdf p { margin: 0 0 6px; }
.preview__pdf p:last-child { margin-bottom: 0; }
.nimbus-related__fetch-actions { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.nimbus-related__fetch-send, .nimbus-related__fetch-cancel {
  all: unset;
  box-sizing: border-box;
  display: block;
  width: 100%;
  text-align: center;
  padding: 6px 8px;
  border-radius: 4px;
  cursor: pointer;
  font: inherit;
}
.nimbus-related__fetch-send { background: var(--nimbus-accent); color: #fff; }
.nimbus-related__fetch-cancel { background: var(--nimbus-border); color: var(--nimbus-fg); }
.nimbus-related__close:focus-visible,
.nimbus-related__fetch-send:focus-visible,
.nimbus-related__fetch-cancel:focus-visible {
  outline: 2px solid var(--nimbus-accent);
  outline-offset: 2px;
}
${FINDINGS_CSS}
${DEPLOY_CSS}
${PREREVIEW_CSS}
${INCIDENT_CSS}
${ASK_CSS}
`;
