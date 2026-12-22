// src/panel/ask/ask-section.ts
// "Ask about this page" inside the panel (Phase 1.1, panel half): the state
// machine behind the view in ask-view.ts.
//
// It talks to the worker through an injected `send` and polls through an
// injected `setTimer`, so it runs in a unit test with neither. The worker owns
// the gateway poll; this polls the worker's STORED run (`brief-state`), a local
// read, once a second.
//
// Three rules carry the weight here:
// - REAL GESTURES ONLY. The question and the index choice live in the draft,
//   never read back from the DOM, and change only on `event.isTrusted`. A host
//   page script that sets `.checked`, calls `.click()` or dispatches events
//   cannot turn index search on, fill the question or send.
// - LATE REPLIES ARE DROPPED. `seq` is bumped by `reset()` and `stop()`; every
//   reply checks it, so an answer about the page the panel left never paints.
// - KEYS STAY HERE. keydown/keyup/keypress stop at the host, so typing a
//   question never fires the host page's single-key shortcuts.
import { el } from "../../shared/dom.ts";
import { isObject } from "../../shared/is-object.ts";
import type { ExtensionRequest } from "../../shared/messages.ts";
import { type AskDraft, composing, listenForGestures } from "./ask-gestures.ts";
import { ASK_POLL_MS, createRunPoller } from "./ask-poll.ts";
import { announcement, outcomeOf, startOutcome } from "./ask-replies.ts";
import { type AskPage, type AskView, askDisabled, renderAsk } from "./ask-view.ts";

export { ASK_POLL_MS };

export interface AskSectionDeps {
  readonly send: (msg: ExtensionRequest) => Promise<unknown>;
  /** Start a repeating timer; returns its cancel. */
  readonly setTimer: (fn: () => void, ms: number) => () => void;
  /** The pinned page, read fresh at every use (a re-read changes it). */
  readonly page: () => AskPage;
  /**
   * Re-pin the panel to the tab's current page. Offered on `url-changed`: the
   * worker compares exact URLs, so a sub-tab or an anchor on the SAME item
   * refuses the ask — and the panel, judging by item, shows no moved-on notice
   * of its own to re-read from.
   */
  readonly reread: () => void;
}

export interface AskSection {
  /** Build the section and pick up this page's latest panel run, if any. */
  mount(): void;
  /** Forget everything — a re-read moved the panel to another page. */
  reset(): void;
  /** Stop for good — the panel is closing. */
  stop(): void;
}

export function createAskSection(host: HTMLElement, deps: AskSectionDeps): AskSection {
  const doc = host.ownerDocument;
  const draft: AskDraft = { question: "", useIndex: false };
  let view: AskView = { kind: "compose", question: "", useIndex: false, inFlight: false };
  let seq = 0;
  const details = el("details", undefined, "nimbus-ask");
  const summary = el("summary", "Ask about this page", "nimbus-ask__summary");
  const content = el("div");
  // Where keyboard focus lands when the control it was on is repainted away.
  content.tabIndex = -1;
  // Outside `content`, so a repaint never replaces it: a screen reader hears
  // the run start and end without the whole answer being read out as it lands.
  const live = el("p", undefined, "nimbus-ask__live");
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  details.append(summary, content, live);

  const poller = createRunPoller({
    send: deps.send,
    setTimer: deps.setTimer,
    seq: () => seq,
    show,
  });

  function paint(): void {
    content.replaceChildren(renderAsk(doc, view, deps.page()));
  }

  function show(next: AskView): void {
    const root = host.getRootNode() as Document | ShadowRoot;
    const hadFocus = root.activeElement !== null && content.contains(root.activeElement);
    view = next;
    paint();
    live.textContent = announcement(next);
    if (hadFocus && !content.contains(root.activeElement)) {
      content.focus();
    }
  }

  async function ask(): Promise<void> {
    const text = draft.question.trim();
    if (view.kind !== "compose" || askDisabled(text, false)) {
      return;
    }
    const mine = seq;
    show({ kind: "running", started: false });
    let reply: unknown;
    try {
      reply = await deps.send({
        kind: "brief-panel-start",
        question: text,
        useIndex: draft.useIndex,
        pageUrl: deps.page().url,
      });
    } catch {
      reply = undefined;
    }
    if (mine !== seq) {
      return;
    }
    const next = startOutcome(reply);
    show(next.view);
    if (next.pollId !== undefined) {
      poller.start(next.pollId);
    }
  }

  function applyLatest(reply: unknown): void {
    // The user got there first — a run they started, or a question they are
    // typing. A remembered answer must never replace either.
    if (view.kind !== "compose" || draft.question.trim() !== "") {
      return;
    }
    if (!isObject(reply) || !isObject(reply["run"])) {
      return;
    }
    const run = reply["run"];
    const outcome = outcomeOf(run);
    if (outcome === null || outcome.kind === "failed") {
      return;
    }
    details.open = true;
    if (outcome.kind === "done") {
      show(outcome.view);
      return;
    }
    if (typeof run["id"] === "string") {
      show({ kind: "running", started: true });
      poller.start(run["id"]);
    }
  }

  listenForGestures(host, {
    draft,
    content,
    page: deps.page,
    show,
    ask,
    reread: deps.reread,
  });

  return {
    mount() {
      poller.stop();
      view = composing(draft);
      details.open = false;
      paint();
      host.replaceChildren(details);
      const mine = seq;
      deps
        .send({ kind: "brief-panel-latest", pageUrl: deps.page().url })
        .then((reply) => {
          if (mine === seq) {
            applyLatest(reply);
          }
        })
        .catch(() => undefined);
    },
    reset() {
      seq += 1;
      poller.stop();
      draft.question = "";
      draft.useIndex = false;
      view = composing(draft);
      // Gone until the next mount(), like the first mount's wait for a header:
      // anything typed into the old page's section would be repainted away.
      details.open = false;
      host.replaceChildren();
    },
    stop() {
      seq += 1;
      poller.stop();
    },
  };
}
