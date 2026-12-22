/** What running and reading an agent lane are injected with. */

import type { AgentError, AgentLane, ConfiguredOrigin } from "../../shared/types.ts";
import type { RunSubject, StoredRun } from "../agent-run-store.ts";
import type { AgentRoster } from "../agents-capability.ts";
import type { RawScopeGap } from "../http-json.ts";
import type { GetConnection, ResolveItem } from "./seams.ts";

/** The result of a call to `invokeAgent`, without the wire's `busy` reason — the
 *  retry loop below absorbs `busy` and never lets it escape as a lane state. */
export type InvokeResult =
  | { readonly ok: true; readonly runId: string }
  | { readonly ok: false; readonly reason: AgentError; readonly scopeGap?: RawScopeGap };

export interface AgentRunDeps {
  readonly getOrigins: () => Promise<readonly ConfiguredOrigin[]>;
  readonly getConnection: GetConnection;
  readonly resolveItem: ResolveItem;
  readonly invokeAgent: (
    origin: string,
    token: string,
    agent: AgentLane,
    params: unknown,
  ) => Promise<
    | { ok: true; runId: string }
    | { ok: false; reason: AgentError; scopeGap?: RawScopeGap }
    | { ok: false; reason: "busy"; retryAfterMs: number }
  >;
  readonly getRun: (subject: RunSubject, lane: AgentLane) => Promise<StoredRun | null>;
  readonly putRun: (run: Omit<StoredRun, "expiresAtMs">) => Promise<void>;
  /**
   * What the paired gateway publishes it can do. Bound in `service-worker/page-reads.ts`,
   * mirroring `ResolveDeps`'s own field of the same shape — a handler test injects
   * a fake and never learns the module exists.
   */
  readonly readAgentRoster: (origin: string, token: string) => Promise<AgentRoster>;
}

export interface AgentStateDeps {
  readonly getOrigins: () => Promise<readonly ConfiguredOrigin[]>;
  readonly getConnection: GetConnection;
  readonly resolveItem: AgentRunDeps["resolveItem"];
  readonly getRun: (subject: RunSubject, lane: AgentLane) => Promise<StoredRun | null>;
}
