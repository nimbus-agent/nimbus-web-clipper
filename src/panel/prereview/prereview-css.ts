// src/panel/prereview/prereview-css.ts
// Styles for the Pre-review section (N8.1).
//
// Its own module, beside its renderer, for the reason deploy-css.ts and
// findings-css.ts state: the panel is a Shadow DOM, so all CSS is inline. Like
// the deploy section, this one is a SIBLING of .nimbus-related__shell, so it
// states the lanes' 16px inset and closing border itself. Existing colour
// tokens only. Gaps and empty lines reuse the .nimbus-findings__* classes from
// findings-css.ts and are not restyled here.
export const PREREVIEW_CSS = `
  .nimbus-prereview-section { border-bottom: 1px solid var(--nimbus-border); }
  /* Mirrors .nimbus-deploy__title: a heading, not a control. */
  .nimbus-prereview__title { margin: 0; padding: 10px 16px; font-weight: 600; }
  /* The only horizontal inset in this file; everything below sits inside it. */
  .nimbus-prereview__body { padding: 4px 16px 12px; }
  .nimbus-prereview { overflow-wrap: anywhere; }
  .nimbus-prereview a { color: var(--nimbus-accent); text-decoration: none; }
  .nimbus-prereview__size { margin: 0 0 8px; font-size: 12px; }
  .nimbus-prereview__group { margin: 0 0 10px; }
  .nimbus-prereview__group-title { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; opacity: 0.7; }
  .nimbus-prereview__list { margin: 0; padding-left: 16px; font-size: 12px; }
  .nimbus-prereview__cochange { margin: 0 0 4px; }
  .nimbus-prereview__note { margin: 0 0 6px; }
  .nimbus-prereview__note-head { margin: 0; }
  .nimbus-prereview__note-body { margin: 2px 0 0; color: var(--nimbus-muted); }
  .nimbus-prereview__more { margin: 4px 0 0; font-size: 11px; opacity: 0.7; }
  .nimbus-prereview__terms { margin: 4px 0 0; font-size: 12px; color: var(--nimbus-muted); }
  .nimbus-prereview__status { margin: 0 0 8px; font-size: 12px; color: var(--nimbus-muted); }
  .nimbus-prereview__refusal { overflow-wrap: anywhere; }
  .nimbus-prereview__grant { margin: 0 0 8px; font-size: 12px; }
  .nimbus-prereview__grant summary { cursor: pointer; color: var(--nimbus-muted); }
  .nimbus-prereview__grant-text { margin: 4px 0 0; }
  .nimbus-prereview__dismiss { background: none; border: 0; padding: 0; font: inherit; font-size: 11px; color: var(--nimbus-muted); text-decoration: underline; cursor: pointer; }
`;
