/** What an agent lane is being asked about, checked against what the page really resolves to. */

import type { AgentRunRequest } from "../../shared/messages.ts";
import { recognise } from "../../shared/recognise/index.ts";
import { PRODUCT_SERVICE_ID } from "../../shared/recognise/registry.ts";
import {
  type AgentError,
  LANE_RULES,
  laneBelongsOnSurface,
  type ResolveCandidate,
  type ScopeGap,
  type SurfaceKind,
} from "../../shared/types.ts";
import type { RunSubject } from "../agent-run-store.ts";
import { withLabel } from "../http-json.ts";
import type { AgentStateDeps } from "./agent-deps.ts";
import type { PairedConnection, RecognisedPage } from "./seams.ts";

/**
 * What a lane needs before it can invoke. Three success arms, because a lane is
 * about one of three things: an indexed ITEM (C2.1), a whole SERVICE (C2.3), or
 * a TERM the user selected (C2.3's deferred glossary lane).
 *
 * The service arm exists precisely so the home path can skip the resolve call —
 * there is no item to resolve, and a dashboard URL sent to `resolve` would come
 * back `unresolvable`, reporting a miss for a page that was never meant to hit.
 * The term arm skips more than that: see `resolveForAgent` below.
 */
export type ResolveForAgent =
  | {
      readonly ok: true;
      readonly scope: "item";
      readonly origin: string;
      readonly token: string;
      readonly label: string;
      /** The URL sent to `resolve` — the same one `impact` is given. */
      readonly resolveUrl: string;
      /**
       * `ResolveCandidate`, NOT `ResolvedItem`: this arm now also carries a
       * candidate the user picked out of an ambiguous answer, and a candidate
       * has no `modifiedAt` — the gateway does not send one. Typing the field as
       * the narrower shape is what stops anything downstream reading a freshness
       * that, on the picked-candidate path, does not exist. Only `id` and
       * `title` are read (`subjectFor`, `agentParams`), so nothing is lost.
       */
      readonly item: ResolveCandidate;
      /**
       * The recognised surface this item was found on.
       *
       * The scope says WHERE the input comes from — one indexed item, on every one
       * of these surfaces. It does not say which ARM carries it, and those diverge:
       * a `pr` page sends `prUrl` / `fileOrPrUrl` / `topicOrFile`, arms every
       * released gateway serves; an `issue` or an `incident` sends `itemUrl`, which
       * arrived in 7.5.0. `agentParams` is therefore keyed by lane AND surface —
       * the completion of the generalisation `LANE_RULES` already made, in the one
       * place that still read a lane alone.
       */
      readonly surface: SurfaceKind;
    }
  | {
      readonly ok: true;
      readonly scope: "service";
      readonly origin: string;
      readonly token: string;
      readonly label: string;
      readonly service: string;
    }
  | {
      readonly ok: true;
      readonly scope: "term";
      readonly origin: string;
      readonly token: string;
      readonly label: string;
      readonly term: string;
    }
  | {
      /** A resource lane (`janitor`): the selected resource id, and nothing from the page. */
      readonly ok: true;
      readonly scope: "resource";
      readonly origin: string;
      readonly token: string;
      readonly label: string;
      readonly ref: string;
    }
  | {
      /** A summoned lane (`huddle`, `excellence`): no page input at all, so nothing but the pairing. */
      readonly ok: true;
      readonly scope: "summoned";
      readonly origin: string;
      readonly token: string;
      readonly label: string;
    }
  | {
      readonly ok: true;
      readonly scope: "file";
      readonly origin: string;
      readonly token: string;
      readonly label: string;
      /**
       * The forge coordinate, straight off recognition. NO resolve call is made on
       * this arm and none is possible: a source file is not a connector item, so
       * there is no indexed row to resolve to, no miss to recover from, and no
       * targeted fetch that could ever create one. The gateway maps the coordinate
       * to the reader's own checkout — this client does not know their filesystem
       * and must not guess at it.
       */
      readonly service: string;
      readonly repo: string;
      readonly refAndPath: string;
    }
  | { readonly ok: false; readonly reason: AgentError; readonly scopeGap?: ScopeGap };

