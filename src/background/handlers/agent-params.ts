/** The parameters each lane's agent is invoked with. */

import type { AgentLane, SurfaceKind } from "../../shared/types.ts";
import { ITEM_ARM_FLOOR, itemArmPolicy, meetsFloor } from "../agents-capability.ts";
import type { ResolveForAgent } from "./lane-subject.ts";

/**
 * The gateway validates this body verbatim, so each agent gets exactly what it
 * accepts: `impact` takes the page's PR URL; `expert` on a pull request free text
 * to match against indexed titles (the repo name would parse too, but answers a
 * broader question — the same people for every PR in the repo); `why` on a pull
 * request the same page PR URL as `impact`, under the param name its `prUrl` arm
 * declares; `why`, `expert` and `ownership` on an issue or an incident the page
 * URL under `itemUrl`, upstream's `requireUrlArm`; `oncall` on an incident the
 * resolved (or picked) incident's ITEM ID under `incidentId`, and nothing else;
 * and `catchup`, `decisions` and `ownership` on a dashboard the connector id alone.
 *
 * No `sinceMs`, `minConfidence` or `limit` is sent. The gateway owns those
 * defaults and re-reads its config per call, so a client-side knob would only
 * be a second place for the same number to disagree.
 */
/** The param shapes `agentParams` actually produces — one per lane family
 *  (service, term, file, and the five item-scope shapes below). Giving the
 *  function this as an explicit return type, instead of `unknown`, is what
 *  makes the switch's exhaustiveness a compile error rather than a runtime
 *  backstop: see the comment on the switch below. */
type AgentParams =
  | { service: string }
  | { term: string }
  | { fileOrPrUrl: string }
  | { prUrl: string }
  | { topicOrFile: string }
  /** `why` / `expert` / `ownership`'s item arm, upstream `requireUrlArm`. Mutually
   *  exclusive with `prUrl`, `topicOrFile` and `service` — sending two is a -32602. */
  | { itemUrl: string }
  /** `oncall`'s only arm, upstream `requireOncallParams` (`params-people.ts`): the
   *  incident's item id. Mutually exclusive with `service` — sending both is a -32602. */
  | { incidentId: string }
  /** The forge coordinate, unsplit — `requireFileParam`'s forge arm upstream. */
  | { service: string; repo: string; refAndPath: string }
  /** A summoned lane's body: nothing. Each summoned lane's gateway defaults its own scope and window. */
  | Record<string, never>
  /** A resource lane's body: the ref alone. `janitor`'s `idleDays`, `cleanupAction` and
   *  `allowGaps` are never sent — the gateway's strict defaults stand, and this client
   *  proposes no cleanup. */
  | { resourceRef: string };

