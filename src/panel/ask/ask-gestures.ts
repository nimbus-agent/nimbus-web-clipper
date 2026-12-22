// The section's listeners, and the one rule they hold: only the user's own input
// changes what will be sent.
import { type AskPage, type AskView, askDisabled, renderAskPreview } from "./ask-view.ts";

/** What the user has typed and chosen. Held here, never read back from the DOM. */
export interface AskDraft {
  question: string;
  useIndex: boolean;
}

/** The compose view for a draft. */
export function composing(draft: AskDraft): AskView {
  return { kind: "compose", question: draft.question, useIndex: draft.useIndex, inFlight: false };
}

export function listenForGestures(
  host: HTMLElement,
  section: {
    draft: AskDraft;
    /** The part of the section that is repainted. */
    content: HTMLElement;
    page: () => AskPage;
    show: (next: AskView) => void;
    ask: () => Promise<void>;
    reread: () => void;
  },
): void {
  const { draft, content, page, show, ask, reread } = section;

  /** Typing repaints Ask and the preview only — never the textarea itself. */
  function onQuestionInput(box: HTMLTextAreaElement): void {
    draft.question = box.value;
    const askButton = content.querySelector<HTMLButtonElement>('[data-ask="ask"]');
    if (askButton !== null) {
      askButton.disabled = askDisabled(draft.question, false);
    }
    content
      .querySelector('[data-ask="preview"]')
      ?.replaceWith(
        renderAskPreview(content.ownerDocument, page(), draft.question, draft.useIndex),
      );
  }

  function onClick(event: Event): void {
    const target = event.target;
    if (!event.isTrusted || !(target instanceof HTMLElement)) {
      return;
    }
    const role = target.closest<HTMLElement>("[data-ask]");
    const kind = role?.dataset["ask"];
    if (kind === "suggest") {
      // The words on the button, not an index into the page's list now: a
      // header that lands later can change that list under a painted button.
      draft.question = role?.textContent ?? draft.question;
      show(composing(draft));
      content.querySelector<HTMLTextAreaElement>('[data-ask="question"]')?.focus();
    } else if (kind === "ask") {
      ask().catch(() => undefined);
    } else if (kind === "reread") {
      reread();
    } else if (kind === "again") {
      // Index search is opted into per question, never carried to the next.
      draft.useIndex = false;
      show(composing(draft));
    }
  }

  function onChange(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.dataset["ask"] !== "use-index") {
      return;
    }
    if (!event.isTrusted) {
      // Reverted from the closure: the box must never show a choice Ask will not send.
      target.checked = draft.useIndex;
      return;
    }
    draft.useIndex = target.checked;
    content
      .querySelector('[data-ask="preview"]')
      ?.replaceWith(
        renderAskPreview(content.ownerDocument, page(), draft.question, draft.useIndex),
      );
  }

  function onInput(event: Event): void {
    const target = event.target;
    if (
      event.isTrusted &&
      target instanceof HTMLTextAreaElement &&
      target.dataset["ask"] === "question"
    ) {
      onQuestionInput(target);
    }
  }

  host.addEventListener("click", onClick);
  host.addEventListener("change", onChange);
  host.addEventListener("input", onInput);
  for (const type of ["keydown", "keyup", "keypress"]) {
    host.addEventListener(type, (event) => {
      event.stopPropagation();
    });
  }
}
