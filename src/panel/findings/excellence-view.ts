// src/panel/findings/excellence-view.ts
// "How are my services doing?" - the gateway's `excellence` brief as typed
// sections: services, recent change, DORA, flags and incidents.
//
// The wording is the gateway's, ported so a reader comparing the panel with
// `nimbus excellence` sees the same lines: `num`, `valueText`, `changeLine`,
// `incidentLine`, the flags head line and FLAGS_UNBOUND_LINE come from Nimbus
// `packages/gateway/src/agents/_lib/excellence-disclosures.ts` and
// `.../render/excellence.ts`. Disclosure lines keep the gateway's exact case and
// punctuation. Gap codes render as sent.
//
// A row whose per-row list the guard cut ends in `…`; a list the guard cut
// ends in "N more not shown". Gaps are NOT rendered here (always empty for this
// agent; `renderDoneLaneBody` appends them for every lane). Every string goes in
// through `textContent`.
import type {
  ChangeRowView,
  DoraMetricView,
  ExcellenceFindings,
  ExcellenceServiceView,
  FlagsView,
  IncidentRowView,
} from "../../shared/excellence.ts";
import { formatAge } from "../../shared/freshness.ts";
import { renderEmptyLine } from "./shared-view.ts";

type LaneKey = "change" | "dora" | "flags" | "incidents";

const LANE_LABEL: Readonly<Record<LaneKey, string>> = {
  change: "recent change",
  dora: "DORA",
  flags: "flags",
  incidents: "incidents",
};

const SECTION_TITLE: Readonly<Record<LaneKey, string>> = {
  change: "Recent change",
  dora: "DORA",
  flags: "Flags",
  incidents: "Incidents",
};

const LANE_KEYS: readonly LaneKey[] = ["change", "dora", "flags", "incidents"];

const FLAGS_UNBOUND_LINE = "no feature flags are bound to these services";

const NO_DECLARED_REASON = "declared services only: no declared service is in scope";

const TOP_SIZE = 3;

