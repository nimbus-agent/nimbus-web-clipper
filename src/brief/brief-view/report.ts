/** A finished report: its findings, their citations and the save controls. */

import type { BriefState, SkippedSource } from "../../background/brief-handlers.ts";
import {
  type BriefCitation,
  type BriefReport,
  type BriefReportItem,
  quotesWereOmitted,
  visibleGaps,
} from "../../shared/brief-report.ts";
import { el } from "../../shared/dom.ts";
import { safeHttpUrl } from "../../shared/safe-url.ts";
import { renderSkipped, saveErrorText } from "./notices.ts";

/**
 * A human label for an index item type.
 *
 * NOT a lookup table: the set of connectors grows upstream on its own schedule,
 * so an unknown type must degrade to something readable rather than to a blank
 * or a crash. Underscores become spaces and that is the WHOLE rule — a
 * `slack_message` from a connector released after this build still reads as
 * "slack message".
 *
 * Deliberately no case-splitting and no lower-casing. The gateway's vocabulary
 * is snake_case: all ~70 entries of the SDK's `KNOWN_ITEM_TYPES` are lowercase
 * with underscores, because they are the values connectors write to the item
 * table's `type` column. Splitting on capitals would buy nothing for the types
 * that exist and would MANGLE an acronym if one ever arrived — `"PR"` becomes
 * "p r" — which is the display equivalent of the one thing the SDK says
 * consumers must never do: rewrite a type into something it is not.
 */
export function itemTypeLabel(itemType: string): string {
  return itemType.replaceAll("_", " ").trim();
}

/**
 * The " · <type>" tail on an index citation, or "" when there is nothing to name.
 *
 * The LABEL decides the separator, not the field's presence. `itemType` is
 * deliberately unvalidated — an arbitrary connector string, never an enum — so a
 * malformed payload can carry `""` or `"__"`, which `itemTypeLabel` correctly
 * renders as nothing. Keying the " · " off `itemType !== undefined` then printed
 * "from your index · " with nothing after it. Fixed here rather than in the
 * guard: the guard must keep accepting whatever type arrives.
 */
function citationTypeSuffix(itemType: string | undefined): string {
  const label = itemType === undefined ? "" : itemTypeLabel(itemType);
  return label === "" ? "" : ` · ${label}`;
}

/**
 * A citation url as a clickable link, or as plain text when it is not safe.
 *
 * A citation url is as untrusted as the rest of the report — `isBriefReport`
 * checks it is a string, not that it is safe to click — so the scheme is
 * validated before it reaches an href. A rejected url is still shown as TEXT:
 * the user should see what the citation claimed, just not be able to click it
 * into `javascript:` or `data:`.
 */
