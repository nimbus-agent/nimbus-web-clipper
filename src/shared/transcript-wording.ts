// The words the user reads when a clip is a video's transcript. Shared by the
// preview, the popup, the hotkey toast and the panel so they cannot drift.

/** The web-clip cap upstream (`BODY_MAX_PROSE`): what Nimbus keeps of a body. */
export const TRANSCRIPT_KEPT_CHARS = 16_384;

export const TRANSCRIPT_NOTICE = "This is the video's transcript.";
export const TRANSCRIPT_CAP_NOTICE = `Nimbus keeps the first ${TRANSCRIPT_KEPT_CHARS.toLocaleString("en-US")} characters (about the first 20 minutes).`;
export const TRANSCRIPT_MODE = "article (transcript)";
export const TRANSCRIPT_SAVED = "Saved the video's transcript to Nimbus.";
export const TRANSCRIPT_UPDATED = "Updated the video's transcript in Nimbus.";

export function transcriptSavedInPanel(title: string): string {
  return `Saved the video's transcript for “${title}” to Nimbus.`;
}
