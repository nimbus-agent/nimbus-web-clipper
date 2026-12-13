// src/panel/incident/incident-view.ts
// The pure renderer for the panel's Incident record section (N8.2). No
// chrome.*, no fetch, no DOM outside the fragment it returns — unit-testable in
// jsdom, like prereview-view.ts beside it.
//
// Render order, from the spec: header, what changed before it, open at the
// same time, before on this service, gaps, freshness. Every lane that did not
// run says why (a skipped lane is never "nothing found"). Every string the
// gateway sent is set with `textContent`, and a URL becomes an href only
// through `findingLink`. Relative times come from `formatAge` with one `nowMs`
// per repaint.
import { formatAge } from "../../shared/freshness.ts";
import type {
  CiView,
  DeploymentView,
  IncidentBinding,
  IncidentChangeLane,
  IncidentConcurrentLane,
  IncidentConcurrentView,
  IncidentFreshnessRow,
  IncidentMissReason,
  IncidentPriorLane,
  IncidentPriorView,
  IncidentView,
  PrView,
  TimeValue,
  TriggerStatus,
} from "../../shared/incident.ts";
import type { IncidentOutcome, IncidentResponse } from "../../shared/messages.ts";
import { findingLink, renderEmptyLine, renderGaps } from "../findings/shared-view.ts";
import { renderScopeHint } from "../scope-hint.ts";

export const INCIDENT_SECTION_TITLE = "Incident record";

/** A connected source whose last sync is older than this gets a freshness line. */
export const INCIDENT_STALE_MS = 24 * 60 * 60 * 1000;

