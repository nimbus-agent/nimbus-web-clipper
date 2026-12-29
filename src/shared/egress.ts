// src/shared/egress.ts
// The egress-ledger contract, as pure types and guards.
//
// Every field mirrors a column of the gateway's `egress_ledger` table
// (Nimbus `packages/gateway/src/index/egress-ledger-v44-sql.ts`). The two status
// columns are CHECK-constrained unions upstream, so they are narrowed here
// against a membership list rather than by `typeof === "string"`: a guard wider
// at runtime than its own type is how an unmodelled value reaches a consumer
// that narrowed on a closed union.
//
// Read over `GET /v1/egress` — shipped in Nimbus#1319, under the `egress`
// scope. An older gateway 404s and the client says so; it never renders an
// empty list.

import { isObject } from "./is-object.ts";

// `standing_approved` (Nimbus#1958, the v87 migration): an action a standing
// rule approved, with no human asked at the time.
const HITL_STATUSES = ["approved", "not_required", "rejected", "standing_approved"] as const;
const RESULT_STATUSES = ["authorized", "blocked"] as const;

export type HitlStatus = (typeof HITL_STATUSES)[number];
export type ResultStatus = (typeof RESULT_STATUSES)[number];

export interface EgressRow {
  readonly id: number;
  readonly timestamp: number;
  readonly sourceType: string;
  /**
   * The caller's device label, when the gateway attributed the row.
   *
   * `null` means the gateway could not say who asked — NOT that nobody did.
   * A gateway older than caller attribution (Nimbus#1322) writes it for every
   * targeted fetch. Never inferred; see `partitionRows`.
   */
  readonly sourceId: string | null;
  readonly destination: string;
  readonly method: string;
  readonly payloadSummary: string;
  readonly hitlStatus: HitlStatus;
  readonly resultStatus: ResultStatus;
  readonly rowHash: string;
  readonly prevHash: string;
}

/**
 * A page of rows AND the counted totals of the window it came from.
 *
 * The totals are required, not optional: the gateway caps a page, so a count
 * taken from `rows` would under-report — the failure `countOutboundEgress`
 * exists upstream to end.
 */
export interface EgressWindow {
  readonly rows: readonly EgressRow[];
  readonly rowsTotal: number;
  readonly rowsTruncated: boolean;
}

/** The gateway's chain verdict, in its own vocabulary. */
export interface EgressVerdict {
  readonly intact: boolean;
  /** The first row whose hash did not chain, when the walk found one. */
  readonly brokenAt: number | null;
  readonly verifiedRows: number;
  readonly reason: string | null;
}

export interface EgressProof {
  readonly digest: string;
  readonly sigB64: string;
  readonly pubkeyB64: string;
  readonly rowsTotal: number;
  readonly rowsTruncated: boolean;
}

export interface EgressPartition {
  readonly ours: readonly EgressRow[];
  readonly others: readonly EgressRow[];
  readonly unattributable: readonly EgressRow[];
}

export type ActionClass =
  | "targeted-fetch"
  | "background-sync"
  | "agent-run"
  | "agent-brief-mcp"
  | "connector-action"
  | "chat-post"
  | "model-call"
  | "browser-request"
  | "generated-tool"
  | "registry-fetch"
  | "pdf-download"
  | "cost-estimate"
  | "credential-request"
  | "share-upload"
  | "share-download"
  | "share-replay"
  | "federated-send"
  | "gateway-housekeeping"
  | "gateway-started"
  | "recovery-marker"
  | "retention-prune"
  | "other";

const OUTCOME_STATUSES = ["indexed", "not_found", "rate_limited"] as const;

/** How a targeted fetch ended, as the gateway's outcome marker records it. */
export type LedgerOutcomeStatus = (typeof OUTCOME_STATUSES)[number];

export interface LedgerOutcome {
  readonly status: LedgerOutcomeStatus;
  /** Present on `indexed` only — the item the fetch actually landed. */
  readonly itemId?: string;
  /** Present on `not_found` only — the gateway's own miss reason. */
  readonly reason?: string;
}

