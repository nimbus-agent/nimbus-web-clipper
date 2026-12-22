// Follows one running question: reads the worker's STORED run on a timer until it
// settles, then shows it.
import { isObject } from "../../shared/is-object.ts";
import { failed, outcomeOf } from "./ask-replies.ts";
import type { AskSectionDeps } from "./ask-section.ts";
import type { AskView } from "./ask-view.ts";

/** The local read of the worker's stored run — not a gateway poll. */
export const ASK_POLL_MS = 1_000;

export function createRunPoller(deps: {
  send: AskSectionDeps["send"];
  setTimer: AskSectionDeps["setTimer"];
  /** The section's reply ticket: a reply taken under an older one is dropped. */
  seq: () => number;
  show: (next: AskView) => void;
}) {
  let cancelPoll: (() => void) | null = null;
  /**
   * The poll in flight, by identity — not a boolean: a superseded poll's late
   * `finally` must not release a newer run's latch, and `stop()` drops it so a
   * poll that never settles cannot hold the next run's first tick.
   */
  let pollInFlight: object | null = null;

  function stop(): void {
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
    if (mine !== deps.seq()) {
      return;
    }
    if (!isObject(reply) || !("run" in reply)) {
      stop();
      deps.show(failed("server_error"));
      return;
    }
    if (reply["run"] === null) {
      stop();
      deps.show(failed("expired"));
      return;
    }
    const outcome = outcomeOf(reply["run"]);
    if (outcome === null) {
      stop();
      deps.show(failed("server_error"));
      return;
    }
    if (outcome.kind !== "running") {
      stop();
      deps.show(outcome.view);
    }
  }

  function start(id: string): void {
    stop();
    const mine = deps.seq();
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

  return { start, stop };
}
