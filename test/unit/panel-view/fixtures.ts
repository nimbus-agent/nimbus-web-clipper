// The related hit, resolved item and click helpers the panel renderer tests share.

/**
 * Clicks `button` and returns whatever its listeners threw.
 *
 * jsdom never rethrows a listener's exception from `click()` — it reports it as
 * a window `error` event — so `expect(() => button.click()).not.toThrow()`
 * cannot fail: the throw only surfaces afterwards, outside the test, as one of
 * vitest's unhandled errors. Listening for that event is what lets an "inert
 * control" test itself go red when the control is not inert.
 * `preventDefault()` keeps a caught error out of jsdom's own console report.
 */
export function errorsFromClicking(button: HTMLButtonElement | null | undefined): unknown[] {
  if (button === null || button === undefined) {
    throw new Error("no button to click");
  }
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent): void => {
    event.preventDefault();
    errors.push(event.error);
  };
  window.addEventListener("error", onError);
  try {
    button.click();
  } finally {
    window.removeEventListener("error", onError);
  }
  return errors;
}

export const ITEM = {
  id: "i1",
  service: "github",
  type: "pr",
  title: "Fix the flake",
  url: "https://github.com/a/b/pull/1",
  modifiedAt: 1_700_000_000_000,
};
export const NOW = ITEM.modifiedAt + 3 * 60_000;
