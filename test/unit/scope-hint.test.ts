// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderScopeHint } from "../../src/panel/scope-hint.ts";

const gap = { label: "my-laptop", required: "incidents", granted: ["clip", "resolve"] };

describe("renderScopeHint", () => {
  it("shows the lead line", () => {
    const el = renderScopeHint(document, {
      lead: "Incidents need a grant.",
      scope: "incidents",
      onDismiss: vi.fn(),
    });
    expect(el.textContent).toContain("Incidents need a grant.");
  });

  it("builds the pasteable command from a safe-label gap", () => {
    const el = renderScopeHint(document, {
      lead: "x",
      scope: "incidents",
      gap,
      onDismiss: vi.fn(),
    });
    const code = el.querySelector("code");
    expect(code?.textContent).toContain("nimbus clip scopes my-laptop");
    expect(code?.textContent).toContain("incidents");
  });

  it.each([
    ["no gap", undefined],
    ["an unsafe label", { ...gap, label: "a; rm -rf /" }],
  ])("gives generic guidance for %s, with no command", (_n, g) => {
    const el = renderScopeHint(document, {
      lead: "x",
      scope: "incidents",
      ...(g === undefined ? {} : { gap: g }),
      onDismiss: vi.fn(),
    });
    expect(el.querySelector("code")).toBeNull();
    expect(el.querySelector("details")?.textContent).toContain("nimbus clip scopes");
    expect(el.querySelector("details")?.textContent).toContain("incidents");
  });

  it("calls onDismiss from the button", () => {
    const onDismiss = vi.fn();
    const el = renderScopeHint(document, { lead: "x", scope: "prereview", onDismiss });
    const btn = el.querySelector("button");
    expect(btn?.textContent).toBe("Don't show this again");
    btn?.click();
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
