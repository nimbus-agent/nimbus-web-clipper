// src/panel/findings/huddle-view.ts
// "What has my team been doing?" - each paired teammate's recent pull requests,
// tickets and incidents, as their own gateways answered for them.
//
// A teammate is named by `who`, or "A paired teammate" when their gateway gave
// no name. Never by peer id: that is an opaque federation id, not a name, and
// the projection drops it from every contribution before it gets here.
//
// No links. A federated item carries a title, a snippet, a service and a time -
// no item id to resolve and no URL - and a link built from a title would be a
// guess presented as a fact.
//
// Gaps are NOT rendered here: `renderDoneLaneBody` (panel-view/lane.ts) appends them
// after every lane's findings, so "no paired peers" would otherwise show twice.
import type { HuddleFindings, HuddleItem, HuddleOmitted } from "../../shared/findings.ts";
import { formatAge, formatWindow } from "../../shared/freshness.ts";
import { renderEmptyLine } from "./shared-view.ts";

type Contribution = HuddleFindings["contributions"][number];

const GROUPS: readonly (readonly [keyof HuddleOmitted, string])[] = [
  ["prs", "Pull requests"],
  ["tickets", "Tickets"],
  ["incidents", "Incidents"],
];

function renderItem(doc: Document, item: HuddleItem, nowMs: number): HTMLElement {
  const row = doc.createElement("div");
  row.className = "nimbus-findings__item";

  const title = doc.createElement("span");
  title.textContent = item.title;
  row.append(title);

  const when = doc.createElement("span");
  when.className = "nimbus-findings__item-when";
  when.textContent = `${item.service} · ${formatAge(item.modifiedAt, nowMs)}`;
  row.append(when);

  const detail = doc.createElement("span");
  detail.className = "nimbus-findings__item-detail";
  detail.textContent = item.snippet;
  row.append(detail);

  return row;
}

function renderContribution(doc: Document, c: Contribution, nowMs: number): HTMLElement {
  const block = doc.createElement("div");
  block.className = "nimbus-findings__contribution";

  const person = doc.createElement("p");
  person.className = "nimbus-findings__person";
  person.textContent = c.who ?? "A paired teammate";
  block.append(person);

  for (const [key, label] of GROUPS) {
    const items = c[key];
    if (items.length === 0) {
      continue;
    }
    const group = doc.createElement("div");
    group.className = "nimbus-findings__group";
    const heading = doc.createElement("p");
    heading.className = "nimbus-findings__group-title";
    heading.textContent = label;
    group.append(heading);
    for (const item of items) {
      group.append(renderItem(doc, item, nowMs));
    }
    const more = c.omitted[key];
    if (more > 0) {
      const line = doc.createElement("p");
      line.className = "nimbus-findings__item-detail";
      line.textContent = `and ${more} more`;
      group.append(line);
    }
    block.append(group);
  }
  return block;
}

/**
 * @param hasGaps - Whether the lane's answer carries gaps. With an empty list
 * they mean someone could not be asked (no paired teammates, no known
 * namespaces, a teammate offline), so "No activity from your team" would be a
 * claim about people nobody asked: the gaps, rendered after, say it instead.
 */
export function renderHuddleFindings(
  doc: Document,
  findings: HuddleFindings,
  nowMs: number,
  hasGaps = false,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-findings";

  if (findings.contributions.length === 0) {
    if (hasGaps) {
      return box;
    }
    // The gateway drops teammates with nothing in the window, so an empty list
    // with no gap means "nothing from anyone".
    box.append(
      renderEmptyLine(
        doc,
        `No activity from your team in the last ${formatWindow(findings.query.sinceMs)}.`,
      ),
    );
    return box;
  }

  for (const c of findings.contributions) {
    box.append(renderContribution(doc, c, nowMs));
  }
  return box;
}
