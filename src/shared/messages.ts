// Typed message envelope passed between the popup/content scripts and the
// background service worker via chrome.runtime messaging. External data crossing
// the messaging boundary is `unknown` until narrowed by a guard here — never `any`.

import { isCanonicalRejection } from "./canonical.ts";
import { isSourceShape } from "./clip.ts";
import { CONNECTOR_STATES, type ConnectorHealth } from "./connector-health.ts";
import {
  type DeployPreflightResult,
  isDeployRisk,
  isRefBasis,
  parseDeployPreflight,
  type RefBasis,
  sendableId,
} from "./deploy.ts";
import {
  DORA_READ_FAILURES,
  type DoraMetricsResult,
  type DoraRangeId,
  type DoraReadFailure,
  isDoraRangeId,
  isStatsMetricId,
  parseDoraMetrics,
  parseStatsSeries,
  STATS_READ_FAILURES,
  type StatsMetricId,
  type StatsReadFailure,
  type StatsSeries,
} from "./dora.ts";
import type {
  EgressError,
  EgressPartition,
  EgressProof,
  EgressVerdict,
  LedgerOutcome,
} from "./egress.ts";
import {
  gapNotesFrom,
  itemUrlMapFrom,
  laneFindingsFrom,
  synthesisFrom,
} from "./findings-guards.ts";
import {
  type IncidentMissReason,
  type IncidentView,
  isIncidentMissReason,
  parseIncidentView,
} from "./incident.ts";
import { isObject } from "./is-object.ts";
import { isProduct } from "./origins.ts";
import type { PanelIntent, PanelSelection } from "./panel-host.ts";
import { isPdfClipError, isPdfClipSuccess, type PdfClipError, type PdfClipSuccess } from "./pdf.ts";
import {
  isPrereviewMissReason,
  type PrereviewBrief,
  type PrereviewMissReason,
  parsePrereviewBrief,
} from "./prereview.ts";
import type { ClipPreview } from "./preview.ts";
import type { QueuedClipView } from "./queue.ts";
import { isRelatedHit } from "./related.ts";
import { isNormalisedResourceRef } from "./resource-ref.ts";
import { safeHttpUrl } from "./safe-url.ts";
import { isSendableBranch, isServiceBinding, type ServiceBinding } from "./services.ts";
import { isNormalisedTerm } from "./term.ts";
import {
  AGENT_ERRORS,
  AGENT_LANES,
  type AgentError,
  type AgentLane,
  type CaptureError,
  type CaptureResult,
  type ClipError,
  type FetchError,
  type FetchOutcome,
  FILE_MISS_REASONS,
  type FileResolution,
  isCaptureError,
  isCaptureShape,
  isTranscriptSource,
  LANE_RULES,
  type LaneState,
  type PairError,
  type Product,
  RESOLVE_MATCH_KINDS,
  type Recognition,
  type RelatedError,
  type RelatedHit,
  type ResolveCandidate,
  type ResolvedItem,
  type ResolveError,
  type ResolveOutcome,
  type ScopeGap,
} from "./types.ts";

/** A liveness probe the popup sends to confirm the service worker is responsive. */
export interface PingMessage {
  readonly kind: "ping";
}

export interface PingResponse {
  readonly ok: true;
}

export type ExtensionMessage = PingMessage;

export function isPingMessage(value: unknown): value is PingMessage {
  return (
    typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "ping"
  );
}

export interface CaptureRequest {
  readonly kind: "capture";
  /** The panel's PINNED page. Untrusted — it arrives from a content script — so
   *  it is guarded here and re-checked against the live tab in capture-tab.ts. */
  readonly pageUrl: string;
}

/**
 * `preview: null` means the user switched the 1.3 preview off, so the panel
 * sends the clip without a confirm step. The WORKER decides this, because the
 * pref lives in `chrome.storage` (background/preview-pref.ts) and the panel is a
 * content script — and because keeping preview construction in one place is what
 * stops a second code path from building a payload preview differently.
 */
export type CaptureResponse =
  | {
      readonly kind: "capture";
      readonly ok: true;
      readonly capture: CaptureResult;
      readonly preview: ClipPreview | null;
    }
  | {
      readonly kind: "capture";
      readonly ok: true;
      readonly pdf: { readonly url: string };
      readonly preview: boolean;
    }
  | { readonly kind: "capture"; readonly ok: false; readonly reason: CaptureError };

export interface PairRequest {
  readonly kind: "pair";
  readonly origin: string;
  readonly code: string;
}

export interface ClipRequest {
  readonly kind: "clip";
  readonly capture: CaptureResult;
  readonly tags: string[];
}

export interface ClipPdfRequest {
  readonly kind: "clip-pdf";
  readonly tabId: number;
  /** The fragment-free URL the user confirmed; the worker refuses a tab that has moved. */
  readonly expectedUrl: string;
  readonly tags: string[];
}

/**
 * The in-page panel asking to save the PDF its own tab shows. It
 * carries no tab id and no URL to clip: the worker takes both from the sender
 * and the tab, and `expectedUrl` is only the page the user was looking at.
 */
export interface ClipPdfPageRequest {
  readonly kind: "clip-pdf-page";
  readonly expectedUrl: string;
}

export interface RelatedRequest {
  readonly kind: "related";
  readonly title?: string;
  readonly canonicalUrl?: string;
  readonly selection?: string;
  /** The indexed item the panel has already resolved this page to. Untrusted —
   *  it arrives from a content script — so it is guarded here like every other
   *  cross-boundary value. */
  readonly itemId?: string;
}

export interface ResolveRequest {
  readonly kind: "resolve";
  readonly pageUrl: string;
  readonly title?: string;
}

/**
 * The ambient cue asking for the panel on the tab it is mounted in.
 *
 * Carries NO payload on purpose. The cue runs in the page, so anything it sent
 * would be attacker-controllable on a hostile site; the worker instead uses the
 * sender's own tab, which the browser supplies and the page cannot forge.
 */
/**
 * Never-clip-twice (architecture.md, "never-clip-twice"): is the page the popup is open on already in
 * Nimbus? One `/v1/items/resolve` read, for ANY http(s) page — unlike
 * `resolve`, which answers only on a recognised product page and also starts
 * the roster and connector-health reads.
 */
export interface ClipLookupRequest {
  readonly kind: "clip-lookup";
  readonly pageUrl: string;
}

/**
 * Three closed states. Every failure — unpaired, no `resolve` scope, an older
 * gateway, an unreachable one, a miss, an ambiguous match — is `none`: the
 * popup line is a hint, never an error, and never blocks a clip.
 */
export type ClipLookupResponse =
  | { readonly kind: "clip-lookup"; readonly state: "clipped"; readonly modifiedAt: number }
  | {
      readonly kind: "clip-lookup";
      readonly state: "indexed";
      readonly service: string;
      readonly modifiedAt: number;
    }
  | { readonly kind: "clip-lookup"; readonly state: "none" };

/** A page URL longer than this is not one worth asking about — and a bound keeps a
 *  page-sized string from crossing into the worker's request. */
const MAX_LOOKUP_URL_LEN = 8192;

export function isClipLookupRequest(v: unknown): v is ClipLookupRequest {
  return (
    isObject(v) &&
    v["kind"] === "clip-lookup" &&
    typeof v["pageUrl"] === "string" &&
    v["pageUrl"].length <= MAX_LOOKUP_URL_LEN
  );
}

export function isClipLookupResponse(v: unknown): v is ClipLookupResponse {
  if (!isObject(v) || v["kind"] !== "clip-lookup") return false;
  const at = v["modifiedAt"];
  const stamped = typeof at === "number" && Number.isFinite(at);
  if (v["state"] === "none") return true;
  if (v["state"] === "clipped") return stamped;
  if (v["state"] === "indexed") return stamped && typeof v["service"] === "string";
  return false;
}

export interface CueOpenRequest {
  readonly kind: "cue-open";
}

/**
 * The command palette's choice, for the panel in the palette's own tab. The
 * worker takes that tab from `sender.tab.id`, never from the payload, and
 * refuses a sender with no tab — a palette can only act on the page it is
 * drawn on.
 */
export interface PaletteIntentRequest {
  readonly kind: "palette-intent";
  readonly intent: PanelIntent;
}

/**
 * Open the brief page about the page the palette is drawn on.
 *
 * No payload, deliberately: the worker takes the tab from `sender.tabId`, as for
 * the palette's other two messages, so a hostile page cannot name another tab.
 * A field a caller adds is ignored, never read.
 */
export interface AskPageRequest {
  readonly kind: "ask-page";
}

/** The palette's two clip rows. Same tab rule as `PaletteIntentRequest`. */
export interface QuickClipRequest {
  readonly kind: "quick-clip";
  readonly mode: "article" | "selection";
}

export interface FetchRequest {
  readonly kind: "fetch";
  readonly pageUrl: string;
}

/**
 * Classify a URL — nothing more. The panel sends this while watching for a
 * client-side navigation, to learn whether the tab is still showing the item its
 * header names.
 *
 * Deliberately NOT a resolve: `handleRecognise` runs the pure recogniser and
 * makes no gateway call, so a navigation check costs no network and no token.
 */
export interface RecogniseRequest {
  readonly kind: "recognise";
  readonly pageUrl: string;
}

/**
 * What a lane is being asked about, beyond the page it was asked from. Shared by
 * both agent messages because the run and the poll must agree exactly: they key
 * the same cache entry, so a poll that omitted a field the run carried would look
 * up a different subject and report `collapsed` forever.
 *
 * Both fields arrive from a CONTENT SCRIPT and are therefore untrusted, which is
 * why each is narrowed below rather than merely typed here.
 */
