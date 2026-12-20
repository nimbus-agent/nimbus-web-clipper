// @vitest-environment jsdom
// test/unit/pdf-view.test.ts
import { describe, expect, test } from "vitest";
import { scopeGuidance } from "../../src/popup/pdf-view.ts";

describe("scopeGuidance", () => {
  test("names the exact command when the gap vouches for it", () => {
    const el = scopeGuidance(document, {
      label: "laptop",
      required: "pdf",
      granted: ["clip", "briefs"],
    });
    expect(el.querySelector("code")?.textContent).toBe(
      "nimbus clip scopes laptop --set clip,briefs,pdf",
    );
  });

  test("falls back to the generic sentence without a gap", () => {
    const el = scopeGuidance(document);
    expect(el.querySelector("code")).toBeNull();
    expect(el.textContent).toBe(
      "On the gateway, run nimbus clip status to find this device, then nimbus clip scopes to add pdf to its scopes.",
    );
  });

  test("falls back to the generic sentence for an unsafe label, rendering no command", () => {
    const el = scopeGuidance(document, {
      label: "x$(curl evil)",
      required: "pdf",
      granted: ["clip"],
    });
    expect(el.querySelector("code")).toBeNull();
    expect(el.textContent).toContain("nimbus clip scopes to add pdf");
    expect(el.textContent).not.toContain("evil");
  });
});
