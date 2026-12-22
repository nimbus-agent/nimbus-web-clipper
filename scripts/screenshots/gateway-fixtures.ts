// Canned, deterministic responses for the loopback mock gateway used to drive
// deterministic store screenshots. Not shipped in dist/. A unit test re-asserts
// the shape at runtime against the locked /v1/clips/related contract.

export {
  AGENT_INVOKE,
  AGENT_RUN_DONE,
  AGENT_RUN_DONE_CATCHUP,
  AGENT_RUN_DONE_DECISIONS,
  AGENT_RUN_DONE_GLOSSARY,
} from "./gateway-fixtures/agent-runs.ts";
export type {
  AgentInvokeResponse,
  AgentRunCatchupFindingsWire,
  AgentRunDecisionsFindingsWire,
  AgentRunDoneResponse,
  AgentRunExcellenceFindingsWire,
  AgentRunGlossaryFindingsWire,
  AgentRunOncallFindingsWire,
  AgentRunSynthesisWire,
  AgentRunWhyFindingsWire,
  OncallShiftWire,
} from "./gateway-fixtures/agent-wire.ts";
export {
  BRIEF_REPORT,
  type FedBriefSource,
  INDEX_BRIEF_REPORT,
} from "./gateway-fixtures/briefs.ts";
export {
  CLIP_INGEST,
  type ClipIngestResponse,
  FETCH_FIXTURE,
  PAIR_CONFIRM,
  type PairConfirmResponse,
  RELATED,
  RESOLVE_FILE_FIXTURE,
  RESOLVE_FILE_MISS_NOT_INDEXED,
  RESOLVE_FILE_MISS_UNTRACKED,
  RESOLVE_FIXTURE,
  RESOLVE_IDS_CATCHUP_HIT,
  type RelatedHitWire,
  type RelatedResponse,
  type ResolveIdsRowWire,
} from "./gateway-fixtures/clips.ts";
export {
  DORA_METRICS_FIXTURE,
  PREFLIGHT_ESCALATED,
  PREFLIGHT_OK,
  PREFLIGHT_OK_RISK,
  PREFLIGHT_UNKNOWN_SERVICE,
  PREFLIGHT_WARN_CI,
  statsFixture,
} from "./gateway-fixtures/deploy.ts";
export {
  EGRESS_HEAD,
  EGRESS_PROVE,
  EGRESS_VERIFY,
  EGRESS_WINDOW,
} from "./gateway-fixtures/egress.ts";
export { AGENT_RUN_DONE_EXCELLENCE } from "./gateway-fixtures/excellence.ts";
export { INCIDENT_RESPONSE } from "./gateway-fixtures/incident.ts";
export { AGENT_RUN_DONE_ONCALL, ONCALL_INCIDENT_RESOLVE } from "./gateway-fixtures/oncall.ts";
export { PREREVIEW_BRIEF } from "./gateway-fixtures/prereview.ts";
export type { FedBriefCreate, FedClip, Scenario } from "./gateway-fixtures/scenario.ts";
