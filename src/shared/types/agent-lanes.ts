/** The agent lanes: which there are, where each may run, and the state of a run. */

import type { GapNote, ItemUrlMap, LaneFindings, SynthesisProvenance } from "../findings.ts";
import type { ScopeGap } from "./gateway.ts";
import type { SurfaceKind } from "./recognition.ts";

/**
 * The lanes this client ships, and the agent each maps to. A member IS the wire
 * agent name — `invokeAgent` passes it straight through as `{agent}` in
 * `POST /v1/agents/{agent}` — so these must be spelled exactly as upstream's
 * handler keys. Order here is render order, and `catchup` is declared first
 * AMONG THE HOME LANES — not first overall — because it is the question a
 * dashboard exists to answer. `why` is declared LAST among the pull-request
 * lanes — appended after `impact` and `expert` rather than leading them,
 * because reordering the two shipped lanes would change what every existing
 * user sees, which this lane's addition has no mandate to do.
 *
 * `preflight`, `premortem`, `whyPeek` and `negotiate` are absent because
 * upstream excludes them from the HTTP surface entirely
 * (HTTP_EXCLUDED_AGENT_METHODS in packages/gateway/src/ipc/agents-rpc.ts).
 * `ghost` and `conflicts` are absent, and the forge arm did NOT change that. Both
 * build their entire result from `input.namespaces` upstream, and the forge shape
 * refuses namespaces outright ("that shape answers locally only") — so under the one
 * shape a browser can send, each returns an empty array on every gateway, forever.
 * Offering them would put a header promising an answer over a permanent blank, which
 * is the same reason a Confluence page gets no item lanes. This is a bound, not a
 * deferral: see "The file surface" in docs/architecture/lanes-by-page.md.
 *
 * `glossary` is declared FIRST because order here is render order and it is the
 * only lane the user summons by name: it exists in a panel because they just
 * selected a word and asked what it means, so it leads the answer rather than
 * sitting under two lanes they did not ask for. See `LANE_RULES` below for why
 * it is also the only lane with no surface list.
 *
 * `oncall` is declared SECOND, directly after `glossary`. It answers on one surface
 * only (an incident), and there it is the question the page is open for — who is
 * holding this, and what just changed — so with no term selected it is the first
 * lane an incident renders. Being incident-only, its position moves nothing on any
 * other surface.
 *
 * `huddle` is THIRD: it is summoned (see `LaneRule`), so it renders only when the
 * user asked for it by name — and then it is the answer they asked for, ahead of
 * whatever the page offers. `excellence` follows it directly: the two whole-scope
 * summoned questions are grouped, and `huddle` stays the palette's first (default)
 * row. `janitor` follows them for the same reason: it renders only
 * when the user asked "is this resource still used?" about a selection.
 */
export const AGENT_LANES = [
  "glossary",
  "oncall",
  "huddle",
  "excellence",
  "janitor",
  "impact",
  "expert",
  "why",
  "catchup",
  "decisions",
  "ownership",
] as const;
export type AgentLane = (typeof AGENT_LANES)[number];

/**
 * What a lane needs before it can be asked anything.
 *
 * A discriminated union rather than parallel tables, because the arms are
 * genuinely exclusive and each carries a field the others must not have:
 *
 * - `page` — the lane's whole input is derived from the page, so it must declare
 *   which recognised `SurfaceKind`s it belongs on. Every lane through C2.3.
 * - `term` — the lane's input is supplied by the user (a selection), so a
 *   surface list would be meaningless: there is no page property that makes a
 *   term more or less answerable. Declaring `surfaces` on this arm is a type
 *   error, which is the point — it stops a future editor from "fixing" the
 *   asymmetry by pinning glossary to the surfaces that happen to exist today.
 * - `summoned` — the lane takes no input at all and appears only when the user
 *   asks for it by name (from the palette). No surface list, for the term arm's
 *   reason; and unlike both other arms it FAILS CLOSED on an unknown roster — see
 *   `lanesFor`.
 *
 * Keyed by `AgentLane`, so adding a lane without declaring its rule stays a type
 * error rather than a lane that silently appears everywhere — the property C2.3
 * established, now covering both questions instead of one.
 */
