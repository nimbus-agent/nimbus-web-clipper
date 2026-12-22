/** The offline queue, the pairing's status, discovery and unpair. */

import { DISCOVERY_CANDIDATES, type ProbeResult, pickReachable } from "../../shared/discovery.ts";
import type {
  ConnectionResponse,
  DiscoverResponse,
  QueueRemoveRequest,
  QueueResponse,
  QueueRetryRequest,
} from "../../shared/messages.ts";
import { type QueuedClip, removeFromQueue, toView } from "../../shared/queue.ts";
import type { Connection } from "../../shared/types.ts";

export interface QueueListDeps {
  readonly getQueue: () => Promise<QueuedClip[]>;
}

export async function handleQueueList(deps: QueueListDeps): Promise<QueueResponse> {
  const q = await deps.getQueue();
  return { kind: "queue", items: q.map(toView) };
}

export interface QueueRetryDeps {
  readonly flush: (opts: { url?: string; manual: boolean }) => Promise<void>;
  readonly getQueue: () => Promise<QueuedClip[]>;
}

export async function handleQueueRetry(
  deps: QueueRetryDeps,
  req: QueueRetryRequest,
): Promise<QueueResponse> {
  await deps.flush({ ...(req.url !== undefined ? { url: req.url } : {}), manual: true });
  const q = await deps.getQueue();
  return { kind: "queue", items: q.map(toView) };
}

export interface QueueRemoveDeps {
  readonly updateQueue: (mutator: (q: QueuedClip[]) => QueuedClip[]) => Promise<QueuedClip[]>;
}

export async function handleQueueRemove(
  deps: QueueRemoveDeps,
  req: QueueRemoveRequest,
): Promise<QueueResponse> {
  const q = await deps.updateQueue((qq) => removeFromQueue(qq, req.url));
  return { kind: "queue", items: q.map(toView) };
}

export interface ConnectionStatusDeps {
  readonly getConnection: () => Promise<Connection | null>;
  readonly getQueueDepth: () => Promise<number>;
  readonly probeReachable: (origin: string) => Promise<boolean>;
}

export async function handleConnectionStatus(
  deps: ConnectionStatusDeps,
): Promise<ConnectionResponse> {
  const conn = await deps.getConnection();
  if (conn === null) {
    // No probe and no queue read: there is no origin to probe, and an unpaired
    // browser has nothing to report. Doing the work anyway would put a network
    // call behind opening Options on a fresh install.
    return { kind: "connection", paired: false };
  }
  const [queueDepth, reachable] = await Promise.all([
    deps.getQueueDepth(),
    deps.probeReachable(conn.origin),
  ]);
  // Explicit field-by-field projection — the token is deliberately omitted so it
  // never crosses the messaging boundary into the Options page.
  return {
    kind: "connection",
    paired: true,
    label: conn.label,
    origin: conn.origin,
    pairedAt: conn.pairedAt,
    ...(conn.lastClipAt === undefined ? {} : { lastClipAt: conn.lastClipAt }),
    queueDepth,
    reachable,
    stale: conn.stale === true,
  };
}

export interface DiscoverDeps {
  readonly probeReachable: (origin: string) => Promise<boolean>;
}

/**
 * Probe the candidates IN ORDER and stop at the first hit.
 *
 * Sequential on purpose — see the design spec. Concurrent probing would always
 * dial a candidate we expect to fail, and needs a tiebreak between two routes to
 * the same gateway that buys nothing.
 */
export async function handleDiscover(deps: DiscoverDeps): Promise<DiscoverResponse> {
  const results: ProbeResult[] = [];
  for (const origin of DISCOVERY_CANDIDATES) {
    // One candidate's failure must never cost the next candidate its turn.
    // `probeHealth` does not throw today, but the guard belongs HERE rather than
    // in the probe: this loop's contract is "try each candidate", and it should
    // hold for any probe implementation, including a future one that throws.
    const reachable = await deps.probeReachable(origin).catch(() => false);
    results.push({ origin, reachable });
    if (reachable) {
      break;
    }
  }
  return { kind: "discover", origin: pickReachable(results) };
}

export interface UnpairDeps {
  readonly clearConnection: () => Promise<void>;
  /** Cached briefs belong to the gateway that produced them — see clearRuns. */
  readonly clearRuns: () => Promise<void>;
}

export async function handleUnpair(deps: UnpairDeps): Promise<ConnectionResponse> {
  await deps.clearConnection();
  await deps.clearRuns();
  return { kind: "connection", paired: false };
}
