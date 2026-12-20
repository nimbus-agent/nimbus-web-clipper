// src/shared/pdf-view.ts
// The PDF confirm, shared by the popup and the in-page panel. A pure DOM
// builder: createElement and textContent only, because the URL is the page's
// and so untrusted.
import { PDF_CONFIRM_TEXT } from "./pdf.ts";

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
