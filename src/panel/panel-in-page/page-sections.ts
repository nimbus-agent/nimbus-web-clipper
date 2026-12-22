// The deploy, Pre-review and Incident record sections: which of them belongs on
// the pinned page, and what each is told about it.

import { sendMessage } from "../../browser/runtime.ts";
import type { ExtensionRequest } from "../../shared/messages.ts";
import { hasIncidentRecord } from "../../shared/recognise/index.ts";
import type { Recognition } from "../../shared/types.ts";
import {
  deployBelongsOnSurface,
  mountDeploySection,
  type Send,
  unmountDeploySection,
} from "../deploy/deploy-section.ts";
import { mountIncidentSection, unmountIncidentSection } from "../incident/incident-section.ts";
import type { HeaderState } from "../panel-view.ts";
import { mountPrereviewSection, unmountPrereviewSection } from "../prereview/prereview-section.ts";
import type { ScopedCtx } from "../scoped-section.ts";
import { shownItemId } from "./header-board.ts";

/**
 * The deploy section's `Send`: `sendMessage` already carries the full
 * `ExtensionRequest` union, and every message this module builds for it
 * (`deploy-preflight`, `service-bind`) is a member of that union — the cast is
 * narrowing a caller-owned literal back to the type `sendMessage` always
 * wanted, not an escape hatch for unrelated data.
 */
const sendToWorker: Send = (msg) => sendMessage(msg as ExtensionRequest);

/** What a repaint knows about the page, as far as the sections care. */
export interface SectionSubject {
  readonly recognition: Recognition | null;
  /** The header this repaint rendered. */
  readonly shown: HeaderState;
  /** The pinned URL. */
  readonly pageUrl: string;
}

/** What the Pre-review and Incident record sections are each told about the page. */
function scopedCtx(
  recognition: Extract<Recognition, { ok: true }>,
  origin: string,
  at: SectionSubject,
): ScopedCtx {
  const itemId = shownItemId(at.shown);
  return {
    origin,
    product: recognition.product,
    ref: recognition.ref,
    pageUrl: at.pageUrl,
    ...(itemId === undefined ? {} : { itemId }),
  };
}

/** Mounts or unmounts each section in its own host, after the shell is rebuilt. */
export function syncSections(
  hosts: { deploy: HTMLElement; prereview: HTMLElement; incident: HTMLElement },
  at: SectionSubject,
): void {
  syncDeploySection(hosts.deploy, at);
  syncPrereviewSection(hosts.prereview, at);
  syncIncidentSection(hosts.incident, at);
}

/** `paint`'s last step: the deploy-readiness section, mounted into the
 *  panel's one permanent `deployHost` on a surface it belongs on, and
 *  unmounted from it anywhere else (see that element's doc comment). `shown`
 *  is the header this repaint rendered, read for the page's branch: only a
 *  `resolved` header carries one (`item.branch`) — a chosen candidate does not.
 *  Extracted to bring `paint` under the cognitive-complexity gate (Sonar
 *  `S3776`). */
function syncDeploySection(host: HTMLElement, at: SectionSubject): void {
  const { recognition, shown } = at;
  if (
    recognition?.ok === true &&
    recognition.scope !== undefined &&
    // `origin` is set unconditionally by `recognise()` alongside `scope` —
    // see `Recognition.origin`'s doc comment — so this check never actually
    // fails once the `scope` one above passed. It stays here anyway because
    // TS narrows only the property it was asked about: without this,
    // `recognition.origin` below is still `string | undefined`.
    recognition.origin !== undefined &&
    deployBelongsOnSurface(recognition.kind)
  ) {
    const targetRef = shown.kind === "resolved" ? shown.item.branch : undefined;
    mountDeploySection(
      host,
      {
        product: recognition.product,
        origin: recognition.origin,
        scope: recognition.scope,
        ...(targetRef === undefined ? {} : { targetRef }),
      },
      sendToWorker,
    );
    return;
  }
  unmountDeploySection(host);
}
/** `paint`'s pre-review step, beside `syncDeploySection` and extracted for the
 *  same reason: mounted on a pull-request page, unmounted anywhere else. The
 *  section keys itself by origin/product/ref, so a PR's own tabs do not
 *  re-ask; `at.pageUrl` is only what the request carries. */
function syncPrereviewSection(host: HTMLElement, at: SectionSubject): void {
  const { recognition } = at;
  if (recognition?.ok === true && recognition.origin !== undefined && recognition.kind === "pr") {
    mountPrereviewSection(host, scopedCtx(recognition, recognition.origin, at), sendToWorker);
    return;
  }
  unmountPrereviewSection(host);
}
/** `paint`'s incident-record step (N8.2, N8.7, N8.8), the pre-review step's
 *  twin: mounted on a page `hasIncidentRecord` admits (a PagerDuty incident, a
 *  Sentry issue, a Monte Carlo alert), unmounted anywhere else, keyed by
 *  origin/product/ref. */
function syncIncidentSection(host: HTMLElement, at: SectionSubject): void {
  const { recognition } = at;
  if (recognition !== null && hasIncidentRecord(recognition) && recognition.origin !== undefined) {
    mountIncidentSection(host, scopedCtx(recognition, recognition.origin, at), sendToWorker);
    return;
  }
  unmountIncidentSection(host);
}