/**
 * Why a ledger read did not answer.
 *
 * Declared HERE rather than in `background/egress-client.ts` where it is raised:
 * `shared/messages.ts` needs it for the response envelope, and nothing under
 * `src/shared/` may import from `src/background/` — that file is bundled into
 * every page and content script, so the dependency would point the wrong way.
 *
 * `unsupported` is the 404: a gateway that predates the surface. It is distinct
 * from `server_error` because the remedy is "upgrade your gateway", and distinct
 * from an empty list because the client must never present "no route" as "no
 * activity".
 */
export type EgressError =
  | "unreachable"
  | "unauthorized"
  | "insufficient_scope"
  | "unsupported"
  | "rate_limited"
  | "server_error";

function isMember<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

const STRING_FIELDS = [
  "sourceType",
  "destination",
  "method",
  "payloadSummary",
  "rowHash",
  "prevHash",
] as const;

export function isEgressRow(v: unknown): v is EgressRow {
  if (!isObject(v)) {
    return false;
  }
  // `>= 0`: a ledger id is an AUTOINCREMENT rowid, so a negative one is
  // malformed gateway data, not a row the page should try to render or page from.
  if (typeof v["id"] !== "number" || !Number.isInteger(v["id"]) || v["id"] < 0) {
    return false;
  }
  if (typeof v["timestamp"] !== "number" || !Number.isFinite(v["timestamp"])) {
    return false;
  }
  // Present-and-null is a real value here; absent is not. `?? null` would erase
  // that difference and accept a row the gateway never sent.
  if (!("sourceId" in v)) {
    return false;
  }
  const sourceId = v["sourceId"];
  if (sourceId !== null && typeof sourceId !== "string") {
    return false;
  }
  for (const key of STRING_FIELDS) {
    if (typeof v[key] !== "string") {
      return false;
    }
  }
  return isMember(HITL_STATUSES, v["hitlStatus"]) && isMember(RESULT_STATUSES, v["resultStatus"]);
}

export function parseEgressWindow(v: unknown): EgressWindow | null {
  if (!isObject(v) || !Array.isArray(v["rows"])) {
    return null;
  }
  // A negative total would make `rows.length < rowsTotal` false on a genuinely
  // truncated window, hiding the Older control.
  if (
    typeof v["rowsTotal"] !== "number" ||
    !Number.isInteger(v["rowsTotal"]) ||
    v["rowsTotal"] < 0
  ) {
    return null;
  }
  if (typeof v["rowsTruncated"] !== "boolean") {
    return null;
  }
  const rows: EgressRow[] = [];
  for (const candidate of v["rows"]) {
    // One bad row fails the whole window rather than being dropped: a silently
    // shortened list is indistinguishable from a genuinely quiet gateway.
    if (!isEgressRow(candidate)) {
      return null;
    }
    rows.push(candidate);
  }
  return { rows, rowsTotal: v["rowsTotal"], rowsTruncated: v["rowsTruncated"] };
}

/**
 * The source types whose `sourceId` names WHO asked: a client label (`http`,
 * `sync`, `clip_fetch`), an MCP client id (`mcp`), or a session / outside agent (`task`).
 * Every other type stores something else there — a model name, a hashed chat
 * channel, a tool id, a coverage vector — that is not a caller at all.
 */
const CALLER_BEARING_TYPES: ReadonlySet<string> = new Set([
  "http",
  "sync",
  "clip_fetch",
  "mcp",
  "task",
]);

/**
 * The only transports this browser originates: it reaches the gateway over HTTP
 * with its bearer token, which records agent briefs as `http`, targeted fetches
 * as `sync` and the downloads for a PDF clip as `clip_fetch` — all with the
 * token's label as `sourceId`.
 */
const OUR_TRANSPORTS: ReadonlySet<string> = new Set(["http", "sync", "clip_fetch"]);

/** Does this row's `sourceId` name a caller (see `CALLER_BEARING_TYPES`)? */
export function isCallerBearing(row: EgressRow): boolean {
  return CALLER_BEARING_TYPES.has(row.sourceType);
}

