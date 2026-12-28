/** What an agent lane says when its run failed or was refused, and whether it offers a Re-run. */

import { paragraph } from "../../shared/dom.ts";
import type { AgentError, LaneState } from "../../shared/types.ts";
import { actionButton, appendScopeGuidance } from "./elements.ts";

/** A reason whose whole body is one fixed sentence, with or without a Re-run. */
interface Refusal {
  readonly text: string;
  readonly rerun: boolean;
}

// Keyed by every reason but the two that carry something of their own, so a new
// `AgentError` member without a row here fails to typecheck instead of drawing a
// blank lane.
const REFUSALS: Record<Exclude<AgentError, "insufficient_scope" | "agent_failed">, Refusal> = {
  // This is a LIVE gap, not a leftover: `resolveForAgent` (handlers.ts) reads
  // the connection itself and short-circuits with its own `not_paired` the
  // moment there is none, so this reason is PRODUCED by the user being
  // unpaired right now. Reachable because the panel's header resolved while a
  // pairing existed and the pairing went away afterwards (unpaired in Options,
  // storage cleared) — the lane's run or poll is the first thing to find out.
  //
  // A cached `not_paired` from an EARLIER pairing exists in the store (the
  // worker's poll writes one when it wakes with no connection), but it cannot
  // realistically surface: `handleAgentRun` re-invokes on any `failed` state
  // rather than replaying it, and `handleAgentState` only reaches the cache
  // when a connection exists — which would mean re-pairing inside the panel's
  // ~1s poll gap. So there is exactly one state to be true about, and one
  // string for it.
  //
  // It keeps a Re-run button, unlike the other refusal reasons below, because
  // the remedy is on another surface but the retry is HERE: once the user
  // pairs in Options, `handleAgentRun`'s cache short-circuit covers only
  // `running`/`done` (Task 6), so this Re-run genuinely re-invokes and now
  // succeeds. The copy names pairing first so the button is never the whole
  // instruction.
  not_paired: {
    text: "Nimbus isn't paired with this browser. Pair in Options, then re-run.",
    rerun: true,
  },
  unauthorized: { text: "Nimbus rejected this pairing. Re-pair in Options.", rerun: false },
  // A claim about the GATEWAY (404: unknown agent, or no agents surface at
  // all) — never reused for `not_resolved`, which is a condition of the page.
  unsupported: { text: "This Nimbus gateway can't run agents yet.", rerun: false },
  // A condition of the PAGE (unrecognised, or a resolve miss/ambiguous
  // answer) — never reused for `unsupported`, which blames the gateway.
  //
  // When is this visible? Lanes render ONLY under a `resolved` header
  // (panel-in-page/), so this reason always appears beneath a header that
  // names a single item — yet `handleAgentRun`/`handleAgentState` re-resolve
  // the page themselves, later and independently, and that second answer
  // disagreed: the item was re-indexed or removed, the resolve now comes back
  // ambiguous or a miss, or the recogniser gate now rejects the URL (a
  // recognised surface removed in Options since the panel opened).
  //
  // The wording must therefore hold for all THREE sub-cases `resolveForAgent`
  // collapses into this reason (see handlers.ts): unrecognised,
  // not-indexed/unresolvable, and AMBIGUOUS. On an ambiguous re-resolve the
  // page IS indexed — under several items — so "Nimbus hasn't indexed this
  // page yet." would be false, and it would contradict the resolved header
  // still on screen above. Do not "clarify" this back to an
  // indexed/not-indexed claim; say only what is true in all three cases.
  not_resolved: { text: "Nimbus couldn't pin this page to one indexed item.", rerun: false },
  // A term lane asked to run with no term. The panel materialises a term lane
  // only once a term exists, so this is not reachable from this UI — it is the
  // honest answer to a forged or stale message, and it says what is missing
  // rather than blaming the page as `not_resolved` would.
  //
  // No Re-run: the button would re-send the same term-less request. The remedy
  // is a selection, which is not a control this lane can offer.
  no_term: { text: "Select a word or phrase first — this lane needs one.", rerun: false },
  // The resource lane's `no_term`: unreachable from this UI (the lane runs only a
  // ready ref), the honest answer to a forged or stale message. No Re-run, for
  // the same reason — the remedy is a selection.
  no_resource: { text: "Select a resource id first — this lane needs one.", rerun: false },
  stale: { text: "This run is gone — re-run it.", rerun: true },
  unreachable: { text: "Couldn't connect to Nimbus.", rerun: true },
  // The CALL failed here — distinct from `agent_failed`, where the call
  // succeeded and the agent itself could not answer.
  server_error: { text: "Nimbus had an error running this lane.", rerun: true },
};

function rerunButton(doc: Document, onRerun: (() => void) | undefined): HTMLButtonElement {
  return actionButton(doc, "nimbus-related__action", "Re-run", () => onRerun?.());
}

/**
 * Renders the `failed` lane body — one sentence per `AgentError` reason. See the
 * header comment on `renderLaneBody` (lane.ts) for which five reasons get a
 * working Re-run button and why the other six deliberately do not; `not_paired`
 * is the one that comment calls out by name.
 */
export function renderFailedLaneBody(
  doc: Document,
  box: HTMLElement,
  state: Extract<LaneState, { kind: "failed" }>,
  onRerun?: () => void,
): void {
  if (state.reason === "insufficient_scope") {
    appendScopeGuidance(doc, box, "This pairing can't run agents yet.", state.scopeGap ?? null);
    return;
  }
  if (state.reason !== "agent_failed") {
    // `isAgentStateResponse` (messages.ts) validates `reason` against
    // `AGENT_ERRORS` before this function sees a `LaneState`, so a missing row
    // should be unreachable. If that guard ever grew a hole, this draws nothing
    // rather than a raw reason code.
    const refusal: Refusal | undefined = REFUSALS[state.reason];
    if (refusal === undefined) {
      return;
    }
    box.append(paragraph(doc, "nimbus-related__status", refusal.text));
    if (refusal.rerun) {
      box.append(rerunButton(doc, onRerun));
    }
    return;
  }
  // The run reached the agent and it could not answer — the CALL succeeded, so
  // this must not read like `server_error`.
  box.append(paragraph(doc, "nimbus-related__status", "The agent couldn't finish this run."));
  if (state.detail !== undefined) {
    // textContent, never parsed — this is free text from the gateway, same
    // no-parsing rule as the brief (lane.ts), and for the same reason.
    box.append(paragraph(doc, "nimbus-related__status", state.detail));
  }
  box.append(rerunButton(doc, onRerun));
}