interface LaneInput {
  /**
   * The candidate the user picked out of an ambiguous resolve (C2.5). Honoured
   * by the handler only after it confirms the id appears in the candidate set
   * that resolve itself produced — an id the gateway never offered is refused.
   */
  readonly itemId?: string;
  /**
   * The selected term for a `{input:"term"}` lane. Already normalised by
   * `normaliseTerm` (shared/term.ts) before it is sent; the guard re-checks that,
   * so an unnormalised or over-long term never reaches the handler.
   */
  readonly term?: string;
  /**
   * The selected resource id for a `{input:"resource"}` lane. Already normalised by
   * `normaliseResourceRef` (shared/resource-ref.ts); the guard re-checks it.
   */
  readonly resourceRef?: string;
}

/** Expand a lane: run its agent (or return the cached state if one already
 *  exists for this subject and lane — expanding a `done` lane must not re-invoke). */
export interface AgentRunRequest extends LaneInput {
  readonly kind: "agent-run";
  readonly lane: AgentLane;
  readonly pageUrl: string;
}

/** Poll a lane's current state. Read-only — never invokes. */
export interface AgentStateRequest extends LaneInput {
  readonly kind: "agent-state";
  readonly lane: AgentLane;
  readonly pageUrl: string;
}

export interface QueueListRequest {
  readonly kind: "queue-list";
}

export interface QueueRetryRequest {
  readonly kind: "queue-retry";
  readonly url?: string;
}

export interface QueueRemoveRequest {
  readonly kind: "queue-remove";
  readonly url: string;
}

export interface ConnectionStatusRequest {
  readonly kind: "connection-status";
}

export interface UnpairRequest {
  readonly kind: "unpair";
}

/** Ask the service worker to find a local gateway (architecture.md § Discovery). */
export interface DiscoverRequest {
  readonly kind: "discover";
}

/** Ask the worker which open tabs may be offered as brief sources. */
export interface BriefTabsRequest {
  readonly kind: "brief-tabs";
}

/**
 * One source the composer picked. ONE ordered list rather than `tabIds` plus
 * `passageUrls`: the order the composer displayed is then the order the gateway
 * is told, with no merge rule in the handler to get wrong.
 */
export type BriefPick =
  /**
   * `url`, when present, is the address the tab must STILL be on when the worker
   * reads it — the panel names the page it is pinned to, and a tab that has moved
   * on is dropped rather than read. Absent for the brief page's picks.
   */
  | { readonly kind: "tab"; readonly id: number; readonly url?: string }
  | { readonly kind: "passages"; readonly url: string };

/**
 * Start a brief.
 *
 * `picks` arrives from an extension page, which is same-origin and not a
 * content script — but it is still a message payload, and the worker will
 * `executeScript` into every tab id in it. So it is narrowed like every other
 * cross-boundary value: a tab id must be an integer, a passage url must pass
 * `safeHttpUrl`, and the list is at least one and never more than the
 * gateway's source cap. A forged id cannot widen what the worker may inject into
 * (host permission still gates that), but an unbounded list would let one
 * message fan out into arbitrarily many injections.
 */
export interface BriefStartRequest {
  readonly kind: "brief-start";
  readonly question: string;
  readonly picks: readonly BriefPick[];
  /**
   * Ask the gateway to ALSO search its index. Required, not optional: it arrives
   * from a page script like every other field here, and an absent boolean would
   * default silently — the one thing a control over egress must never do.
   */
  readonly useIndex: boolean;
}

/**
 * Ask about the page the panel is on (Phase 1.1, panel half).
 *
 * There is no tab id here on purpose: the worker takes the tab from
 * `sender.tabId`, never from the payload, so a content script can only ever
 * ask about its own tab. `pageUrl` is the panel's pinned URL; the worker refuses
 * when the tab has moved on from it. `useIndex` is required for the same reason
 * `BriefStartRequest`'s is — an absent egress control must never default.
 */
export interface BriefPanelStartRequest {
  readonly kind: "brief-panel-start";
  readonly question: string;
  readonly useIndex: boolean;
  readonly pageUrl: string;
}

/** The newest panel run for `pageUrl`, so a reopened panel picks its answer back up. */
export interface BriefPanelLatestRequest {
  readonly kind: "brief-panel-latest";
  readonly pageUrl: string;
}

/** Read a brief's current state. Read-only — never invokes. */
export interface BriefStateRequest {
  readonly kind: "brief-state";
  readonly id?: string;
}

export interface BriefSaveRequest {
  readonly kind: "brief-save";
  readonly id: string;
}

export interface BriefLogRequest {
  readonly kind: "brief-log";
}

export interface BriefLogClearRequest {
  readonly kind: "brief-log-clear";
}

/**
 * Drop collected passages: one passage when `at` names its capture instant,
 * otherwise every passage held for that page.
 *
 * One message for both because they are one gesture with two scopes, and the
 * store applies them through the same serialized read-modify-write. `url` is
 * narrowed by `safeHttpUrl` for the same reason a passage pick is — the same
 * string reaches the same collection.
 */
export interface PassageDropRequest {
  readonly kind: "passage-drop";
  readonly url: string;
  readonly at?: number;
}

/** Empty the whole collection. Carries nothing: there is nothing to name. */
export interface PassageClearRequest {
  readonly kind: "passage-clear";
}

/**
 * Forget the popup's tag history. Carries nothing; the worker refuses it unless
 * the sender is one of the extension's own pages, and answers `{ ok }`.
 */
export interface TagHistoryClearRequest {
  readonly kind: "tag-history-clear";
}

/** `ok: false` when the sender was refused or the history could not be removed. */
export interface TagHistoryClearResponse {
  readonly kind: "tag-history-clear";
  readonly ok: boolean;
}

/**
 * Read a page of the gateway's egress ledger. Read-only; causes no egress of its
 * own, and persists nothing — every row rendered comes from the gateway on that
 * read.
 */
export interface EgressWindowRequest {
  readonly kind: "egress-window";
  /** Cursor: return rows older than this ledger id. Absent means the newest page. */
  readonly before?: number;
}

export interface EgressVerifyRequest {
  readonly kind: "egress-verify";
}

export interface EgressProveRequest {
  readonly kind: "egress-prove";
  readonly since?: number;
  readonly until?: number;
}

/** Every way a ledger read can fail, plus the one the client raises itself. */
export type EgressFailure = EgressError | "not_paired";

export type EgressWindowResponse =
  | {
      readonly kind: "egress-window";
      readonly ok: true;
      readonly partition: EgressPartition;
      /** This browser's own device label — the one the partition was computed
       *  with, so the page names other clients without guessing at ours. */
      readonly ourLabel: string;
      /**
       * How each action ended, keyed by that action's own `rowHash`.
       *
       * A missing key means the outcome was NOT RECORDED — never that the fetch
       * is still running. A gateway older than the outcome marker writes rows
       * indistinguishable from ones whose marker was lost.
       */
      readonly outcomes: Readonly<Record<string, LedgerOutcome>>;
      readonly rowsTotal: number;
      readonly rowsTruncated: boolean;
    }
  | {
      readonly kind: "egress-window";
      readonly ok: false;
      readonly reason: EgressFailure;
      readonly scopeGap?: ScopeGap;
    };

export type EgressVerifyResponse =
  | { readonly kind: "egress-verify"; readonly ok: true; readonly verdict: EgressVerdict }
  | {
      readonly kind: "egress-verify";
      readonly ok: false;
      readonly reason: EgressFailure;
      readonly scopeGap?: ScopeGap;
    };

export type EgressProveResponse =
  | { readonly kind: "egress-prove"; readonly ok: true; readonly proof: EgressProof }
  | {
      readonly kind: "egress-prove";
      readonly ok: false;
      readonly reason: EgressFailure;
      readonly scopeGap?: ScopeGap;
    };

/** A ledger id from a page script: absent, or a non-negative integer. */
function isOptionalLedgerId(v: unknown): boolean {
  return v === undefined || (typeof v === "number" && Number.isInteger(v) && v >= 0);
}

export function isEgressWindowRequest(v: unknown): v is EgressWindowRequest {
  return isObject(v) && v["kind"] === "egress-window" && isOptionalLedgerId(v["before"]);
}

/**
 * Is this a well-formed successful window response?
 *
 * `sendMessage` is typed `unknown` at the seam, and a hand-rolled
 * `typeof res === "object"` check does NOT reject `null` — `typeof null` is
 * `"object"`, so a null reply reached `res.kind` and threw. A malformed success
 * (`ok: true` with no partition) threw at the destructure instead.
 */
export function isEgressWindowSuccess(
  v: unknown,
): v is Extract<EgressWindowResponse, { ok: true }> {
  if (!isObject(v) || v["kind"] !== "egress-window" || v["ok"] !== true) {
    return false;
  }
  const partition = v["partition"];
  if (!isObject(partition)) {
    return false;
  }
  for (const bucket of ["ours", "others", "unattributable"]) {
    if (!Array.isArray(partition[bucket])) {
      return false;
    }
  }
  return typeof v["rowsTruncated"] === "boolean" && isObject(v["outcomes"]);
}

export function isEgressVerifyRequest(v: unknown): v is EgressVerifyRequest {
  return isObject(v) && v["kind"] === "egress-verify";
}

export function isEgressProveRequest(v: unknown): v is EgressProveRequest {
  return (
    isObject(v) &&
    v["kind"] === "egress-prove" &&
    isOptionalLedgerId(v["since"]) &&
    isOptionalLedgerId(v["until"])
  );
}

