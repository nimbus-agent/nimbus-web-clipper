// @vitest-environment jsdom
// Finding the gateway, the disclosure log panel and forgetting tag history.

import "../../../src/options/options.ts";
import { describe, expect, test } from "vitest";
import {
  bootOptions,
  bootWithReplies,
  button,
  el,
  FIXTURE,
  flush,
  freshChrome,
  harness,
  input,
  unpaired,
  useOptionsHooks,
} from "./harness.ts";

useOptionsHooks();
describe("discover()", () => {
  test("fills the gateway URL field with what the worker found", async () => {
    // The whole point of the button: the user should not have to know the port.
    await bootWithReplies({ discover: { kind: "discover", origin: "http://127.0.0.1:7474" } });
    input("origin").value = "";

    button("discover").click();
    await flush();

    expect(input("origin").value).toBe("http://127.0.0.1:7474");
    expect(el("discover-status").textContent).toContain("http://127.0.0.1:7474");
  });

  test("a miss leaves the field alone and says where to go instead", async () => {
    // Overwriting a URL the user typed with nothing would destroy their input
    // to report a failure.
    await bootWithReplies({ discover: { kind: "discover", origin: null } });
    input("origin").value = "http://127.0.0.1:9999";

    button("discover").click();
    await flush();

    expect(input("origin").value).toBe("http://127.0.0.1:9999");
    expect(el("discover-status").textContent).toContain("No gateway found");
  });

  test("a reply for a DIFFERENT request is never read as a discovery", async () => {
    // `sendMessage` is typed `unknown` at the seam, so a stale or mismatched
    // reply must not reach `res.origin` — which on a connection reply is the
    // paired gateway, i.e. exactly the wrong answer rendered confidently.
    await bootWithReplies({
      discover: { kind: "connection", paired: true, origin: "http://evil" },
    });
    input("origin").value = "";

    button("discover").click();
    await flush();

    expect(input("origin").value).toBe("");
    expect(el("discover-status").textContent).toBe("Unexpected response.");
  });

  test("a rejected message channel recovers the status rather than sticking on Looking…", async () => {
    freshChrome();
    harness.sendMessage.mockImplementation(async (m: unknown) => {
      if ((m as { kind?: string }).kind === "discover") {
        throw new Error("worker asleep");
      }
      return unpaired;
    });
    await bootOptions();

    button("discover").click();
    await flush();

    expect(el("discover-status").textContent).toContain("Couldn't reach the extension");
  });
});

