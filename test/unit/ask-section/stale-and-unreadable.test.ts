// @vitest-environment jsdom
// Stale answers, unreadable replies and the other edges of a run.

import { describe, expect, it } from "vitest";
import { createAskSection } from "../../../src/panel/ask/ask-section.ts";
import type { ExtensionRequest } from "../../../src/shared/messages.ts";
import {
  flush,
  host,
  make,
  mounted,
  PAGE,
  q,
  REPORT,
  replies,
  rereads,
  send,
  sent,
  storedRun,
  tick,
  timers,
  trusted,
  typeQuestion,
  useAskHooks,
} from "./harness.ts";

useAskHooks();

describe("review fixes", () => {
  it("a url-changed failure offers a Re-read that re-pins the panel", async () => {
    await mounted();
    replies.set("brief-panel-start", () => ({ kind: "failed", reason: "url-changed" }));
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    const button = q('[data-ask="reread"]');
    expect(button.textContent).toBe("Re-read this page");
    button.click(); // untrusted: nothing
    expect(rereads).toBe(0);
    trusted("click", button);
    expect(rereads).toBe(1);
  });

  it("a latest reply that lands after the user asked does not replace the new run", async () => {
    let answerLatest: (v: unknown) => void = () => undefined;
    replies.set(
      "brief-panel-latest",
      () =>
        new Promise((r) => {
          answerLatest = r;
        }),
    );
    replies.set("brief-panel-start", () => new Promise(() => undefined));
    make().mount();
    await flush();
    await typeQuestion("new question");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    answerLatest({ run: storedRun({ kind: "done", report: REPORT }) });
    await flush();
    expect(host.textContent).not.toContain("It adds a retry budget.");
    expect(host.textContent).toContain("Reading this page…");
  });

  it("a latest reply does not replace a question the user has started typing", async () => {
    let answerLatest: (v: unknown) => void = () => undefined;
    replies.set(
      "brief-panel-latest",
      () =>
        new Promise((r) => {
          answerLatest = r;
        }),
    );
    make().mount();
    await flush();
    const box = q<HTMLTextAreaElement>('[data-ask="question"]');
    await typeQuestion("half typed");
    answerLatest({ run: storedRun({ kind: "running" }) });
    await flush();
    expect(q<HTMLTextAreaElement>('[data-ask="question"]')).toBe(box);
    expect(box.value).toBe("half typed");
    expect(timers.filter((t) => !t.cancelled)).toEqual([]);
  });
});