export type ExtensionRequest =
  | AskPageRequest
  | CaptureRequest
  | PairRequest
  | ClipRequest
  | ClipPdfRequest
  | ClipPdfPageRequest
  | RelatedRequest
  | ResolveRequest
  | CueOpenRequest
  | PaletteIntentRequest
  | QuickClipRequest
  | FetchRequest
  | RecogniseRequest
  | AgentRunRequest
  | AgentStateRequest
  | QueueListRequest
  | QueueRetryRequest
  | QueueRemoveRequest
  | ConnectionStatusRequest
  | UnpairRequest
  | DiscoverRequest
  | BriefTabsRequest
  | BriefStartRequest
  | BriefPanelStartRequest
  | BriefPanelLatestRequest
  | BriefStateRequest
  | BriefSaveRequest
  | BriefLogRequest
  | BriefLogClearRequest
  | PassageDropRequest
  | PassageClearRequest
  | TagHistoryClearRequest
  | EgressWindowRequest
  | EgressVerifyRequest
  | EgressProveRequest
  | DeployPreflightRequest
  | ServiceBindingsListRequest
  | ServiceBindRequest
  | ServiceUnbindRequest
  | ServiceBindingsCheckRequest
  | DoraMetricsRequest
  | MetricsStatsRequest
  | OpenDoraRequest
  | ClipLookupRequest
  | PrereviewRequest
  | PrereviewDismissRequest
  | IncidentRequest
  | IncidentsHintDismissRequest;

export type PairResponse =
  | { readonly kind: "pair"; readonly ok: true; readonly label: string }
  | { readonly kind: "pair"; readonly ok: false; readonly reason: PairError };

export type ClipResponse =
  | {
      readonly kind: "clip";
      readonly ok: true;
      readonly status: "created" | "updated";
      readonly bookmarked: boolean;
    }
  | {
      readonly kind: "clip";
      readonly ok: false;
      readonly reason: ClipError;
      readonly queued?: boolean;
    };

export type ClipPdfResponse =
  | { readonly kind: "clip-pdf"; readonly ok: true; readonly success: PdfClipSuccess }
  | {
      readonly kind: "clip-pdf";
      readonly ok: false;
      readonly reason: PdfClipError;
      readonly bookmark?: ClipResponse;
      readonly scopeGap?: ScopeGap;
    };

export type RelatedResponse =
  | { readonly kind: "related"; readonly ok: true; readonly items: RelatedHit[] }
  | { readonly kind: "related"; readonly ok: false; readonly reason: RelatedError };

export type ResolveResponse =
  | {
      readonly kind: "resolve";
      readonly ok: true;
      readonly recognition: Recognition;
      readonly outcome: ResolveOutcome;
      /**
       * The health of the connector behind a recognised DASHBOARD, and only there —
       * absent on every other surface, because only the service lanes are gated on it.
       * `unknown` covers both "the read failed" and "the gateway listed no row for this
       * connector", which are indistinguishable from here and mean the same thing to the
       * panel: do not claim to know.
       */
      readonly connector?: ConnectorHealth;
      /**
       * The lanes the paired gateway can actually serve on THIS page — the roster
       * it publishes, narrowed by the version floor the item arm needs.
       *
       * ABSENT means "filter nothing", and the panel must read it as exactly that.
       * It never means "no lanes": withholding everything because a capability read
       * failed is a far larger claim than the one we failed to check. Same
       * fail-open as `connector`, above.
       *
       * Except for a SUMMONED lane (`huddle`, `excellence`), which absent HIDES: it never
       * rendered before the roster existed, so not knowing is no reason to offer it.
       *
       * Absent is NOT the same as "we did not learn", though, and reading it that
       * way is how the wrong lanes get offered. A roster read that failed outright
       * still sends a PRESENT, narrowed list on a surface whose lanes need an arm
       * only a new enough gateway serves (`issue`, `incident`) — the lanes we could
       * not confirm are withheld, the rest are not — and on an unrecognised page,
       * paired, it is always present (`offeredOnAnyPage`). It is `offeredLanes`
       * (`background/agents-capability.ts`) that decides which of the two a failed
       * read produces, per surface, and the reasoning lives there.
       */
      readonly offeredLanes?: readonly AgentLane[];
      /**
       * What the file probe learned, on a `file` surface and only there.
       *
       * Absent on every other surface. Unlike `offeredLanes`, absence here is NOT
       * fail-open: the panel offers file lanes only on `{ kind: "found" }`, so an
       * absent value withholds. That asymmetry is deliberate — a lane list we failed
       * to narrow is still a list we may offer, but a file we failed to place has no
       * subject to answer about at all.
       */
      readonly file?: FileResolution;
    }
  | {
      readonly kind: "resolve";
      readonly ok: false;
      readonly recognition: Recognition;
      readonly reason: ResolveError;
      readonly scopeGap?: ScopeGap;
    };

/**
 * The outer `ok` is not ceremony. The route's own `catch` — a `chrome.storage`
 * read failing in `getOrigins()` — has no recognition to report, and inventing
 * one would be indistinguishable from a legitimately unrecognised page. The
 * watcher that consumes this must be able to tell "there is no item here" from
 * "I could not look", because reading the second as the first raises a notice
 * claiming the user navigated away when they did not. Same reason
 * `ResolveResponse` and `FetchResponse` carry one.
 */
export type RecognitionResponse =
  | { readonly kind: "recognition"; readonly ok: true; readonly recognition: Recognition }
  | { readonly kind: "recognition"; readonly ok: false; readonly reason: "server_error" };

export type FetchResponse =
  | {
      readonly kind: "fetch";
      readonly ok: true;
      readonly recognition: Recognition;
      readonly outcome: FetchOutcome;
    }
  | {
      readonly kind: "fetch";
      readonly ok: false;
      readonly recognition: Recognition;
      readonly reason: FetchError;
      readonly scopeGap?: ScopeGap;
    };

/** Both `agent-run` and `agent-state` answer with the lane's current state —
 *  starting or polling converge on the same shape the panel repaints from. */
export interface AgentStateResponse {
  readonly kind: "agent-state";
  readonly lane: AgentLane;
  readonly state: LaneState;
}

export type QueueResponse = { readonly kind: "queue"; readonly items: QueuedClipView[] };

export type ConnectionResponse =
  | { readonly kind: "connection"; readonly paired: false }
  | {
      readonly kind: "connection";
      readonly paired: true;
      readonly label: string;
      readonly origin: string;
      readonly pairedAt: number;
      /** Absent when no clip has ever succeeded — including on a fresh pairing. */
      readonly lastClipAt?: number;
      readonly queueDepth: number;
      readonly reachable: boolean;
      readonly stale: boolean;
    };

export type DiscoverResponse = {
  readonly kind: "discover";
  /** The origin that answered, or null — null means "ask the user", not "error". */
  readonly origin: string | null;
};

export type ExtensionResponse =
  | CaptureResponse
  | PairResponse
  | ClipResponse
  | ClipPdfResponse
  | RelatedResponse
  | ResolveResponse
  | FetchResponse
  | RecognitionResponse
  | AgentStateResponse
  | QueueResponse
  | ConnectionResponse
  | DiscoverResponse;

function isPreviewField(v: unknown): v is { readonly label: string; readonly value: string } {
  return isObject(v) && typeof v["label"] === "string" && typeof v["value"] === "string";
}

function isClipPreview(v: unknown): v is ClipPreview {
  return (
    isObject(v) &&
    Array.isArray(v["fields"]) &&
    v["fields"].every(isPreviewField) &&
    typeof v["excerpt"] === "string" &&
    typeof v["bodyLength"] === "number" &&
    typeof v["truncated"] === "boolean" &&
    (v["notices"] === undefined ||
      (Array.isArray(v["notices"]) && v["notices"].every((n) => typeof n === "string"))) &&
    (v["keepsChars"] === undefined ||
      (typeof v["keepsChars"] === "number" &&
        Number.isInteger(v["keepsChars"]) &&
        v["keepsChars"] > 0))
  );
}

export function isCaptureRequest(v: unknown): v is CaptureRequest {
  return isObject(v) && v["kind"] === "capture" && typeof v["pageUrl"] === "string";
}

/** An `ok: true` capture reply: exactly one of `capture` (with its preview) or `pdf`. */
function isCaptureOk(v: Record<string, unknown>): boolean {
  const hasCapture = v["capture"] !== undefined;
  const hasPdf = v["pdf"] !== undefined;
  if (hasCapture === hasPdf) {
    return false;
  }
  if (hasPdf) {
    const pdf = v["pdf"];
    return isObject(pdf) && typeof pdf["url"] === "string" && typeof v["preview"] === "boolean";
  }
  return isCaptureResult(v["capture"]) && (v["preview"] === null || isClipPreview(v["preview"]));
}

export function isCaptureResponse(v: unknown): v is CaptureResponse {
  if (!isObject(v) || v["kind"] !== "capture") {
    return false;
  }
  if (v["ok"] === true) {
    return isCaptureOk(v);
  }
  return v["ok"] === false && isCaptureError(v["reason"]);
}

export function isPairRequest(v: unknown): v is PairRequest {
  return (
    isObject(v) &&
    v["kind"] === "pair" &&
    typeof v["origin"] === "string" &&
    typeof v["code"] === "string"
  );
}

/**
 * The ONE guard for a CaptureResult — the messaging boundary uses it, and so
 * does `browser/scripting.ts` for the value a page's `__nimbusCapture` returned.
 */
export function isCaptureResult(v: unknown): v is CaptureResult {
  return (
    isObject(v) &&
    typeof v["url"] === "string" &&
    (v["canonicalUrl"] === undefined || typeof v["canonicalUrl"] === "string") &&
    (v["canonicalRejected"] === undefined || isCanonicalRejection(v["canonicalRejected"])) &&
    // Deliberately shallow. This value comes from a script running IN THE
    // PAGE, and `buildClipSource` rebuilds it from the five known fields
    // before anything is sent — so a malformed member is dropped there rather
    // than costing the user the whole capture here, which is the same trade
    // the gateway's own validator makes. What this rung IS for is refusing a
    // `source` that is not an object at all: that is caller error rather than
    // a page being creative.
    (v["source"] === undefined || isSourceShape(v["source"])) &&
    typeof v["title"] === "string" &&
    (v["mode"] === "article" || v["mode"] === "selection") &&
    typeof v["body"] === "string" &&
    typeof v["readableFound"] === "boolean" &&
    (v["shape"] === undefined || isCaptureShape(v["shape"])) &&
    (v["transcript"] === undefined || isTranscriptSource(v["transcript"])) &&
    (v["fallback"] === undefined || v["fallback"] === "main" || v["fallback"] === "page") &&
    // A body is a transcript or a fallback's text, never both.
    (v["fallback"] === undefined || v["transcript"] === undefined)
  );
}

