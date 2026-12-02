// src/panel/ask/ask-view.ts
// The "Ask about this page" section's pure renderer (Phase 1.1, panel half).
//
// Pure: a view and the page in, elements out. No listeners here — the state
// machine (ask-section.ts) finds its controls by their `data-ask` attribute and
// wires them itself, so this file can be tested without a worker or a timer.
// Every gateway string goes through `textContent` (`el`, `renderBriefReport`),
// never markup.
import type { SkippedSource } from "../../background/brief-handlers.ts";
import { briefFailureText, sourceReasonText } from "../../brief/brief-failure.ts";
import { renderBriefReport } from "../../brief/brief-view.ts";
import { BRIEF_CAPS } from "../../shared/brief.ts";
import type { BriefReport } from "../../shared/brief-report.ts";
import { el } from "../../shared/dom.ts";
import { buildBriefPreview } from "../../shared/preview.ts";
import { renderPreview } from "../../shared/preview-view.ts";

export type AskView =
  | {
      readonly kind: "compose";
      readonly question: string;
      readonly useIndex: boolean;
      readonly inFlight: boolean;
    }
  | { readonly kind: "running"; readonly started: boolean }
  | { readonly kind: "done"; readonly report: BriefReport; readonly truncated: readonly string[] }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly hint?: string;
      readonly skipped?: readonly SkippedSource[];
    };

/** The page the panel is pinned to, and the questions it earns. */
export type AskPage = {
  readonly title: string;
  readonly url: string;
  readonly questions: readonly string[];
};

function button(text: string, role: string, className: string): HTMLButtonElement {
  const b = el("button", text, className);
  b.type = "button";
  b.dataset["ask"] = role;
  return b;
}

/**
 * The live preview of what Ask would send — the same consent surface the
 * brief page shows, for the one page this panel is pinned to. Exported so the
 * state machine can repaint it alone while the user types, never the textarea.
 */
export function renderAskPreview(
  doc: Document,
  page: AskPage,
  question: string,
  useIndex: boolean,
): HTMLElement {
  const box = el("div", undefined, "nimbus-ask__preview");
  box.dataset["ask"] = "preview";
  const title = page.title === "" ? page.url : page.title;
  box.append(
    renderPreview(
      doc,
      buildBriefPreview({ question, sources: [{ title, url: page.url }], useIndex }),
    ),
  );
  return box;
}

/** Ask is offered only for a question with text in it, and never twice at once. */
export function askDisabled(question: string, inFlight: boolean): boolean {
  return question.trim() === "" || inFlight;
}

function renderCompose(
  doc: Document,
  view: Extract<AskView, { kind: "compose" }>,
  page: AskPage,
): HTMLElement[] {
  const suggestions = el("div", undefined, "nimbus-ask__suggestions");
  page.questions.forEach((text, index) => {
    const b = button(text, "suggest", "nimbus-ask__suggestion");
    b.dataset["index"] = String(index);
    suggestions.append(b);
  });

  const box = el("textarea", undefined, "nimbus-ask__question");
  box.dataset["ask"] = "question";
  box.maxLength = BRIEF_CAPS.maxQuestionChars;
  box.rows = 3;
  box.value = view.question;
  box.setAttribute("aria-label", "Your question about this page");

  const indexLabel = el("label", undefined, "nimbus-ask__index");
  const indexBox = el("input");
  indexBox.type = "checkbox";
  indexBox.dataset["ask"] = "use-index";
  indexBox.checked = view.useIndex;
  indexLabel.append(
    indexBox,
    el("span", "Also search what Nimbus has indexed"),
    el(
      "span",
      "Adds up to 8 matching items from your index as extra sources. Your question is what gets searched.",
      "nimbus-ask__hint",
    ),
  );

  const ask = button("Ask", "ask", "nimbus-ask__ask");
  ask.disabled = askDisabled(view.question, view.inFlight);

  return [
    suggestions,
    box,
    indexLabel,
    renderAskPreview(doc, page, view.question, view.useIndex),
    ask,
  ];
}

function renderFailed(view: Extract<AskView, { kind: "failed" }>): HTMLElement[] {
  const out: HTMLElement[] = [el("p", briefFailureText(view.reason, "panel"), "nimbus-ask__error")];
  if (view.hint !== undefined) {
    out.push(el("p", view.hint, "nimbus-ask__note"));
  }
  const skipped = view.skipped ?? [];
  if (skipped.length > 0) {
    const list = el("ul", undefined, "nimbus-ask__skipped");
    for (const s of skipped) {
      list.append(el("li", `${s.title} — ${sourceReasonText(s.reason)}`));
    }
    out.push(list);
  }
  if (view.reason === "url-changed") {
    out.push(button("Re-read this page", "reread", "nimbus-ask__reread"));
  }
  out.push(button("Ask again", "again", "nimbus-ask__again"));
  return out;
}

/** The section's inner content for `view`. The `<details>` around it is the state machine's. */
export function renderAsk(doc: Document, view: AskView, page: AskPage): HTMLElement {
  const root = el("div", undefined, "nimbus-ask__content");
  if (view.kind === "compose") {
    root.append(...renderCompose(doc, view, page));
  } else if (view.kind === "running") {
    root.append(
      el(
        "p",
        view.started ? "Your gateway is writing the answer." : "Reading this page…",
        "nimbus-ask__status",
      ),
    );
  } else if (view.kind === "done") {
    const report = el("div", undefined, "nimbus-ask__report");
    renderBriefReport(report, view.report, { skipped: [], truncated: view.truncated, save: false });
    root.append(report, button("Ask another", "again", "nimbus-ask__again"));
  } else {
    root.append(...renderFailed(view));
  }
  return root;
}