function para(doc: Document, className: string, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

function group(doc: Document, lane: string, title: string): HTMLElement {
  const box = doc.createElement("div");
  box.className = `nimbus-incident__group nimbus-incident__${lane}`;
  box.append(para(doc, "nimbus-incident__group-title", title));
  return box;
}

function list(doc: Document): HTMLElement {
  const ul = doc.createElement("ul");
  ul.className = "nimbus-incident__list";
  return ul;
}

/** A list row: the (maybe linked) title, then ` — ` and the facts, when any. */
function item(
  doc: Document,
  title: string,
  url: string | null,
  facts: readonly string[],
): HTMLElement {
  const li = doc.createElement("li");
  li.className = "nimbus-incident__item";
  li.append(findingLink(doc, title, url));
  if (facts.length > 0) {
    li.append(` — ${facts.join(", ")}`);
  }
  return li;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The frame: the heading, and the body the controller repaints. The heading
 * lives outside the body so the section's name never blinks out while the body
 * goes loading → answer (prereview-view.ts's `renderPrereviewFrame`).
 */
export function renderIncidentFrame(doc: Document): {
  readonly section: HTMLElement;
  readonly body: HTMLElement;
} {
  const section = doc.createElement("section");
  section.className = "nimbus-incident-section";
  const title = para(doc, "nimbus-incident__title", INCIDENT_SECTION_TITLE);
  const body = doc.createElement("div");
  body.className = "nimbus-incident__body";
  section.append(title, body);
  return { section, body };
}

export function renderIncidentLoading(doc: Document): HTMLElement {
  return para(doc, "nimbus-incident__status", "Asking Nimbus for the incident record…");
}

const STATUS_WORD: Record<TriggerStatus, string> = {
  open: "Open",
  closed: "Closed",
  unknown: "Status unknown",
};

const SKIP_WORDS: Record<"unbound" | "no_open_time", string> = {
  unbound: "Not checked: it needs a bound service.",
  no_open_time: "Not checked: the open time is unknown.",
};

const UNBOUND_WORDS: Record<NonNullable<IncidentBinding["unboundReason"]>, string> = {
  excluded: "Excluded from incident binding.",
  unknown: "No service matched this incident.",
  metadata_unreadable: "The item's metadata couldn't be read, so no service is bound.",
};

function openedLine(opened: TimeValue, nowMs: number): string {
  if (opened.ms === null || opened.basis === "none") {
    return "Open time unknown";
  }
  const at = `Opened ${formatAge(opened.ms, nowMs)}`;
  return opened.basis === "observed" ? `${at}, as first seen by sync` : at;
}

function bindingLine(b: IncidentBinding): string {
  if (b.bound && b.service !== null) {
    return `Service: ${b.service}`;
  }
  return b.unboundReason === null ? "No service is bound." : UNBOUND_WORDS[b.unboundReason];
}

/** Title, status · severity · open time, the service (or why none), the record. */
function renderHeader(doc: Document, v: IncidentView, nowMs: number): HTMLElement {
  const head = doc.createElement("div");
  head.className = "nimbus-incident__head";
  const title = doc.createElement("p");
  title.className = "nimbus-incident__headline";
  title.append(findingLink(doc, v.trigger.title, v.trigger.url));
  const state = [STATUS_WORD[v.trigger.status]];
  if (v.trigger.severity !== null) {
    state.push(v.trigger.severity);
  }
  state.push(openedLine(v.trigger.opened, nowMs));
  head.append(
    title,
    para(doc, "nimbus-incident__line", state.join(" · ")),
    para(doc, "nimbus-incident__line", bindingLine(v.binding)),
    para(
      doc,
      "nimbus-incident__meta",
      `${v.trigger.service} · record v${v.version}, assembled ${formatAge(v.assembledAtMs, nowMs)}`,
    ),
  );
  return head;
}

/** The gateway picks "the last deployment before the alert" by the clock
 *  alone, and says so in its own brief; the row says it too. */
function deploymentRow(doc: Document, d: DeploymentView): HTMLElement {
  const li = item(doc, d.title, d.url, [
    d.environment,
    d.conclusion,
    `${d.minutesBeforeOpen} min before it opened`,
  ]);
  li.append(para(doc, "nimbus-incident__note", "Timing only, not a proven cause."));
  return li;
}

function prFacts(pr: PrView, nowMs: number): string[] {
  const facts: string[] = [];
  if (pr.mergedAtMs !== null) {
    facts.push(`merged ${formatAge(pr.mergedAtMs, nowMs)}`);
  }
  if (pr.additions !== null && pr.deletions !== null) {
    facts.push(`+${pr.additions}/−${pr.deletions}`);
  }
  if (pr.changedFiles !== null) {
    facts.push(plural(pr.changedFiles, "file", "files"));
  }
  return facts;
}

function prRow(doc: Document, pr: PrView, nowMs: number): HTMLElement {
  const li = item(doc, pr.title, pr.url, prFacts(pr, nowMs));
  li.prepend("Pull request: ");
  return li;
}

function ciRow(doc: Document, ci: CiView): HTMLElement {
  const li = item(doc, ci.title, ci.url, ci.conclusion === null ? [] : [ci.conclusion]);
  li.prepend("CI run: ");
  return li;
}

function changeRows(doc: Document, c: IncidentChangeLane, nowMs: number): HTMLElement {
  const ul = list(doc);
  if (c.deployment !== null) {
    ul.append(deploymentRow(doc, c.deployment));
  }
  if (c.pr !== null) {
    ul.append(prRow(doc, c.pr, nowMs));
  }
  if (c.ci !== null) {
    ul.append(ciRow(doc, c.ci));
  }
  return ul;
}

function renderChange(doc: Document, c: IncidentChangeLane, nowMs: number): HTMLElement {
  const box = group(doc, "change", "What changed before it");
  if (c.skipped !== null) {
    box.append(renderEmptyLine(doc, SKIP_WORDS[c.skipped]));
    return box;
  }
  if (c.deployment === null) {
    box.append(renderEmptyLine(doc, "No deployment found before it opened."));
  }
  if (c.deployment !== null || c.pr !== null || c.ci !== null) {
    box.append(changeRows(doc, c, nowMs));
  }
  if (c.graphCorrelated === true) {
    box.append(para(doc, "nimbus-incident__note", "Corroborated by the change graph."));
  }
  return box;
}

function moreLine(doc: Document, total: number, shown: number): HTMLElement | null {
  const hidden = total - shown;
  return hidden > 0 ? para(doc, "nimbus-incident__more", `${hidden} more not shown.`) : null;
}

function concurrentRow(doc: Document, r: IncidentConcurrentView, nowMs: number): HTMLElement {
  const parts = [r.source];
  if (r.severity !== null) {
    parts.push(r.severity);
  }
  if (r.service !== null) {
    parts.push(r.service);
  }
  parts.push(`opened ${formatAge(r.openedAtMs, nowMs)}`);
  const li = doc.createElement("li");
  li.className = "nimbus-incident__item";
  // The view carries no URL for a concurrent record: plain text only.
  li.textContent = parts.join(" · ");
  return li;
}

/** null when the lane ran and found nothing: the block is omitted. */
function renderConcurrent(
  doc: Document,
  c: IncidentConcurrentLane,
  nowMs: number,
): HTMLElement | null {
  if (c.skipped === null && c.total === 0) {
    return null;
  }
  const box = group(doc, "concurrent", "Open at the same time");
  if (c.skipped !== null) {
    box.append(renderEmptyLine(doc, SKIP_WORDS[c.skipped]));
    return box;
  }
  const ul = list(doc);
  for (const r of c.records) {
    ul.append(concurrentRow(doc, r, nowMs));
  }
  box.append(ul);
  const more = moreLine(doc, c.total, c.records.length);
  if (more !== null) {
    box.append(more);
  }
  return box;
}

function closedFact(p: IncidentPriorView, nowMs: number): string | null {
  if (p.closedAtMs === null) {
    return null;
  }
  const at = `closed ${formatAge(p.closedAtMs, nowMs)}`;
  return p.closedBasis === "observed" ? `${at} (as seen by sync)` : at;
}

function priorFacts(p: IncidentPriorView, nowMs: number): string[] {
  const facts = [
    p.openedAtMs === null ? "open time unknown" : `opened ${formatAge(p.openedAtMs, nowMs)}`,
    STATUS_WORD[p.status].toLowerCase(),
  ];
  const closed = closedFact(p, nowMs);
  if (closed !== null) {
    facts.push(closed);
  }
  if (p.actions > 0) {
    facts.push(`${plural(p.actions, "action", "actions")} taken`);
  }
  return facts;
}

function renderPrior(doc: Document, p: IncidentPriorLane, nowMs: number): HTMLElement {
  const box = group(doc, "prior", "Before on this service");
  if (p.skipped !== null) {
    box.append(renderEmptyLine(doc, SKIP_WORDS[p.skipped]));
    return box;
  }
  if (p.total === 0) {
    box.append(renderEmptyLine(doc, "No earlier incidents on this service."));
    return box;
  }
  const ul = list(doc);
  for (const i of p.incidents) {
    ul.append(item(doc, i.title, i.url, priorFacts(i, nowMs)));
  }
  box.append(ul);
  const more = moreLine(doc, p.total, p.incidents.length);
  if (more !== null) {
    box.append(more);
  }
  return box;
}

/** A row's line, or null when the source is connected and synced within 24 h. */
function freshnessLine(row: IncidentFreshnessRow, nowMs: number): string | null {
  if (!row.connected) {
    return `${row.service} not connected`;
  }
  if (row.lastSyncMs === null) {
    return `${row.service} never synced`;
  }
  return nowMs - row.lastSyncMs > INCIDENT_STALE_MS
    ? `${row.service} last synced ${formatAge(row.lastSyncMs, nowMs)}`
    : null;
}

function renderFreshness(
  doc: Document,
  rows: readonly IncidentFreshnessRow[],
  nowMs: number,
): HTMLElement | null {
  const lines = rows.map((r) => freshnessLine(r, nowMs)).filter((l): l is string => l !== null);
  if (lines.length === 0) {
    return null;
  }
  const box = doc.createElement("div");
  box.className = "nimbus-incident__freshness";
  for (const l of lines) {
    box.append(para(doc, "nimbus-incident__stale", l));
  }
  return box;
}

/** The record, in the spec's render order. */
export function renderIncidentRecord(
  doc: Document,
  record: IncidentView,
  nowMs: number,
): HTMLElement {
  const root = doc.createElement("div");
  root.className = "nimbus-incident";
  root.append(renderHeader(doc, record, nowMs), renderChange(doc, record.change, nowMs));
  const optional = [
    renderConcurrent(doc, record.concurrent, nowMs),
    renderPrior(doc, record.prior, nowMs),
    renderGaps(doc, record.gaps),
    renderFreshness(doc, record.freshness.rows, nowMs),
  ];
  for (const el of optional) {
    if (el !== null) {
      root.append(el);
    }
  }
  return root;
}

/**
 * One line per failure, or `null` for the ones that render nothing. A Record,
 * not a switch: a new outcome or miss reason without copy is a type error.
 * `unpaired` / `unauthorized` / `unreachable` / `rate_limited` are N8.1's lines
 * word for word; `malformed` covers a record from a newer gateway (`schema` ≠ 1)
 * too — one "couldn't read" line, never a half-rendered record.
 */
export const INCIDENT_FAILURE_COPY: Record<IncidentOutcome | IncidentMissReason, string | null> = {
  // An old gateway without the route (or one still guarding it with `data`),
  // and a page that is not an incident: silence.
  unsupported: null,
  not_an_incident_page: null,
  unpaired: "Nimbus isn't paired with this browser. Pair in Options.",
  unauthorized: "Nimbus rejected this pairing. Re-pair in Options.",
  unreachable: "Couldn't connect to Nimbus.",
  timeout: "The gateway took too long to return the incident record.",
  rate_limited: "The gateway is busy — try again shortly.",
  server_error: "The gateway couldn't return the incident record.",
  malformed: "Nimbus couldn't read this record from the gateway.",
  not_indexed:
    "This incident isn't in your index yet. Sync it with the control at the top of this panel, or run nimbus connector sync <service> on the gateway.",
  ambiguous:
    "This page matches more than one indexed item, so Nimbus can't tell which incident record to show.",
  not_a_trigger: "Nimbus doesn't build incident records for this page's item.",
  // Neutral: records are built only for qualifying severities (P1 by default).
  not_assembled: "No incident record is assembled for this alert.",
  unresolvable_url: "Nimbus couldn't ask about this page.",
};

/** null = render nothing (unsupported, not_an_incident_page, dismissed scope refusal). */
export function renderIncidentFailure(
  doc: Document,
  res: Extract<IncidentResponse, { ok: false }>,
  onDismiss: () => void,
): HTMLElement | null {
  if (res.reason === "insufficient_scope") {
    return res.dismissed
      ? null
      : renderScopeHint(doc, {
          lead: "The incident record needs a separate grant.",
          scope: "incidents",
          ...(res.scopeGap === undefined ? {} : { gap: res.scopeGap }),
          onDismiss,
        });
  }
  const copy = INCIDENT_FAILURE_COPY[res.reason === "miss" ? res.miss : res.reason];
  return copy === null ? null : para(doc, "nimbus-incident__status", copy);
}
