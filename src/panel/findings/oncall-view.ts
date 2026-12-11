// src/panel/findings/oncall-view.ts
// "Who's on call and what changed" on a PagerDuty incident page.
//
// Deliberately NOT rendered: the incident block (the page you are on already
// shows it; only `openedAtMs` survives, to time the deploy against the alert)
// and the gateway's runner-up candidates (the projection drops them). Gaps and
// provenance belong to the panel shell, which renders them for every lane;
// only `onCallNow.gaps` (plain strings) is this file's.
//
// The deploy section says "timing, not a cause" on purpose: a deploy shortly
// before an alert is a coincidence of the clock until someone shows otherwise.
//
// An empty section is not always "none". The gateway skips a lookup outright
// when it has nothing to key it on — no PagerDuty service (no deploy, prior or
// on-call lookup), no Nimbus service (no deploy or chat lookup), no open time
// (no deploy or prior incident can be placed before it) — and each section says
// which, BEFORE any zero, so a skipped lookup never reads as an empty result.
//
// `counts.priorIncidents` saturates: the gateway fetches one past its list cap,
// so a count above the WIRE list's length means "at least", not exactly.
import { formatDuration } from "../../dora/dora-format.ts";
import type {
  OncallFindings,
  OncallLink,
  OncallNow,
  OncallShiftView,
} from "../../shared/findings.ts";
import { formatAge } from "../../shared/freshness.ts";
import { findingLink, renderEmptyLine } from "./shared-view.ts";

const MAX_ROWS = 3;

const SOURCE_LABELS: Readonly<Record<OncallShiftView["source"], string>> = {
  pagerduty: "PagerDuty",
  jsm: "Jira Service Management",
};

const EMPTY_STATUS_TEXT = {
  none_on_call: "Nobody is on call for this service right now.",
  no_match: "Shift data is indexed, but none covers this service.",
  no_data: "No on-call shifts are indexed.",
} as const;

function note(doc: Document, className: string, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

function heading(doc: Document, text: string): HTMLElement {
  return note(doc, "nimbus-findings__group-title", text);
}

function detail(doc: Document, text: string): HTMLElement {
  return note(doc, "nimbus-findings__item-detail", text);
}

function group(doc: Document, title: string): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-findings__group";
  box.append(heading(doc, title));
  return box;
}

function row(doc: Document, link: OncallLink, trailer: string | null): HTMLElement {
  const el = doc.createElement("div");
  el.className = "nimbus-findings__item";
  el.append(findingLink(doc, link.title, link.url));
  if (trailer !== null) {
    const t = doc.createElement("span");
    t.className = "nimbus-findings__item-when";
    t.textContent = trailer;
    el.append(t);
  }
  return el;
}

function appendCapped<T extends OncallLink>(
  doc: Document,
  box: HTMLElement,
  items: readonly T[],
  total: number,
  trailer: (item: T) => string | null,
  saturated = false,
): void {
  const shown = items.slice(0, MAX_ROWS);
  for (const item of shown) {
    box.append(row(doc, item, trailer(item)));
  }
  const more = total - shown.length;
  if (more > 0) {
    box.append(detail(doc, saturated ? `(+${more} or more)` : `(+${more} more)`));
  }
}

function renderSync(doc: Document, f: OncallFindings, nowMs: number): HTMLElement {
  const { lastSyncMs, reason } = f.syncFreshness;
  let text = "When PagerDuty last synced is unknown.";
  if (lastSyncMs !== null) {
    text = `PagerDuty synced ${formatAge(lastSyncMs, nowMs)}`;
  } else if (reason === "no_sync_record") {
    text = "PagerDuty has never been set up to sync, so this may not be current.";
  } else if (reason === "never_synced") {
    text = "PagerDuty has not finished a sync yet, so this may not be current.";
  }
  return note(doc, "nimbus-findings__provenance", text);
}

function sameLocalDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** Hour and minute today; weekday too when the shift ends on another local day. */
function endTime(endMs: number, nowMs: number): string {
  const end = new Date(endMs);
  return sameLocalDay(endMs, nowMs)
    ? end.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : end.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

function shiftText(s: OncallShiftView, nowMs: number): string {
  const parts = [s.userName];
  const where = s.scheduleName ?? s.policyName;
  if (where !== null) {
    parts.push(where);
  }
  if (s.level !== null) {
    parts.push(`L${s.level}`);
  }
  if (s.endMs !== null) {
    parts.push(`until ${endTime(s.endMs, nowMs)}`);
  }
  if (s.isMe) {
    parts.push("(you)");
  }
  return parts.join(" · ");
}

function shiftRow(doc: Document, text: string): HTMLElement {
  const el = doc.createElement("div");
  el.className = "nimbus-findings__item";
  el.textContent = text;
  return el;
}

function renderOnCallBody(doc: Document, box: HTMLElement, on: OncallNow, nowMs: number): void {
  if (on.status === "ok") {
    for (const s of on.shifts) {
      box.append(shiftRow(doc, shiftText(s, nowMs)));
    }
    return;
  }
  box.append(renderEmptyLine(doc, EMPTY_STATUS_TEXT[on.status]));
  if (on.status === "none_on_call") {
    for (const s of on.next) {
      box.append(shiftRow(doc, `Next: ${shiftText(s, nowMs)}`));
    }
  }
}

function renderOnCall(doc: Document, on: OncallNow | null, nowMs: number): HTMLElement {
  const box = group(doc, "On call now");
  if (on === null) {
    box.append(
      renderEmptyLine(
        doc,
        "This incident names no PagerDuty service, so on-call could not be looked up.",
      ),
    );
    return box;
  }
  renderOnCallBody(doc, box, on, nowMs);
  for (const s of on.sources) {
    if (s.stale) {
      box.append(detail(doc, `(${SOURCE_LABELS[s.source]} shift data is stale)`));
    }
  }
  for (const gap of on.gaps) {
    box.append(detail(doc, gap));
  }
  return box;
}

function deployTrailer(
  d: NonNullable<OncallFindings["deployment"]>,
  openedAtMs: number,
  nowMs: number,
): string {
  const timing =
    openedAtMs >= d.startedAtMs
      ? `${formatDuration((openedAtMs - d.startedAtMs) / 1000)} before the alert`
      : `started ${formatAge(d.startedAtMs, nowMs)}`;
  return `${d.environment} · ${timing} · ${d.conclusion}`;
}

function diffCounts(c: NonNullable<OncallFindings["change"]>): string | null {
  const parts: string[] = [];
  if (c.additions !== null) {
    parts.push(`+${c.additions}`);
  }
  if (c.deletions !== null) {
    parts.push(`−${c.deletions}`);
  }
  if (c.changedFiles !== null) {
    parts.push(`${c.changedFiles} files`);
  }
  return parts.length === 0 ? null : parts.join(" ");
}

function renderDeployDetails(doc: Document, box: HTMLElement, f: OncallFindings): void {
  if (f.change === null) {
    box.append(detail(doc, "No pull request matched this deploy."));
  } else {
    box.append(row(doc, f.change, diffCounts(f.change)));
  }
  if (f.ciRun !== null) {
    box.append(row(doc, f.ciRun, `CI: ${f.ciRun.conclusion ?? "no result yet"}`));
  }
}

/**
 * The instant the gateway looked for a deploy before, or — as a string — the
 * sentence saying why it never looked.
 */
function deployAnchor(f: OncallFindings): number | string {
  if (f.binding.pagerdutyServiceId === null) {
    return "This incident names no PagerDuty service, so deploys, changes and CI were not looked up.";
  }
  if (f.binding.nimbusServiceId === null) {
    return "This PagerDuty service is not mapped to a Nimbus service, so deploys, changes and CI were not looked up.";
  }
  return (
    f.incident.openedAtMs ??
    "This incident has no recorded open time, so no deploy could be placed before it."
  );
}

function renderDeploy(doc: Document, f: OncallFindings, nowMs: number): HTMLElement {
  const box = group(doc, "Last deploy before the alert — timing, not a cause");
  const anchor = deployAnchor(f);
  if (typeof anchor === "string") {
    box.append(renderEmptyLine(doc, anchor));
  } else if (f.deployment === null) {
    box.append(renderEmptyLine(doc, "No deploy before the alert is indexed for this service."));
  } else {
    box.append(row(doc, f.deployment, deployTrailer(f.deployment, anchor, nowMs)));
    renderDeployDetails(doc, box, f);
  }
  return box;
}

function priorStatus(p: OncallFindings["priorIncidents"][number], nowMs: number): string {
  if (!p.closed) {
    return "still open";
  }
  const when = p.resolvedAtMs === null ? "" : ` ${formatAge(p.resolvedAtMs, nowMs)}`;
  const by = p.resolvedByEmail === null ? "" : ` by ${p.resolvedByEmail}`;
  return `closed${when}${by}`;
}

/** Why earlier incidents were never looked up, or `null` when they were. */
function priorSkipped(f: OncallFindings): string | null {
  if (f.binding.pagerdutyServiceId === null) {
    return "This incident names no PagerDuty service, so earlier incidents were not looked up.";
  }
  if (f.incident.openedAtMs === null) {
    return "This incident has no recorded open time, so earlier incidents could not be placed before it.";
  }
  return null;
}

function renderPrior(doc: Document, f: OncallFindings, nowMs: number): HTMLElement {
  const title = "Earlier incidents on this service";
  const skipped = priorSkipped(f);
  if (skipped !== null) {
    const box = group(doc, title);
    box.append(renderEmptyLine(doc, skipped));
    return box;
  }
  const total = f.counts.priorIncidents;
  // Saturated against the WIRE list, never the three shown: see this file's header.
  const saturated = total > f.priorIncidents.length;
  const shownTotal = saturated ? `at least ${total}` : String(total);
  const box = group(doc, `${title} · ${shownTotal}`);
  if (total === 0) {
    box.append(renderEmptyLine(doc, "No earlier incidents on this service."));
  } else {
    appendCapped(doc, box, f.priorIncidents, total, (p) => priorStatus(p, nowMs), saturated);
  }
  return box;
}

function renderChat(doc: Document, f: OncallFindings): HTMLElement {
  if (f.binding.nimbusServiceId === null) {
    const box = group(doc, "Chat (24 h)");
    box.append(
      renderEmptyLine(
        doc,
        "This PagerDuty service is not mapped to a Nimbus service, so chat was not searched.",
      ),
    );
    return box;
  }
  const total = f.counts.messages;
  const box = group(doc, `Chat (24 h) · ${total} ${total === 1 ? "message" : "messages"}`);
  if (total === 0) {
    box.append(renderEmptyLine(doc, "No chat mentioning this service in the last 24 hours."));
  } else {
    appendCapped(doc, box, f.messages, total, () => null);
  }
  return box;
}

export function renderOncallFindings(
  doc: Document,
  findings: OncallFindings,
  nowMs: number,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-findings";
  box.append(
    renderSync(doc, findings, nowMs),
    renderOnCall(doc, findings.onCallNow, nowMs),
    renderDeploy(doc, findings, nowMs),
    renderPrior(doc, findings, nowMs),
    renderChat(doc, findings),
  );
  return box;
}