/**
 * The fields of an `agent-run`/`agent-state` request this prefix reads. Both
 * request types satisfy it structurally, so the prefix takes the request itself
 * rather than a growing list of positional arguments — the third and fourth
 * (`itemId`, `term`) are optional and easy to transpose at a call site.
 */
type LaneInvocation = Pick<AgentRunRequest, "lane" | "pageUrl" | "itemId" | "term" | "resourceRef">;

/**
 * The term-lane half of {@link resolveForAgent}, which shares no step with the page
 * half — no recogniser gate, no resolve call, no `Recognition` — so it reads better as
 * its own function than as a 35-line early branch. Extracted to bring
 * `resolveForAgent` back under the cognitive-complexity gate (Sonar `S3776`); the
 * behaviour and the return shapes are unchanged.
 *
 * Both omissions are deliberate rather than an optimisation.
 *
 * The recogniser gate exists to decide which page URLs may reach the gateway at all.
 * `POST /v1/agents/glossary` takes `{ term }` — no URL, no item — so this path sends no
 * page URL, and the reason for the gate does not apply to it. Gating anyway would
 * confine definitions to the surfaces a connector already covers, when the term you
 * most need defined is on the unfamiliar internal wiki that has no connector at all.
 *
 * Skipping the resolve call also means this lane works on a pairing that never received
 * the `resolve` scope — like the service lanes, it needs only `agents`.
 */
async function resolveTermLane(
  deps: Pick<AgentStateDeps, "getConnection">,
  req: LaneInvocation,
): Promise<ResolveForAgent> {
  if (req.term === undefined) {
    // Unreachable from the shipped UI: the panel materialises a glossary lane
    // only once a term exists, so it never sends one without. Reachable from a
    // forged message, and answered honestly rather than borrowing
    // `not_resolved`, which would blame the page for a missing input.
    return { ok: false, reason: "no_term" };
  }
  const termConn = await deps.getConnection();
  if (termConn === null) {
    return { ok: false, reason: "not_paired" };
  }
  return {
    ok: true,
    scope: "term",
    origin: termConn.origin,
    token: termConn.token,
    label: termConn.label,
    term: req.term,
  };
}

/**
 * The summoned-lane half of {@link resolveForAgent}: the pairing and nothing else.
 *
 * No recogniser gate and no resolve call, for the term lane's reason and one more:
 * a summoned lane sends NO page input at all (`huddle` and `excellence` post `{}`), so the page
 * the user happens to be on is not part of the question. Like the term lane, it
 * needs only the `agents` scope.
 */
async function resolveSummonedLane(
  deps: Pick<AgentStateDeps, "getConnection">,
): Promise<ResolveForAgent> {
  const conn = await deps.getConnection();
  if (conn === null) {
    return { ok: false, reason: "not_paired" };
  }
  return { ok: true, scope: "summoned", origin: conn.origin, token: conn.token, label: conn.label };
}

/**
 * The resource-lane half of {@link resolveForAgent}: the selected ref and the
 * pairing. No recogniser gate and no resolve — the ref is not a page property —
 * in the same order as {@link resolveTermLane}: the missing input is named first
 * (`no_resource`, the answer to a forged message), then `not_paired`.
 */
async function resolveResourceLane(
  deps: Pick<AgentStateDeps, "getConnection">,
  req: LaneInvocation,
): Promise<ResolveForAgent> {
  if (req.resourceRef === undefined) {
    return { ok: false, reason: "no_resource" };
  }
  const conn = await deps.getConnection();
  if (conn === null) {
    return { ok: false, reason: "not_paired" };
  }
  return {
    ok: true,
    scope: "resource",
    origin: conn.origin,
    token: conn.token,
    label: conn.label,
    ref: req.resourceRef,
  };
}

