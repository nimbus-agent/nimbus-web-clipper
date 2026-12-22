// The offline queue and the pairing itself: list, retry, remove, status, discovery, unpair.
import {
  isConnectionStatusRequest,
  isDiscoverRequest,
  isQueueListRequest,
  isQueueRemoveRequest,
  isQueueRetryRequest,
  isUnpairRequest,
  type QueueResponse,
} from "../../shared/messages.ts";
import { getQueue, updateQueue } from "../clip-queue-store.ts";
import { clearConnection, getConnection } from "../connection-store.ts";
import { probeHealth } from "../gateway-client.ts";
import {
  handleConnectionStatus,
  handleDiscover,
  handleQueueList,
  handleQueueRemove,
  handleQueueRetry,
  handleUnpair,
} from "../handlers.ts";
import { flushQueue } from "../queue-flush.ts";
import { flushDeps } from "./clip-deps.ts";
import { clearRunsAndBumpGeneration } from "./polling.ts";
import { syncQueueState } from "./queue-sync.ts";
import { answers, type RoutesFor } from "./routing.ts";

/**
 * A queue MUTATION (retry, remove) is answered only once the toolbar badge and
 * the flush alarm have been reconciled with it, via `syncQueueState`. Any
 * failure — the mutation's or the reconcile's — answers an empty queue, as the
 * list read does.
 */
async function afterQueueSync(mutation: Promise<QueueResponse>): Promise<QueueResponse> {
  const res = await mutation;
  await syncQueueState();
  return res;
}

const emptyQueue = (): QueueResponse => ({ kind: "queue", items: [] });

export const queueRoutes: RoutesFor<
  "queue-list" | "queue-retry" | "queue-remove" | "connection-status" | "discover" | "unpair"
> = {
  "queue-list": answers(isQueueListRequest, () => handleQueueList({ getQueue }), emptyQueue),
  "queue-retry": answers(
    isQueueRetryRequest,
    (message) =>
      afterQueueSync(
        handleQueueRetry(
          { flush: (opts) => flushQueue(flushDeps, opts).then(() => undefined), getQueue },
          message,
        ),
      ),
    emptyQueue,
  ),
  "queue-remove": answers(
    isQueueRemoveRequest,
    (message) => afterQueueSync(handleQueueRemove({ updateQueue }, message)),
    emptyQueue,
  ),
  "connection-status": answers(
    isConnectionStatusRequest,
    () =>
      handleConnectionStatus({
        getConnection,
        getQueueDepth: async () => (await getQueue()).length,
        probeReachable: (origin) => probeHealth(origin),
      }),
    () => ({ kind: "connection", paired: false }),
  ),
  discover: answers(
    isDiscoverRequest,
    () => handleDiscover({ probeReachable: (origin) => probeHealth(origin) }),
    // A discovery failure is "we did not find one", never an error state —
    // the manual URL field is the fallback and it is always present.
    () => ({ kind: "discover", origin: null }),
  ),
  unpair: answers(
    isUnpairRequest,
    () => handleUnpair({ clearConnection, clearRuns: clearRunsAndBumpGeneration }),
    () => ({ kind: "connection", paired: false }),
  ),
};
