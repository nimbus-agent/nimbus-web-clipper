// src/panel/prereview/prereview-view.ts
// The pure renderer for the panel's Pre-review section (N8.1). No chrome.*, no
// fetch, no DOM outside the fragment it returns — unit-testable in jsdom, like
// deploy-view.ts beside it.
//
// The wording and the co-change branch order follow the gateway's own renderer
// (Nimbus `packages/gateway/src/agents/_lib/prreview-render.ts`): a co-change is
// a correlation in merged history, never a requirement. Every string the gateway
// sent — titles, paths, review text, terms — is set with `textContent`, and a
// URL becomes an href only through `findingLink`.
import type { PrereviewOutcome, PrereviewResponse } from "../../shared/messages.ts";
import type {
  PrereviewBrief,
  PrereviewCoChange,
  PrereviewMissReason,
  PrereviewReviewNote,
  PrereviewSize,
} from "../../shared/prereview.ts";
import { scopeCommand } from "../../shared/scope-command.ts";
import type { ScopeGap } from "../../shared/types.ts";
import { findingLink, renderEmptyLine, renderGaps } from "../findings/shared-view.ts";

export const PREREVIEW_SECTION_TITLE = "Pre-review";

/** A review-note body's cap, in characters, before the trailing `…`. */
export const PREREVIEW_NOTE_MAX = 280;

function para(doc: Document, className: string, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

/**
 * The section's frame: the heading, and the body the controller repaints. The
 * heading lives outside the body so the section's name never blinks out while
 * the body goes loading → answer (deploy-view.ts's `renderSectionFrame`).
 */
export function renderPrereviewFrame(doc: Document): {
  readonly section: HTMLElement;
  readonly body: HTMLElement;
} {
  const section = doc.createElement("section");
  section.className = "nimbus-prereview-section";
  const title = para(doc, "nimbus-prereview__title", PREREVIEW_SECTION_TITLE);
  const body = doc.createElement("div");
  body.className = "nimbus-prereview__body";
  section.append(title, body);
  return { section, body };
}

export function renderPrereviewLoading(doc: Document): HTMLElement {
  return para(doc, "nimbus-prereview__status", "Asking Nimbus for a pre-review…");
}

function sizeLine(s: PrereviewSize): string {
  return `Changes ${s.total} lines — larger than ${s.percentile}% of ${s.comparable} comparable merged PRs (median ${s.cohortMedian} lines)`;
}

function areaLabel(area: string): string {
  return area === "." ? "the repository root" : `${area}/`;
}

function coChangeRow(doc: Document, c: PrereviewCoChange): HTMLElement {
  const li = doc.createElement("li");
  li.className = "nimbus-prereview__cochange";
  const companion = c.companionKind === "directory" ? `${c.companion}/` : c.companion;
  li.append(
    // Every co-change the gateway sends is a MISSING companion: the gateway drops
    // the pairs this PR already completes.
    `In ${c.count} of ${c.cohort} merged PRs that changed ${areaLabel(c.area)}, ${companion} also changed. This pull request does not change it.`,
  );
  if (c.examples.length > 0) {
    li.append(" Examples: ");
    c.examples.forEach((e, i) => {
      if (i > 0) {
        li.append(", ");
      }
      li.append(findingLink(doc, e.title, e.url));
    });
  }
  return li;
}

/**
 * The co-change block, in the gateway's branch order. The two "not available"
 * arms come first because the gateway emits no co-changes in either — an empty
 * list there means "could not be computed", never "none".
 */
function renderCoChanges(doc: Document, brief: PrereviewBrief): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-prereview__group";
  box.append(para(doc, "nimbus-prereview__group-title", "Usually changes together"));
  if (!brief.target.filesCovered) {
    box.append(
      renderEmptyLine(
        doc,
        "This PR's changed files are not in your index, so co-changes could not be computed.",
      ),
    );
  } else if (brief.target.filesTruncated) {
    box.append(
      renderEmptyLine(
        doc,
        "This PR's changed-file list is incomplete, so a missing companion cannot be established.",
      ),
    );
  } else if (brief.coChanges.length === 0 && brief.counts.areasThinHistory > 0) {
    const { areasThinHistory, areasTotal } = brief.counts;
    box.append(
      renderEmptyLine(
        doc,
        `No co-change pattern met the threshold; ${areasThinHistory} of ${areasTotal} areas had too little history to judge.`,
      ),
    );
  } else if (brief.coChanges.length === 0) {
    box.append(renderEmptyLine(doc, "No co-change pattern met the threshold."));
  } else {
    const list = doc.createElement("ul");
    list.className = "nimbus-prereview__list";
    for (const c of brief.coChanges) {
      list.append(coChangeRow(doc, c));
    }
    box.append(list);
  }
  return box;
}