/** The `item` scope {@link resolveItemLane} answers with once it holds its one item —
 *  the item the resolve found, or the candidate the user picked. */
function itemLaneScope(
  conn: PairedConnection,
  recognition: RecognisedPage,
  item: ResolveCandidate,
): ResolveForAgent {
  return {
    ok: true,
    scope: "item",
    origin: conn.origin,
    token: conn.token,
    label: conn.label,
    resolveUrl: recognition.resolveUrl,
    item,
    surface: recognition.kind,
  };
}

/**
 * The item-lane end of {@link resolveForAgent}'s page path: a surface whose lanes ask
 * about ONE indexed item, which only a resolve call can name. Extracted to bring
 * `resolveForAgent` back under the cognitive-complexity gate (Sonar `S3776`); the
 * behaviour and the return shapes are unchanged.
 *
 * Reached only past `resolveForAgent`'s `home` and `file` arms, neither of which has an
 * item to resolve, and handed the pairing it has already null-checked: the resolve
 * carries the bearer token.
 */
async function resolveItemLane(
  deps: Pick<AgentStateDeps, "resolveItem">,
  conn: PairedConnection,
  recognition: RecognisedPage,
  req: LaneInvocation,
): Promise<ResolveForAgent> {
  const resolved = await deps.resolveItem(conn.origin, conn.token, recognition.resolveUrl);
  if (!resolved.ok) {
    const scopeGap = withLabel(conn.label, resolved.scopeGap);
    return scopeGap === undefined
      ? { ok: false, reason: resolved.reason }
      : { ok: false, reason: resolved.reason, scopeGap };
  }
  // The picked-candidate path (C2.5). An ambiguous page is the one case where the
  // user has told the panel something it could not work out for itself, and
  // before this the answer was thrown away one control later: the panel would
  // send `agent-run`, this function would re-resolve, get `ambiguous` a second
  // time, and refuse — putting "couldn't pin this page to one indexed item" under
  // a header naming the item the user had just picked.
  //
  // The id is honoured ONLY if it appears in the candidate set THIS resolve
  // produced. It arrives from a content script, so an id the gateway never
  // offered is refused exactly like any other unverified cross-boundary value —
  // and re-checking against a fresh resolve costs nothing here, because the
  // resolve had to happen anyway to reach this line.
  if (resolved.outcome.kind === "ambiguous" && req.itemId !== undefined) {
    const picked = resolved.outcome.candidates.find((c) => c.id === req.itemId);
    if (picked === undefined) {
      return { ok: false, reason: "not_resolved" };
    }
    return itemLaneScope(conn, recognition, picked);
  }
  if (resolved.outcome.kind !== "found") {
    // A miss (not-indexed / unresolvable / ambiguous with nothing picked) means
    // there is no single item to ask about — refuse rather than guess.
    return { ok: false, reason: "not_resolved" };
  }
  return itemLaneScope(conn, recognition, resolved.outcome.item);
}

/**
 * Work out what a lane is about — exactly the shared prefix `handleAgentRun` and
 * `handleAgentState` both need: for a page lane, the recogniser gate (no gateway
 * call for a page we cannot classify) and the item id a lane is cached under;
 * for a term lane, neither.
 *
 * `not_resolved` is a condition of the PAGE — unrecognised, or a resolve
 * miss/ambiguous answer — never of the gateway; it must not be confused with
 * `unsupported`, which means the gateway itself has no agents surface.
 */
