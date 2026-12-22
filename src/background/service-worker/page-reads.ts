/** What resolving a page needs, bound to its real implementations. */

import { fetchAgentRoster } from "../agents-capability.ts";
import { getConnection } from "../connection-store.ts";
import { readConnectorHealth as storeReadConnectorHealth } from "../connector-health-store.ts";
import { getConnectors, resolveFile, resolveItem } from "../gateway-client.ts";
import { getOrigins } from "../origin-store.ts";

// Bound here for the same reason `readConnectorHealth` is: `fetchAgentRoster` takes a
// deps object with its own `doFetch`, and `handleResolve`'s (and `handleAgentRun`'s)
// dep takes (origin, token). This is the one place the real implementation is wired.
export const readAgentRoster = (origin: string, token: string) =>
  fetchAgentRoster({ origin, token, doFetch: fetch });

// `readConnectorHealth` (connector-health-store.ts) takes `(deps, origin, nowMs)`;
// `handleResolve`'s dep takes the origin alone. This is the one place the store's
// own deps and the clock are bound, so a handler test can inject a one-argument
// fake and never has to know the store exists.
const readConnectorHealth = (origin: string) =>
  storeReadConnectorHealth({ getConnectors }, origin, Date.now());

/** What resolving a page needs, for the panel's `resolve` and the ambient cue alike. */
export const resolveDeps = {
  getConnection,
  getOrigins,
  resolveItem,
  resolveFile,
  readConnectorHealth,
  readAgentRoster,
};
