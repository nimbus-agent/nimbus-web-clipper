/**
 * The words for a clip's outcome, shared by the popup, panel, quick-clip toast
 * and PDF line composer.
 */
import type { ClipResponse } from "./messages/clip.ts";

export const RATE_LIMITED_TEXT = "Nimbus is busy — queued, will retry shortly.";

export const QUEUED_TEXT = "Saved offline — will sync when Nimbus is back.";

/** The panel and toast live on the current page. Only the popup can name another page. */
export function queuedClipMessage(
  res: Extract<ClipResponse, { ok: false }>,
  surface: "page" | "popup" = "page",
): string | undefined {
  if (res.reason !== "rate_limited" && !res.queued) {
    return undefined;
  }
  const status = res.reason === "rate_limited" ? RATE_LIMITED_TEXT : QUEUED_TEXT;
  if (!res.dropped) {
    return status;
  }
  const title = surface === "popup" ? res.dropped.title.trim() : "";
  if (res.dropped.count > 1) {
    const removed = `The queue was full, so the ${res.dropped.count} oldest clips were removed`;
    return title ? `${status} ${removed}, starting with “${title}”.` : `${status} ${removed}.`;
  }
  const removed = "The queue was full, so the oldest clip was removed";
  return title ? `${status} ${removed}: “${title}”.` : `${status} ${removed}.`;
}

export const NOT_PAIRED_TEXT = "Pair a browser first (Options).";
export const UNAUTHORIZED_TEXT = "Pairing expired — re-pair in Options.";
export const UNREACHABLE_TEXT = "Can't reach Nimbus — is the gateway running?";

export const CLIP_ERROR_TEXT: Record<string, string> = {
  not_paired: NOT_PAIRED_TEXT,
  unauthorized: UNAUTHORIZED_TEXT,
  invalid_request: "Couldn't save this page.",
  payload_too_large: "Too large for Nimbus to save.",
  unreachable: UNREACHABLE_TEXT,
  // handleClip queues `unreachable` / `server_error`, so those normally surface as
  // the offline wording. They stay as a fallback: quickClip also synthesises a bare
  // (un-queued) server_error when the clip call itself rejects.
  server_error: "Nimbus had an error saving this.",
};
