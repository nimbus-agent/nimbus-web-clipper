// src/panel/incident/incident-css.ts
// Styles for the Incident record section (N8.2).
//
// Its own module, beside its renderer, for the reason prereview-css.ts states:
// the panel is a Shadow DOM, so all CSS is inline. Like the pre-review section,
// this one is a SIBLING of .nimbus-related__shell, so it states the lanes' 16px
// inset and closing border itself. Existing colour tokens only. Gaps and empty
// lines reuse the .nimbus-findings__* classes (findings-css.ts), and the scope
// hint keeps the .nimbus-prereview__* classes PREREVIEW_CSS styles — neither is
// restyled here.
export const INCIDENT_CSS = `
  .nimbus-incident-section { border-bottom: 1px solid var(--nimbus-border); }
  /* Mirrors .nimbus-prereview__title: a heading, not a control. */
  .nimbus-incident__title { margin: 0; padding: 10px 16px; font-weight: 600; }
  /* The only horizontal inset in this file; everything below sits inside it. */
  .nimbus-incident__body { padding: 4px 16px 12px; }
  .nimbus-incident { overflow-wrap: anywhere; }
  .nimbus-incident a { color: var(--nimbus-accent); text-decoration: none; }
  .nimbus-incident__head { margin: 0 0 10px; }
  .nimbus-incident__headline { margin: 0 0 2px; font-weight: 600; }
  .nimbus-incident__line { margin: 0 0 2px; font-size: 12px; }
  .nimbus-incident__meta { margin: 0; font-size: 11px; color: var(--nimbus-muted); }
  .nimbus-incident__group { margin: 0 0 10px; }
  .nimbus-incident__group-title { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; opacity: 0.7; }
  .nimbus-incident__list { margin: 0; padding-left: 16px; font-size: 12px; }
  .nimbus-incident__item { margin: 0 0 4px; }
  .nimbus-incident__note { margin: 4px 0 0; font-size: 12px; color: var(--nimbus-muted); }
  .nimbus-incident__more { margin: 4px 0 0; font-size: 11px; opacity: 0.7; }
  .nimbus-incident__freshness { margin: 8px 0 0; }
  .nimbus-incident__stale { margin: 0; font-size: 11px; color: var(--nimbus-muted); }
  .nimbus-incident__status { margin: 0 0 8px; font-size: 12px; color: var(--nimbus-muted); }
`;
