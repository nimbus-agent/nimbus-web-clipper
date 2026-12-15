// src/popup/pdf-view.ts
// The popup's two PDF-only fragments. Pure DOM builders: createElement and
// textContent only, because the URL (the page's) and the gap's label and scope
// names (the gateway's) are both untrusted.
import { PDF_CONFIRM_TEXT } from "../shared/pdf.ts";
import { scopeCommand } from "../shared/scope-command.ts";
import type { ScopeGap } from "../shared/types.ts";

/** The preview section's body for a PDF: what will happen, then the URL it will happen to. */
export function pdfConfirm(doc: Document, url: string): HTMLElement {
  const box = doc.createElement("div");
  box.className = "preview__pdf";
  const lead = doc.createElement("p");
  lead.textContent = PDF_CONFIRM_TEXT;
  const target = doc.createElement("p");
  target.className = "preview__value";
  target.textContent = url;
  box.append(lead, target);
  return box;
}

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
