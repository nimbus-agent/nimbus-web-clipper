// src/panel/incident/incident-section.ts
// The Incident record section (N8.2, N8.7, N8.8). Asks the worker for the
// assembled record of the PagerDuty incident, Sentry issue or Monte Carlo alert
// the panel is pinned to, paints loading → record or failure, and sends the scope hint's dismissal. The controller itself — key,
// re-ask latch, late-answer and dismissal rules — is ../scoped-section.ts,
// shared with the Pre-review section; this file supplies only what is the
// incident record's own: its message kinds, its `miss` shape, its renderers and
// the clock relative times are measured against.
import {
  type IncidentResponse,
  isIncidentResponse,
  isIncidentsHintDismissResponse,
} from "../../shared/messages.ts";
import type { Send } from "../deploy/deploy-section.ts";
import {
  mountScopedSection,
  type ScopedCtx,
  type ScopedSectionSpec,
  unmountScopedSection,
} from "../scoped-section.ts";
import {
  renderIncidentFailure,
  renderIncidentFrame,
  renderIncidentLoading,
  renderIncidentRecord,
} from "./incident-view.ts";

/**
 * `pageUrl` is what the request carries; it is NOT part of the section's key,
 * so an incident's own sub-pages do not spend a request each to repaint the
 * same record.
 */
export type IncidentCtx = ScopedCtx;

const NS = "incident";

function incidentSpec(
  now: () => number,
): ScopedSectionSpec<
  Extract<IncidentResponse, { ok: true }>,
  Extract<IncidentResponse, { ok: false }>
> {
  return {
    ns: NS,
    request: (ctx) => ({ kind: "incident", pageUrl: ctx.pageUrl }),
    dismissRequest: { kind: "incidents-hint-dismiss" },
    isResponse: isIncidentResponse,
    isDismissResponse: isIncidentsHintDismissResponse,
    failure: (reason) => ({ kind: "incident", ok: false, reason }),
    isNotIndexed: (res) => res.reason === "miss" && res.miss === "not_indexed",
    renderFrame: renderIncidentFrame,
    renderLoading: renderIncidentLoading,
    // Read once per rendered record.
    renderOk: (doc, res) => renderIncidentRecord(doc, res.record, now()),
    renderFailure: renderIncidentFailure,
  };
}

/**
 * Idempotent for an unchanged key: `paint()` calls this on every repaint.
 * `now` is the clock relative times are measured against, read once per
 * rendered record; injectable for tests.
 */
export function mountIncidentSection(
  host: HTMLElement,
  ctx: IncidentCtx,
  send: Send,
  now: () => number = Date.now,
): void {
  mountScopedSection(host, ctx, send, incidentSpec(now));
}

/** Take the section off `host` and forget it; the next mount asks afresh. */
export function unmountIncidentSection(host: HTMLElement): void {
  unmountScopedSection(host, NS);
}