describe("the disclosure log panel", () => {
  const entry = {
    runId: "r1",
    at: Date.UTC(2026, 5, 27, 12, 0, 0),
    question: "what changed in auth",
    sourceCount: 2,
    truncatedCount: 0,
    model: "llama3",
    remote: false,
  };

  test("renders the entries the worker holds", async () => {
    await bootWithReplies({ "brief-log": { kind: "brief-log", entries: [entry] } });
    expect(el("brief-log").textContent).toContain("what changed in auth");
  });

  test("drops an entry that fails the guard rather than rendering a half-entry", async () => {
    // Storage is external input. A malformed entry rendered as blanks would
    // claim an egress happened without saying what left.
    await bootWithReplies({
      "brief-log": { kind: "brief-log", entries: [entry, { runId: 7 }, null] },
    });
    expect(el("brief-log").querySelectorAll(".brief-log li")).toHaveLength(1);
  });

  test("a reply with no entries array renders the empty state, not a crash", async () => {
    await bootWithReplies({ "brief-log": { kind: "brief-log" } });
    expect(el("brief-log").textContent).toContain("No research briefs have been run");
  });

  test("a rejected read leaves the section as it was", async () => {
    // On a failed read the section must not claim nothing has ever been sent —
    // which would be the one wrong thing to say here.
    freshChrome();
    harness.sendMessage.mockImplementation(async (m: unknown) => {
      if ((m as { kind?: string }).kind === "brief-log") {
        throw new Error("worker asleep");
      }
      return unpaired;
    });
    document.body.innerHTML = `${FIXTURE}<div id="brief-log">held over</div>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();

    expect(el("brief-log").textContent).toBe("held over");
  });

  test("Clear empties the list through the worker, then repaints from it", async () => {
    let cleared = false;
    freshChrome();
    harness.sendMessage.mockImplementation(async (m: unknown) => {
      const kind = (m as { kind?: string }).kind;
      if (kind === "brief-log-clear") {
        cleared = true;
        return { kind: "brief-log-clear", ok: true };
      }
      if (kind === "brief-log") {
        return { kind: "brief-log", entries: cleared ? [] : [entry] };
      }
      return unpaired;
    });
    document.body.innerHTML = `${FIXTURE}<div id="brief-log"></div>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
    expect(el("brief-log").textContent).toContain("what changed in auth");

    button("clear-brief-log").click();
    await flush();

    expect(cleared).toBe(true);
    expect(el("brief-log").textContent).toContain("No research briefs have been run");
  });

  test("a failed clear still repaints from whatever the worker holds", async () => {
    freshChrome();
    harness.sendMessage.mockImplementation(async (m: unknown) => {
      const kind = (m as { kind?: string }).kind;
      if (kind === "brief-log-clear") {
        throw new Error("worker asleep");
      }
      if (kind === "brief-log") {
        return { kind: "brief-log", entries: [entry] };
      }
      return unpaired;
    });
    document.body.innerHTML = `${FIXTURE}<div id="brief-log"></div>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();

    const readsBefore = harness.sendMessage.mock.calls.filter(
      (c) => (c[0] as { kind?: string }).kind === "brief-log",
    ).length;

    button("clear-brief-log").click();
    await flush();

    // The repaint is what proves the failure did not abandon the panel: the
    // entry still being on screen would also be true of a handler that did
    // nothing at all.
    const readsAfter = harness.sendMessage.mock.calls.filter(
      (c) => (c[0] as { kind?: string }).kind === "brief-log",
    ).length;
    expect(readsAfter).toBeGreaterThan(readsBefore);
    expect(el("brief-log").textContent).toContain("what changed in auth");
  });
});

describe("Forget tag history", () => {
  async function bootForget(reply: (kind: string) => unknown): Promise<void> {
    freshChrome();
    harness.sendMessage.mockImplementation(async (m: unknown) => {
      const kind = (m as { kind?: string }).kind ?? "";
      return kind === "tag-history-clear" ? reply(kind) : unpaired;
    });
    document.body.innerHTML = `${FIXTURE}<button id="forget-tags" type="button">Forget tag history</button><output id="forget-tags-status"></output>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
  }

  test("a successful clear says so", async () => {
    await bootForget(() => ({ kind: "tag-history-clear", ok: true }));
    button("forget-tags").click();
    await flush();
    expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "tag-history-clear" });
    expect(el("forget-tags-status").textContent).toBe("Tag history cleared.");
  });

  test("a refused clear (ok: false) says it could not", async () => {
    await bootForget(() => ({ kind: "tag-history-clear", ok: false }));
    button("forget-tags").click();
    await flush();
    expect(el("forget-tags-status").textContent).toBe("Couldn't clear the tag history.");
  });

  test("a rejected message says it could not", async () => {
    await bootForget(() => {
      throw new Error("worker asleep");
    });
    button("forget-tags").click();
    await flush();
    expect(el("forget-tags-status").textContent).toBe("Couldn't clear the tag history.");
  });

  test("a malformed reply says it could not", async () => {
    await bootForget(() => "nope");
    button("forget-tags").click();
    await flush();
    expect(el("forget-tags-status").textContent).toBe("Couldn't clear the tag history.");
  });

  test("a reply without the clear kind says it could not", async () => {
    await bootForget(() => ({ ok: true }));
    button("forget-tags").click();
    await flush();
    expect(el("forget-tags-status").textContent).toBe("Couldn't clear the tag history.");
  });

  test("the previous status is cleared while a later attempt is in flight", async () => {
    let release: (v: unknown) => void = () => undefined;
    let first = true;
    await bootForget(() => {
      if (first) {
        first = false;
        return { kind: "tag-history-clear", ok: true };
      }
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    button("forget-tags").click();
    await flush();
    expect(el("forget-tags-status").textContent).toBe("Tag history cleared.");

    button("forget-tags").click();
    await flush();
    expect(el("forget-tags-status").textContent).toBe("");
    release({ kind: "tag-history-clear", ok: true });
    await flush();
    expect(el("forget-tags-status").textContent).toBe("Tag history cleared.");
  });
});
