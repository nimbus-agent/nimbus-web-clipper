// Whether the pre-review section's scope hint has been dismissed (N8.1).
//
// Carries no secret, so it is a plain storage flag like preview-pref.ts — the
// token lives only in connection-store.ts.
import { storageGet, storageSet } from "../browser/storage.ts";

const PREREVIEW_HINT_KEY = "prereview-hint-dismissed";

/**
 * DEFAULTS TO NOT DISMISSED, and any unreadable value falls back to that — the
 * hint is SHOWN.
 *
 * The hint is the only thing telling a user paired before the `prereview` scope
 * existed why the section is empty and which command fixes it. Showing it once
 * more than wanted costs a click; hiding it because storage returned something
 * odd leaves the feature silently dead.
 */
export async function isPrereviewHintDismissed(): Promise<boolean> {
  const value = await storageGet(PREREVIEW_HINT_KEY);
  return typeof value === "boolean" ? value : false;
}

export async function setPrereviewHintDismissed(on: boolean): Promise<void> {
  await storageSet(PREREVIEW_HINT_KEY, on);
}