/**
 * Where a page lane's input comes from, on one surface.
 *
 * `item` needs a resolved indexed item; `service` needs only the connector id; `file`
 * needs the forge coordinate the recogniser already holds and makes NO resolve call at
 * all, because a source file is not a connector item and never resolves to one.
 */
export type LaneScope = "item" | "service" | "file";

/**
 * A page lane's surfaces, and what supplies its input on each.
 *
 * ONE map, not a surface list plus a separate scope table. That split is what allowed the
 * hole this generalisation closes: a lane could name a surface in one place and have no
 * param shape in the other, and both halves compiled. Here a lane claims a surface only by
 * writing its scope, so a claimed-but-unshaped pair cannot be expressed.
 *
 * `Partial` is load-bearing and safe: it says a lane need not claim every surface, which is
 * the normal case. It does NOT make a claimed surface's scope optional — the VALUE type is
 * a bare `LaneScope`, and `exactOptionalPropertyTypes` is on, so `{ pr: undefined }` does
 * not typecheck either.
 */
export type LaneSurfaceMap = Readonly<Partial<Record<SurfaceKind, LaneScope>>>;

export type LaneRule =
  | { readonly input: "page"; readonly surfaces: LaneSurfaceMap }
  | { readonly input: "term" }
  | { readonly input: "summoned" }
  | { readonly input: "resource" };

/**
 * Which lane belongs where, and on what input.
 *
 * Before this table, lanes were gated on "the page resolved to an item" alone,
 * so a resolved Jira issue offered *What breaks if it lands* and handed the
 * issue URL to `agents.impact` as its `fileOrPrUrl` — a question that does not
 * apply, answered from an input the agent was not built for. The surface gate is
 * on the RECOGNISER's kind — a closed union this repo owns — not on
 * `ResolvedItem.type`, which is a free-form string from the wire.
 *
 * Renamed from `LANE_SURFACES`: the value is no longer a surface list, and a
 * name that says otherwise is exactly the drift the table exists to prevent.
 */
export const LANE_RULES: Record<AgentLane, LaneRule> = {
  // No surfaces, and not an omission. `POST /v1/agents/glossary` takes
  // `{ term, limit }` — no URL, no item — so this lane answers on any page the
  // panel opens on, including one the recogniser rejects. The recogniser gate
  // exists to stop page URLs reaching the gateway; this lane sends none, so the
  // reason for the gate does not apply to it. The term you most need defined is
  // usually on the unfamiliar internal wiki that has no connector at all.
  glossary: { input: "term" },
  // Incident-only, and not by choice: `POST /v1/agents/oncall` over HTTP requires a
  // named incident (`requireOncallParams` upstream), and an incident page is the one
  // surface that names one. Item scope — the resolved incident's id is the input.
  oncall: { input: "page", surfaces: { incident: "item" } },
  // "What has my team been doing?" — `POST /v1/agents/huddle` with `{}`: the gateway
  // fans out to the owner's paired teammates. Nothing from the page is sent, so it
  // belongs on no surface; the user summons it from the palette.
  huddle: { input: "summoned" },
  // "How are my services doing?" — `POST /v1/agents/excellence` with `{}`: a local read
  // of every declared service. Nothing from the page is sent and nothing leaves the
  // machine, so it belongs on no surface; the user summons it from the palette.
  excellence: { input: "summoned" },
  // "Is this resource still used?" — `POST /v1/agents/janitor` with `{ resourceRef }`:
  // the gateway asks every paired teammate's gateway whether it has mentioned that id
  // lately. The input is a selection, set only by an explicit gesture; no surface.
  janitor: { input: "resource" },
  impact: { input: "page", surfaces: { pr: "item", file: "file" } },
  expert: {
    input: "page",
    surfaces: { pr: "item", issue: "item", incident: "item", file: "file" },
  },
  // The third review question — and no longer only a review question. `agents.why`
  // has an `itemUrl` arm as well as its `prUrl` one, so "how did we get here" is
  // answerable about any indexed item with a graph entity: a Jira or Linear issue,
  // a PagerDuty incident. NOT a Confluence page — upstream F8: a page indexes as
  // type "page", which has no graph entity, so the lane would answer nothing
  // permanently, for a reason no user could act on.
  why: { input: "page", surfaces: { pr: "item", issue: "item", incident: "item" } },
  // Service-scoped: these answer about a whole connector, so they belong on the
  // one page whose scope is the connector. On an item page they would repeat
  // the same answer for every item on that host.
  catchup: { input: "page", surfaces: { home: "service" } },
  decisions: { input: "page", surfaces: { home: "service" } },
  // Two scopes, and the lane that forced this table's shape: the connector on a
  // dashboard, one indexed item on an issue or an incident. See `LaneSurfaceMap`.
  ownership: {
    input: "page",
    surfaces: { home: "service", issue: "item", incident: "item", file: "file" },
  },
};

