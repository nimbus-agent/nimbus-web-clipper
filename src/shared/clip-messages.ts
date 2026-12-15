/**
 * The words for a clip's outcome, shared by the popup, the quick-clip toast and
 * the PDF line composer so one operation never gets two vocabularies.
 */

export const RATE_LIMITED_TEXT = "Nimbus is busy — queued, will retry shortly.";

export const QUEUED_TEXT = "Saved offline — will sync when Nimbus is back.";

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
