/** The deps of the gateway reads the extension's pages and panel ask for: ledger, deploy, pre-review, incident. */

import { getConnection } from "../connection-store.ts";
import { fetchServiceResolution } from "../deploy-client.ts";
import type { DeployDeps } from "../deploy-handlers.ts";
import { listEgress, proveEgressWindow, verifyEgress } from "../egress-client.ts";
import type { EgressDeps } from "../egress-handlers.ts";
import { getIncidentRecord } from "../incident-client.ts";
import type { IncidentDeps } from "../incident-handlers.ts";
import { isIncidentsHintDismissed, setIncidentsHintDismissed } from "../incidents-hint-pref.ts";
import { getOrigins } from "../origin-store.ts";
import { postPrereview } from "../prereview-client.ts";
import type { PrereviewDeps } from "../prereview-handlers.ts";
import { isPrereviewHintDismissed, setPrereviewHintDismissed } from "../prereview-pref.ts";
import { dropBinding, getBindings, putBinding } from "../service-binding-store.ts";

/**
 * The egress-ledger reads. No writer, deliberately — see egress-handlers.ts.
 */
export const egressDeps: EgressDeps = {
  getConnection,
  listEgress,
  verifyEgress,
  proveEgressWindow,
};

// Two of the three deploy reads are unauthenticated (public read-only table);
// `resolveService` is a bearer read under the `resolve` scope, which is why the
// whole connection is injected rather than an origin.
export const deployDeps: DeployDeps = {
  getConnection,
  getBindings,
  putBinding,
  dropBinding,
  resolveService: fetchServiceResolution,
  doFetch: fetch,
};

// The pre-review read (N8.1): a bearer call under the `prereview` scope, so the
// whole connection is injected, plus the configured origins the handler
// re-recognises the page against.
export const prereviewDeps: PrereviewDeps = {
  getConnection,
  getOrigins,
  isHintDismissed: isPrereviewHintDismissed,
  setHintDismissed: setPrereviewHintDismissed,
  post: postPrereview,
  doFetch: fetch,
};

// The incident-record read (N8.2): a bearer call under the `incidents` scope,
// the same shape as `prereviewDeps` above.
export const incidentDeps: IncidentDeps = {
  getConnection,
  getOrigins,
  isHintDismissed: isIncidentsHintDismissed,
  setHintDismissed: setIncidentsHintDismissed,
  get: getIncidentRecord,
  doFetch: fetch,
};
