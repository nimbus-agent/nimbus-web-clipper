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
// - REAL GESTURES ONLY. The question and the index choice live in this closure,
//   never read back from the DOM, and change only on `event.isTrusted`. A host
//   page script that sets `.checked`, calls `.click()` or dispatches events
//   cannot turn index search on, fill the question or send.
// - LATE REPLIES ARE DROPPED. `seq` is bumped by `reset()` and `stop()`; every
//   reply checks it, so an answer about the page the panel left never paints.
// - KEYS STAY HERE. keydown/keyup/keypress stop at the host, so typing a
//   question never fires the host page's single-key shortcuts.
import { isBriefReport } from "../../shared/brief-report.ts";
import { el } from "../../shared/dom.ts";
import { isObject } from "../../shared/is-object.ts";
import type { ExtensionRequest } from "../../shared/messages.ts";
import {
  type AskPage,
  type AskView,
  askDisabled,
  renderAsk,
  renderAskPreview,
} from "./ask-view.ts";

/** The local read of the worker's stored run — not a gateway poll. */
export const ASK_POLL_MS = 1_000;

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

/** What a stored run says, narrowed from the worker's reply. */
type RunOutcome =
  | { readonly kind: "running" }
  | { readonly kind: "done"; readonly view: AskView }
  | { readonly kind: "failed"; readonly view: AskView };

function failed(reason: string): AskView {
  return { kind: "failed", reason };
}

function truncatedOf(run: Record<string, unknown>): readonly string[] {
  const t = run["truncated"];
  return Array.isArray(t) ? t.filter((x): x is string => typeof x === "string") : [];
}

/** A `{ run }` reply's run, as an outcome. `null` for anything unreadable. */
function outcomeOf(run: unknown): RunOutcome | null {
  if (!isObject(run) || !isObject(run["phase"])) {
    return null;
  }
  const phase = run["phase"];
  if (phase["kind"] === "running" || phase["kind"] === "feeding") {
    return { kind: "running" };
  }
  if (phase["kind"] === "done" && isBriefReport(phase["report"])) {
    return {
      kind: "done",
      view: { kind: "done", report: phase["report"], truncated: truncatedOf(run) },
    };
  }
  if (phase["kind"] === "failed" && typeof phase["reason"] === "string") {
    return { kind: "failed", view: failed(phase["reason"]) };
  }
  return null;
}

/** What the status region says for a view; empty while composing. */
function announcement(view: AskView): string {
  if (view.kind === "running") {
    return view.started ? "Your gateway is writing the answer." : "Reading this page…";
  }
  if (view.kind === "done") {
    return "The answer is ready.";
  }
  return view.kind === "failed" ? "The question couldn't be answered." : "";
}

function skippedOf(v: unknown): readonly { title: string; reason: string }[] {
  if (!Array.isArray(v)) {
    return [];
  }
  return v.filter(
    (s): s is { title: string; reason: string } =>
      isObject(s) && typeof s["title"] === "string" && typeof s["reason"] === "string",
  );
}

/** A start reply (a `BriefState`), as the view to show and the run to poll. */
function startOutcome(reply: unknown): { view: AskView; pollId?: string } {
  if (!isObject(reply)) {
    return { view: failed("server_error") };
  }
  if (reply["kind"] === "running" && typeof reply["id"] === "string") {
    return { view: { kind: "running", started: true }, pollId: reply["id"] };
  }
  if (reply["kind"] === "done" && isBriefReport(reply["report"])) {
    return { view: { kind: "done", report: reply["report"], truncated: truncatedOf(reply) } };
  }
  if (reply["kind"] === "failed" && typeof reply["reason"] === "string") {
    const skipped = skippedOf(reply["skipped"]);
    const hint = reply["hint"];
    return {
      view: {
        kind: "failed",
        reason: reply["reason"],
        ...(typeof hint === "string" ? { hint } : {}),
        ...(skipped.length === 0 ? {} : { skipped }),
      },
    };
  }
  return { view: failed("server_error") };
}