export async function resolveForAgent(
  deps: Pick<AgentStateDeps, "getOrigins" | "getConnection" | "resolveItem">,
  req: LaneInvocation,
): Promise<ResolveForAgent> {
  const lane = req.lane;
  if (LANE_RULES[lane].input === "term") {
    return await resolveTermLane(deps, req);
  }
  if (LANE_RULES[lane].input === "summoned") {
    return await resolveSummonedLane(deps);
  }
  if (LANE_RULES[lane].input === "resource") {
    return await resolveResourceLane(deps, req);
  }
  const recognition = recognise(req.pageUrl, await deps.getOrigins());
  if (!recognition.ok) {
    // Nothing to ask the gateway about — the recogniser is the boundary deciding
    // which URLs may reach it at all. No resolve call, no invoke.
    return { ok: false, reason: "not_resolved" };
  }
  // Enforce, in the handler, what `LANE_RULES` already enforces in the panel's
  // render gate: a page lane must belong on the page's recognised surface. The
  // panel never sends a mismatched pair — it renders only lanes `LANE_RULES`
  // allows for the current surface — so this branch is unreachable from the
  // shipped UI. But `agent-run`/`agent-state` arrive from a content script, and
  // their guards (`isAgentRunRequest`/`isAgentStateRequest` in shared/messages.ts)
  // validate only that `lane` is an `AgentLane` and `pageUrl` is a string, never
  // the pairing between them. Cross-boundary data is untrusted here regardless of
  // what the UI would send, so without this check a forged `agent-run` could ask
  // `impact` about a dashboard or `catchup` about a pull request. Placed before
  // any connection read, cache access or invoke — same "no gateway call for a
  // condition of the page" rule the unrecognised-page branch above follows.
  if (!laneBelongsOnSurface(lane, recognition.kind)) {
    return { ok: false, reason: "not_resolved" };
  }
  const conn = await deps.getConnection();
  if (conn === null) {
    return { ok: false, reason: "not_paired" };
  }
  if (recognition.kind === "home") {
    // No resolve call: a dashboard has no indexed item, and `Recognition.product`
    // IS the gateway's connector id, so the only parameter these lanes need is
    // already in hand. This is also why a service lane works on a pairing that
    // never received the `resolve` scope — it needs only `agents`.
    return {
      ok: true,
      scope: "service",
      origin: conn.origin,
      token: conn.token,
      label: conn.label,
      service: PRODUCT_SERVICE_ID[recognition.product],
    };
  }
  if (recognition.kind === "file") {
    // No resolve call, and none is possible: a source file is not a connector item, so
    // there is no indexed row to resolve to and no targeted fetch that could create one.
    // The gateway maps the coordinate to the reader's own checkout — this client does
    // not know their filesystem and must not guess at it.
    //
    // Placed BEFORE the `resolveItemLane` call below rather than beside it. Without this
    // branch a file page falls through and sends a forge blob URL to the ITEM resolver,
    // which typechecks, returns a miss, and is silently wrong.
    if (recognition.forgeFile === undefined) {
      // A `file` recognition without its coordinate is a recogniser bug, not a page
      // condition. Refused rather than guessed at.
      return { ok: false, reason: "not_resolved" };
    }
    return {
      ok: true,
      scope: "file",
      origin: conn.origin,
      token: conn.token,
      label: conn.label,
      service: PRODUCT_SERVICE_ID[recognition.product],
      repo: recognition.forgeFile.repo,
      refAndPath: recognition.forgeFile.refAndPath,
    };
  }
  return await resolveItemLane(deps, conn, recognition, req);
}

/** The cache key for a lane: the item, the service, or the term it is about — or,
 *  for a summoned lane, nothing: one run shared across every page it is asked on. */
export function subjectFor(resolved: ResolveForAgent & { ok: true }): RunSubject {
  if (resolved.scope === "summoned") {
    return { kind: "summoned" };
  }
  if (resolved.scope === "resource") {
    return { kind: "resource", ref: resolved.ref };
  }
  if (resolved.scope === "service") {
    return { kind: "service", service: resolved.service };
  }
  if (resolved.scope === "term") {
    return { kind: "term", term: resolved.term };
  }
  if (resolved.scope === "file") {
    return { kind: "file", repo: resolved.repo, refAndPath: resolved.refAndPath };
  }
  return { kind: "item", id: resolved.item.id };
}
