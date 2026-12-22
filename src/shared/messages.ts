// Typed message envelope passed between the popup/content scripts and the
// background service worker via chrome.runtime messaging. External data crossing
// the messaging boundary is `unknown` until narrowed by a guard here — never `any`.

import type {
  AgentRunRequest,
  AgentStateRequest,
  AgentStateResponse,
} from "./messages/agent-lanes.ts";
import type {
  BriefLogClearRequest,
  BriefLogRequest,
  BriefPanelLatestRequest,
  BriefPanelStartRequest,
  BriefSaveRequest,
  BriefStartRequest,
  BriefStateRequest,
  BriefTabsRequest,
  PassageClearRequest,
  PassageDropRequest,
  TagHistoryClearRequest,
} from "./messages/brief.ts";
import type {
  CaptureRequest,
  CaptureResponse,
  PairRequest,
  PairResponse,
} from "./messages/capture.ts";
import type {
  ClipPdfPageRequest,
  ClipPdfRequest,
  ClipPdfResponse,
  ClipRequest,
  ClipResponse,
} from "./messages/clip.ts";
import type { DeployPreflightRequest } from "./messages/deploy.ts";
import type { DoraMetricsRequest, MetricsStatsRequest, OpenDoraRequest } from "./messages/dora.ts";
import type {
  EgressProveRequest,
  EgressVerifyRequest,
  EgressWindowRequest,
} from "./messages/egress.ts";
import type { IncidentRequest, IncidentsHintDismissRequest } from "./messages/incident.ts";
import type { ClipLookupRequest, RelatedRequest, RelatedResponse } from "./messages/lookup.ts";
import type {
  AskPageRequest,
  CueOpenRequest,
  PaletteIntentRequest,
  QuickClipRequest,
} from "./messages/page-actions.ts";
import type { PrereviewDismissRequest, PrereviewRequest } from "./messages/prereview.ts";
import type {
  ConnectionResponse,
  ConnectionStatusRequest,
  DiscoverRequest,
  DiscoverResponse,
  QueueListRequest,
  QueueRemoveRequest,
  QueueResponse,
  QueueRetryRequest,
  UnpairRequest,
} from "./messages/queue.ts";
import type {
  FetchRequest,
  FetchResponse,
  RecogniseRequest,
  RecognitionResponse,
  ResolveRequest,
  ResolveResponse,
} from "./messages/resolve.ts";
import type {
  ServiceBindingsCheckRequest,
  ServiceBindingsListRequest,
  ServiceBindRequest,
  ServiceUnbindRequest,
} from "./messages/service-bindings.ts";