export function createAskSection(host: HTMLElement, deps: AskSectionDeps): AskSection {
  const doc = host.ownerDocument;
  let question = "";
  let useIndex = false;
  let view: AskView = { kind: "compose", question: "", useIndex: false, inFlight: false };
  let seq = 0;
  let cancelPoll: (() => void) | null = null;
  /**
   * The poll in flight, by identity — not a boolean: a superseded poll's late
   * `finally` must not release a newer run's latch, and `stopPolling()` drops it
   * so a poll that never settles cannot hold the next run's first tick.
   */
  let pollInFlight: object | null = null;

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

  function compose(): AskView {
    return { kind: "compose", question, useIndex, inFlight: false };
  }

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

  function stopPolling(): void {
    cancelPoll?.();
    cancelPoll = null;
    pollInFlight = null;
  }

  async function pollOnce(id: string, mine: number): Promise<void> {
    let reply: unknown;
    try {
      reply = await deps.send({ kind: "brief-state", id });
    } catch {
      reply = undefined;
    }
    if (mine !== seq) {
      return;
    }
    if (!isObject(reply) || !("run" in reply)) {
      stopPolling();
      show(failed("server_error"));
      return;
    }
    if (reply["run"] === null) {
      stopPolling();
      show(failed("expired"));
      return;
    }
    const outcome = outcomeOf(reply["run"]);
    if (outcome === null) {
      stopPolling();
      show(failed("server_error"));
      return;
    }
    if (outcome.kind !== "running") {
      stopPolling();
      show(outcome.view);
    }
  }

  function startPolling(id: string): void {
    stopPolling();
    const mine = seq;
    cancelPoll = deps.setTimer(() => {
      if (pollInFlight !== null) {
        return;
      }
      const token = {};
      pollInFlight = token;
      // pollOnce catches its own send failure; nothing awaits a timer tick.
      void pollOnce(id, mine).finally(() => {
        if (pollInFlight === token) {
          pollInFlight = null;
        }
      });
    }, ASK_POLL_MS);
  }

  async function ask(): Promise<void> {
    const text = question.trim();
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
        useIndex,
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
      startPolling(next.pollId);
    }
  }

  /** Typing repaints Ask and the preview only — never the textarea itself. */
  function onQuestionInput(box: HTMLTextAreaElement): void {
    question = box.value;
    const askButton = content.querySelector<HTMLButtonElement>('[data-ask="ask"]');
    if (askButton !== null) {
      askButton.disabled = askDisabled(question, false);
    }
    content
      .querySelector('[data-ask="preview"]')
      ?.replaceWith(renderAskPreview(doc, deps.page(), question, useIndex));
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
      question = role?.textContent ?? question;
      show(compose());
      content.querySelector<HTMLTextAreaElement>('[data-ask="question"]')?.focus();
    } else if (kind === "ask") {
      ask().catch(() => undefined);
    } else if (kind === "reread") {
      deps.reread();
    } else if (kind === "again") {
      // Index search is opted into per question, never carried to the next.
      useIndex = false;
      show(compose());
    }
  }

  function onChange(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.dataset["ask"] !== "use-index") {
      return;
    }
    if (!event.isTrusted) {
      // Reverted from the closure: the box must never show a choice Ask will not send.
      target.checked = useIndex;
      return;
    }
    useIndex = target.checked;
    content
      .querySelector('[data-ask="preview"]')
      ?.replaceWith(renderAskPreview(doc, deps.page(), question, useIndex));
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

  function applyLatest(reply: unknown): void {
    // The user got there first — a run they started, or a question they are
    // typing. A remembered answer must never replace either.
    if (view.kind !== "compose" || question.trim() !== "") {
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
      startPolling(run["id"]);
    }
  }

  return {
    mount() {
      stopPolling();
      view = compose();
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
      stopPolling();
      question = "";
      useIndex = false;
      view = compose();
      // Gone until the next mount(), like the first mount's wait for a header:
      // anything typed into the old page's section would be repainted away.
      details.open = false;
      host.replaceChildren();
    },
    stop() {
      seq += 1;
      stopPolling();
    },
  };
}