export function isClipRequest(v: unknown): v is ClipRequest {
  return (
    isObject(v) &&
    v["kind"] === "clip" &&
    isCaptureResult(v["capture"]) &&
    Array.isArray(v["tags"]) &&
    v["tags"].every((t) => typeof t === "string")
  );
}

export function isClipResponse(v: unknown): v is ClipResponse {
  if (!isObject(v) || v["kind"] !== "clip") {
    return false;
  }
  if (v["ok"] === true) {
    return (
      (v["status"] === "created" || v["status"] === "updated") &&
      typeof v["bookmarked"] === "boolean"
    );
  }
  return (
    v["ok"] === false &&
    typeof v["reason"] === "string" &&
    (v["queued"] === undefined || typeof v["queued"] === "boolean")
  );
}

export function isClipPdfRequest(v: unknown): v is ClipPdfRequest {
  return (
    isObject(v) &&
    v["kind"] === "clip-pdf" &&
    typeof v["tabId"] === "number" &&
    Number.isInteger(v["tabId"]) &&
    typeof v["expectedUrl"] === "string" &&
    Array.isArray(v["tags"]) &&
    v["tags"].every((t) => typeof t === "string")
  );
}

export function isClipPdfPageRequest(v: unknown): v is ClipPdfPageRequest {
  return isObject(v) && v["kind"] === "clip-pdf-page" && typeof v["expectedUrl"] === "string";
}

/** The request as the worker uses it: the two known fields, nothing a sender added. */
export function rebuildClipPdfPageRequest(r: ClipPdfPageRequest): ClipPdfPageRequest {
  return { kind: "clip-pdf-page", expectedUrl: r.expectedUrl };
}

export function isClipPdfResponse(v: unknown): v is ClipPdfResponse {
  if (!isObject(v) || v["kind"] !== "clip-pdf") {
    return false;
  }
  if (v["ok"] === true) {
    return isPdfClipSuccess(v["success"]);
  }
  return (
    v["ok"] === false &&
    isPdfClipError(v["reason"]) &&
    (v["bookmark"] === undefined || isClipResponse(v["bookmark"])) &&
    (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
  );
}

export function isRelatedRequest(v: unknown): v is RelatedRequest {
  return (
    isObject(v) &&
    v["kind"] === "related" &&
    (v["title"] === undefined || typeof v["title"] === "string") &&
    (v["canonicalUrl"] === undefined || typeof v["canonicalUrl"] === "string") &&
    (v["selection"] === undefined || typeof v["selection"] === "string") &&
    (v["itemId"] === undefined || typeof v["itemId"] === "string")
  );
}

export function isRelatedResponse(v: unknown): v is RelatedResponse {
  if (!isObject(v) || v["kind"] !== "related") {
    return false;
  }
  if (v["ok"] === true) {
    return Array.isArray(v["items"]) && v["items"].every(isRelatedHit);
  }
  if (v["ok"] === false) {
    return typeof v["reason"] === "string";
  }
  return false;
}

export function isResolveRequest(v: unknown): v is ResolveRequest {
  return (
    isObject(v) &&
    v["kind"] === "resolve" &&
    typeof v["pageUrl"] === "string" &&
    (v["title"] === undefined || typeof v["title"] === "string")
  );
}

export function isCueOpenRequest(v: unknown): v is CueOpenRequest {
  return isObject(v) && v["kind"] === "cue-open";
}

/**
 * The bound on a `selection` intent's raw text. A size bound, not a term rule:
 * the panel still normalises the term and words its own refusal
 * (`MAX_TERM_LENGTH` is 128). It sits at `MAX_LOOKUP_URL_LEN`'s order of
 * magnitude, as the backstop for a palette that ever offers a refused term.
 */
export const MAX_INTENT_TEXT = 8192;

const SELECTION_INTENTS: readonly string[] = [
  "define",
  "related",
  "still-used",
] satisfies readonly PanelSelection["intent"][];
const BARE_INTENT_KINDS: ReadonlySet<string> = new Set(["deploy", "related", "candidates"]);

function isIntentText(v: unknown): v is string {
  return typeof v === "string" && v !== "" && v.length <= MAX_INTENT_TEXT;
}

/** A page or summoned lane: a term or resource lane's question is a selection,
 *  sent as one, so a bare lane intent for either is refused. */
function isIntentLane(v: unknown): v is AgentLane {
  if (!isAgentLane(v)) {
    return false;
  }
  const { input } = LANE_RULES[v];
  return input === "page" || input === "summoned";
}

/**
 * Narrows an intent arriving from a page (the palette is page-side code).
 * Every value is checked against a closed list at runtime — `kind`, `lane`,
 * the selection's `intent` — not only in the type.
 */
export function isPanelIntent(v: unknown): v is PanelIntent {
  if (!isObject(v)) {
    return false;
  }
  const kind = v["kind"];
  if (kind === "selection") {
    const intent = v["intent"];
    return (
      isIntentText(v["text"]) && typeof intent === "string" && SELECTION_INTENTS.includes(intent)
    );
  }
  if (kind === "lane") {
    return isIntentLane(v["lane"]);
  }
  return typeof kind === "string" && BARE_INTENT_KINDS.has(kind);
}

export function isAskPageRequest(v: unknown): v is AskPageRequest {
  return isObject(v) && v["kind"] === "ask-page";
}

export function isPaletteIntentRequest(v: unknown): v is PaletteIntentRequest {
  return isObject(v) && v["kind"] === "palette-intent" && isPanelIntent(v["intent"]);
}

export function isQuickClipRequest(v: unknown): v is QuickClipRequest {
  return (
    isObject(v) &&
    v["kind"] === "quick-clip" &&
    (v["mode"] === "article" || v["mode"] === "selection")
  );
}

export function isFetchRequest(v: unknown): v is FetchRequest {
  return isObject(v) && v["kind"] === "fetch" && typeof v["pageUrl"] === "string";
}

export function isRecogniseRequest(v: unknown): v is RecogniseRequest {
  return isObject(v) && v["kind"] === "recognise" && typeof v["pageUrl"] === "string";
}

function isCandidate(v: unknown): v is ResolveCandidate {
  return (
    isObject(v) &&
    typeof v["id"] === "string" &&
    typeof v["service"] === "string" &&
    typeof v["type"] === "string" &&
    typeof v["title"] === "string" &&
    (v["url"] === null || typeof v["url"] === "string")
  );
}

export function isResolvedItem(v: unknown): v is ResolvedItem {
  if (!isCandidate(v)) {
    return false;
  }
  const item = v as { modifiedAt?: unknown; branch?: unknown };
  // `branch` is optional, but present means sendable: `parseItem` drops any
  // other, so one arriving here was not written by this client.
  return (
    typeof item["modifiedAt"] === "number" &&
    (item["branch"] === undefined || isSendableBranch(item["branch"]))
  );
}

/**
 * Guards the DOMAIN outcome crossing the SW→panel boundary — not the wire shape.
 * The wire's `modified_at` is renamed in gateway-client.ts and never reaches here.
 */
function isResolveOutcome(v: unknown): v is ResolveOutcome {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "found") {
    return (
      isResolvedItem(v["item"]) &&
      typeof v["matchKind"] === "string" &&
      (RESOLVE_MATCH_KINDS as readonly string[]).includes(v["matchKind"])
    );
  }
  if (v["kind"] === "not-indexed" || v["kind"] === "unresolvable") {
    return typeof v["fetchable"] === "boolean";
  }
  if (v["kind"] !== "ambiguous") {
    return false;
  }
  return (
    typeof v["fetchable"] === "boolean" &&
    typeof v["truncated"] === "boolean" &&
    Array.isArray(v["candidates"]) &&
    v["candidates"].every(isCandidate)
  );
}

/** Exported so `agent-run-store.ts`'s storage guard can reuse this instead of
 *  hand-rolling a second copy — the exact drift class (a predicate that claims
 *  `v is X` while checking fewer fields than X has) that already shipped once
 *  in this repo as `isResolvedItem`. */
export function isScopeGap(v: unknown): v is ScopeGap {
  return (
    isObject(v) &&
    typeof v["label"] === "string" &&
    typeof v["required"] === "string" &&
    Array.isArray(v["granted"]) &&
    v["granted"].every((s) => typeof s === "string")
  );
}

function isForgeFile(v: unknown): boolean {
  // ABSENT is valid — every non-file recognition omits it. Present-but-malformed is not:
  // this value reaches a gateway query string, so a non-string here would be coerced into
  // one silently.
  if (v === undefined) {
    return true;
  }
  return isObject(v) && typeof v["repo"] === "string" && typeof v["refAndPath"] === "string";
}

function isRecognition(v: unknown): v is Recognition {
  if (!isObject(v)) {
    return false;
  }
  if (v["ok"] === true) {
    return (
      typeof v["product"] === "string" &&
      typeof v["kind"] === "string" &&
      typeof v["label"] === "string" &&
      typeof v["ref"] === "string" &&
      typeof v["resolveUrl"] === "string" &&
      isForgeFile(v["forgeFile"]) &&
      (v["scope"] === undefined || typeof v["scope"] === "string") &&
      (v["origin"] === undefined || typeof v["origin"] === "string")
    );
  }
  return v["ok"] === false && typeof v["reason"] === "string";
}

/**
 * Unlike `parseConnectorHealth` (which COERCES an unrecognised upstream state to
 * `"unknown"`, because that side reads the gateway's own HTTP body), this guard
 * REJECTS a `state` outside `CONNECTOR_STATES` outright. The producer here is our
 * own service worker, not an external gateway, so a `connector.state` this guard
 * has never seen means a bug in this client, not an older or unfamiliar gateway —
 * and a bug is exactly what a boundary guard must refuse, not paper over.
 */
