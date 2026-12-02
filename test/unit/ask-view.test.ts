// @vitest-environment jsdom
// test/unit/ask-view.test.ts
import { describe, expect, it } from "vitest";
import { briefFailureText, sourceReasonText } from "../../src/brief/brief-failure.ts";
import { type AskView, renderAsk } from "../../src/panel/ask/ask-view.ts";
import { BRIEF_CAPS } from "../../src/shared/brief.ts";
import type { BriefReport } from "../../src/shared/brief-report.ts";
import { INDEX_NOTICE } from "../../src/shared/preview.ts";

const PAGE = {
  title: "Add retry budget",
  url: "https://github.com/acme/web/pull/482",
  questions: ["What does this change do?", "What could this change break?"],
};

const REPORT: BriefReport = {
  summary: "It adds a retry budget.",
  findings: [],
  conflicts: [],
  gaps: [],
  synthesis: { model: "llama3", remote: false },
};

function compose(over: Partial<Extract<AskView, { kind: "compose" }>> = {}): AskView {
  return { kind: "compose", question: "", useIndex: false, inFlight: false, ...over };
}

function q<T extends HTMLElement = HTMLElement>(root: HTMLElement, sel: string): T {
  const found = root.querySelector<T>(sel);
  if (found === null) throw new Error(`missing ${sel}`);
  return found;
}

describe("renderAsk — compose", () => {
  it("offers the page's two questions as suggestion buttons", () => {
    const root = renderAsk(document, compose(), PAGE);
    const suggestions = [...root.querySelectorAll<HTMLButtonElement>('[data-ask="suggest"]')];
    expect(suggestions.map((b) => b.textContent)).toEqual(PAGE.questions);
    expect(suggestions.map((b) => b.dataset["index"])).toEqual(["0", "1"]);
  });

  it("caps the textarea at the gateway's question limit and shows the question", () => {
    const root = renderAsk(document, compose({ question: "why?" }), PAGE);
    const box = q<HTMLTextAreaElement>(root, '[data-ask="question"]');
    expect(box.maxLength).toBe(BRIEF_CAPS.maxQuestionChars);
    expect(box.value).toBe("why?");
  });

  it("labels the index checkbox and mirrors useIndex", () => {
    const off = renderAsk(document, compose(), PAGE);
    const box = q<HTMLInputElement>(off, '[data-ask="use-index"]');
    expect(box.checked).toBe(false);
    expect(box.closest("label")?.textContent).toContain("Also search what Nimbus has indexed");
    const on = renderAsk(document, compose({ useIndex: true }), PAGE);
    expect(q<HTMLInputElement>(on, '[data-ask="use-index"]').checked).toBe(true);
  });

  it("disables Ask for a blank question and while a start is in flight", () => {
    const blank = renderAsk(document, compose({ question: "  " }), PAGE);
    expect(q<HTMLButtonElement>(blank, '[data-ask="ask"]').disabled).toBe(true);
    const busy = renderAsk(document, compose({ question: "q", inFlight: true }), PAGE);
    expect(q<HTMLButtonElement>(busy, '[data-ask="ask"]').disabled).toBe(true);
    const ready = renderAsk(document, compose({ question: "q" }), PAGE);
    expect(q<HTMLButtonElement>(ready, '[data-ask="ask"]').disabled).toBe(false);
  });

  it("previews this page by title, or by url when the title is empty", () => {
    const titled = renderAsk(document, compose({ question: "q" }), PAGE);
    expect(q(titled, '[data-ask="preview"]').textContent).toContain(PAGE.title);
    const untitled = renderAsk(document, compose({ question: "q" }), { ...PAGE, title: "" });
    expect(q(untitled, '[data-ask="preview"]').textContent).toContain(PAGE.url);
  });

  it("shows the index notice only when index search is on", () => {
    const off = renderAsk(document, compose({ question: "q" }), PAGE);
    const on = renderAsk(document, compose({ question: "q", useIndex: true }), PAGE);
    const offText = q(off, '[data-ask="preview"]').textContent ?? "";
    const onText = q(on, '[data-ask="preview"]').textContent ?? "";
    expect(onText).toContain(INDEX_NOTICE);
    expect(offText).not.toContain(INDEX_NOTICE);
  });
});

describe("renderAsk — running", () => {
  it("says it is reading the page before the run starts", () => {
    const root = renderAsk(document, { kind: "running", started: false }, PAGE);
    expect(root.textContent).toContain("Reading this page…");
  });

  it("says the gateway is writing once the run started", () => {
    const root = renderAsk(document, { kind: "running", started: true }, PAGE);
    expect(root.textContent).toContain("Your gateway is writing the answer.");
  });
});

describe("renderAsk — done", () => {
  it("renders the report without Save, and offers another question", () => {
    const root = renderAsk(document, { kind: "done", report: REPORT, truncated: ["X"] }, PAGE);
    expect(root.textContent).toContain("It adds a retry budget.");
    expect(root.textContent).toContain("Shortened to fit: X.");
    expect(root.querySelector("#save-brief")).toBeNull();
    expect(q(root, '[data-ask="again"]').textContent).toBe("Ask another");
  });
});

describe("renderAsk — failed", () => {
  it("names the failure in the panel's words, the hint, each unread page, and Ask again", () => {
    const root = renderAsk(
      document,
      {
        kind: "failed",
        reason: "no_sources_captured",
        hint: "the gateway's hint",
        skipped: [{ title: "Page A", reason: "restricted" }],
      },
      PAGE,
    );
    const text = root.textContent ?? "";
    expect(text).toContain(briefFailureText("no_sources_captured", "panel"));
    expect(text).toContain("the gateway's hint");
    expect(text).toContain("Page A");
    expect(text).toContain(sourceReasonText("restricted"));
    expect(q(root, '[data-ask="again"]').textContent).toBe("Ask again");
  });

  it("uses the panel's own no_sources copy", () => {
    const root = renderAsk(document, { kind: "failed", reason: "no_sources" }, PAGE);
    expect(root.textContent).toContain(briefFailureText("no_sources", "panel"));
  });
});
