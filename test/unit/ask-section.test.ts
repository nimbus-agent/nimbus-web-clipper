// @vitest-environment jsdom
// test/unit/ask-section.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAskSection } from "../../src/panel/ask/ask-section.ts";
import type { BriefReport } from "../../src/shared/brief-report.ts";
import type { ExtensionRequest } from "../../src/shared/messages.ts";

const PAGE_URL = "https://github.com/acme/web/pull/482";
const PAGE = {
  url: PAGE_URL,
  title: "Add retry budget",
  questions: ["What does this change do?", "What could this change break?"],
};
const REPORT: BriefReport = {
  summary: "It adds a retry budget.",
  findings: [],
  conflicts: [],
  gaps: [],
  synthesis: { model: "llama3", remote: false },
};

function storedRun(phase: unknown, extra: Record<string, unknown> = {}) {
  return {
    id: "b1",
    question: "q",
    declared: [{ url: PAGE_URL, title: "T" }],
    phase,
    expiresAtMs: 1,
    surface: "panel",
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Trusted events. `isTrusted` is [Unforgeable] — jsdom stamps `false` on every
// dispatched event — so, as the palette's tests do, the section's listeners on
// its host are recorded and invoked with a hand-built event carrying
// `isTrusted: true`. Untrusted events are dispatched for real.
// ---------------------------------------------------------------------------
type Listener = (event: Event) => void;

let host: HTMLElement;
let outside: HTMLElement;
let listeners: Map<string, Listener[]>;
let send: ReturnType<typeof vi.fn>;
let replies: Map<string, (msg: Record<string, unknown>) => unknown>;
let timers: Array<{ fn: () => void; ms: number; cancelled: boolean }>;
let rereads: number;

function trusted(type: string, target: Element): void {
  const event = {
    type,
    target,
    isTrusted: true,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
  } as unknown as Event;
  for (const l of listeners.get(type) ?? []) {
    l(event);
  }
}

function q<T extends HTMLElement = HTMLElement>(sel: string): T {
  const found = host.querySelector<T>(sel);
  if (found === null) throw new Error(`missing ${sel}`);
  return found;
}

function sent(kind: string): Array<Record<string, unknown>> {
  return send.mock.calls
    .map((c) => c[0] as Record<string, unknown>)
    .filter((m) => m["kind"] === kind);
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

/** Fires every live timer once, as one interval tick. */
async function tick(): Promise<void> {
  for (const t of timers.filter((x) => !x.cancelled)) {
    t.fn();
  }
  await flush();
}

function make() {
  return createAskSection(host, {
    send: send as unknown as (msg: ExtensionRequest) => Promise<unknown>,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return () => {
        t.cancelled = true;
      };
    },
    page: () => PAGE,
    reread: () => {
      rereads += 1;
    },
  });
}

async function mounted(latest: unknown = { run: null }) {
  replies.set("brief-panel-latest", () => latest);
  const section = make();
  section.mount();
  await flush();
  return section;
}

async function typeQuestion(text: string): Promise<void> {
  const box = q<HTMLTextAreaElement>('[data-ask="question"]');
  box.value = text;
  trusted("input", box);
  await flush();
}

beforeEach(() => {
  document.body.replaceChildren();
  outside = document.createElement("div");
  host = document.createElement("div");
  outside.append(host);
  document.body.append(outside);
  listeners = new Map();
  const add = host.addEventListener.bind(host);
  vi.spyOn(host, "addEventListener").mockImplementation((type, listener, options) => {
    if (typeof listener === "function") {
      listeners.set(type, [...(listeners.get(type) ?? []), listener as Listener]);
    }
    add(type, listener, options);
  });
  replies = new Map();
  timers = [];
  rereads = 0;
  send = vi.fn(async (msg: Record<string, unknown>) => {
    const reply = replies.get(String(msg["kind"]));
    return reply === undefined ? undefined : reply(msg);
  });
});

describe("mount", () => {
  it("builds a collapsed section and asks once for this page's latest run", async () => {
    await mounted();
    const details = q<HTMLDetailsElement>("details");
    expect(details.open).toBe(false);
    expect(sent("brief-panel-latest")).toEqual([{ kind: "brief-panel-latest", pageUrl: PAGE_URL }]);
    expect(host.querySelector('[data-ask="question"]')).not.toBeNull();
  });

  it("reopens on a running run and polls it", async () => {
    await mounted({ run: storedRun({ kind: "running" }) });
    expect(q<HTMLDetailsElement>("details").open).toBe(true);
    expect(host.textContent).toContain("Your gateway is writing the answer.");
    replies.set("brief-state", () => ({ run: storedRun({ kind: "running" }) }));
    await tick();
    expect(sent("brief-state")).toEqual([{ kind: "brief-state", id: "b1" }]);
  });

  it("reopens on a finished run's report", async () => {
    await mounted({ run: storedRun({ kind: "done", report: REPORT }) });
    expect(q<HTMLDetailsElement>("details").open).toBe(true);
    expect(host.textContent).toContain("It adds a retry budget.");
  });
});

describe("composing", () => {
  it("a trusted suggestion click fills the question and sends nothing", async () => {
    await mounted();
    trusted("click", q('[data-ask="suggest"][data-index="1"]'));
    expect(q<HTMLTextAreaElement>('[data-ask="question"]').value).toBe(PAGE.questions[1]);
    expect(sent("brief-panel-start")).toEqual([]);
  });

  it("an untrusted suggestion click does nothing", async () => {
    await mounted();
    q('[data-ask="suggest"][data-index="0"]').click();
    expect(q<HTMLTextAreaElement>('[data-ask="question"]').value).toBe("");
  });

  it("a trusted Ask sends the trimmed question about the pinned page, index off", async () => {
    await mounted();
    replies.set("brief-panel-start", () => new Promise(() => undefined));
    await typeQuestion("  why?  ");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    expect(sent("brief-panel-start")).toEqual([
      { kind: "brief-panel-start", question: "why?", useIndex: false, pageUrl: PAGE_URL },
    ]);
    // In flight: there is no Ask to press again.
    expect(host.querySelector('[data-ask="ask"]')).toBeNull();
    expect(host.textContent).toContain("Reading this page…");
  });

  it("an untrusted Ask sends nothing", async () => {
    await mounted();
    await typeQuestion("why?");
    q('[data-ask="ask"]').click();
    await flush();
    expect(sent("brief-panel-start")).toEqual([]);
  });

  it("typing updates Ask and the preview without rebuilding the textarea", async () => {
    await mounted();
    const box = q<HTMLTextAreaElement>('[data-ask="question"]');
    expect(q<HTMLButtonElement>('[data-ask="ask"]').disabled).toBe(true);
    await typeQuestion("why?");
    expect(q<HTMLTextAreaElement>('[data-ask="question"]')).toBe(box);
    expect(q<HTMLButtonElement>('[data-ask="ask"]').disabled).toBe(false);
    expect(q('[data-ask="preview"]').textContent).toContain("why?");
  });
});

describe("index search", () => {
  it("an untrusted change reverts the box, and Ask still sends useIndex false", async () => {
    await mounted();
    replies.set("brief-panel-start", () => new Promise(() => undefined));
    const box = q<HTMLInputElement>('[data-ask="use-index"]');
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    expect(q<HTMLInputElement>('[data-ask="use-index"]').checked).toBe(false);
    q<HTMLInputElement>('[data-ask="use-index"]').checked = true; // set, with no event at all
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    expect(sent("brief-panel-start")[0]?.["useIndex"]).toBe(false);
  });

  it("a trusted change turns it on for this ask", async () => {
    await mounted();
    replies.set("brief-panel-start", () => new Promise(() => undefined));
    const box = q<HTMLInputElement>('[data-ask="use-index"]');
    box.checked = true;
    trusted("change", box);
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    expect(sent("brief-panel-start")[0]?.["useIndex"]).toBe(true);
  });
});

describe("a run", () => {
  async function asked(startReply: unknown) {
    const section = await mounted();
    replies.set("brief-panel-start", () => startReply);
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    return section;
  }

  it("polls brief-state every second until done, then stops", async () => {
    await asked({ kind: "running", id: "b1" });
    expect(timers.at(-1)?.ms).toBe(1_000);
    replies.set("brief-state", () => ({ run: storedRun({ kind: "running" }) }));
    await tick();
    expect(host.textContent).toContain("Your gateway is writing the answer.");
    replies.set("brief-state", () => ({
      run: storedRun({ kind: "done", report: REPORT }, { truncated: ["T"] }),
    }));
    await tick();
    expect(host.textContent).toContain("It adds a retry budget.");
    expect(host.textContent).toContain("Shortened to fit: T.");
    const polls = sent("brief-state").length;
    await tick();
    expect(sent("brief-state")).toHaveLength(polls);
  });

  it("a failed phase renders the failure", async () => {
    await asked({ kind: "running", id: "b1" });
    replies.set("brief-state", () => ({ run: storedRun({ kind: "failed", reason: "busy" }) }));
    await tick();
    expect(host.textContent?.toLowerCase()).toContain("three briefs");
    expect(q('[data-ask="again"]').textContent).toBe("Ask again");
  });

  it.each<[string, () => unknown]>([
    ["a vanished run", () => ({ run: null })],
    ["a reply that is not a run", () => ({ kind: "failed", reason: "server_error" })],
    [
      "a rejected send",
      () => {
        throw new Error("Extension context invalidated.");
      },
    ],
  ])("%s ends the poll with a failure line", async (_name, reply) => {
    await asked({ kind: "running", id: "b1" });
    replies.set("brief-state", reply);
    await tick();
    expect(host.querySelector(".nimbus-ask__error")).not.toBeNull();
    expect(q('[data-ask="again"]').textContent).toBe("Ask again");
    const polls = sent("brief-state").length;
    await tick();
    expect(sent("brief-state")).toHaveLength(polls);
  });

  it("a failed start shows its reason and the pages it could not read", async () => {
    await asked({
      kind: "failed",
      reason: "no_sources_captured",
      skipped: [{ title: "Page A", reason: "empty" }],
    });
    expect(host.textContent).toContain("couldn't be read");
    expect(host.textContent).toContain("Page A");
  });

  it("a start answered done renders the report at once", async () => {
    await asked({ kind: "done", id: "b1", report: REPORT, skipped: [], truncated: [] });
    expect(host.textContent).toContain("It adds a retry budget.");
    expect(timers.filter((t) => !t.cancelled)).toEqual([]);
  });

  it("Ask another returns to the composer with the question kept", async () => {
    await asked({ kind: "done", id: "b1", report: REPORT, skipped: [], truncated: [] });
    trusted("click", q('[data-ask="again"]'));
    expect(q<HTMLTextAreaElement>('[data-ask="question"]').value).toBe("why?");
  });
});

describe("lifetime", () => {
  it("reset drops a late start reply and shows an empty composer", async () => {
    let answer: (v: unknown) => void = () => undefined;
    const section = await mounted();
    replies.set(
      "brief-panel-start",
      () =>
        new Promise((r) => {
          answer = r;
        }),
    );
    await typeQuestion("why?");
    trusted("click", q('[data-ask="ask"]'));
    await flush();
    section.reset();
    answer({ kind: "done", id: "b1", report: REPORT, skipped: [], truncated: [] });
    await flush();
    expect(host.textContent).not.toContain("It adds a retry budget.");
    section.mount();
    await flush();
    expect(q<HTMLTextAreaElement>('[data-ask="question"]').value).toBe("");
  });

  it("stop cancels the poll; nothing more is sent", async () => {
    const section = await mounted({ run: storedRun({ kind: "running" }) });
    section.stop();
    const before = send.mock.calls.length;
    await tick();
    expect(send.mock.calls).toHaveLength(before);
  });

  it("keys typed in the section never reach the page", async () => {
    await mounted();
    const seen: string[] = [];
    for (const type of ["keydown", "keyup", "keypress"]) {
      outside.addEventListener(type, () => seen.push(type));
    }
    const box = q<HTMLTextAreaElement>('[data-ask="question"]');
    for (const type of ["keydown", "keyup", "keypress"]) {
      box.dispatchEvent(new KeyboardEvent(type, { key: "j", bubbles: true }));
    }
    expect(seen).toEqual([]);
  });

  it("reset leaves nothing to type into until the section mounts again", async () => {
    const section = await mounted();
    section.reset();
    expect(host.querySelector("textarea")).toBeNull();
  });
});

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
