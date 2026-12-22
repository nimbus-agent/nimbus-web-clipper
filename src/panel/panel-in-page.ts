// src/panel/panel-in-page.ts
// Injected as dist/<target>/panel.js. Self-toggling: re-injection closes an open
// panel. Mounts a Shadow-DOM overlay (inlined styles — no web_accessible_resources),
// reads the page context, asks the SW for related items, and renders them.
import { PANEL_HOST_ID } from "../shared/panel-host.ts";
import { mount, type NimbusHost } from "./panel-in-page/mount.ts";

export { attachLaneToggle } from "./panel-in-page/lane-toggle.ts";

// Self-toggle entry, as the palette's `togglePalette`: a host counts as ours only
// if it carries the `__nimbusClose` expando, set from the isolated world where
// page script cannot forge it. Ours closes via its own teardown (aborting its
// listeners) and the press stops there. Anything else under the id is a decoy —
// every match, not only the first — removed before a fresh mount, so a planted
// `<div id="nimbus-related-host">` cannot swallow the press.
let ownClose: (() => void) | null = null;
for (const el of document.querySelectorAll(`#${PANEL_HOST_ID}`)) {
  const close = (el as NimbusHost).__nimbusClose;
  if (ownClose === null && typeof close === "function") {
    ownClose = close;
  } else {
    el.remove();
  }
}
if (ownClose === null) {
  mount();
} else {
  ownClose();
}