export function agentParams(
  lane: AgentLane,
  resolved: ResolveForAgent & { ok: true },
  rosterVersion: string | null,
): AgentParams {
  if (resolved.scope === "service") {
    return { service: resolved.service };
  }
  if (resolved.scope === "file") {
    // Straight through, unsplit. The gateway maps this to the reader's own checkout
    // (`resolveFileByRemote`); splitting the ref from the path here is impossible
    // without the repository's branch list, and inventing a local path is not this
    // client's business.
    //
    // Every lane on a `file` surface takes the same shape, so this returns before the
    // per-lane switch below rather than adding three identical cases to it.
    return {
      service: resolved.service,
      repo: resolved.repo,
      refAndPath: resolved.refAndPath,
    };
  }
  if (resolved.scope === "summoned") {
    return {};
  }
  if (resolved.scope === "resource") {
    return { resourceRef: resolved.ref };
  }
  if (resolved.scope === "term") {
    // `{ term }` and nothing else. `agents.glossary` also accepts `limit`, and
    // omitting it follows the same rule as the lanes above: the gateway owns its
    // defaults and re-reads config per call, so a client-side knob would only be
    // a second place for the same number to disagree.
    return { term: resolved.term };
  }
  // `resolved.scope === "item"` from here. Switched over the lane, and — for the
  // three lanes that answer on more than one surface — over the surface too. The
  // previous shape's fallthrough handed `expert`'s `topicOrFile` to whatever lane
  // was not `impact` or `why`, which was correct only by coincidence; this is the
  // case it was coincidental about.
  //
  // There is deliberately no `default` arm. `AgentParams` does not include
  // `undefined`, so a missing case is a compile error (TS2366) rather than a
  // runtime `never` assertion — the exhaustiveness check lives in the return type.
  // Do not "helpfully" add a `default:` back.
  //
  // `itemArmPolicy` (agents-capability.ts), NOT a second surface list written out
  // here. It is the same table `offeredLanes` gates the floor on, and the two must
  // agree by construction: a pair required there and sent the wrong arm here would
  // withhold a lane on one gateway and send it the wrong params on another.
  const useItemArm = (surface: SurfaceKind): boolean => {
    const policy = itemArmPolicy(lane, surface);
    return (
      policy === "item-required" ||
      (policy === "item-preferred" && meetsFloor(rosterVersion, ITEM_ARM_FLOOR))
    );
  };
  switch (lane) {
    case "impact":
      // Never widened past `pr` (`LANE_RULES`): its non-PR arm answers about a
      // FILE, not an item, so an issue URL would be the wrong question.
      return { fileOrPrUrl: resolved.resolveUrl };
    case "why":
      return useItemArm(resolved.surface)
        ? { itemUrl: resolved.resolveUrl }
        : { prUrl: resolved.resolveUrl };
    case "ownership":
      // Unreachable on `pr` — `LANE_RULES` gives ownership `home`, `issue` and
      // `incident` only, and `home` returns at the `service` branch far above. Every
      // reachable pair is `item-required` (`ITEM_ARM_POLICY`), so this needs no
      // `useItemArm` check of its own.
      return { itemUrl: resolved.resolveUrl };
    case "oncall":
      // Incident-only (`LANE_RULES`). The ID, not the URL: the gateway looks the
      // incident up by item id, and on an ambiguous header `resolved.item` is
      // already the candidate the user picked.
      return { incidentId: resolved.item.id };
    case "glossary":
    case "huddle":
    case "excellence":
    case "janitor":
    case "catchup":
    case "decisions":
    case "expert":
      // Two facts, one case.
      //
      // `glossary`, `huddle`, `excellence`, `janitor`, `catchup` and `decisions` are unreachable here:
      // `LANE_RULES[lane].input` routes `glossary` to `resolveTermLane` (scope
      // `"term"`), `huddle` and `excellence` to `resolveSummonedLane` (scope `"summoned"`), `janitor` to
      // `resolveResourceLane` (scope `"resource"`), and the
      // two remaining service lanes to the `kind === "home"` branch (scope
      // `"service"`) above, so `resolveForAgent` never returns
      // `scope: "item"` for any of them. They are grouped onto `expert`'s
      // REACHABLE case rather than given a dead one of their own — the value they
      // would need if one ever did land here is the one `expert` returns, and a
      // case of their own would be a permanently-uncovered line under a new-code
      // coverage gate. The grouping does not weaken the exhaustiveness proof: a
      // real new item-scope lane still needs its own case, or its name is left
      // unhandled and the switch stops being exhaustive.
      //
      // `expert` itself: on `issue`/`incident` the arm is `item-required` — the lane
      // was only offered because the floor was met, so sending it is safe. On `pr`
      // it is `item-preferred`: `expert` has shipped there on `topicOrFile` for
      // releases, so the lane is never withheld, and the sharper `itemUrl` is sent
      // only once this gateway's roster proves it meets the floor. Trading a
      // working lane for a sharper one is a per-request sharpening, not a gate.
      return useItemArm(resolved.surface)
        ? { itemUrl: resolved.resolveUrl }
        : { topicOrFile: resolved.item.title };
  }
}
