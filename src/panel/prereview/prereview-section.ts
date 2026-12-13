// src/panel/prereview/prereview-section.ts
// The Pre-review section (N8.1). Asks the worker for the brief of the pull
// request the panel is pinned to, paints loading → brief or failure, and sends
// the scope hint's dismissal. The controller itself — key, re-ask latch,
// late-answer and dismissal rules — is ../scoped-section.ts, shared with the
// Incident record section; this file supplies only what is pre-review's own.
import {
  isPrereviewDismissResponse,
  isPrereviewResponse,
  type PrereviewResponse,
} from "../../shared/messages.ts";
import type { Send } from "../deploy/deploy-section.ts";
import {
  mountScopedSection,
  type ScopedCtx,
  type ScopedSectionSpec,
  unmountScopedSection,
} from "../scoped-section.ts";
import {
  renderPrereviewBrief,
  renderPrereviewFailure,
  renderPrereviewFrame,
  renderPrereviewLoading,
} from "./prereview-view.ts";

/**
 * `pageUrl` is what the request carries; it is NOT part of the section's key.
 * A pull request's tabs (`/files`, `/commits`) are one PR, and a fresh ask per
 * tab would spend a request to repaint the same brief.
 */
export type PrereviewCtx = ScopedCtx;

const NS = "prereview";

const SPEC: ScopedSectionSpec<
  Extract<PrereviewResponse, { ok: true }>,
  Extract<PrereviewResponse, { ok: false }>
> = {
  ns: NS,
  request: (ctx) => ({ kind: "prereview", pageUrl: ctx.pageUrl }),
  dismissRequest: { kind: "prereview-dismiss" },
  isResponse: isPrereviewResponse,
  isDismissResponse: isPrereviewDismissResponse,
  failure: (reason) => ({ kind: "prereview", ok: false, reason }),
  isNotIndexed: (res) => res.reason === "unresolved" && res.miss === "not_indexed",
  renderFrame: renderPrereviewFrame,
  renderLoading: renderPrereviewLoading,
  renderOk: (doc, res) => renderPrereviewBrief(doc, res.brief),
  renderFailure: renderPrereviewFailure,
};

/** Idempotent for an unchanged key: `paint()` calls this on every repaint. */
export function mountPrereviewSection(host: HTMLElement, ctx: PrereviewCtx, send: Send): void {
  mountScopedSection(host, ctx, send, SPEC);
}

/** Take the section off `host` and forget it; the next mount asks afresh. */
export function unmountPrereviewSection(host: HTMLElement): void {
  unmountScopedSection(host, NS);
}
