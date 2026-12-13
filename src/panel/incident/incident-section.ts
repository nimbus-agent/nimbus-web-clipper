// src/panel/incident/incident-section.ts
// The Incident record section's controller (N8.2). Asks the worker for the
// assembled record of the PagerDuty incident the panel is pinned to, paints
// loading → record or failure, and sends the scope hint's dismissal. No
// chrome.*, no fetch: it is handed `send` by its caller, like
// prereview-section.ts beside it, whose key / latest-ctx / one-shot re-ask /
// silent-keeps-key / late-answer rules it mirrors rule for rule (PR #160's fix
// included). Mirrored rather than extracted into a shared controller: the two
// differ in message kinds, the miss shape and the renderers, and a generic
// controller parameterised over all of that would be larger than either copy.
import {
  type IncidentResponse,
  isIncidentResponse,
  isIncidentsHintDismissResponse,
} from "../../shared/messages.ts";
import type { Product } from "../../shared/types.ts";
import type { Send } from "../deploy/deploy-section.ts";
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
export type IncidentCtx = {
  readonly origin: string;
  readonly product: Product;
  readonly ref: string;
  readonly pageUrl: string;
  readonly itemId?: string;
};

const KEY = Symbol.for("nimbus.incident.key");
/** The live ask's identity — a fresh object per ask. See `isCurrent` below. */
const MOUNT = Symbol.for("nimbus.incident.mount");
/** The `ctx.itemId` the key's first ask was sent with. */
const ASKED_ITEM = Symbol.for("nimbus.incident.askedItemId");
/** Set once the key's one re-ask has gone out. */
const LATCH = Symbol.for("nimbus.incident.latch");
/** Whether the live ask's answer was `miss / not_indexed`. */
const NOT_INDEXED = Symbol.for("nimbus.incident.notIndexed");
/** The newest ctx mounted under the key, for a re-ask when the answer lands late. */
const LATEST = Symbol.for("nimbus.incident.latest");

type MarkedHost = HTMLElement & {
  [KEY]?: string;
  [MOUNT]?: object;
  [ASKED_ITEM]?: string;
  [LATCH]?: true;
  [NOT_INDEXED]?: true;
  [LATEST]?: IncidentCtx;
};

function ctxKey(ctx: IncidentCtx): string {
  return `${ctx.origin}:${ctx.product}:${ctx.ref}`;
}

/** Empty the host but KEEP its key: a silent outcome stays silent through every
 *  later `paint()` (see prereview-section.ts's `clearHost`). */
function clearHost(host: HTMLElement): void {
  host.replaceChildren();
  host.className = "";
}

/** The one re-ask: the incident was not indexed when first asked without an
 *  item id, and the header has since resolved one (most often after a sync). */
function wantsReask(marked: MarkedHost, ctx: IncidentCtx): boolean {
  return (
    marked[NOT_INDEXED] === true &&
    marked[ASKED_ITEM] === undefined &&
    ctx.itemId !== undefined &&
    marked[LATCH] !== true
  );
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
  const marked: MarkedHost = host;
  const key = ctxKey(ctx);
  marked[LATEST] = ctx;
  if (marked[KEY] === key) {
    if (wantsReask(marked, ctx)) {
      marked[LATCH] = true;
      ask(marked, ctx, send, now);
    }
    return;
  }
  marked[KEY] = key;
  delete marked[LATCH];
  if (ctx.itemId === undefined) {
    delete marked[ASKED_ITEM];
  } else {
    marked[ASKED_ITEM] = ctx.itemId;
  }
  ask(marked, ctx, send, now);
}

function ask(marked: MarkedHost, ctx: IncidentCtx, send: Send, now: () => number): void {
  const token = {};
  marked[MOUNT] = token;
  delete marked[NOT_INDEXED];
  // Is this ask still the host's live one — not unmounted, not replaced by a
  // newer key or the re-ask? A stale answer renders nothing.
  const isCurrent = (): boolean => marked[MOUNT] === token;

  const doc = marked.ownerDocument ?? document;
  marked.className = "";
  const { section, body } = renderIncidentFrame(doc);
  body.replaceChildren(renderIncidentLoading(doc));
  marked.replaceChildren(section);

  const onDismiss = (): void => {
    send({ kind: "incidents-hint-dismiss" })
      .then((res) => {
        // Only a saved choice hides the hint: on `ok: false` it would be back
        // next time, so it stays now too.
        if (isCurrent() && isIncidentsHintDismissResponse(res) && res.ok) {
          clearHost(marked);
        }
      })
      .catch(() => undefined);
  };

  const paintFailure = (res: Extract<IncidentResponse, { ok: false }>): void => {
    const el = renderIncidentFailure(doc, res, onDismiss);
    if (el === null) {
      clearHost(marked);
      return;
    }
    body.replaceChildren(el);
  };

  send({ kind: "incident", pageUrl: ctx.pageUrl })
    .then((res) => {
      if (!isCurrent()) {
        return;
      }
      if (!isIncidentResponse(res)) {
        paintFailure({ kind: "incident", ok: false, reason: "malformed" });
        return;
      }
      if (res.ok) {
        body.replaceChildren(renderIncidentRecord(doc, res.record, now()));
        return;
      }
      if (res.reason === "miss" && res.miss === "not_indexed") {
        marked[NOT_INDEXED] = true;
      }
      paintFailure(res);
      // An item id may have arrived while this answer was in flight; no repaint
      // is guaranteed to follow, so evaluate the re-ask rule here too.
      const latest = marked[LATEST];
      if (latest !== undefined && wantsReask(marked, latest)) {
        marked[LATCH] = true;
        ask(marked, latest, send, now);
      }
    })
    .catch(() => {
      // A rejected `send` is a closed channel — nothing arrived to parse.
      if (isCurrent()) {
        paintFailure({ kind: "incident", ok: false, reason: "unreachable" });
      }
    });
}

/**
 * Take the section off `host` and forget everything about it, so the next
 * mount of any ctx — the same one included — asks afresh, and an answer still
 * in flight finds itself no longer current.
 */
export function unmountIncidentSection(host: HTMLElement): void {
  const marked: MarkedHost = host;
  delete marked[KEY];
  delete marked[MOUNT];
  delete marked[ASKED_ITEM];
  delete marked[LATCH];
  delete marked[NOT_INDEXED];
  delete marked[LATEST];
  clearHost(host);
}
