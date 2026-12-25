/** YouTube's transcript panel: where it is, what is in it, and the controls that open it. */

/**
 * YouTube's markup, not a contract — checked against the live watch page on
 * 2026-12-25. A YouTube change is an edit here. That day the transcript opened
 * in `PAmodern_transcript_view`, as `transcript-segment-view-model` segments;
 * the older panel (`engagement-panel-searchable-transcript`) was in the page
 * too, closed and empty, and its half of `segmentText`
 * (`ytd-transcript-segment-renderer …`) was last seen live on 2026-12-15.
 */
export const YT_SELECTORS = {
  /** Every engagement panel. The transcript is in one of them: see `findPanel`. */
  anyPanel: "ytd-engagement-panel-section-list-renderer",
  /** The panels that are the transcript's own, by id: the older one and the newer one. */
  panel:
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"], ytd-engagement-panel-section-list-renderer[target-id="PAmodern_transcript_view"]',
  expandedAttr: { name: "visibility", value: "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED" },
  showButton: "ytd-video-description-transcript-section-renderer button",
  expand: "#description #expand",
  collapse: "#description #collapse",
  /** Inside the panel. */
  close: "#visibility-button button",
  /** The text of a segment, without its timestamp (a sibling element in both layouts). */
  segmentText:
    "ytd-transcript-segment-renderer .segment-text, transcript-segment-view-model .ytAttributedStringHost",
  /**
   * The older panel's transcript language menu, all four inside the panel. A
   * guess from the API's JSON names (`transcriptFooterRenderer` →
   * `languageMenu` → `sortFilterSubMenuRenderer`), dated 2026-12-20 and NOT
   * live-verified. The newer panel has no such menu: its language is chosen
   * from a "Transcript settings" button that opens a list outside the panel,
   * which nothing here drives. No menu found means the clip is the default
   * read.
   */
  languageMenu: "ytd-transcript-footer-renderer yt-sort-filter-sub-menu-renderer",
  /** Inside `languageMenu`. */
  languageTrigger: "tp-yt-paper-button, #label",
  /** Inside `languageMenu`: the selected entry's label, shown on the closed menu. */
  languageSelected: "#label-text",
  /** Inside `languageMenu`. */
  languageItem: "tp-yt-paper-listbox tp-yt-paper-item",
} as const;

/**
 * The panel the transcript is in. A watch page holds several engagement
 * panels and more than one can show a transcript: the two that are its own by
 * id, and one with no id at all ("In this video", with a Transcript tab). So
 * the choice is by what a panel holds, before what it is called: an open
 * panel holding segments; else an open panel of the transcript's own (still
 * loading); else a closed panel still holding segments; else the first of the
 * transcript's own; else none.
 */
export function findPanel(doc: Document): Element | null {
  const all = Array.from(doc.querySelectorAll(YT_SELECTORS.anyPanel));
  const own = all.filter((panel) => panel.matches(YT_SELECTORS.panel));
  const holds = (panel: Element): boolean => panel.querySelector(YT_SELECTORS.segmentText) !== null;
  return (
    all.find((panel) => isOpen(panel) && holds(panel)) ??
    own.find((panel) => isOpen(panel)) ??
    all.find(holds) ??
    own[0] ??
    null
  );
}

/** A closed panel stays in the DOM with the previous video's segments: only EXPANDED is open. */
export function isOpen(panel: Element | null): panel is Element {
  const { name, value } = YT_SELECTORS.expandedAttr;
  return panel !== null && panel.getAttribute(name) === value;
}

export function segments(panel: Element | null): Element[] {
  return panel === null ? [] : Array.from(panel.querySelectorAll(YT_SELECTORS.segmentText));
}

/** The engagement panels that are open, whatever they show. */
export function openPanels(doc: Document): Element[] {
  return Array.from(doc.querySelectorAll(YT_SELECTORS.anyPanel)).filter((panel) => isOpen(panel));
}

/**
 * Every segment in the page, in whichever panel: what is stale before a click.
 * The click may open another panel than the one found before it.
 */
export function everySegment(doc: Document): Element[] {
  return Array.from(doc.querySelectorAll(YT_SELECTORS.segmentText));
}

/**
 * What holds the engagement panels: their parents, or the body while the page
 * has none. A panel that opens, fills or is swapped for a new element is a
 * change inside one of these, whichever panel it is.
 */
export function panelHolders(doc: Document): Node[] {
  const holders = new Set<Node>();
  for (const panel of doc.querySelectorAll(YT_SELECTORS.anyPanel)) {
    if (panel.parentNode !== null) holders.add(panel.parentNode);
  }
  return holders.size === 0 ? [doc.body] : Array.from(holders);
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
