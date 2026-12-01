/** @vitest-environment jsdom */
import { describe, expect, test } from "vitest";
import { renderJanitorFindings } from "../../src/panel/findings/janitor-view.ts";
import type { JanitorFindings } from "../../src/shared/findings.ts";

function findings(over: Partial<JanitorFindings> = {}): JanitorFindings {
  return {
    kind: "janitor",
    query: { idleDays: 14 },
    idle: false,
    proposalSuppressed: false,
    peersClear: 0,
    peersTouched: [],
    ...over,
  };
}

const headline = (root: HTMLElement): string =>
  root.querySelector(".nimbus-findings__verdict")?.textContent ?? "";

describe("renderJanitorFindings", () => {
  test("no teammate has mentioned it: a hint, never a go-ahead", () => {
    const root = renderJanitorFindings(document, findings({ idle: true, peersClear: 3 }), false);
    expect(headline(root)).toBe("No teammate has mentioned it lately.");
    const text = root.textContent ?? "";
    expect(text).toContain(
      "None of the 3 teammates asked has it in their Nimbus in the last 14 days.",
    );
    expect(text).toContain("not your own or the cloud");
    expect(text).toContain("this extension never changes anything");
  });

  test("speaks in the singular for one teammate and one day", () => {
    const root = renderJanitorFindings(
      document,
      findings({ idle: true, peersClear: 1, query: { idleDays: 1 } }),
      false,
    );
    expect(root.textContent).toContain(
      "The one teammate asked hasn't had it in their Nimbus in the last 1 day.",
    );
  });

  test("uses the window the gateway reported, not a fixed one", () => {
    const root = renderJanitorFindings(
      document,
      findings({ idle: true, peersClear: 2, query: { idleDays: 30 } }),
      false,
    );
    expect(root.textContent).toContain("in the last 30 days");
  });

  test("still in use: who, and how recently", () => {
    const root = renderJanitorFindings(
      document,
      findings({
        peersTouched: [
          { who: "Ada", lastSeenDaysAgo: 0 },
          { who: "Grace", lastSeenDaysAgo: 1 },
          { who: "Linus", lastSeenDaysAgo: 5 },
          { who: null, lastSeenDaysAgo: null },
        ],
      }),
      false,
    );
    expect(headline(root)).toBe("Still in use.");
    const rows = [...root.querySelectorAll(".nimbus-findings__item")].map((r) => r.textContent);
    expect(rows).toEqual([
      "Ada · today",
      "Grace · 1 day ago",
      "Linus · 5 days ago",
      "A paired teammate · recently",
    ]);
  });

  // An inconsistent brief must never read as "nobody uses it".
  test("a touch outranks an idle flag", () => {
    const root = renderJanitorFindings(
      document,
      findings({ idle: true, peersTouched: [{ who: "Ada", lastSeenDaysAgo: 2 }] }),
      false,
    );
    expect(headline(root)).toBe("Still in use.");
  });

  test("can't tell when not every teammate could be asked", () => {
    const root = renderJanitorFindings(
      document,
      findings({ proposalSuppressed: true, peersClear: 1 }),
      true,
    );
    expect(headline(root)).toBe("Can't tell.");
    expect(root.textContent).toContain(
      "Not every teammate could be asked, so Nimbus won't call it unused.",
    );
  });

  test("can't tell, and says no teammate could be asked, when nothing else explains it", () => {
    const root = renderJanitorFindings(document, findings(), false);
    expect(headline(root)).toBe("Can't tell.");
    expect(root.textContent).toContain("No teammate could be asked.");
  });

  // The gateway's real zero-peer answer: proposalSuppressed with nobody clear, and
  // the "no paired peers" gap. "Not every teammate" would imply some were asked.
  test("with no teammate answering, leaves the explanation to the gaps", () => {
    const root = renderJanitorFindings(
      document,
      findings({ proposalSuppressed: true, peersClear: 0 }),
      true,
    );
    expect(headline(root)).toBe("Can't tell.");
    expect(root.textContent).not.toContain("Not every teammate");
    expect(root.textContent).not.toContain("No teammate could be asked.");
  });

  test("renders no link and no verdict that reads as an action", () => {
    for (const f of [
      findings({ idle: true, peersClear: 2 }),
      findings({ peersTouched: [{ who: "Ada", lastSeenDaysAgo: 1 }] }),
      findings({ proposalSuppressed: true }),
    ]) {
      const root = renderJanitorFindings(document, f, false);
      expect(root.querySelector("a")).toBeNull();
      expect(headline(root)).not.toMatch(/delete|idle\b/i);
    }
  });

  test("treats markup in a name as text", () => {
    const root = renderJanitorFindings(
      document,
      findings({ peersTouched: [{ who: "<img src=x>", lastSeenDaysAgo: 1 }] }),
      false,
    );
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain("<img src=x>");
  });
});
