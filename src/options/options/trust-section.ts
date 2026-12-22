/** The trust panel: the ledger summary, the brief disclosure log and the tag history. */

import { sendMessage } from "../../browser/runtime.ts";
import { isBriefLogEntry } from "../../shared/brief-log.ts";
import { countActions } from "../../shared/egress.ts";
import {
  type EgressWindowResponse,
  isEgressWindowSuccess,
  isTagHistoryClearResponse,
} from "../../shared/messages.ts";
import { renderBriefLog } from "../brief-log-view.ts";
import { renderLedgerSummary } from "../ledger-summary-view.ts";

/**
 * The trust panel's second half. Read-only, and it never claims verification —
 * that is an explicit action, and its result belongs on the Activity page.
 *
 * `oursCount` comes from the partition the worker computed with the stored
 * device label, so this line and the page cannot disagree about what is ours.
 */
export async function refreshLedgerSummary(): Promise<void> {
  const host = document.getElementById("trust-ledger");
  if (host === null) {
    return;
  }
  let res: EgressWindowResponse | undefined;
  try {
    res = (await sendMessage({ kind: "egress-window" })) as EgressWindowResponse | undefined;
  } catch {
    // The message channel rejected (service worker asleep or erroring). Same
    // posture as `refreshConnection`: report, never throw. An unguarded await
    // here surfaces as an unhandled rejection that fails the whole test run,
    // and in the browser would abandon the rest of the panel's render.
    renderLedgerSummary(host, { state: "error", reason: "unreachable" });
    return;
  }
  if (res !== undefined && isEgressWindowSuccess(res)) {
    const { ours } = res.partition;
    renderLedgerSummary(host, {
      state: "loaded",
      // Actions, not rows: outcome markers were split out upstream of here, and
      // `countActions` drops the other bookkeeping markers (boot, prune,
      // degraded), so this counts what the gateway DID rather than what it wrote.
      actionsShown: countActions(res.partition),
      oursCount: ours.length,
      rowsTruncated: res.rowsTruncated,
    });
    return;
  }
  // A null, a stale reply, or a response for a different request must not be read
  // as a window — `typeof res === "object"` does NOT reject null, which is how a
  // null reply used to reach `res.kind` and throw.
  const failure =
    res !== undefined &&
    typeof res === "object" &&
    res !== null &&
    (res as { kind?: unknown }).kind === "egress-window"
      ? (res as Extract<EgressWindowResponse, { ok: false }>)
      : null;
  if (failure !== null && failure.ok === false) {
    renderLedgerSummary(
      host,
      failure.scopeGap === undefined
        ? { state: "error", reason: failure.reason }
        : { state: "error", reason: failure.reason, scopeGap: failure.scopeGap },
    );
    return;
  }
  // `ok: true` that failed the guard above is malformed — reported, never read.
  renderLedgerSummary(host, { state: "error", reason: "server_error" });
}

/**
 * Paint the disclosure log from the worker's copy.
 *
 * The try/catch is REQUIRED, same rule as `refreshShortcuts`: this is
 * `void`-called from DOMContentLoaded, so a rejecting read would surface as an
 * unhandled rejection and fail the Vitest run. On a failed read the section stays
 * empty rather than claiming nothing has ever been sent — which would be the one
 * wrong thing to say here.
 */
export async function refreshBriefLog(): Promise<void> {
  const host = document.getElementById("brief-log");
  if (host === null) {
    return;
  }
  try {
    const res: unknown = await sendMessage({ kind: "brief-log" });
    const entries = (res as { entries?: unknown }).entries;
    renderBriefLog(host, Array.isArray(entries) ? entries.filter(isBriefLogEntry) : []);
  } catch {
    /* leave the section as it is — see the doc comment */
  }
}

export async function onClearBriefLog(): Promise<void> {
  try {
    await sendMessage({ kind: "brief-log-clear" });
  } catch {
    /* the refresh below still repaints from whatever the worker holds */
  }
  await refreshBriefLog();
}

export async function onForgetTags(): Promise<void> {
  const status = document.getElementById("forget-tags-status");
  if (status !== null) {
    status.textContent = "";
  }
  let cleared = false;
  try {
    const res: unknown = await sendMessage({ kind: "tag-history-clear" });
    cleared = isTagHistoryClearResponse(res) && res.ok;
  } catch {
    /* reported through the status line below */
  }
  if (status !== null) {
    status.textContent = cleared ? "Tag history cleared." : "Couldn't clear the tag history.";
  }
}