function isConnectorHealth(v: unknown): v is ConnectorHealth {
  if (!isObject(v) || typeof v["state"] !== "string") {
    return false;
  }
  if (!(CONNECTOR_STATES as readonly string[]).includes(v["state"])) {
    return false;
  }
  return (
    v["lastSuccessfulSyncMs"] === undefined ||
    (typeof v["lastSuccessfulSyncMs"] === "number" && Number.isFinite(v["lastSuccessfulSyncMs"]))
  );
}

/** Every entry a lane this build knows, or the whole field is refused. An unknown
 *  name would key the panel's lane-state map with an id nothing can render.
 *
 *  The cast is on the KNOWN list, never on the datum — the same shape
 *  `isConnectorHealth` uses two functions up. `Array.isArray` narrows only to
 *  `any[]`, so casting each element to `AgentLane` would assert the very thing
 *  this guard exists to check. Widening `AGENT_LANES` to `readonly string[]`
 *  keeps the guard honest: the cast lands on the known list rather than the
 *  unknown datum, so the guard cannot be quietly weakened by someone widening
 *  the union later. */
function isAgentLaneList(v: unknown): v is readonly AgentLane[] {
  return Array.isArray(v) && v.every((x) => (AGENT_LANES as readonly string[]).includes(x));
}

function isFileResolution(v: unknown): v is FileResolution {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "found") {
    return typeof v["path"] === "string";
  }
  if (v["kind"] === "miss") {
    // REJECTS a reason outside the closed set rather than coercing it, matching
    // isConnectorHealth's own rule: the producer here is our own service worker,
    // and a reason it did not send is a bug, not an upstream variation.
    return (
      typeof v["reason"] === "string" &&
      FILE_MISS_REASONS.has(v["reason"]) &&
      typeof v["repo"] === "string"
    );
  }
  return v["kind"] === "unsupported";
}

/** The recognition is required on BOTH arms: a gateway failure must not erase
 *  the fact that the client knows what page this is. */
export function isResolveResponse(v: unknown): v is ResolveResponse {
  if (!isObject(v) || v["kind"] !== "resolve" || !isRecognition(v["recognition"])) {
    return false;
  }
  if (v["ok"] === true) {
    return (
      isResolveOutcome(v["outcome"]) &&
      (v["connector"] === undefined || isConnectorHealth(v["connector"])) &&
      (v["offeredLanes"] === undefined || isAgentLaneList(v["offeredLanes"])) &&
      (v["file"] === undefined || isFileResolution(v["file"]))
    );
  }
  return (
    v["ok"] === false &&
    typeof v["reason"] === "string" &&
    (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
  );
}

export function isRecognitionResponse(v: unknown): v is RecognitionResponse {
  if (!isObject(v) || v["kind"] !== "recognition") {
    return false;
  }
  if (v["ok"] === true) {
    return isRecognition(v["recognition"]);
  }
  return v["ok"] === false && typeof v["reason"] === "string";
}

/**
 * Guards the DOMAIN outcome crossing the SW→panel boundary — not the wire shape.
 * The wire's `status` field is parsed in gateway-client.ts and never reaches here.
 */
function isFetchOutcome(v: unknown): v is FetchOutcome {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "indexed") {
    return typeof v["itemId"] === "string";
  }
  return (
    v["kind"] === "unfetchable" || v["kind"] === "not-configured" || v["kind"] === "rate-limited"
  );
}

/** The recognition is required on BOTH arms, mirroring `isResolveResponse`: a
 *  gateway failure must not erase the fact that we know what page this is. */
export function isFetchResponse(v: unknown): v is FetchResponse {
  if (!isObject(v) || v["kind"] !== "fetch" || !isRecognition(v["recognition"])) {
    return false;
  }
  if (v["ok"] === true) {
    return isFetchOutcome(v["outcome"]);
  }
  return (
    v["ok"] === false &&
    typeof v["reason"] === "string" &&
    (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
  );
}

function isAgentLane(v: unknown): v is AgentLane {
  return typeof v === "string" && (AGENT_LANES as readonly string[]).includes(v);
}

/** Exported so `agent-run-store.ts`'s storage guard can reuse this instead of
 *  hand-rolling a second copy — the exact drift class (a predicate that claims
 *  `v is X` while checking fewer fields than X has) that already shipped once
 *  in this repo as `isResolvedItem`, and that `isLaneState` below was itself
 *  making with a bare `typeof v["reason"] === "string"` check before this. */
export function isAgentError(v: unknown): v is AgentError {
  return typeof v === "string" && (AGENT_ERRORS as readonly string[]).includes(v);
}

/**
 * The three optional lane inputs, narrowed identically for the run and the poll.
 *
 * `itemId` is checked for shape only — whether it names a real candidate is a
 * question about a resolve answer this module has never seen, so the handler
 * verifies it against the candidate set and refuses an id the gateway never
 * offered. An empty string is rejected here because it can only be a bug: it
 * would key a cache entry under nothing.
 *
 * `term` must arrive ALREADY normalised. The guard re-runs `normaliseTerm` and
 * demands the input equals its own normal form, so an over-long or whitespace-
 * ragged term is refused at the boundary rather than rewritten by it — a guard
 * that quietly repaired its input would be validating nothing. The panel does
 * the normalising, and renders the refusal copy itself, because it is the side
 * that still has the user in front of it.
 */
function hasValidLaneInput(v: Record<string, unknown>): boolean {
  const itemId = v["itemId"];
  const term = v["term"];
  const resourceRef = v["resourceRef"];
  return (
    (itemId === undefined || (typeof itemId === "string" && itemId !== "")) &&
    (term === undefined || isNormalisedTerm(term)) &&
    (resourceRef === undefined || isNormalisedResourceRef(resourceRef))
  );
}

export function isAgentRunRequest(v: unknown): v is AgentRunRequest {
  return (
    isObject(v) &&
    v["kind"] === "agent-run" &&
    isAgentLane(v["lane"]) &&
    typeof v["pageUrl"] === "string" &&
    hasValidLaneInput(v)
  );
}

export function isAgentStateRequest(v: unknown): v is AgentStateRequest {
  return (
    isObject(v) &&
    v["kind"] === "agent-state" &&
    isAgentLane(v["lane"]) &&
    typeof v["pageUrl"] === "string" &&
    hasValidLaneInput(v)
  );
}

/**
 * The two caps this guard enforces, duplicated from `shared/brief.ts` rather
 * than imported.
 *
 * Deliberate: this module is the narrowing boundary every entry point imports,
 * and pulling in the brief module here would drag `types.ts` into it. A test
 * asserts the two agree (`messages.test.ts`), so the duplication is checked
 * rather than trusted.
 */
const MAX_BRIEF_SOURCES = 20;
const MAX_BRIEF_QUESTION_CHARS = 4000;

function isBriefPick(v: unknown): v is BriefPick {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "tab") {
    const id = v["id"];
    const url = v["url"];
    // The url is checked only when present: the brief page's picks carry none.
    const urlOk = url === undefined || (typeof url === "string" && safeHttpUrl(url) !== null);
    return typeof id === "number" && Number.isInteger(id) && id >= 0 && urlOk;
  }
  if (v["kind"] === "passages") {
    // safeHttpUrl, not `typeof === "string"`: the shipped scheme validation
    // rather than a second, weaker rule beside it.
    return typeof v["url"] === "string" && safeHttpUrl(v["url"]) !== null;
  }
  return false;
}

export function isBriefStartRequest(v: unknown): v is BriefStartRequest {
  if (!isObject(v) || v["kind"] !== "brief-start") {
    return false;
  }
  const question = v["question"];
  if (typeof question !== "string" || question.trim() === "") {
    return false;
  }
  if (question.length > MAX_BRIEF_QUESTION_CHARS) {
    return false;
  }
  const picks = v["picks"];
  if (!Array.isArray(picks) || picks.length === 0 || picks.length > MAX_BRIEF_SOURCES) {
    return false;
  }
  if (typeof v["useIndex"] !== "boolean") {
    return false;
  }
  return picks.every(isBriefPick);
}

function isBriefQuestion(question: unknown): question is string {
  return (
    typeof question === "string" &&
    question.trim() !== "" &&
    question.length <= MAX_BRIEF_QUESTION_CHARS
  );
}

function isSafePageUrl(url: unknown): url is string {
  return typeof url === "string" && safeHttpUrl(url) !== null;
}

export function isBriefPanelStartRequest(v: unknown): v is BriefPanelStartRequest {
  return (
    isObject(v) &&
    v["kind"] === "brief-panel-start" &&
    isBriefQuestion(v["question"]) &&
    typeof v["useIndex"] === "boolean" &&
    isSafePageUrl(v["pageUrl"])
  );
}

export function isBriefPanelLatestRequest(v: unknown): v is BriefPanelLatestRequest {
  return isObject(v) && v["kind"] === "brief-panel-latest" && isSafePageUrl(v["pageUrl"]);
}

/**
 * `at` is the passage's capture instant, and it is OPTIONAL: absent means "the
 * whole page". So it is checked as an integer only when present — accepting a
 * fractional or non-numeric `at` would silently match no passage and read to the
 * user as a remove that did nothing.
 */
export function isPassageDropRequest(v: unknown): v is PassageDropRequest {
  if (!isObject(v) || v["kind"] !== "passage-drop") {
    return false;
  }
  if (typeof v["url"] !== "string" || safeHttpUrl(v["url"]) === null) {
    return false;
  }
  const at = v["at"];
  return at === undefined || (typeof at === "number" && Number.isInteger(at));
}

export function isPassageClearRequest(v: unknown): v is PassageClearRequest {
  return isObject(v) && v["kind"] === "passage-clear";
}

export function isTagHistoryClearRequest(v: unknown): v is TagHistoryClearRequest {
  return isObject(v) && v["kind"] === "tag-history-clear";
}

export function isTagHistoryClearResponse(v: unknown): v is TagHistoryClearResponse {
  return isObject(v) && v["kind"] === "tag-history-clear" && typeof v["ok"] === "boolean";
}

