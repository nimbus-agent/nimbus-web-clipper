/** A lane: its collapsible frame and the body an agent run draws into it. */

import { paragraph } from "../../shared/dom.ts";
import type { ItemUrlMap, LaneFindings } from "../../shared/findings.ts";
import type { AgentLane, LaneState } from "../../shared/types.ts";
import { renderCatchupFindings } from "../findings/catchup-view.ts";
import { renderDecisionsFindings } from "../findings/decisions-view.ts";
import { renderExcellenceFindings } from "../findings/excellence-view.ts";
import { renderExpertFindings } from "../findings/expert-view.ts";
import { renderGlossaryFindings } from "../findings/glossary-view.ts";
import { renderHuddleFindings } from "../findings/huddle-view.ts";
import { renderImpactFindings } from "../findings/impact-view.ts";
import { renderJanitorFindings } from "../findings/janitor-view.ts";
import { renderOncallFindings } from "../findings/oncall-view.ts";
import { renderOwnershipFindings } from "../findings/ownership-view.ts";
import { renderGaps, renderProvenance } from "../findings/shared-view.ts";
import { renderWhyFindings } from "../findings/why-view.ts";
import { renderFailedLaneBody } from "./lane-failure.ts";
import type { Lane } from "./state.ts";

/**
 * Dispatch a typed findings payload to its lane's renderer.
 *
 * A `switch` with a `return` in every arm and NO `default`: exhaustiveness is
 * enforced by the declared return type, so adding an arm to `LaneFindings`
 * without a case here is a compile error. Deliberately not a `satisfies never`
 * backstop — Sonar counts that line as permanently uncovered.
 *
 * `itemUrls` is threaded through to `expert` and `catchup` ONLY — the two
 * lanes `itemIdsOf` (item-urls.ts) resolves ids for, and the only two whose
 * renderer accepts the map. None of the other nine takes it: `why`,
 * `glossary`, `decisions` and `oncall` already carry a URL on the wire, and
 * `impact`/`ownership`/`huddle`/`excellence`/`janitor` have no item id to link at all (see
 * item-urls.ts's own comment) — so there is nothing for a map to add there, and
 * no reason to widen signatures that gain no new behaviour. `hasGaps` is
 * threaded to `huddle` and `janitor` ONLY, for the same reason: they are the two
 * fan-out answers whose empty result means something different when a gap says
 * who was not asked. (`janitor` takes no `nowMs`: nothing in it is a timestamp.)
 */
function renderFindings(
  doc: Document,
  findings: LaneFindings,
  nowMs: number,
  itemUrls: ItemUrlMap | undefined,
  hasGaps: boolean,
): HTMLElement {
  switch (findings.kind) {
    case "why":
      return renderWhyFindings(doc, findings, nowMs);
    case "glossary":
      return renderGlossaryFindings(doc, findings, nowMs);
    case "decisions":
      return renderDecisionsFindings(doc, findings, nowMs);
    case "expert":
      return renderExpertFindings(doc, findings, nowMs, itemUrls);
    case "impact":
      return renderImpactFindings(doc, findings, nowMs);
    case "catchup":
      return renderCatchupFindings(doc, findings, nowMs, itemUrls);
    case "ownership":
      return renderOwnershipFindings(doc, findings, nowMs);
    case "oncall":
      return renderOncallFindings(doc, findings, nowMs);
    case "huddle":
      return renderHuddleFindings(doc, findings, nowMs, hasGaps);
    case "excellence":
      return renderExcellenceFindings(doc, findings, nowMs);
    case "janitor":
      return renderJanitorFindings(doc, findings, hasGaps);
  }
}

/** What a janitor lane says when its typed answer could not be read. */
const JANITOR_UNREADABLE =
  "Nimbus answered in a form this panel can't show — run nimbus janitor on your gateway to read it.";

/**
 * Renders the `done` lane body — the structured `findings` view when we have
 * one, the prose fallback `<pre>` when we do not, and then `gaps` /
 * `synthesis` as siblings of that choice. See the header comment on
 * `renderLaneBody` below for the fallback and sibling rules this preserves.
 */
