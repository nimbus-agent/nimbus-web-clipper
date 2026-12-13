// Whether the incident-record section's scope hint has been dismissed (N8.2).
//
// Carries no secret, so it is a plain storage flag like prereview-pref.ts — the
// token lives only in connection-store.ts.
import { storageGet, storageSet } from "../browser/storage.ts";

const INCIDENTS_HINT_KEY = "incidents-hint-dismissed";

/**
 * DEFAULTS TO NOT DISMISSED, and any unreadable value falls back to that — the
 * hint is SHOWN.
 *
 * The hint is the only thing telling a user paired before the `incidents` scope
 * existed why the section is empty and which command fixes it. Showing it once
 * more than wanted costs a click; hiding it because storage returned something
 * odd leaves the feature silently dead.
 */
export async function isIncidentsHintDismissed(): Promise<boolean> {
  const value = await storageGet(INCIDENTS_HINT_KEY);
  return typeof value === "boolean" ? value : false;
}

export async function setIncidentsHintDismissed(on: boolean): Promise<void> {
  await storageSet(INCIDENTS_HINT_KEY, on);
}
