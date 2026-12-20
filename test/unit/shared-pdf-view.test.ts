// @vitest-environment jsdom
// test/unit/shared-pdf-view.test.ts
import { describe, expect, test } from "vitest";
import { PDF_CONFIRM_TEXT } from "../../src/shared/pdf.ts";
import { pdfConfirm } from "../../src/shared/pdf-view.ts";

describe("pdfConfirm", () => {
  test("states what will happen and shows the URL", () => {
    const el = pdfConfirm(document, "https://example.com/a.pdf");
    expect(el.textContent).toContain(PDF_CONFIRM_TEXT);
    expect(el.textContent).toContain("https://example.com/a.pdf");
  });

  test("renders a hostile URL as text, never as markup", () => {
    const url = 'https://example.com/<img src=x onerror="alert(1)">.pdf';
    const el = pdfConfirm(document, url);
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toContain(url);
  });
});