/**
 * Is this a lane that appears only when the gateway's roster NAMES it?
 *
 * Page and term lanes rendered before the roster existed, so a roster we could not
 * read must leave them as they were ("filter nothing"). A summoned lane (`huddle`,
 * `excellence`) and a resource lane (`janitor`) never did, so not knowing is no
 * reason to offer them — and `huddle` and `janitor` send something off this
 * machine to teammates' gateways. One
 * predicate for `lanesFor`, `offeredLanes` and `offeredOnAnyPage`, so the three
 * cannot disagree.
 */
export function failsClosed(lane: AgentLane): boolean {
  const { input } = LANE_RULES[lane];
  return input === "summoned" || input === "resource";
}

/**
 * Does this page-derived lane belong on this surface?
 *
 * Always false for a term lane — not because a term lane is unwelcome on the
 * surface, but because the question is the wrong one to ask about it. Callers
 * deciding what to render must branch on `LANE_RULES[lane].input` first; this
 * helper is the answer for the `page` arm alone, and answering `false` rather
 * than throwing keeps the two call sites (the panel's render gate and the
 * handler's forged-message check) from each inventing their own default.
 */

export function laneBelongsOnSurface(lane: AgentLane, kind: SurfaceKind): boolean {
  return scopeForLane(lane, kind) !== null;
}

/**
 * Which scope supplies this lane's input on this surface, or null when the lane is not
 * offered there at all.
 *
 * The single source both the render gate and `agentParams` read, so "is this lane offered
 * here" and "what does it send here" can never answer from different tables. `Object.hasOwn`
 * rather than a bare index: `kind` reaches this from a recogniser, and `in` would resolve
 * `"constructor"` against Object.prototype.
 */
export function scopeForLane(lane: AgentLane, kind: SurfaceKind): LaneScope | null {
  const rule = LANE_RULES[lane];
  if (rule.input !== "page") return null;
  const surfaces: Readonly<Record<string, LaneScope>> = rule.surfaces;
  return Object.hasOwn(surfaces, kind) ? (surfaces[kind] ?? null) : null;
}

/**
 * What one lane is doing. `collapsed` is also the state of a lane never opened.
 *
 * The run route's `findings` is modelled as of Phase C8, on the terms the
 * previous version of this comment set: "add `findings` back only alongside a
 * concrete renderer for it, never as a passthrough `unknown`." Both hold.
 * Upstream still types it `unknown` because the shape is per-agent — but each
 * agent's shape is published and stable in `@nimbus-dev/sdk`, so `LaneFindings`
 * is a real union rather than a catch-all, and narrowing happens in
 * `terminalLaneState` where the lane is known. Nothing `unknown` crosses the
 * SW→panel boundary.
 *
 * `gaps` and `synthesis` are SIBLINGS of `findings`, not fields inside it. Both
 * are universal — `gaps` rides `AgentBriefBase` on every agent, `synthesis` is a
 * top-level field of the response — so nesting them would tie them to the one
 * thing most likely to be missing: a guard rejection, the storage byte bound, or
 * a lane whose `LaneFindings` arm has not shipped yet. They must survive all
 * three, because a lane that fell back to prose can still say why it is empty
 * and whether a model wrote it.
 *
 * `itemUrls` is ALSO a sibling of `findings`, for the same shape of reason —
 * see `ItemUrlMap`'s own comment (findings.ts) and `docs/architecture/lane-answers.md`,
 * "What can be linked, and what cannot". The phase's design spec was pruned
 * once C9 shipped and lives on in git history.
 * Unlike `gaps`/`synthesis` it is not universal: it is populated only for
 * `expert` and `catchup` (the two lanes `itemIdsOf`, item-urls.ts, resolves ids
 * for), written once when the run lands, and — like `findings` — absent
 * entirely on a run this client's gateway could not resolve, or one stored
 * before this phase shipped.
 */
