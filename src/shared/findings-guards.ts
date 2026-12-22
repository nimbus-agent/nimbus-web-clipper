// src/shared/findings-guards.ts
// Runtime guards for the typed half of an agent answer.
//
// These are written HERE rather than imported from @nimbus-dev/sdk on purpose.
// The SDK's guards (`isWhyBrief` and friends, built by `createBriefGuard`) are
// DISPATCH-level: they check `kind`, `agentVersion`, that `gaps` is an array, two
// numbers, and one bare `Array.isArray(b.findings)`. No element is ever
// validated, so `isWhyBrief` asserts `WhyBrief` over `{ findings: [42, null] }`.
// Rendering from that is the "type narrow, runtime wide" bug this codebase keeps
// hitting: the guard licenses the renderer to trust fields nobody checked.
//
// So each guard validates exactly what its projection declares - every field
// the corresponding `<Lane>Findings` type carries, to the depth it carries it -
// and no further. That is wider than what the renderer reads: `isImpactFinding`
// validates `affectedItemId`, `isOwnershipOwner` validates `externalId`, and
// `isOwnershipCoverage` validates all ten of `OwnershipCoverage`'s counters,
// none of which any renderer touches, because the projection kept the field and
// a projection asserting a field no guard checked is this codebase's
// most-repeated bug ("type narrow, runtime wide"). The other half of the old
// rule still holds, though: an over-strict guard rejects briefs we could have
// rendered, so a projection has no business declaring a field the lane has no
// use for in the first place. The two halves fit together - the guard is only
// ever as strict as the projection makes it, and the projection is kept
// exactly as wide as the lane needs, no wider.

import { excellenceFindingsFrom } from "./excellence.ts";
import type { LaneFindings } from "./findings.ts";
import { catchupFindingsFrom } from "./findings-guards/catchup.ts";
import { decisionsFindingsFrom } from "./findings-guards/decisions.ts";
import { expertFindingsFrom } from "./findings-guards/expert.ts";
import { glossaryFindingsFrom } from "./findings-guards/glossary.ts";
import { huddleFindingsFrom } from "./findings-guards/huddle.ts";
import { impactFindingsFrom } from "./findings-guards/impact.ts";
import { janitorFindingsFrom } from "./findings-guards/janitor.ts";
import { oncallFindingsFrom } from "./findings-guards/oncall.ts";
import { ownershipFindingsFrom } from "./findings-guards/ownership.ts";
import { whyFindingsFrom } from "./findings-guards/why.ts";
import { isObject } from "./is-object.ts";
import type { AgentLane } from "./types.ts";

export { catchupFindingsFrom } from "./findings-guards/catchup.ts";
export { decisionsFindingsFrom } from "./findings-guards/decisions.ts";
export { expertFindingsFrom } from "./findings-guards/expert.ts";
export { gapNotesFrom, gapsOfBrief } from "./findings-guards/gaps.ts";
export { glossaryFindingsFrom } from "./findings-guards/glossary.ts";
export {
  HUDDLE_GROUP_MAX,
  HUDDLE_SNIPPET_MAX,
  huddleFindingsFrom,
} from "./findings-guards/huddle.ts";
export { impactFindingsFrom } from "./findings-guards/impact.ts";
export { itemUrlMapFrom } from "./findings-guards/item-urls.ts";
export { janitorFindingsFrom } from "./findings-guards/janitor.ts";
export { oncallFindingsFrom } from "./findings-guards/oncall.ts";
export { ownershipFindingsFrom } from "./findings-guards/ownership.ts";
export { synthesisFrom } from "./findings-guards/synthesis.ts";

/**
 * One parser per lane, keyed by `AgentLane`.
 *
 * A `Record<AgentLane, ...>` rather than a switch, and that is the exhaustiveness
 * net: adding a lane to `AGENT_LANES` (types.ts) without adding it here fails to
 * compile, because the key set must be total. It carries no unreachable arm, so
 * it costs no permanently-uncovered line - the reason `renderFindings`
 * (panel-view.ts) has no `default` and no `satisfies never` either.
 *
 * A switch was tried first and does NOT work here. `renderFindings` gets
 * exhaustiveness free because its return type has no `undefined` arm; this
 * function's does, for the guard rejection below, so a missing case just falls
 * through. Routing through a `let result: LaneFindings | undefined` does not
 * rescue it - the variable is legally unassigned, definite-assignment analysis
 * never runs, and deleting the `ownership` arm was verified to compile clean.
 * A lane silently returning `undefined` drops it to the prose brief with nothing
 * said, which is precisely the failure this net exists to make impossible.
 */
const LANE_PARSERS: Record<AgentLane, (raw: Record<string, unknown>) => LaneFindings | undefined> =
  {
    why: whyFindingsFrom,
    glossary: glossaryFindingsFrom,
    decisions: decisionsFindingsFrom,
    expert: expertFindingsFrom,
    impact: impactFindingsFrom,
    catchup: catchupFindingsFrom,
    ownership: ownershipFindingsFrom,
    oncall: oncallFindingsFrom,
    huddle: huddleFindingsFrom,
    excellence: excellenceFindingsFrom,
    janitor: janitorFindingsFrom,
  };

/**
 * Narrow a raw `findings` payload against the lane that asked for it.
 *
 * `undefined` for a payload whose `kind` disagrees with the lane, and for
 * anything malformed once its own lane's guard runs over it. Either one means
 * the same thing to the caller: render the prose brief.
 */
export function laneFindingsFrom(lane: AgentLane, raw: unknown): LaneFindings | undefined {
  if (!isObject(raw) || raw["kind"] !== lane) {
    return undefined;
  }
  return LANE_PARSERS[lane](raw);
}
