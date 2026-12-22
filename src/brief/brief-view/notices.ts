/** What the composer's and the report's views both show. */

import type { SkippedSource } from "../../background/brief-handlers.ts";
import { el } from "../../shared/dom.ts";
import { sourceReasonText } from "../brief-failure.ts";

/** Save refusals in the user's words. `expired` is the common one, not an edge case. */
export function saveErrorText(reason: string): string {
  if (reason === "expired" || reason === "not_found") {
    return "This brief is no longer available to save — your gateway only keeps a finished brief for a while.";
  }
  if (reason === "not_paired") {
    return "Not paired with a gateway any more, so there is nowhere to save it.";
  }
  return `Couldn't save it: ${reason}.`;
}

export function renderSkipped(root: HTMLElement, skipped: readonly SkippedSource[]): void {
  if (skipped.length === 0) {
    return;
  }
  root.appendChild(el("h2", "Pages that couldn't be read"));
  const list = el("ul", undefined, "brief__skipped");
  for (const s of skipped) {
    list.appendChild(el("li", `${s.title} — ${sourceReasonText(s.reason)}`));
  }
  root.appendChild(list);
}