/**
 * Every arm of a `LaneState`, with the `done` arm's rule supplied by the caller.
 *
 * A lane state is read back in two places — the SW→panel boundary below and the
 * run store (`agent-run-store.ts`), whose storage is external input too. Every
 * arm but `done` must be checked identically by both, so it is written once
 * here; a new `LaneState` kind is then one edit, not two that can disagree. The
 * `done` arm differs ON PURPOSE — the store's guard discards a whole run on
 * `false`, so it checks `brief` only — and each caller states its own rule at
 * the call.
 *
 * `failed`: a known reason, with the optional scope gap and detail each ABSENT
 * or well-formed. Any other `kind` is not a lane state at all.
 */
export function isLaneStateWith(
  v: unknown,
  isDone: (state: Record<string, unknown>) => boolean,
): v is LaneState {
  if (!isObject(v)) {
    return false;
  }
  if (v["kind"] === "collapsed") {
    return true;
  }
  if (v["kind"] === "running") {
    return typeof v["runId"] === "string";
  }
  if (v["kind"] === "done") {
    return isDone(v);
  }
  return (
    v["kind"] === "failed" &&
    isAgentError(v["reason"]) &&
    (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"])) &&
    (v["detail"] === undefined || typeof v["detail"] === "string")
  );
}

/**
 * Guards the DOMAIN state crossing the SW→panel boundary — not the wire shape.
 * The wire's `status`/`runId`/`failureReason` vocabulary is parsed in
 * gateway-client.ts and never reaches here (mirrors isResolveOutcome/isLedgerOutcome
 * above).
 */
function isLaneState(v: unknown, lane: AgentLane): v is LaneState {
  return isLaneStateWith(v, (done) => {
    if (typeof done["brief"] !== "string") {
      return false;
    }
    // Each optional field must be ABSENT or well-formed. Re-uses the same
    // predicates the SW narrowed with, rather than a second hand-rolled copy —
    // the predicate-vs-type drift class that already shipped once as
    // `isResolvedItem`. `lane` is in scope here because the envelope carries it.
    return (
      (done["gaps"] === undefined || gapNotesFrom(done["gaps"]) !== undefined) &&
      (done["synthesis"] === undefined || synthesisFrom(done["synthesis"]) !== undefined) &&
      (done["findings"] === undefined || laneFindingsFrom(lane, done["findings"]) !== undefined) &&
      (done["itemUrls"] === undefined || itemUrlMapFrom(done["itemUrls"]) !== undefined)
    );
  });
}

export function isAgentStateResponse(v: unknown): v is AgentStateResponse {
  return (
    isObject(v) &&
    v["kind"] === "agent-state" &&
    isAgentLane(v["lane"]) &&
    isLaneState(v["state"], v["lane"])
  );
}

export function isQueueListRequest(v: unknown): v is QueueListRequest {
  return isObject(v) && v["kind"] === "queue-list";
}

export function isQueueRetryRequest(v: unknown): v is QueueRetryRequest {
  return (
    isObject(v) &&
    v["kind"] === "queue-retry" &&
    (v["url"] === undefined || typeof v["url"] === "string")
  );
}

export function isQueueRemoveRequest(v: unknown): v is QueueRemoveRequest {
  return isObject(v) && v["kind"] === "queue-remove" && typeof v["url"] === "string";
}

function isQueuedClipView(v: unknown): v is QueuedClipView {
  return (
    isObject(v) &&
    typeof v["url"] === "string" &&
    typeof v["title"] === "string" &&
    typeof v["queuedAt"] === "number" &&
    typeof v["attempts"] === "number" &&
    (v["lastReason"] === undefined || typeof v["lastReason"] === "string")
  );
}

export function isQueueResponse(v: unknown): v is QueueResponse {
  return (
    isObject(v) &&
    v["kind"] === "queue" &&
    Array.isArray(v["items"]) &&
    v["items"].every(isQueuedClipView)
  );
}

export function isConnectionStatusRequest(v: unknown): v is ConnectionStatusRequest {
  return isObject(v) && v["kind"] === "connection-status";
}

export function isUnpairRequest(v: unknown): v is UnpairRequest {
  return isObject(v) && v["kind"] === "unpair";
}

export function isDiscoverRequest(v: unknown): v is DiscoverRequest {
  return isObject(v) && v["kind"] === "discover";
}

export function isConnectionResponse(v: unknown): v is ConnectionResponse {
  if (!isObject(v) || v["kind"] !== "connection") {
    return false;
  }
  if (v["paired"] === false) {
    return true;
  }
  if (v["paired"] === true) {
    return (
      typeof v["label"] === "string" &&
      typeof v["origin"] === "string" &&
      typeof v["pairedAt"] === "number" &&
      typeof v["queueDepth"] === "number" &&
      typeof v["reachable"] === "boolean" &&
      typeof v["stale"] === "boolean" &&
      (v["lastClipAt"] === undefined || typeof v["lastClipAt"] === "number")
    );
  }
  return false;
}

/** The reasons the worker can refuse a deploy-readiness request. Closed, and
 *  single-sourced so the guard reads this rather than a second literal list. */
export const DEPLOY_REFUSALS = ["unbound", "unreachable", "server_error", "malformed"] as const;
export type DeployRefusal = (typeof DEPLOY_REFUSALS)[number];

export interface DeployPreflightRequest {
  readonly kind: "deploy-preflight";
  readonly product: Product;
  /**
   * The matched `ConfiguredOrigin.origin` (`Recognition.origin`). Part of the
   * binding identity alongside `product`/`scope` — see `ServiceBinding.origin`'s
   * doc comment for why two self-hosted instances of one product must not share
   * a binding. Untrusted, like `scope` below — it arrives from a content script.
   */
  readonly origin: string;
  /** The recogniser's repo-level scope. Untrusted — it arrives from a content
   *  script — so it is guarded here like every other page-supplied value. */
  readonly scope: string;
  /**
   * The page's own branch — `item.branch` on the resolve answer the panel
   * already has (gateway v10.13.0+). This is §4.3's first rung: the worker has
   * no way to resolve the page itself at this point, so a request without it
   * falls to the binding's `defaultBranch`.
   *
   * Untrusted, like `scope` — it arrives from a content script. The guard checks
   * only that it is a string; the handler sends it only when `isSendableBranch`
   * (`1..MAX_BRANCH_LEN`) and otherwise falls back to the binding's default.
   */
  readonly targetRef?: string;
}

/**
 * What asking `GET /v1/services/resolve` produced, as STRUCTURE — never prose.
 * `deploy-view.ts` owns every English string; the tempting shortcut is to have
 * the worker return the note it already knows, and that is the layering this
 * repo keeps everywhere else.
 *
 * `ambiguous` carries `serviceId` ALONGSIDE the candidates because the gateway
 * answers both (`docs/architecture.md`, "`services/resolve` seeds the bind form
 * from the worker, never the panel": `service` is `candidates[0]`, never null,
 * when ambiguous) — so no view ever indexes into `candidates` to find its seed.
 *
 * `silent` folds 404, `unauthorized`, `rate_limited`, `unreachable` and
 * `server_error` together AT THIS BOUNDARY, because the panel renders them
 * identically: the guess, and no sentence. The distinctions are not lost —
 * they live on `ServiceResolveError`, and the Options check reads them —
 * they are merely not carried into a surface that would say nothing with them.
 */
export type ServiceResolutionOutcome =
  | { readonly kind: "resolved"; readonly serviceId: string }
  | {
      readonly kind: "ambiguous";
      readonly serviceId: string;
      readonly candidates: readonly string[];
    }
  | { readonly kind: "unclaimed" }
  | { readonly kind: "forbidden"; readonly scopeGap?: ScopeGap }
  | { readonly kind: "silent" };

export type DeployPreflightResponse =
  | {
      readonly kind: "deploy-preflight";
      readonly ok: true;
      /**
       * The bound id the verdict was computed for. Read by the section's DORA
       * link (C10.2): the page must open for the id the BINDING resolved to, not
       * one the page happened to guess.
       */
      readonly serviceId: string;
      /** Where `preflight.target_ref` came from; only the worker knows. */
      readonly refBasis: RefBasis;
      readonly preflight: DeployPreflightResult;
    }
  | {
      readonly kind: "deploy-preflight";
      readonly ok: false;
      readonly reason: "unbound";
      /**
       * REQUIRED, unlike the optional field this replaced: `guessServiceId()`
       * returns `string` and never `undefined`, so the optional marker only ever
       * forced a `?? ""` at the one call site that reads it.
       */
      readonly guessServiceId: string;
      readonly resolution: ServiceResolutionOutcome;
    }
  | {
      readonly kind: "deploy-preflight";
      readonly ok: false;
      readonly reason: Exclude<DeployRefusal, "unbound">;
    };

export interface ServiceBindingsListRequest {
  readonly kind: "service-bindings-list";
}

export type ServiceBindingsListResponse =
  | {
      readonly kind: "service-bindings-list";
      readonly ok: true;
      readonly bindings: readonly ServiceBinding[];
    }
  | { readonly kind: "service-bindings-list"; readonly ok: false };

export interface ServiceBindRequest {
  readonly kind: "service-bind";
  readonly binding: ServiceBinding;
}

export interface ServiceUnbindRequest {
  readonly kind: "service-unbind";
  readonly product: Product;
  /** See `DeployPreflightRequest.origin` — part of the binding identity. */
  readonly origin: string;
  readonly scope: string;
}

export type ServiceBindResponse =
  | { readonly kind: "service-bind"; readonly ok: true }
  | {
      readonly kind: "service-bind";
      readonly ok: false;
      readonly reason: "unknown_service" | "unreachable" | "server_error" | "malformed";
    };

export function isDeployPreflightRequest(v: unknown): v is DeployPreflightRequest {
  if (!isObject(v) || v["kind"] !== "deploy-preflight") {
    return false;
  }
  const ref = v["targetRef"];
  return (
    isProduct(v["product"]) &&
    typeof v["origin"] === "string" &&
    v["origin"] !== "" &&
    typeof v["scope"] === "string" &&
    v["scope"] !== "" &&
    // Only the type is checked here: an empty or over-long ref is not a reason
    // to refuse the request — the handler's `isSendableBranch` drops it and
    // falls back to the binding's default branch.
    (ref === undefined || typeof ref === "string")
  );
}

export function isServiceBindingsListRequest(v: unknown): v is ServiceBindingsListRequest {
  return isObject(v) && v["kind"] === "service-bindings-list";
}

export function isServiceBindRequest(v: unknown): v is ServiceBindRequest {
  return isObject(v) && v["kind"] === "service-bind" && isServiceBinding(v["binding"]);
}

export function isServiceUnbindRequest(v: unknown): v is ServiceUnbindRequest {
  return (
    isObject(v) &&
    v["kind"] === "service-unbind" &&
    isProduct(v["product"]) &&
    typeof v["origin"] === "string" &&
    v["origin"] !== "" &&
    typeof v["scope"] === "string" &&
    v["scope"] !== ""
  );
}

const RESOLUTION_KINDS = ["resolved", "ambiguous", "unclaimed", "forbidden", "silent"] as const;

/**
 * The SAME contract `parseServiceResolution` (`./deploy.ts`) enforces on the
 * `GET /v1/services/resolve` body this outcome is derived from — one shape, two
 * boundaries, and they must not disagree.
 *
 * Every id is bounded by `MAX_SERVICE_ID_LEN` through the parser's own
 * `sendableId`, never a second inline spelling of the bound: an id longer than
 * the gateway's limit can never be sent back to it, so it must not be readable
 * back as though it could. `ambiguous` additionally asserts what the word
 * means — at least two candidates, and the nominated `serviceId` among them.
 * A bare `typeof === "string"` here let a message the wire parser would have
 * rejected through, and the panel rendered the impossible choice it described:
 * an ambiguous picker offering one option, or a seed no chip can re-select
 * after a failed bind.
 */
function isServiceResolutionOutcome(v: unknown): v is ServiceResolutionOutcome {
  if (!isObject(v)) return false;
  const kind = v["kind"];
  if (typeof kind !== "string" || !(RESOLUTION_KINDS as readonly string[]).includes(kind)) {
    return false;
  }
  if (kind === "resolved") return sendableId(v["serviceId"]);
  if (kind === "ambiguous") {
    const c = v["candidates"];
    // The same contract `parseServiceResolution` enforces on the wire body this
    // outcome is derived from, restated at the message boundary — see
    // `isServiceResolutionOutcome`'s doc comment.
    return (
      sendableId(v["serviceId"]) &&
      Array.isArray(c) &&
      c.length > 1 &&
      c.every(sendableId) &&
      c.includes(v["serviceId"])
    );
  }
  if (kind === "forbidden") {
    return v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]);
  }
  return true;
}

