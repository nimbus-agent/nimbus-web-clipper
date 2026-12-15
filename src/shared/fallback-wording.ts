// The words the user reads when a page had no article and the clip is its main
// section or all of its text. Shared by the preview, the popup, the hotkey toast
// and the panel so they cannot drift.
import type { CaptureFallback } from "./types.ts";

export const FALLBACK_NOTICE: Record<CaptureFallback, string> = {
  main: "No article found on this page. This is the page's main section.",
  page: "No article found on this page. This is all of the page's visible text, menus included.",
};

export const FALLBACK_MODE: Record<CaptureFallback, string> = {
  main: "article (main section)",
  page: "article (whole page)",
};

export const FALLBACK_SAVED: Record<CaptureFallback, string> = {
  main: "Saved the page's main section to Nimbus.",
  page: "Saved the page's text to Nimbus.",
};

export const FALLBACK_UPDATED: Record<CaptureFallback, string> = {
  main: "Updated the page's main section in Nimbus.",
  page: "Updated the page's text in Nimbus.",
};

const PANEL_PART: Record<CaptureFallback, string> = { main: "main section", page: "text" };

export function fallbackSavedInPanel(fallback: CaptureFallback, title: string): string {
  return `Saved the ${PANEL_PART[fallback]} of “${title}” to Nimbus.`;
}
