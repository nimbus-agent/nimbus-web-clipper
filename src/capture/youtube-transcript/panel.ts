/** YouTube's transcript panel: where it is, what is in it, and the controls that open it. */

/**
 * YouTube's markup, not a contract — checked 2026-12-15. A YouTube change is an
 * edit here. The newer-layout half of `segmentText`
 * (`transcript-segment-view-model …`) is NOT live-verified; the manual
 * checklist step confirms it.
 */
export const YT_SELECTORS = {
  panel:
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]',
  expandedAttr: { name: "visibility", value: "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED" },
  showButton: "ytd-video-description-transcript-section-renderer button",
  expand: "#description #expand",
  collapse: "#description #collapse",
  /** Inside the panel. */
  close: "#visibility-button button",
  segmentText:
    "ytd-transcript-segment-renderer .segment-text, transcript-segment-view-model .yt-core-attributed-string",
  /**
   * The transcript language menu, all four inside the panel. A guess from the
   * API's JSON names (`transcriptFooterRenderer` → `languageMenu` →
   * `sortFilterSubMenuRenderer`), dated 2026-12-20 and NOT live-verified;
   * development.md's manual step checks it. A wrong guess finds no menu, and
   * the clip is the default read.
   */
  languageMenu: "ytd-transcript-footer-renderer yt-sort-filter-sub-menu-renderer",
  /** Inside `languageMenu`. */
  languageTrigger: "tp-yt-paper-button, #label",
  /** Inside `languageMenu`: the selected entry's label, shown on the closed menu. */
  languageSelected: "#label-text",
  /** Inside `languageMenu`. */
  languageItem: "tp-yt-paper-listbox tp-yt-paper-item",
} as const;

export function findPanel(doc: Document): Element | null {
  return doc.querySelector(YT_SELECTORS.panel);
}

/** A closed panel stays in the DOM with the previous video's segments: only EXPANDED is open. */
export function isOpen(panel: Element | null): panel is Element {
  const { name, value } = YT_SELECTORS.expandedAttr;
  return panel !== null && panel.getAttribute(name) === value;
}

export function segments(panel: Element | null): Element[] {
  return panel === null ? [] : Array.from(panel.querySelectorAll(YT_SELECTORS.segmentText));
}

export function fresh(panel: Element | null, stale: ReadonlySet<Element>): Element[] {
  return segments(panel).filter((el) => !stale.has(el));
}

export function texts(els: Element[]): string[] {
  const out: string[] = [];
  for (const el of els) {
    const t = (el.textContent ?? "").trim();
    if (t !== "") out.push(t);
  }
  return out;
}

export function clickable(el: Element | null): HTMLElement | null {
  return el instanceof HTMLElement ? el : null;
}

/** A clickable element that is laid out (non-zero size); `null` otherwise. */
export function rendered(el: Element | null): HTMLElement | null {
  const target = clickable(el);
  if (target === null) return null;
  const rect = target.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? target : null;
}

export function visibleShowButton(doc: Document): HTMLElement | null {
  for (const el of doc.querySelectorAll(YT_SELECTORS.showButton)) {
    const button = rendered(el);
    if (button !== null) return button;
  }
  return null;
}

export function restore(doc: Document, closePanel: boolean, collapse: boolean): void {
  if (closePanel) {
    const panel = findPanel(doc);
    if (isOpen(panel)) clickable(panel.querySelector(YT_SELECTORS.close))?.click();
  }
  if (collapse) clickable(doc.querySelector(YT_SELECTORS.collapse))?.click();
}