/**
 * The worker sends the PARSED preflight, and `parseDeployPreflight` reads the
 * wire shape: over a parsed `risk` it returns no member at all, so it would
 * accept any value there. The parsed risk is checked by its own guard instead,
 * and an absent one is fine — an older gateway sends none.
 */
function parsedRiskOk(preflight: unknown): boolean {
  if (!isObject(preflight) || preflight["risk"] === undefined) return true;
  return isDeployRisk(preflight["risk"]);
}

export function isDeployPreflightResponse(v: unknown): v is DeployPreflightResponse {
  if (!isObject(v) || v["kind"] !== "deploy-preflight") {
    return false;
  }
  if (v["ok"] === true) {
    return (
      typeof v["serviceId"] === "string" &&
      isRefBasis(v["refBasis"]) &&
      parseDeployPreflight(v["preflight"]) !== null &&
      parsedRiskOk(v["preflight"])
    );
  }
  if (v["ok"] !== false || typeof v["reason"] !== "string") {
    return false;
  }
  if (!(DEPLOY_REFUSALS as readonly string[]).includes(v["reason"])) {
    return false;
  }
  if (v["reason"] === "unbound") {
    return typeof v["guessServiceId"] === "string" && isServiceResolutionOutcome(v["resolution"]);
  }
  return true;
}

export function isServiceBindingsListResponse(v: unknown): v is ServiceBindingsListResponse {
  if (!isObject(v) || v["kind"] !== "service-bindings-list") {
    return false;
  }
  if (v["ok"] === true) {
    const list = v["bindings"];
    return Array.isArray(list) && list.every(isServiceBinding);
  }
  return v["ok"] === false;
}

export function isServiceBindResponse(v: unknown): v is ServiceBindResponse {
  if (!isObject(v) || v["kind"] !== "service-bind") {
    return false;
  }
  if (v["ok"] === true) {
    return true;
  }
  const reason = v["reason"];
  return (
    v["ok"] === false &&
    (reason === "unknown_service" ||
      reason === "unreachable" ||
      reason === "server_error" ||
      reason === "malformed")
  );
}

// ── The DORA page (C10.2) ─────────────────────────────────────────────────

/** One headline envelope for one range. `range` is a NAME, never milliseconds:
 *  the worker resolves it through `RANGES`, so a page cannot ask for a window
 *  that splits into short buckets or crosses the 400-bucket ceiling. */
export interface DoraMetricsRequest {
  readonly kind: "dora-metrics";
  readonly serviceId: string;
  readonly range: DoraRangeId;
}

export type DoraMetricsResponse =
  | { readonly kind: "dora-metrics"; readonly ok: true; readonly result: DoraMetricsResult }
  | { readonly kind: "dora-metrics"; readonly ok: false; readonly reason: DoraReadFailure };

export interface MetricsStatsRequest {
  readonly kind: "metrics-stats";
  readonly serviceId: string;
  readonly range: DoraRangeId;
  readonly metric: StatsMetricId;
}

export type MetricsStatsResponse =
  | { readonly kind: "metrics-stats"; readonly ok: true; readonly series: StatsSeries }
  | { readonly kind: "metrics-stats"; readonly ok: false; readonly reason: StatsReadFailure };

/**
 * Open `dora.html?service=<id>` in a new tab — sent by the panel's deploy
 * section, which is a content script and cannot call `chrome.tabs.create`.
 *
 * Why a message and not an `<a href="chrome-extension://…">`: a web page can
 * only navigate to an extension page declared web-accessible, and declaring
 * `dora.html` so would let any site probe for this extension. Do not
 * "simplify" this into an anchor.
 *
 * NO REPLY, on the `cue-open` precedent: the route returns `false`, closing
 * the channel, and the sender fires it as `void send(…).catch(() => undefined)`.
 */
export interface OpenDoraRequest {
  readonly kind: "open-dora";
  readonly serviceId: string;
}

export function isDoraMetricsRequest(v: unknown): v is DoraMetricsRequest {
  return (
    isObject(v) &&
    v["kind"] === "dora-metrics" &&
    sendableId(v["serviceId"]) &&
    isDoraRangeId(v["range"])
  );
}

export function isMetricsStatsRequest(v: unknown): v is MetricsStatsRequest {
  return (
    isObject(v) &&
    v["kind"] === "metrics-stats" &&
    sendableId(v["serviceId"]) &&
    isDoraRangeId(v["range"]) &&
    isStatsMetricId(v["metric"])
  );
}

export function isOpenDoraRequest(v: unknown): v is OpenDoraRequest {
  return isObject(v) && v["kind"] === "open-dora" && sendableId(v["serviceId"]);
}

/** Re-parses the envelope against the service the PAGE asked for: a reply
 *  crossing `chrome.runtime` is external input to the page, too. */
export function isDoraMetricsResponse(v: unknown, serviceId: string): v is DoraMetricsResponse {
  if (!isObject(v) || v["kind"] !== "dora-metrics") return false;
  if (v["ok"] === true) return parseDoraMetrics(v["result"], serviceId) !== null;
  return v["ok"] === false && (DORA_READ_FAILURES as readonly unknown[]).includes(v["reason"]);
}

export function isMetricsStatsResponse(
  v: unknown,
  serviceId: string,
  metric: StatsMetricId,
): v is MetricsStatsResponse {
  if (!isObject(v) || v["kind"] !== "metrics-stats") return false;
  if (v["ok"] === true) return parseStatsSeries(v["series"], serviceId, metric) !== null;
  return v["ok"] === false && (STATS_READ_FAILURES as readonly unknown[]).includes(v["reason"]);
}

export interface ServiceBindingsCheckRequest {
  readonly kind: "service-bindings-check";
}

// Mirrors `ServiceResolveError` (background/deploy-client.ts) member for
// member. "malformed" is NOT here because it is not there: a body the guard
// rejects maps to `server_error`, so no branch can produce it, and a state no
// code can reach is a branch a reader will write and never exercise.
//
// Declared as a runtime list, and `CheckUncheckedReason` derived from it below,
// rather than importing `ServiceResolveError` itself: `src/shared/` is the
// layer `src/background/` consumes, never the reverse. The two types stay
// structurally identical, so a `ServiceResolveError` value still assigns
// straight into `unchecked.reason` — and if `ServiceResolveError` ever gains a
// seventh member, that assignment stops compiling until this list is updated
// to match, which is the right outcome.
const CHECK_UNCHECKED_REASONS = [
  "unauthorized",
  "insufficient_scope",
  "unsupported",
  "rate_limited",
  "unreachable",
  "server_error",
] as const;
/**
 * Exported because `bindings-view.ts` renders a sentence per member, keyed by
 * a `Record<CheckUncheckedReason, string>` — a seventh member is then a
 * compile error there until it is given words, which is the whole reason this
 * type is finer-grained than the bind form's single `silent`.
 */
export type CheckUncheckedReason = (typeof CHECK_UNCHECKED_REASONS)[number];