export {
  type AgentRunRequest,
  type AgentStateRequest,
  type AgentStateResponse,
  isAgentError,
  isAgentRunRequest,
  isAgentStateRequest,
  isAgentStateResponse,
  isLaneStateWith,
} from "./messages/agent-lanes.ts";
export {
  type BriefLogClearRequest,
  type BriefLogRequest,
  type BriefPanelLatestRequest,
  type BriefPanelStartRequest,
  type BriefPick,
  type BriefSaveRequest,
  type BriefStartRequest,
  type BriefStateRequest,
  type BriefTabsRequest,
  isBriefPanelLatestRequest,
  isBriefPanelStartRequest,
  isBriefStartRequest,
  isPassageClearRequest,
  isPassageDropRequest,
  isTagHistoryClearRequest,
  isTagHistoryClearResponse,
  type PassageClearRequest,
  type PassageDropRequest,
  type TagHistoryClearRequest,
  type TagHistoryClearResponse,
} from "./messages/brief.ts";
export {
  type CaptureRequest,
  type CaptureResponse,
  isCaptureRequest,
  isCaptureResponse,
  isCaptureResult,
  isPairRequest,
  type PairRequest,
  type PairResponse,
} from "./messages/capture.ts";
export {
  type ClipPdfPageRequest,
  type ClipPdfRequest,
  type ClipPdfResponse,
  type ClipRequest,
  type ClipResponse,
  isClipPdfPageRequest,
  isClipPdfRequest,
  isClipPdfResponse,
  isClipRequest,
  isClipResponse,
  rebuildClipPdfPageRequest,
} from "./messages/clip.ts";
export {
  DEPLOY_REFUSALS,
  type DeployPreflightRequest,
  type DeployPreflightResponse,
  type DeployRefusal,
  isDeployPreflightRequest,
  isDeployPreflightResponse,
  type ServiceResolutionOutcome,
} from "./messages/deploy.ts";
export {
  type DoraMetricsRequest,
  type DoraMetricsResponse,
  isDoraMetricsRequest,
  isDoraMetricsResponse,
  isMetricsStatsRequest,
  isMetricsStatsResponse,
  isOpenDoraRequest,
  type MetricsStatsRequest,
  type MetricsStatsResponse,
  type OpenDoraRequest,
} from "./messages/dora.ts";
export {
  type EgressFailure,
  type EgressProveRequest,
  type EgressProveResponse,
  type EgressVerifyRequest,
  type EgressVerifyResponse,
  type EgressWindowRequest,
  type EgressWindowResponse,
  isEgressProveRequest,
  isEgressVerifyRequest,
  isEgressWindowRequest,
  isEgressWindowSuccess,
} from "./messages/egress.ts";
export {
  type IncidentOutcome,
  type IncidentRequest,
  type IncidentResponse,
  type IncidentsHintDismissRequest,
  type IncidentsHintDismissResponse,
  isIncidentRequest,
  isIncidentResponse,
  isIncidentsHintDismissRequest,
  isIncidentsHintDismissResponse,
} from "./messages/incident.ts";
export {
  type ClipLookupRequest,
  type ClipLookupResponse,
  isClipLookupRequest,
  isClipLookupResponse,
  isRelatedRequest,
  isRelatedResponse,
  type RelatedRequest,
  type RelatedResponse,
} from "./messages/lookup.ts";
export {
  type AskPageRequest,
  type CueOpenRequest,
  isAskPageRequest,
  isCueOpenRequest,
  isPaletteIntentRequest,
  isPanelIntent,
  isQuickClipRequest,
  MAX_INTENT_TEXT,
  type PaletteIntentRequest,
  type QuickClipRequest,
} from "./messages/page-actions.ts";
export {
  isPrereviewDismissRequest,
  isPrereviewDismissResponse,
  isPrereviewRequest,
  isPrereviewResponse,
  type PrereviewDismissRequest,
  type PrereviewDismissResponse,
  type PrereviewOutcome,
  type PrereviewRequest,
  type PrereviewResponse,
} from "./messages/prereview.ts";
export {
  type ConnectionResponse,
  type ConnectionStatusRequest,
  type DiscoverRequest,
  type DiscoverResponse,
  isConnectionResponse,
  isConnectionStatusRequest,
  isDiscoverRequest,
  isQueueListRequest,
  isQueueRemoveRequest,
  isQueueResponse,
  isQueueRetryRequest,
  isUnpairRequest,
  type QueueListRequest,
  type QueueRemoveRequest,
  type QueueResponse,
  type QueueRetryRequest,
  type UnpairRequest,
} from "./messages/queue.ts";
export {
  type FetchRequest,
  type FetchResponse,
  isFetchRequest,
  isFetchResponse,
  isRecogniseRequest,
  isRecognitionResponse,
  isResolvedItem,
  isResolveRequest,
  isResolveResponse,
  type RecogniseRequest,
  type RecognitionResponse,
  type ResolveRequest,
  type ResolveResponse,
} from "./messages/resolve.ts";
export {
  type BindingCheckStatus,
  type CheckUncheckedReason,
  isServiceBindingsCheckRequest,
  isServiceBindingsCheckResponse,
  isServiceBindingsListRequest,
  isServiceBindingsListResponse,
  isServiceBindRequest,
  isServiceBindResponse,
  isServiceUnbindRequest,
  type ServiceBindingCheckRow,
  type ServiceBindingsCheckRequest,
  type ServiceBindingsCheckResponse,
  type ServiceBindingsListRequest,
  type ServiceBindingsListResponse,
  type ServiceBindRequest,
  type ServiceBindResponse,
  type ServiceUnbindRequest,
} from "./messages/service-bindings.ts";
export { isScopeGap } from "./messages/shared-guards.ts";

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