function num(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

function valueText(value: number, unit: string): string {
  if (unit === "seconds_median") {
    return `${num(value / 3600)} h median`;
  }
  if (unit === "ratio") {
    return `${num(value * 100)}%`;
  }
  if (unit === "deploys_per_day") {
    return `${num(value)} per day`;
  }
  return `${num(value)} ${unit}`;
}

function doraMetricText(m: DoraMetricView): string {
  if (m.value === null) {
    return `${m.name}: not measured (${m.gap ?? "no data"})`;
  }
  const v = `${m.name}: ${valueText(m.value, m.unit)}`;
  return m.gap === null ? v : `${v} (${m.gap})`;
}

function half(what: string, v: number | null, gap: string | null): string {
  if (v === null) {
    return `${what} not measured (${gap ?? "no data"})`;
  }
  return gap === null ? `${String(v)} ${what}` : `${String(v)} ${what} (${gap})`;
}

function changeLine(r: ChangeRowView): string {
  switch (r.kind) {
    case "quiet":
      return `${r.id} — no merged PRs or deploys recorded in the window`;
    case "not_measurable":
      return `${r.id} — change not measurable (${listText(r.gaps, r.cut)})`;
    case "active":
      return `${r.id} — ${half("merged PRs", r.prs, r.prGap)}, ${half("deploys", r.deploys, r.deployGap)}`;
  }
}

/** A per-row list; a list the guard cut ends in one more joined element, `…`. */
function listText(items: readonly string[], cut: boolean | undefined): string {
  return (cut === true ? [...items, "…"] : items).join(", ");
}

function notSynced(u: readonly string[], cut: boolean | undefined): string {
  return u.length === 0 ? "" : ` (${listText(u, cut)} not synced)`;
}

function incidentLine(r: IncidentRowView): string {
  switch (r.kind) {
    case "no_bindings":
      return `${r.id} — no incident bindings`;
    case "unsynced":
      return `${r.id} — ${listText(r.sources, r.cut)} not synced`;
    case "no_data":
      return `${r.id} — no incident records yet (the incident engine has assembled none)${notSynced(r.unsynced, r.cut)}`;
    case "count": {
      const unknown = r.unknown === 0 ? "" : `, ${String(r.unknown)} of unknown status`;
      const count = `${r.id} — ${r.capped ? "200+" : String(r.open)} open${unknown}`;
      return `${count}${notSynced(r.unsynced, r.cut)}`;
    }
  }
}

function serviceLine(s: ExcellenceServiceView): string {
  const tag = s.declared ? "" : " (catalog only)";
  const owners = listText(
    s.owners.map((o) => `${o.value} (${o.source})`),
    s.cut,
  );
  const ownerText = owners === "" ? "" : ` — ${owners}`;
  return `${s.id}${tag}${ownerText}`;
}

function flagsHead(f: Extract<FlagsView, { kind: "counts" }>): string {
  const judged = f.stale + f.fresh + f.notJudged;
  if (judged === 0) {
    return `no judgeable flags (${String(f.archived)} archived, ${String(f.notApplicable)} not applicable)`;
  }
  if (f.stale === 0 && f.fresh === 0) {
    return `0 stale (all ${String(f.notJudged)} not judged)`;
  }
  return `${String(f.stale)} stale, ${String(f.fresh)} fresh, ${String(f.notJudged)} not judged`;
}

function flagsLines(f: FlagsView): string[] {
  if (f.kind === "unbound") {
    return [FLAGS_UNBOUND_LINE];
  }
  return [
    flagsHead(f),
    ...f.staleKeys.map((k) => `stale: ${k}`),
    ...f.unsynced.map((p) => `${p} not synced`),
    ...f.zeroRows.map((p) => `0 bound ${p} flags indexed`),
    ...f.emptyBindings,
    ...f.unboundServices.map((s) => `${s} binds no feature flags`),
  ];
}

function line(doc: Document, text: string): HTMLElement {
  const row = doc.createElement("div");
  row.className = "nimbus-findings__item";
  row.textContent = text;
  return row;
}

function moreLine(doc: Document, n: number): HTMLElement {
  const p = doc.createElement("p");
  p.className = "nimbus-findings__item-detail";
  const code = doc.createElement("code");
  code.textContent = "nimbus excellence";
  p.append(`${String(n)} more not shown — run `, code, " for the full brief.");
  return p;
}

function group(doc: Document, title: string): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-findings__group";
  const heading = doc.createElement("p");
  heading.className = "nimbus-findings__group-title";
  heading.textContent = title;
  box.append(heading);
  return box;
}

function appendLines(
  doc: Document,
  box: HTMLElement,
  lines: readonly string[],
  omitted: number,
): void {
  for (const text of lines) {
    box.append(line(doc, text));
  }
  if (omitted > 0) {
    box.append(moreLine(doc, omitted));
  }
}

function failureLine(doc: Document, key: LaneKey, reason: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = "nimbus-findings__empty";
  const label = doc.createElement("strong");
  label.textContent = LANE_LABEL[key];
  p.append(label, ` could not be computed: ${reason}`);
  return p;
}

/** All four metric lanes failed for one and the same reason: one line, not four. */
function sharedFailure(f: ExcellenceFindings): string | undefined {
  const [a, b, c, d] = [f.change, f.dora, f.flags, f.incidents];
  if (a.ok || b.ok || c.ok || d.ok) {
    return undefined;
  }
  return b.reason === a.reason && c.reason === a.reason && d.reason === a.reason
    ? a.reason
    : undefined;
}

function renderSharedFailure(doc: Document, reason: string): HTMLElement[] {
  const head = doc.createElement("p");
  head.className = "nimbus-findings__empty";
  head.textContent = `Recent change, DORA, flags and incidents could not be computed: ${reason}`;
  if (reason !== NO_DECLARED_REASON) {
    return [head];
  }
  const hint = doc.createElement("p");
  hint.className = "nimbus-findings__empty";
  const toml = doc.createElement("code");
  toml.textContent = "nimbus.toml";
  const ci = doc.createElement("code");
  ci.textContent = "[ci.service.<id>]";
  const dora = doc.createElement("code");
  dora.textContent = "[metrics.dora.<id>]";
  hint.append(
    "Declare a service in the gateway's ",
    toml,
    " (",
    ci,
    " or ",
    dora,
    ") to see it here.",
  );
  return [head, hint];
}