/** Whitespace collapsed (so words never join), then capped with `…`. */
function capBody(body: string): string {
  const text = body.replace(/\s+/g, " ").trim();
  if (text.length <= PREREVIEW_NOTE_MAX) {
    return text;
  }
  let cut = text.slice(0, PREREVIEW_NOTE_MAX);
  // Never end on half a surrogate pair.
  if (/[\uD800-\uDBFF]$/.test(cut)) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

/** The UTC day, or null for a time `Date` cannot represent (|ms| > 8.64e15). */
function utcDate(ms: number): string | null {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function reviewNote(doc: Document, n: PrereviewReviewNote): HTMLElement {
  const li = doc.createElement("li");
  li.className = "nimbus-prereview__note";
  const head = doc.createElement("p");
  head.className = "nimbus-prereview__note-head";
  const state = n.state === "CHANGES_REQUESTED" ? "changes requested" : "commented";
  const day = utcDate(n.reviewedAtMs);
  head.append(
    findingLink(doc, n.pr.title, n.pr.url),
    day === null ? ` — ${state}` : ` — ${state} on ${day}`,
  );
  li.append(head, para(doc, "nimbus-prereview__note-body", capBody(n.body)));
  return li;
}

function renderReviews(doc: Document, brief: PrereviewBrief): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-prereview__group";
  box.append(para(doc, "nimbus-prereview__group-title", "Your past reviews here"));
  const notes = brief.reviewNotes;
  if (notes === null) {
    box.append(renderEmptyLine(doc, "No review data is indexed for this service."));
    return box;
  }
  if (notes.length === 0) {
    box.append(renderEmptyLine(doc, "No past review of yours matched."));
    return box;
  }
  const list = doc.createElement("ul");
  list.className = "nimbus-prereview__list";
  for (const n of notes) {
    list.append(reviewNote(doc, n));
  }
  box.append(list);
  const hidden = brief.counts.reviewsMatched - notes.length;
  if (hidden > 0) {
    box.append(para(doc, "nimbus-prereview__more", `${hidden} more not shown.`));
  }
  if (brief.reviewTerms.length > 0) {
    const terms = brief.reviewTerms.map((t) => `${t.term} (${t.reviews})`).join(", ");
    box.append(para(doc, "nimbus-prereview__terms", `Words that recur in your reviews: ${terms}`));
  }
  return box;
}

/** Size, then co-changes, then your past reviews, then gaps — the spec's order. */
export function renderPrereviewBrief(doc: Document, brief: PrereviewBrief): HTMLElement {
  const root = doc.createElement("div");
  root.className = "nimbus-prereview";
  if (brief.size !== null) {
    root.append(para(doc, "nimbus-prereview__size", sizeLine(brief.size)));
  }
  root.append(renderCoChanges(doc, brief), renderReviews(doc, brief));
  const gaps = renderGaps(doc, brief.gaps);
  if (gaps !== null) {
    root.append(gaps);
  }
  return root;
}

/**
 * One line per failure, or `null` for the ones that render nothing. A Record,
 * not a switch: a new outcome or miss reason without copy is a type error, with
 * no unreachable backstop line for the coverage gate to count.
 *
 * `unpaired` / `unauthorized` / `unreachable` reuse the panel's existing
 * phrasing (panel-view.ts's lane failures, header-state.ts).
 */
export const PREREVIEW_FAILURE_COPY: Record<PrereviewOutcome | PrereviewMissReason, string | null> =
  {
    // An old gateway without the route, and a page that is not a PR: silence.
    unsupported: null,
    not_a_pr_page: null,
    unpaired: "Nimbus isn't paired with this browser. Pair in Options.",
    unauthorized: "Nimbus rejected this pairing. Re-pair in Options.",
    unreachable: "Couldn't connect to Nimbus.",
    timeout: "The gateway took too long to build a pre-review.",
    rate_limited: "The gateway is busy — try again shortly.",
    server_error: "The gateway couldn't build a pre-review.",
    malformed: "Nimbus couldn't read the gateway's answer.",
    not_indexed:
      "This pull request isn't in your index yet. Sync it with the control at the top of this panel, or run nimbus connector sync <service> on the gateway.",
    ambiguous:
      "This page matches more than one indexed item, so Nimbus can't tell which pull request to pre-review.",
    not_a_pr: "The indexed item for this page isn't a pull request.",
    unresolvable_url: "Nimbus couldn't ask about this page.",
  };

/**
 * The scope refusal: one quiet line, the remedy behind a disclosure, and a way
 * to stop seeing it. The pasteable command appears only when `scopeCommand`
 * vouches for every gateway-supplied part of it; otherwise the guidance names
 * the tool and the scope without pretending to know the device.
 */
function renderScopeRefusal(
  doc: Document,
  scopeGap: ScopeGap | undefined,
  onDismiss: () => void,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-prereview__refusal";
  box.append(para(doc, "nimbus-prereview__status", "Pre-review needs a separate grant."));

  const details = doc.createElement("details");
  details.className = "nimbus-prereview__grant";
  const summary = doc.createElement("summary");
  summary.textContent = "How to grant it";
  details.append(summary);
  const cmd = scopeGap === undefined ? null : scopeCommand(scopeGap);
  if (cmd === null) {
    details.append(
      para(
        doc,
        "nimbus-prereview__grant-text",
        "On the gateway, run nimbus clip status to find this device, then nimbus clip scopes to add prereview to its scopes.",
      ),
    );
  } else {
    const p = para(doc, "nimbus-prereview__grant-text", "Run this on the gateway:");
    const code = doc.createElement("code");
    code.textContent = cmd;
    p.append(doc.createElement("br"), code);
    details.append(p);
  }

  const dismiss = doc.createElement("button");
  dismiss.type = "button";
  dismiss.className = "nimbus-prereview__dismiss";
  dismiss.textContent = "Don't show this again";
  dismiss.addEventListener("click", onDismiss);

  box.append(details, dismiss);
  return box;
}

/** null = render nothing (unsupported, not_a_pr_page, dismissed scope refusal). */
export function renderPrereviewFailure(
  doc: Document,
  res: Extract<PrereviewResponse, { ok: false }>,
  onDismiss: () => void,
): HTMLElement | null {
  if (res.reason === "insufficient_scope") {
    return res.dismissed ? null : renderScopeRefusal(doc, res.scopeGap, onDismiss);
  }
  const copy = PREREVIEW_FAILURE_COPY[res.reason === "unresolved" ? res.miss : res.reason];
  return copy === null ? null : para(doc, "nimbus-prereview__status", copy);
}