function citationUrlNode(url: string): HTMLElement {
  const href = safeHttpUrl(url);
  if (href === null) {
    return el("span", url, "brief__cite-url");
  }
  const a = el("a", url, "brief__cite-url");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function renderCitation(c: BriefCitation): HTMLElement {
  const li = el("li");
  li.appendChild(el("span", c.title, "brief__cite-title"));
  if (c.kind === "clip") {
    li.appendChild(
      el("span", `from your index${citationTypeSuffix(c.itemType)}`, "brief__cite-origin"),
    );
  }
  if (c.quote !== undefined) {
    li.appendChild(el("blockquote", c.quote));
  }
  if (c.url !== undefined) {
    li.appendChild(citationUrlNode(c.url));
  }
  return li;
}

function renderCitations(item: BriefReportItem): HTMLElement {
  const list = el("ul", undefined, "brief__citations");
  for (const c of item.citations) {
    list.appendChild(renderCitation(c));
  }
  return list;
}

function renderItems(root: HTMLElement, heading: string, items: readonly BriefReportItem[]): void {
  if (items.length === 0) {
    return;
  }
  root.appendChild(el("h2", heading));
  const list = el("ul", undefined, "brief__items");
  for (const item of items) {
    const li = el("li");
    li.appendChild(el("p", item.text));
    li.appendChild(renderCitations(item));
    list.appendChild(li);
  }
  root.appendChild(list);
}

/**
 * Where the synthesis ran, and on what.
 *
 * The model is named on its OWN line rather than folded into the banner text,
 * because on a remote run the banner is the gateway's `disclosure` string
 * verbatim — and that string is not guaranteed to name the model. Rendering only
 * the disclosure would tell the user their source text left the machine without
 * telling them what received it.
 */
function renderBanner(root: HTMLElement, report: BriefReport): void {
  const { remote, disclosure, model } = report.synthesis;
  root.appendChild(
    el(
      "p",
      remote
        ? (disclosure ?? "This brief was written by a remote model.")
        : "Written on your machine.",
      remote ? "brief__banner brief__banner--remote" : "brief__banner brief__banner--local",
    ),
  );
  root.appendChild(el("p", `Model: ${model}`, "brief__model"));
}

function renderShortfall(
  root: HTMLElement,
  skipped: readonly SkippedSource[],
  truncated: readonly string[],
): void {
  renderSkipped(root, skipped);
  if (truncated.length > 0) {
    root.appendChild(el("p", `Shortened to fit: ${truncated.join(", ")}.`, "brief__note"));
  }
}

/** The page's Save state. The panel passes `save: false` and gets none of it. */
export type BriefSaveView = { readonly savedItemId?: string; readonly saveError?: string };

function renderSaveControls(root: HTMLElement, report: BriefReport, saved: BriefSaveView): void {
  if (saved.savedItemId === undefined) {
    // The error goes ABOVE the button, and the button stays: a refusal the user
    // can retry is not a dead end, and the report is still here.
    if (saved.saveError !== undefined) {
      root.appendChild(el("p", saveErrorText(saved.saveError), "brief__error"));
    }
    const save = el("button", "Save to Nimbus", "brief__save");
    save.type = "button";
    save.id = "save-brief";
    root.appendChild(save);
    return;
  }
  root.appendChild(el("p", "Saved to your index.", "brief__note"));
  // Save is not lossless over the item metadata ceiling — say so rather than
  // present a thinner copy as what the user just read.
  if (quotesWereOmitted(report)) {
    root.appendChild(
      el("p", "The saved copy left out the supporting quotes (size limit).", "brief__note"),
    );
  }
}

/**
 * A finished brief: banner, summary, findings, conflicts, gaps and the
 * shortfall — the ONE renderer the brief page and the panel's ask section
 * share (Phase 1.1). `save: false` leaves out the Save controls; the panel
 * offers no Save.
 */
export function renderBriefReport(
  root: HTMLElement,
  report: BriefReport,
  opts: {
    readonly skipped: readonly SkippedSource[];
    readonly truncated: readonly string[];
    readonly save: false | BriefSaveView;
  },
): void {
  renderBanner(root, report);
  root.appendChild(el("h2", "Summary"));
  root.appendChild(el("p", report.summary));
  renderItems(root, "Findings", report.findings);
  renderItems(root, "Where your sources disagree", report.conflicts);

  // Gaps minus the disclosure duplicate, filtered BY EQUALITY — see visibleGaps.
  const gaps = visibleGaps(report);
  if (gaps.length > 0) {
    root.appendChild(el("h2", "Not covered"));
    const list = el("ul", undefined, "brief__gaps");
    for (const g of gaps) {
      list.appendChild(el("li", g));
    }
    root.appendChild(list);
  }

  renderShortfall(root, opts.skipped, opts.truncated);
  if (opts.save !== false) {
    renderSaveControls(root, report, opts.save);
  }
}

export function renderReport(
  root: HTMLElement,
  state: Extract<BriefState, { kind: "done" }>,
): void {
  renderBriefReport(root, state.report, {
    skipped: state.skipped,
    truncated: state.truncated,
    save: {
      ...(state.savedItemId === undefined ? {} : { savedItemId: state.savedItemId }),
      ...(state.saveError === undefined ? {} : { saveError: state.saveError }),
    },
  });
}