export type BindingCheckStatus =
  | { readonly state: "agrees" }
  | { readonly state: "disagrees"; readonly proposedServiceId: string }
  | { readonly state: "unclaimed" }
  | { readonly state: "ambiguous"; readonly candidates: readonly string[] }
  | { readonly state: "unchecked"; readonly reason: CheckUncheckedReason };

export interface ServiceBindingCheckRow {
  readonly binding: ServiceBinding;
  readonly status: BindingCheckStatus;
}

export type ServiceBindingsCheckResponse =
  | {
      readonly kind: "service-bindings-check";
      readonly ok: true;
      readonly rows: readonly ServiceBindingCheckRow[];
    }
  | {
      readonly kind: "service-bindings-check";
      readonly ok: false;
      readonly reason: "not_paired" | "server_error";
    };

const CHECK_STATES = ["agrees", "disagrees", "unclaimed", "ambiguous", "unchecked"] as const;

function isBindingCheckStatus(v: unknown): v is BindingCheckStatus {
  if (!isObject(v)) return false;
  const state = v["state"];
  if (typeof state !== "string" || !(CHECK_STATES as readonly string[]).includes(state)) {
    return false;
  }
  // Bounded ids and a real ambiguity, the same contract
  // `isServiceResolutionOutcome` above restates from `parseServiceResolution`.
  // No membership check here: this status carries no `serviceId` to be a member
  // OF — the row's own binding holds the stored id, and the check exists
  // precisely because the gateway may no longer name it.
  if (state === "disagrees") return sendableId(v["proposedServiceId"]);
  if (state === "ambiguous") {
    const c = v["candidates"];
    return Array.isArray(c) && c.length > 1 && c.every(sendableId);
  }
  if (state === "unchecked") {
    const r = v["reason"];
    return typeof r === "string" && (CHECK_UNCHECKED_REASONS as readonly string[]).includes(r);
  }
  return true;
}

/**
 * Validates EVERY ROW — the binding through `isServiceBinding`, the status
 * through its own closed sets. `Array.isArray(rows)` alone, or
 * `typeof reason === "string"`, would type-narrow far more than it checks: the
 * recurring defect in this codebase is a guard that accepts `string` for a
 * closed union, or a validator that passes the caller's object through.
 */
export function isServiceBindingsCheckResponse(v: unknown): v is ServiceBindingsCheckResponse {
  if (!isObject(v) || v["kind"] !== "service-bindings-check") return false;
  if (v["ok"] === true) {
    const rows = v["rows"];
    return (
      Array.isArray(rows) &&
      rows.every(
        (r) => isObject(r) && isServiceBinding(r["binding"]) && isBindingCheckStatus(r["status"]),
      )
    );
  }
  return v["ok"] === false && (v["reason"] === "not_paired" || v["reason"] === "server_error");
}

export function isServiceBindingsCheckRequest(v: unknown): v is ServiceBindingsCheckRequest {
  return isObject(v) && v["kind"] === "service-bindings-check";
}

// ── Pre-review on a pull-request page (N8.1) ──────────────────────────────

/**
 * Ask for the pre-review brief of the page the panel is on. Only the URL
 * crosses: the worker re-runs `recognise` against its own configured origins
 * and asks the gateway only for a `pr` recognition, so a content script cannot
 * steer the request at an arbitrary URL.
 */
export interface PrereviewRequest {
  readonly kind: "prereview";
  readonly pageUrl: string;
}

/** The failures that carry nothing but their name. */
const PREREVIEW_OUTCOMES = [
  "not_a_pr_page",
  "unpaired",
  "unsupported",
  "unauthorized",
  "rate_limited",
  "unreachable",
  "timeout",
  "server_error",
  "malformed",
] as const;

export type PrereviewOutcome = (typeof PREREVIEW_OUTCOMES)[number];

export type PrereviewResponse =
  | { readonly kind: "prereview"; readonly ok: true; readonly brief: PrereviewBrief }
  | {
      readonly kind: "prereview";
      readonly ok: false;
      readonly reason: "unresolved";
      readonly miss: PrereviewMissReason;
    }
  | {
      readonly kind: "prereview";
      readonly ok: false;
      readonly reason: "insufficient_scope";
      /** Whether the user dismissed the scope hint. The request is sent either
       *  way; this only decides whether the panel renders the refusal. */
      readonly dismissed: boolean;
      readonly scopeGap?: ScopeGap;
    }
  | { readonly kind: "prereview"; readonly ok: false; readonly reason: PrereviewOutcome };

/** Hide the pre-review scope hint from now on. */
export interface PrereviewDismissRequest {
  readonly kind: "prereview-dismiss";
}

/** `ok: false` when the flag could not be saved — the hint shows again next time. */
export type PrereviewDismissResponse =
  | { readonly kind: "prereview-dismiss"; readonly ok: true }
  | { readonly kind: "prereview-dismiss"; readonly ok: false };

/** The same bound the clip lookup puts on a page URL. */
const MAX_PREREVIEW_URL_LEN = 8192;

export function isPrereviewRequest(v: unknown): v is PrereviewRequest {
  return (
    isObject(v) &&
    v["kind"] === "prereview" &&
    typeof v["pageUrl"] === "string" &&
    v["pageUrl"] !== "" &&
    v["pageUrl"].length <= MAX_PREREVIEW_URL_LEN
  );
}

/**
 * Every arm narrowed against its closed list, and the brief through the same
 * parser the client applied to the wire body — a guard that accepted `string`
 * for `reason` or `miss` would type-narrow far more than it checks.
 */
export function isPrereviewResponse(v: unknown): v is PrereviewResponse {
  if (!isObject(v) || v["kind"] !== "prereview") return false;
  if (v["ok"] === true) return parsePrereviewBrief(v["brief"]) !== null;
  if (v["ok"] !== false) return false;
  const reason = v["reason"];
  if (reason === "unresolved") return isPrereviewMissReason(v["miss"]);
  if (reason === "insufficient_scope") {
    return (
      typeof v["dismissed"] === "boolean" &&
      (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
    );
  }
  return typeof reason === "string" && (PREREVIEW_OUTCOMES as readonly string[]).includes(reason);
}

export function isPrereviewDismissRequest(v: unknown): v is PrereviewDismissRequest {
  return isObject(v) && v["kind"] === "prereview-dismiss";
}

export function isPrereviewDismissResponse(v: unknown): v is PrereviewDismissResponse {
  return isObject(v) && v["kind"] === "prereview-dismiss" && typeof v["ok"] === "boolean";
}

// ── The incident record on a page that carries one (N8.2, N8.7, N8.8)

/**
 * Ask for the assembled incident record of the page the panel is on. Only the
 * URL crosses: the worker re-runs `recognise` against its own configured
 * origins and asks the gateway only for a recognition `hasIncidentRecord` admits, so a
 * content script cannot steer the request at an arbitrary URL.
 */
export interface IncidentRequest {
  readonly kind: "incident";
  readonly pageUrl: string;
}

/** The failures that carry nothing but their name. */
const INCIDENT_OUTCOMES = [
  "not_an_incident_page",
  "unpaired",
  "ambiguous",
  "unsupported",
  "unauthorized",
  "rate_limited",
  "unreachable",
  "timeout",
  "server_error",
  "malformed",
] as const;

export type IncidentOutcome = (typeof INCIDENT_OUTCOMES)[number];

export type IncidentResponse =
  | { readonly kind: "incident"; readonly ok: true; readonly record: IncidentView }
  | {
      readonly kind: "incident";
      readonly ok: false;
      readonly reason: "miss";
      readonly miss: IncidentMissReason;
    }
  | {
      readonly kind: "incident";
      readonly ok: false;
      readonly reason: "insufficient_scope";
      /** Whether the user dismissed the scope hint. The request is sent either
       *  way; this only decides whether the panel renders the refusal. */
      readonly dismissed: boolean;
      readonly scopeGap?: ScopeGap;
    }
  | { readonly kind: "incident"; readonly ok: false; readonly reason: IncidentOutcome };

/** Hide the incident-record scope hint from now on. */
export interface IncidentsHintDismissRequest {
  readonly kind: "incidents-hint-dismiss";
}

/** `ok: false` when the flag could not be saved — the hint shows again next time. */
export type IncidentsHintDismissResponse =
  | { readonly kind: "incidents-hint-dismiss"; readonly ok: true }
  | { readonly kind: "incidents-hint-dismiss"; readonly ok: false };

/** The same bound the pre-review request puts on a page URL. */
const MAX_INCIDENT_URL_LEN = 8192;

export function isIncidentRequest(v: unknown): v is IncidentRequest {
  return (
    isObject(v) &&
    v["kind"] === "incident" &&
    typeof v["pageUrl"] === "string" &&
    v["pageUrl"] !== "" &&
    v["pageUrl"].length <= MAX_INCIDENT_URL_LEN
  );
}

/**
 * Every arm narrowed against its closed list, and the record through the same
 * strictness the client applied to the wire body (`parseIncidentView`).
 */
export function isIncidentResponse(v: unknown): v is IncidentResponse {
  if (!isObject(v) || v["kind"] !== "incident") return false;
  if (v["ok"] === true) return parseIncidentView(v["record"]) !== null;
  if (v["ok"] !== false) return false;
  const reason = v["reason"];
  if (reason === "miss") return isIncidentMissReason(v["miss"]);
  if (reason === "insufficient_scope") {
    return (
      typeof v["dismissed"] === "boolean" &&
      (v["scopeGap"] === undefined || isScopeGap(v["scopeGap"]))
    );
  }
  return typeof reason === "string" && (INCIDENT_OUTCOMES as readonly string[]).includes(reason);
}

export function isIncidentsHintDismissRequest(v: unknown): v is IncidentsHintDismissRequest {
  return isObject(v) && v["kind"] === "incidents-hint-dismiss";
}

export function isIncidentsHintDismissResponse(v: unknown): v is IncidentsHintDismissResponse {
  return isObject(v) && v["kind"] === "incidents-hint-dismiss" && typeof v["ok"] === "boolean";
}
