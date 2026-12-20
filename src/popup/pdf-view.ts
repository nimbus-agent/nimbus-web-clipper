// src/popup/pdf-view.ts
// The popup's PDF-only scope guidance (the confirm is `shared/pdf-view.ts`). Pure DOM builders: createElement and
// textContent only, because the URL (the page's) and the gap's label and scope
// names (the gateway's) are both untrusted.
import { scopeCommand } from "../shared/scope-command.ts";
import type { ScopeGap } from "../shared/types.ts";

/**
 * How to grant the `pdf` scope: the pasteable command when `scopeCommand`
 * vouches for every gateway-supplied part of it, else the generic sentence.
 */
export function scopeGuidance(doc: Document, gap?: ScopeGap): HTMLElement {
  const box = doc.createElement("p");
  box.className = "popup__scope-guidance";
  const cmd = gap === undefined ? null : scopeCommand(gap);
  if (cmd === null) {
    box.textContent =
      "On the gateway, run nimbus clip status to find this device, then nimbus clip scopes to add pdf to its scopes.";
    return box;
  }
  const code = doc.createElement("code");
  code.textContent = cmd;
  box.append("Run this on the gateway:", doc.createElement("br"), code);
  return box;
}