/**
 * Split a window by who caused each row.
 *
 * Membership is an exact label match on the transports this browser uses,
 * and nothing else. A `task`, `mcp` or `model` row whose `sourceId` happens to
 * equal our label is a session, an MCP client or a model of that name — not
 * this browser. Timing, destination and action class are all deliberately
 * ignored: any of them would let this view claim ownership of a row the ledger
 * does not attribute, which is the one thing this feature exists not to do.
 *
 * A row whose type bears no caller goes to `others` even with a null
 * `sourceId`: "unattributable" means the gateway could not say who asked, which
 * presumes someone did.
 */
export function partitionRows(rows: readonly EgressRow[], ourLabel: string): EgressPartition {
  const ours: EgressRow[] = [];
  const others: EgressRow[] = [];
  const unattributable: EgressRow[] = [];
  for (const row of rows) {
    if (!isCallerBearing(row)) {
      others.push(row);
    } else if (row.sourceId === null) {
      unattributable.push(row);
    } else if (OUR_TRANSPORTS.has(row.sourceType) && ourLabel !== "" && row.sourceId === ourLabel) {
      ours.push(row);
    } else {
      others.push(row);
    }
  }
  return { ours, others, unattributable };
}

/** The gateway's `MARKER_SOURCE_TYPES`: bookkeeping about egress, not egress. */
const MARKER_TYPES: ReadonlySet<string> = new Set(["boot", "prune", "degraded", "outcome"]);

export function isMarkerRow(row: EgressRow): boolean {
  return MARKER_TYPES.has(row.sourceType);
}

/** Actions in a partition: every row that is not a bookkeeping marker. */
export function countActions(partition: EgressPartition): number {
  const all = [...partition.ours, ...partition.others, ...partition.unattributable];
  return all.filter((row) => !isMarkerRow(row)).length;
}

/** What the gateway writes first in a `task` row's payload summary. */
export interface PayloadHead {
  readonly incident?: { readonly id: string; readonly version: number };
  readonly agentLabel?: string;
  readonly standingRule?: string;
}

/**
 * Read a `task` row's payload head: `incident: {id, version}`,
 * `agent: {label}` and `standingFire: {ruleId, fireId}`, which the gateway
 * writes first and strips from the action's own payload so no payload can forge
 * them.
 *
 * `{}` for every other type (only `task` rows carry a head, and a `browser`
 * row's summary is not even JSON), for a summary cut short at the gateway's
 * 256-unit cap (`…[truncated]` makes it invalid JSON), and for any field of a
 * type the gateway does not write. Nothing is coerced.
 */
export function parsePayloadHead(row: EgressRow): PayloadHead {
  if (row.sourceType !== "task") {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.payloadSummary);
  } catch {
    return {};
  }
  if (!isObject(parsed)) {
    return {};
  }
  const head: {
    incident?: { id: string; version: number };
    agentLabel?: string;
    standingRule?: string;
  } = {};
  const incident = parsed["incident"];
  if (
    isObject(incident) &&
    typeof incident["id"] === "string" &&
    typeof incident["version"] === "number" &&
    Number.isInteger(incident["version"])
  ) {
    head.incident = { id: incident["id"], version: incident["version"] };
  }
  const agent = parsed["agent"];
  if (isObject(agent) && typeof agent["label"] === "string") {
    head.agentLabel = agent["label"];
  }
  const fire = parsed["standingFire"];
  if (isObject(fire) && typeof fire["ruleId"] === "string") {
    head.standingRule = fire["ruleId"];
  }
  return head;
}

/**
 * Is this row an outcome MARKER rather than an action?
 *
 * Outcome rows are annotations on an action already in the ledger — they have no
 * time, service or kind of their own worth showing, and would otherwise be listed
 * as rows in their own right, as "Other (outcome)".
 */
export function isOutcomeRow(row: EgressRow): boolean {
  return row.sourceType === "outcome";
}

/**
 * Read an outcome marker's summary.
 *
 * `null` for anything that does not parse cleanly, and the caller renders that
 * as "not recorded" rather than guessing. Two real cases: the summary is capped
 * at 256 bytes upstream and gains a `…[truncated]` suffix past it, which is not
 * valid JSON; and `status` is a closed union there, so an unrecognised value is
 * malformed data that must not reach a consumer which narrowed on it.
 */
