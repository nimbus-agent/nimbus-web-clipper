// The incident-record handlers (N8.2): pure decision logic with injected deps,
// the direct sibling of prereview-handlers.ts. Nothing here touches chrome.*.

import type {
  IncidentRequest,
  IncidentResponse,
  IncidentsHintDismissResponse,
} from "../shared/messages.ts";
import { recognise } from "../shared/recognise/index.ts";
import type { ConfiguredOrigin, Connection } from "../shared/types.ts";
import { withLabel } from "./http-json.ts";
import type { getIncidentRecord, IncidentClientResult } from "./incident-client.ts";

export interface IncidentDeps {
  readonly getConnection: () => Promise<Connection | null>;
  /** The same configured-origin read `handleResolve` uses. */
  readonly getOrigins: () => Promise<readonly ConfiguredOrigin[]>;
  readonly isHintDismissed: () => Promise<boolean>;
  readonly setHintDismissed: (on: boolean) => Promise<void>;
  readonly get: typeof getIncidentRecord;
  readonly doFetch: typeof fetch;
}

/**
 * Ask the gateway for the incident record of the page in `req`.
 *
 * The page URL is RE-RECOGNISED here rather than trusted: it arrives from a
 * content script, and only an `incident` recognition reaches the gateway —
 * anything else is `not_an_incident_page` with no request. What is sent is the
 * recogniser's `resolveUrl`, never the raw page URL.
 *
 * The scope hint's dismissal does NOT skip the request: a token granted
 * `incidents` since the dismissal must start answering without the user
 * un-dismissing anything. Dismissal only rides back on the refusal, for the
 * panel to decide whether to render it.
 */
export async function handleIncident(
  req: IncidentRequest,
  deps: IncidentDeps,
): Promise<IncidentResponse> {
  const recognition = recognise(req.pageUrl, await deps.getOrigins());
  if (!recognition.ok || recognition.kind !== "incident") {
    return { kind: "incident", ok: false, reason: "not_an_incident_page" };
  }
  const conn = await deps.getConnection();
  if (conn === null) {
    return { kind: "incident", ok: false, reason: "unpaired" };
  }
  const res = await deps
    .get(conn.origin, conn.token, recognition.resolveUrl, deps.doFetch)
    .catch((): IncidentClientResult => ({ ok: false, reason: "server_error" }));
  if (res.ok) {
    return { kind: "incident", ok: true, record: res.record };
  }
  if (res.reason === "miss") {
    return { kind: "incident", ok: false, reason: "miss", miss: res.miss };
  }
  if (res.reason === "insufficient_scope") {
    const gap = withLabel(conn.label, res.scopeGap);
    return {
      kind: "incident",
      ok: false,
      reason: "insufficient_scope",
      // An unreadable pref shows the hint — the fail-safe — never server_error.
      dismissed: await deps.isHintDismissed().catch(() => false),
      // `exactOptionalPropertyTypes`: absent, never an explicit `undefined`.
      ...(gap === undefined ? {} : { scopeGap: gap }),
    };
  }
  // A 401 lands here as `unauthorized`; the worker's `wrapRespond` notices it on
  // the way out and marks the pairing stale, as for every other route.
  return { kind: "incident", ok: false, reason: res.reason };
}

/**
 * Hide the scope hint from now on. The incident request itself is unaffected.
 * A failed write is `ok: false`, never a rejection: nothing was saved, so the
 * hint shows again next time.
 */
export async function handleIncidentsHintDismiss(
  deps: IncidentDeps,
): Promise<IncidentsHintDismissResponse> {
  try {
    await deps.setHintDismissed(true);
    return { kind: "incidents-hint-dismiss", ok: true };
  } catch {
    return { kind: "incidents-hint-dismiss", ok: false };
  }
}
