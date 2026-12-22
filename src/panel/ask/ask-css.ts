// src/panel/ask/ask-css.ts
// Styles for the "Ask about this page" section (Phase 1.1).
//
// Its own module, beside its renderer, for the reason deploy-css.ts states: the
// panel is a Shadow DOM, so all CSS is inline, and STYLES (panel-in-page/styles.ts) is
// long enough already. The shadow root resets with `:host { all: initial }`, so
// every element the brief report renders (h2, p, ul, li, blockquote, a) is
// styled here explicitly — the brief page's stylesheet does not reach in.
//
// Like the deploy section, this is a SIBLING of .nimbus-related__shell and
// states the lanes' 16px inset itself.
export const ASK_CSS = `
  .nimbus-ask { border-bottom: 1px solid var(--nimbus-border); }
  .nimbus-ask__summary {
    padding: 10px 16px;
    font-weight: 600;
    cursor: pointer;
  }
  .nimbus-ask__content { padding: 4px 16px 12px; overflow-wrap: anywhere; }
  .nimbus-ask__live {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .nimbus-ask h2 { margin: 12px 0 4px; font-size: 13px; font-weight: 600; }
  .nimbus-ask p { margin: 0 0 8px; line-height: 1.4; }
  .nimbus-ask ul { margin: 0 0 8px; padding-left: 18px; }
  .nimbus-ask li { margin: 0 0 4px; line-height: 1.4; }
  .nimbus-ask blockquote {
    margin: 4px 0;
    padding-left: 8px;
    border-left: 2px solid var(--nimbus-border);
    color: var(--nimbus-muted);
  }
  .nimbus-ask a { color: var(--nimbus-accent); text-decoration: none; }
  .nimbus-ask label { display: block; margin: 0 0 8px; }
  .nimbus-ask textarea {
    display: block;
    box-sizing: border-box;
    width: 100%;
    margin: 0 0 8px;
    padding: 6px;
    font: inherit;
    color: inherit;
    background: transparent;
    border: 1px solid var(--nimbus-border);
    border-radius: 4px;
    resize: vertical;
  }
  .nimbus-ask button {
    font: inherit;
    padding: 4px 10px;
    margin: 0 6px 6px 0;
    color: inherit;
    background: transparent;
    border: 1px solid var(--nimbus-border);
    border-radius: 4px;
    cursor: pointer;
  }
  .nimbus-ask button:disabled { opacity: 0.5; cursor: default; }
  .nimbus-ask__suggestions { margin: 0 0 8px; }
  .nimbus-ask__suggestion { text-align: left; }
  .nimbus-ask__hint {
    display: block;
    margin-top: 2px;
    font-size: 12px;
    color: var(--nimbus-muted);
  }
  .nimbus-ask__preview { margin: 0 0 8px; font-size: 12px; color: var(--nimbus-muted); }
  /* Each preview row stacked, label over value: a long page title side by side
     with its label wraps into a ribbon in the 340px panel. */
  .nimbus-ask .preview__row { display: block; overflow-wrap: anywhere; margin: 0 0 4px; }
  .nimbus-ask .preview__label { display: block; font-weight: 600; }
  .nimbus-ask__error { font-weight: 600; }
  .nimbus-ask__note, .nimbus-ask__status { color: var(--nimbus-muted); }
`;