function renderServices(doc: Document, f: ExcellenceFindings): HTMLElement {
  const box = group(doc, "Services");
  if (f.services.length === 0) {
    box.append(renderEmptyLine(doc, "No services in scope."));
    return box;
  }
  appendLines(doc, box, f.services.map(serviceLine), f.omitted.services);
  return box;
}

function changeLines(value: { rows: readonly ChangeRowView[]; top: readonly string[] }): string[] {
  const ranked = new Set(value.top);
  let n = 0;
  const lines = value.rows.map((r) => {
    if (!ranked.has(r.id)) {
      return changeLine(r);
    }
    n += 1;
    return `${String(n)}. ${changeLine(r)}`;
  });
  if (value.top.length < TOP_SIZE && value.rows.length > 0) {
    lines.push(`${String(value.top.length)} service(s) with recorded change.`);
  }
  return lines;
}

function renderChange(doc: Document, f: ExcellenceFindings): HTMLElement {
  const box = group(doc, SECTION_TITLE.change);
  const lane = f.change;
  if (!lane.ok) {
    box.append(failureLine(doc, "change", lane.reason));
  } else {
    appendLines(doc, box, changeLines(lane.value), f.omitted.changeRows);
  }
  return box;
}

function renderDora(doc: Document, f: ExcellenceFindings): HTMLElement {
  const box = group(doc, SECTION_TITLE.dora);
  const lane = f.dora;
  if (!lane.ok) {
    box.append(failureLine(doc, "dora", lane.reason));
  } else if (lane.value.length === 0) {
    box.append(renderEmptyLine(doc, "No ranked service to measure."));
  } else {
    const lines = lane.value.flatMap((s) => s.metrics.map((m) => `${s.id} — ${doraMetricText(m)}`));
    appendLines(doc, box, lines, 0);
  }
  return box;
}

function renderFlags(doc: Document, f: ExcellenceFindings): HTMLElement {
  const box = group(doc, SECTION_TITLE.flags);
  const lane = f.flags;
  if (!lane.ok) {
    box.append(failureLine(doc, "flags", lane.reason));
  } else {
    // Deliberately one "N more": stale keys and the disclosure families share this footer.
    appendLines(doc, box, flagsLines(lane.value), f.omitted.staleKeys + f.omitted.flagLines);
  }
  return box;
}

function renderIncidents(doc: Document, f: ExcellenceFindings): HTMLElement {
  const box = group(doc, SECTION_TITLE.incidents);
  const lane = f.incidents;
  if (!lane.ok) {
    box.append(failureLine(doc, "incidents", lane.reason));
  } else {
    appendLines(doc, box, lane.value.map(incidentLine), f.omitted.incidents);
  }
  return box;
}

const SECTIONS: Readonly<Record<LaneKey, (doc: Document, f: ExcellenceFindings) => HTMLElement>> = {
  change: renderChange,
  dora: renderDora,
  flags: renderFlags,
  incidents: renderIncidents,
};

export function renderExcellenceFindings(
  doc: Document,
  findings: ExcellenceFindings,
  nowMs: number,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-findings";

  const head = doc.createElement("p");
  head.className = "nimbus-findings__subject";
  head.textContent = `All declared services · last ${String(findings.query.windowDays)} days · ${formatAge(findings.generatedAt, nowMs)}`;
  box.append(head, renderServices(doc, findings));

  const shared = sharedFailure(findings);
  if (shared !== undefined) {
    box.append(...renderSharedFailure(doc, shared));
    return box;
  }
  for (const key of LANE_KEYS) {
    box.append(SECTIONS[key](doc, findings));
  }
  return box;
}
