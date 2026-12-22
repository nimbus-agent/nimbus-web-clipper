/** The status line and the clip controls that several popup flows drive. */

export function setStatus(text: string): void {
  const el = document.getElementById("status");
  if (el !== null) {
    el.textContent = text;
  }
}

/** Once the page is in Nimbus, clipping it again updates that copy — say so. */
export function markClipped(): void {
  const button = document.getElementById("clip-page");
  if (button !== null) button.textContent = "Update clip";
}

/**
 * The clip buttons, held off from the click until the capture (a video page can
 * take several seconds) or a PDF request and — with no preview to decide on — the
 * send settle.
 */
export function setClipButtonsDisabled(disabled: boolean): void {
  for (const id of ["clip-page", "clip-selection", "clip-as-pdf"]) {
    const button = document.getElementById(id);
    if (button instanceof HTMLButtonElement) {
      button.disabled = disabled;
    }
  }
}