export type LaneState =
  | { readonly kind: "collapsed" }
  | { readonly kind: "running"; readonly runId: string }
  | {
      readonly kind: "done";
      readonly brief: string;
      readonly gaps?: readonly GapNote[];
      readonly findings?: LaneFindings;
      readonly synthesis?: SynthesisProvenance;
      readonly itemUrls?: ItemUrlMap;
    }
  | {
      readonly kind: "failed";
      readonly reason: AgentError;
      /**
       * Present only on `insufficient_scope`, and only when the gateway's 403
       * carried the detail. The panel builds the exact
       * `nimbus clip scopes … --set …` command from it via `scopeCommand`;
       * absent, it falls back to generic guidance rather than inventing one.
       */
      readonly scopeGap?: ScopeGap;
      /**
       * The gateway's own explanation, present only on `agent_failed` and only
       * when the run carried one. Free text from the gateway — Task 7 renders it
       * with `textContent`, never parsed, exactly as it does the brief.
       */
      readonly detail?: string;
    };

/**
 * `stale` collapses the poll's 404 and 410. Upstream distinguishes them —
 * unknown-or-lost-to-restart vs known-and-expired — but states the client response
 * to both is to re-issue, never to keep waiting. One state, one "Re-run".
 *
 * There is no `busy`: a 429 is handled inside the client by backing off for
 * `Retry-After` and retrying. Upstream sized that header at one second precisely
 * because a slot frees when a run finishes, in seconds. Surfacing it would report
 * a normal condition as a failure.
 *
 * Single-sourced here, same shape as `RESOLVE_MATCH_KINDS` and `AGENT_LANES`:
 * `agent-run-store.ts`'s storage guard reads `AGENT_ERRORS` rather than
 * declaring its own literal list, so the type and its guard cannot drift apart —
 * `satisfies readonly AgentError[]` on a hand-duplicated list does NOT check
 * exhaustiveness, so adding a member there but not here would typecheck green
 * while silently dropping any stored run carrying the new reason on read.
 */
export const AGENT_ERRORS = [
  "not_paired",
  "unauthorized",
  "insufficient_scope",
  // 404 — unknown agent, or this gateway has no agents surface.
  "unsupported",
  // There is no single indexed item for this page to ask an agent about — the
  // page is unrecognised, or it resolved to a miss/ambiguous answer. A
  // condition of the PAGE, never of the gateway: reporting it as `unsupported`
  // would say "this gateway can't run agents yet" about a gateway that runs
  // them fine.
  "not_resolved",
  /**
   * A lane whose `LANE_RULES` entry is `{input:"term"}` was asked to run with no
   * term. Unreachable from the shipped UI — the panel materialises a term lane
   * only once a term exists — so this exists for the same reason the handler's
   * surface check does: `agent-run` arrives from a content script, and a forged
   * or stale one deserves an honest answer rather than a borrowed
   * `not_resolved`, which would blame the page for a missing input the page was
   * never the source of.
   */
  "no_term",
  /**
   * A `{input:"resource"}` lane was asked to run with no resource ref — the
   * resource lane's `no_term`, for the same reason: a forged or stale message
   * deserves an answer that names what is missing.
   */
  "no_resource",
  "stale",
  "unreachable",
  "server_error",
  /**
   * The run reached a terminal `failed` status: the transport worked and the
   * gateway is healthy, but the agent could not produce an answer. Distinct from
   * `server_error`, which means the CALL failed. Upstream separates these
   * deliberately — see the `failureReason`, NOT `error` comment on the run route
   * in the gateway's http-server.ts — so that a normal outcome is not misread as
   * a transport error. Carries `detail` when the gateway explained why.
   */
  "agent_failed",
] as const;
export type AgentError = (typeof AGENT_ERRORS)[number];