describe("review fixes, round 2", () => {
  it("a poll still pending from the old page never holds up the new page's poll", async () => {
    replies.set("brief-state", () => new Promise(() => undefined));
    const section = await mounted({ run: storedRun({ kind: "running" }) });
    await tick();
    expect(sent("brief-state")).toHaveLength(1);
    section.reset();
    replies.set("brief-panel-latest", () => ({
      run: storedRun({ kind: "running" }, { id: "b2" }),
    }));
    section.mount();
    await flush();
    await tick();
    expect(sent("brief-state").map((m) => m["id"])).toEqual(["b1", "b2"]);
  });

  it("a suggestion inserts the question its button shows, even after the page's list changed", async () => {
    const page = { ...PAGE, questions: ["What are the key points?", "Anything else?"] };
    replies.set("brief-panel-latest", () => ({ run: null }));
    createAskSection(host, {
      send: send as unknown as (msg: ExtensionRequest) => Promise<unknown>,
      setTimer: () => () => undefined,
      page: () => page,
      reread: () => undefined,
    }).mount();
    await flush();
    page.questions = ["What does this change do?", "What could this change break?"];
    trusted("click", q('[data-ask="suggest"]'));
    expect(q<HTMLTextAreaElement>('[data-ask="question"]').value).toBe("What are the key points?");
  });

  it("Ask another asks for the index opt-in again", async () => {
    await mounted();
    replies.set("brief-panel-start", () => ({
      kind: "done",
      id: "b1",
      report: REPORT,
      skipped: [],
      truncated: [],
    }));
    const box = q<HTMLInputElement>('[data-ask="use-index"]');
    box.checked = true;
    trusted("change", box);
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    trusted("click", q('[data-ask="again"]'));
    expect(q<HTMLInputElement>('[data-ask="use-index"]').checked).toBe(false);
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    expect(sent("brief-panel-start").map((m) => m["useIndex"])).toEqual([true, false]);
  });

  it("announces the run's progress and its end in a status region that survives repaints", async () => {
    await mounted();
    let answer: (v: unknown) => void = () => undefined;
    replies.set(
      "brief-panel-start",
      () =>
        new Promise((r) => {
          answer = r;
        }),
    );
    const status = q('[role="status"]');
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    expect(q('[role="status"]')).toBe(status);
    expect(status.textContent).toBe("Reading this page…");
    answer({ kind: "done", id: "b1", report: REPORT, skipped: [], truncated: [] });
    await flush();
    expect(status.textContent).toBe("The answer is ready.");
  });

  it("keeps keyboard focus in the section when the Ask button it was on goes away", async () => {
    await mounted();
    replies.set("brief-panel-start", () => new Promise(() => undefined));
    await typeQuestion("why?");
    const askButton = q<HTMLButtonElement>('[data-ask="ask"]');
    askButton.focus();
    trusted("click", askButton);
    await flush();
    expect(askButton.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
    expect(host.contains(document.activeElement)).toBe(true);
  });
});

describe("unreadable replies and stale work", () => {
  const SERVER_ERROR = "Nimbus hit an error answering this — try again.";

  async function asked(startReply: unknown) {
    await mounted();
    replies.set("brief-panel-start", () => startReply);
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
  }

  it.each<[string, unknown]>([
    ["no reply at all", undefined],
    ["a reply of an unknown kind", { kind: "mystery" }],
    ["a failed reply without a reason", { kind: "failed" }],
  ])("a start answered with %s shows the server-error line", async (_name, reply) => {
    await asked(reply);
    expect(q(".nimbus-ask__error").textContent).toBe(SERVER_ERROR);
  });

  it("a rejected start send shows the server-error line", async () => {
    await mounted();
    replies.set("brief-panel-start", () => {
      throw new Error("Extension context invalidated.");
    });
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    expect(q(".nimbus-ask__error").textContent).toBe(SERVER_ERROR);
  });

  it("a failed start carries the gateway's hint through", async () => {
    await asked({ kind: "failed", reason: "disabled", hint: "Turn briefs on." });
    expect(q(".nimbus-ask__note").textContent).toBe("Turn briefs on.");
  });

  it.each<[string, unknown]>([
    ["a run that is not an object", { run: "nope" }],
    ["a phase of an unknown kind", { run: storedRun({ kind: "mystery" }) }],
    ["a failed phase without a reason", { run: storedRun({ kind: "failed" }) }],
    ["a done phase without a report", { run: storedRun({ kind: "done", report: 1 }) }],
  ])("a poll that reads %s ends with the server-error line", async (_name, reply) => {
    await asked({ kind: "running", id: "b1" });
    replies.set("brief-state", () => reply);
    await tick();
    expect(q(".nimbus-ask__error").textContent).toBe(SERVER_ERROR);
    expect(timers.filter((t) => !t.cancelled)).toEqual([]);
  });

  it("a feeding phase keeps polling", async () => {
    await asked({ kind: "running", id: "b1" });
    replies.set("brief-state", () => ({ run: storedRun({ kind: "feeding" }) }));
    await tick();
    expect(host.textContent).toContain("Your gateway is writing the answer.");
    expect(timers.filter((t) => !t.cancelled)).toHaveLength(1);
  });

  it("a tick while the previous poll is still pending sends nothing new", async () => {
    await asked({ kind: "running", id: "b1" });
    replies.set("brief-state", () => new Promise(() => undefined));
    await tick();
    await tick();
    expect(sent("brief-state")).toHaveLength(1);
  });

  it("a poll reply that lands after reset never replaces the fresh composer", async () => {
    let answer: (v: unknown) => void = () => undefined;
    const section = await mounted();
    replies.set("brief-panel-start", () => ({ kind: "running", id: "b1" }));
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    replies.set(
      "brief-state",
      () =>
        new Promise((r) => {
          answer = r;
        }),
    );
    await tick();
    section.reset();
    section.mount();
    await flush();
    answer({ run: storedRun({ kind: "done", report: REPORT }) });
    await flush();
    expect(host.textContent).not.toContain("It adds a retry budget.");
    expect(q<HTMLTextAreaElement>('[data-ask="question"]').value).toBe("");
  });

  it("a blank question is never sent, even from a trusted click", async () => {
    await mounted();
    const askButton = q('[data-ask="ask"]');
    await typeQuestion("   ");
    trusted("click", askButton);
    await flush();
    expect(sent("brief-panel-start")).toEqual([]);
  });

  it("an Ask click from a stale button while a run is going sends nothing more", async () => {
    await mounted();
    replies.set("brief-panel-start", () => new Promise(() => undefined));
    const askButton = q('[data-ask="ask"]');
    await typeQuestion("why?");
    trusted("click", askButton);
    await flush();
    trusted("click", askButton);
    await flush();
    expect(sent("brief-panel-start")).toHaveLength(1);
  });

  it("typing in a textarea that has left the page does not throw or repaint", async () => {
    await mounted();
    replies.set("brief-panel-start", () => new Promise(() => undefined));
    const box = q<HTMLTextAreaElement>('[data-ask="question"]');
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    box.value = "later";
    expect(() => trusted("input", box)).not.toThrow();
    expect(host.querySelector('[data-ask="question"]')).toBeNull();
  });

  it("a click on the question box itself does nothing", async () => {
    await mounted();
    await typeQuestion("keep me");
    trusted("click", q('[data-ask="question"]'));
    expect(q<HTMLTextAreaElement>('[data-ask="question"]').value).toBe("keep me");
    expect(sent("brief-panel-start")).toEqual([]);
  });

  it("a trusted change on something other than the index box is ignored", async () => {
    await mounted();
    const box = q<HTMLTextAreaElement>('[data-ask="question"]');
    trusted("change", box);
    const index = q<HTMLInputElement>('[data-ask="use-index"]');
    index.dataset["ask"] = "other";
    index.checked = true;
    trusted("change", index);
    expect(index.checked).toBe(true);
    index.dataset["ask"] = "use-index";
    replies.set("brief-panel-start", () => new Promise(() => undefined));
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    expect(sent("brief-panel-start")[0]?.["useIndex"]).toBe(false);
  });

  it.each<[string, unknown]>([
    ["a failed run", { run: storedRun({ kind: "failed", reason: "busy" }) }],
    ["an unreadable run", { run: storedRun({ kind: "mystery" }) }],
    ["a reply that holds no run object", { run: null }],
  ])("a latest reply of %s leaves the composer alone", async (_name, latest) => {
    await mounted(latest);
    expect(q<HTMLDetailsElement>("details").open).toBe(false);
    expect(host.querySelector('[data-ask="question"]')).not.toBeNull();
    expect(timers.filter((t) => !t.cancelled)).toEqual([]);
  });

  it("a running latest run with no id opens the section but starts no poll", async () => {
    await mounted({ run: { phase: { kind: "running" } } });
    expect(q<HTMLDetailsElement>("details").open).toBe(true);
    expect(host.textContent).not.toContain("Your gateway is writing the answer.");
    expect(timers.filter((t) => !t.cancelled)).toEqual([]);
  });

  it("a latest reply that lands after reset is dropped", async () => {
    let answerLatest: (v: unknown) => void = () => undefined;
    replies.set(
      "brief-panel-latest",
      () =>
        new Promise((r) => {
          answerLatest = r;
        }),
    );
    const section = make();
    section.mount();
    await flush();
    section.reset();
    answerLatest({ run: storedRun({ kind: "done", report: REPORT }) });
    await flush();
    expect(host.textContent).not.toContain("It adds a retry budget.");
  });
});