function renderDoneLaneBody(
  doc: Document,
  box: HTMLElement,
  state: Extract<LaneState, { kind: "done" }>,
  nowMs: number,
  lane: AgentLane | undefined,
): void {
  // The structured view REPLACES the prose body when we have it, and falls
  // back to the prose `<pre>` when we do not — a guard rejection, the storage
  // byte bound, or a lane whose `LaneFindings` arm has not shipped. That
  // fallback is the existing code path, unchanged, and nothing announces it.
  if (state.findings !== undefined) {
    const hasGaps = state.gaps !== undefined && state.gaps.length > 0;
    box.append(renderFindings(doc, state.findings, nowMs, state.itemUrls, hasGaps));
  } else if (lane === "janitor") {
    // The one lane whose prose is never shown: the gateway writes it for its CLI
    // ("Consider cleanup." and the owner's cleanup command), and this extension
    // never proposes a cleanup. Without the typed answer there is no safe verdict
    // to give — only where to read one. Gaps still render below.
    box.append(paragraph(doc, "nimbus-related__status", JANITOR_UNREADABLE));
  } else {
    const pre = doc.createElement("pre");
    pre.className = "nimbus-related__brief";
    // textContent, NEVER innerHTML, and never a markdown-to-HTML pass.
    //
    // This string is the agent's brief. On a gateway with an LLM configured it is
    // MODEL OUTPUT, and it renders inside a Shadow DOM overlaying the user's
    // authenticated session on github.com. Parsing it would be a direct XSS path
    // from whatever the model emitted.
    //
    // The cost is real and accepted: no headings, no bold, no clickable links. A
    // safe renderer (allow-listed subset, or a sanitiser) is a separate,
    // deliberate decision — not something to add here because the output looks
    // plain.
    pre.textContent = state.brief;
    box.append(pre);
  }
  // Gaps and provenance are SIBLINGS of findings and render on every lane,
  // including one that fell back to prose. That is the whole reason they are
  // not nested inside `findings`.
  if (state.gaps !== undefined) {
    const gaps = renderGaps(doc, state.gaps);
    if (gaps !== null) {
      box.append(gaps);
    }
  }
  if (state.synthesis !== undefined) {
    box.append(renderProvenance(doc, state.synthesis));
  }
}

/**
 * Renders the body of one agent lane — never the shared "related" lane, which
 * keeps its own `relatedBody` render path.
 *
 * Re-run is offered for five of the eleven `AgentError` reasons — `not_paired`,
 * `stale`, `unreachable`, `server_error`, `agent_failed` — and withheld for the
 * other six (`unauthorized`, `insufficient_scope`, `unsupported`,
 * `not_resolved`, `no_term`, `no_resource`).
 *
 * `stale`/`unreachable`/`server_error` are transport-level blips, and
 * `agent_failed` means the run reached the agent and it could not answer (which a
 * retry may well do differently — it is NOT `server_error`, because the call
 * itself worked). `not_paired` is the one whose remedy is on ANOTHER surface and
 * still keeps the button: pairing happens in Options, but the retry belongs here,
 * and the copy names pairing first so the button is never the whole instruction —
 * see its row in lane-failure.ts. The six without a button need
 * a different fix elsewhere AND have nothing here to retry into (re-authenticate,
 * grant a scope, index the page, select a term, or a gateway that has the agents
 * surface at all) — a Re-run there would just fail identically.
 *
 * The `done` and `failed` bodies are built by `renderDoneLaneBody` and
 * `renderFailedLaneBody` (lane-failure.ts) — this function stays a short dispatcher over
 * `state.kind` so it reads at a glance.
 */
export function renderLaneBody(
  doc: Document,
  state: LaneState,
  nowMs: number,
  onRerun?: () => void,
  lane?: AgentLane,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-related__lane-body";

  if (state.kind === "collapsed") {
    // Never requested yet — nothing to say. The lane's own summary label is the
    // only UI here until the caller (Task 8) triggers a run.
    return box;
  }

  if (state.kind === "running") {
    box.append(paragraph(doc, "nimbus-related__status", "Working…"));
    return box;
  }

  if (state.kind === "done") {
    renderDoneLaneBody(doc, box, state, nowMs, lane);
    return box;
  }

  // state.kind === "failed" from here on.
  renderFailedLaneBody(doc, box, state, onRerun);
  return box;
}

export function renderLane(doc: Document, lane: Lane): HTMLElement {
  const details = doc.createElement("details");
  details.className = "nimbus-related__lane";
  details.dataset["lane"] = lane.id;
  details.open = lane.expanded;
  const summary = doc.createElement("summary");
  summary.className = "nimbus-related__lane-title";
  summary.textContent = lane.title;
  details.append(summary, lane.render(doc));
  return details;
}