export function parseOutcome(row: EgressRow): LedgerOutcome | null {
  if (!isOutcomeRow(row)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.payloadSummary);
  } catch {
    return null;
  }
  if (!isObject(parsed) || !isMember(OUTCOME_STATUSES, parsed["status"])) {
    return null;
  }
  const itemId = parsed["itemId"];
  const reason = parsed["reason"];
  return {
    status: parsed["status"],
    ...(typeof itemId === "string" ? { itemId } : {}),
    ...(typeof reason === "string" ? { reason } : {}),
  };
}

/**
 * Separate outcome markers from the actions they describe.
 *
 * The map is keyed by the AUTHORISING row's hash, which the marker carries in
 * `sourceId`. An outcome whose action is not in this page is kept in the map and
 * simply never looked up — the pair routinely straddles a page boundary, because
 * the marker carries a higher id than the row it describes and the read is
 * newest-first, so the marker arrives first.
 */
export function splitOutcomes(rows: readonly EgressRow[]): {
  actions: readonly EgressRow[];
  outcomesByHash: ReadonlyMap<string, LedgerOutcome>;
} {
  const actions: EgressRow[] = [];
  const outcomesByHash = new Map<string, LedgerOutcome>();
  for (const row of rows) {
    if (!isOutcomeRow(row)) {
      actions.push(row);
      continue;
    }
    const outcome = parseOutcome(row);
    // An unparseable marker is dropped rather than recorded as an unknown
    // outcome: absent reads as "not recorded", which is the honest answer.
    if (outcome !== null && row.sourceId !== null) {
      outcomesByHash.set(row.sourceId, outcome);
    }
  }
  return { actions, outcomesByHash };
}

/**
 * The gateway's frozen `source_type` union, each to the class it records.
 * `sync` and `share` are absent because they split on `method` (see
 * `actionClass`), and `outcome` because its rows never reach a renderer
 * (`splitOutcomes`).
 */
// A Map, not an object literal: a gateway string such as "constructor" must not
// find a prototype member.
const CLASS_BY_SOURCE_TYPE: ReadonlyMap<string, ActionClass> = new Map([
  ["http", "agent-run"],
  ["mcp", "agent-brief-mcp"],
  ["task", "connector-action"],
  ["chatops", "chat-post"],
  ["model", "model-call"],
  ["browser", "browser-request"],
  ["tool", "generated-tool"],
  ["registry", "registry-fetch"],
  ["clip_fetch", "pdf-download"],
  ["iac_cost", "cost-estimate"],
  ["credential", "credential-request"],
  ["peer", "federated-send"],
  ["session", "gateway-housekeeping"],
  ["boot", "gateway-started"],
  ["degraded", "recovery-marker"],
  ["prune", "retention-prune"],
]);

/** What a `share` row records: the owner's share going out, someone's coming in, or a replayed step. */
const CLASS_BY_SHARE_METHOD: ReadonlyMap<string, ActionClass> = new Map([
  ["share.http.send", "share-upload"],
  ["share.http.read", "share-download"],
  ["share.replay.step", "share-replay"],
]);

/**
 * What KIND of action a row records — not who caused it.
 *
 * `method` separates a fetch someone asked for (`items.fetch`) from a scheduled
 * background sync (`sync.run`) upstream, which is what lets the panel classify a
 * row on a gateway too old to attribute it. It also says which way a share went.
 * Every other type maps through `CLASS_BY_SOURCE_TYPE`; an unknown one is `"other"`.
 */
export function actionClass(row: EgressRow): ActionClass {
  if (row.sourceType === "sync") {
    return row.method === "items.fetch" ? "targeted-fetch" : "background-sync";
  }
  if (row.sourceType === "share") {
    return CLASS_BY_SHARE_METHOD.get(row.method) ?? "other";
  }
  return CLASS_BY_SOURCE_TYPE.get(row.sourceType) ?? "other";
}
