// Keeps focus in place across a repaint that rebuilds the shell.

/**
 * `paint` rebuilds the shell, which drops focus from whatever held it. An
 * intent lands focus on purpose (`applyIntent`), and the answer's repaint a
 * moment later would otherwise throw it back to the document. Returns the step
 * that puts focus back on the equivalent element of the NEW render: a lane's
 * summary by its lane id, or a candidate button by its position. Focus outside
 * the shell — the deploy heading, the ask section — is never touched: those
 * hosts are not rebuilt, so their focus survives on its own. Anything else is
 * left where the rebuild leaves it, which is what every paint did before this.
 */
export function focusKeeper(shellHost: HTMLElement): () => void {
  const root = shellHost.getRootNode();
  const active = root instanceof ShadowRoot ? root.activeElement : null;
  if (!(active instanceof HTMLElement) || !shellHost.contains(active)) {
    return () => undefined;
  }
  const find = refinder(shellHost, active);
  // `preventScroll`: this restores focus, it does not move the reader. A
  // user scrolled away from the focused lane must not be yanked back to it
  // by an unrelated answer landing.
  return () => {
    find()?.focus({ preventScroll: true });
  };
}
/** How to find `active`'s equivalent in the next render; see `focusKeeper`. */
function refinder(shellHost: HTMLElement, active: HTMLElement): () => HTMLElement | null {
  if (active.classList.contains("nimbus-related__lane-title")) {
    const lane = active.closest<HTMLElement>("[data-lane]")?.dataset["lane"] ?? "";
    return () =>
      shellHost.querySelector<HTMLElement>(`[data-lane="${lane}"] .nimbus-related__lane-title`);
  }
  if (active.classList.contains("nimbus-related__candidate")) {
    const index = [...shellHost.querySelectorAll(".nimbus-related__candidate")].indexOf(active);
    return () => shellHost.querySelectorAll<HTMLElement>(".nimbus-related__candidate").item(index);
  }
  if (active.classList.contains("nimbus-panel__notice")) {
    // The can't-answer notice takes focus so a screen reader reads it; a repaint
    // replaces it, and focus must follow it rather than fall out of the panel.
    return () => shellHost.querySelector<HTMLElement>(".nimbus-panel__notice");
  }
  return () => (active.isConnected ? active : null);
}
