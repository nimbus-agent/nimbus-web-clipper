// "Ask about this page" as the panel holds it: what the section is told about
// the pinned page, and when it is mounted.
import { sendMessage } from "../../browser/runtime.ts";
import { pageQuestions } from "../../shared/brief.ts";
import { createAskSection } from "../ask/ask-section.ts";
import type { PagePin } from "./page-pin.ts";

export function createPanelAsk(host: HTMLElement, page: PagePin, reread: () => Promise<void>) {
  /**
   * "Ask about this page" (Phase 1.1), in its own permanent host. Mounted once
   * the header has landed — on every header arm, because pairedness and the
   * `briefs` scope cannot be known before asking — and reset by `reread()`.
   */
  const section = createAskSection(host, {
    send: sendMessage,
    setTimer: (fn, ms) => {
      const timer = setInterval(fn, ms);
      return () => {
        clearInterval(timer);
      };
    },
    page: () => ({
      url: page.url,
      title: page.title,
      questions: pageQuestions(page.recognition),
    }),
    reread: () => {
      reread().catch(() => undefined);
    },
  });
  let askMounted = false;
  /**
   * Mount the ask section the first time a header lands for this page — never
   * once the panel has closed: a resolve that settles after teardown would
   * otherwise start a poll on a detached panel (`closed`'s doc comment).
   */
  function mountAskOnce(): void {
    if (!askMounted && !page.closed) {
      askMounted = true;
      section.mount();
    }
  }

  return {
    mountOnce: mountAskOnce,
    /** For a re-read: the old page's question and run belong to the old page; the
     *  section mounts again, for this one, once the re-read's header lands. */
    reset(): void {
      section.reset();
      askMounted = false;
    },
    stop(): void {
      section.stop();
    },
  };
}
