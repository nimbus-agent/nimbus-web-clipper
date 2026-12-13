// src/panel/prereview/prereview-section.ts
// The Pre-review section's controller (N8.1). Asks the worker for the brief of
// the pull request the panel is pinned to, paints loading → brief or failure,
// and sends the scope hint's dismissal. No chrome.*, no fetch: it is handed
// `send` by its caller, like deploy-section.ts beside it, so it stays
// unit-testable in jsdom.
import {
  isPrereviewDismissResponse,
  isPrereviewResponse,
  type PrereviewResponse,
} from "../../shared/messages.ts";
import type { Product } from "../../shared/types.ts";
import type { Send } from "../deploy/deploy-section.ts";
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
export type PrereviewCtx = {
  readonly origin: string;
  readonly product: Product;
  readonly ref: string;
  readonly pageUrl: string;
  readonly itemId?: string;
};

const KEY = Symbol.for("nimbus.prereview.key");
/** The live ask's identity — a fresh object per ask. See `isCurrent` below. */
const MOUNT = Symbol.for("nimbus.prereview.mount");
/** The `ctx.itemId` the key's first ask was sent with. */
const ASKED_ITEM = Symbol.for("nimbus.prereview.askedItemId");
/** Set once the key's one re-ask has gone out. */
const LATCH = Symbol.for("nimbus.prereview.latch");
/** Whether the live ask's answer was `unresolved / not_indexed`. */
const NOT_INDEXED = Symbol.for("nimbus.prereview.notIndexed");

/** The newest ctx mounted under the key, for a re-ask when the answer lands late. */
const LATEST = Symbol.for("nimbus.prereview.latest");

type MarkedHost = HTMLElement & {
  [KEY]?: string;
  [MOUNT]?: object;
  [ASKED_ITEM]?: string;
  [LATCH]?: true;
  [NOT_INDEXED]?: true;
  [LATEST]?: PrereviewCtx;
};

function ctxKey(ctx: PrereviewCtx): string {
  return `${ctx.origin}:${ctx.product}:${ctx.ref}`;
}

/**
 * Empty the host but KEEP its key: a silent outcome (an old gateway, a
 * dismissed hint) must stay silent through every later `paint()`. Unmounting
 * here instead would forget the key, and the next paint would mount and ask
 * again — a loop of requests that each end in nothing.
 */
function clearHost(host: HTMLElement): void {
  host.replaceChildren();
  host.className = "";
}

/** The one re-ask: the PR was not indexed when first asked without an item id,
 *  and the header has since resolved one (most often right after a sync). */
function wantsReask(marked: MarkedHost, ctx: PrereviewCtx): boolean {
  return (
    marked[NOT_INDEXED] === true &&
    marked[ASKED_ITEM] === undefined &&
    ctx.itemId !== undefined &&
    marked[LATCH] !== true
  );
}

/**
 * Idempotent for an unchanged key, like `mountDeploySection`: `paint()` calls
 * this on every repaint. The key and the re-ask bookkeeping live on the host,
 * not in module state, for the reason deploy-section.ts gives.
 */
export function mountPrereviewSection(host: HTMLElement, ctx: PrereviewCtx, send: Send): void {
  const marked: MarkedHost = host;
  const key = ctxKey(ctx);
  marked[LATEST] = ctx;
  if (marked[KEY] === key) {
    if (wantsReask(marked, ctx)) {
      marked[LATCH] = true;
      ask(marked, ctx, send);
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
  ask(marked, ctx, send);
}

function ask(marked: MarkedHost, ctx: PrereviewCtx, send: Send): void {
  const token = {};
  marked[MOUNT] = token;
  delete marked[NOT_INDEXED];
  // Is this ask still the host's live one — not unmounted, not replaced by a
  // newer key or the re-ask? A stale answer renders nothing.
  const isCurrent = (): boolean => marked[MOUNT] === token;

  const doc = marked.ownerDocument ?? document;
  marked.className = "";
  const { section, body } = renderPrereviewFrame(doc);
  body.replaceChildren(renderPrereviewLoading(doc));
  marked.replaceChildren(section);

  const onDismiss = (): void => {
    send({ kind: "prereview-dismiss" })
      .then((res) => {
        // Only a saved choice hides the hint: on `ok: false` it would be back
        // next time, so it stays now too.
        if (isCurrent() && isPrereviewDismissResponse(res) && res.ok) {
          clearHost(marked);
        }
      })
      .catch(() => undefined);
  };

  const paintFailure = (res: Extract<PrereviewResponse, { ok: false }>): void => {
    const el = renderPrereviewFailure(doc, res, onDismiss);
    if (el === null) {
      clearHost(marked);
      return;
    }
    body.replaceChildren(el);
  };

  send({ kind: "prereview", pageUrl: ctx.pageUrl })
    .then((res) => {
      if (!isCurrent()) {
        return;
      }
      if (!isPrereviewResponse(res)) {
        paintFailure({ kind: "prereview", ok: false, reason: "malformed" });
        return;
      }
      if (res.ok) {
        body.replaceChildren(renderPrereviewBrief(doc, res.brief));
        return;
      }
      if (res.reason === "unresolved" && res.miss === "not_indexed") {
        marked[NOT_INDEXED] = true;
      }
      paintFailure(res);
      // An item id may have arrived while this answer was in flight; no repaint
      // is guaranteed to follow, so evaluate the re-ask rule here too.
      const latest = marked[LATEST];
      if (latest !== undefined && wantsReask(marked, latest)) {
        marked[LATCH] = true;
        ask(marked, latest, send);
      }
    })
    .catch(() => {
      // A rejected `send` is a closed channel — nothing arrived to parse.
      if (isCurrent()) {
        paintFailure({ kind: "prereview", ok: false, reason: "unreachable" });
      }
    });
}

/**
 * Take the section off `host` and forget everything about it, so the next
 * mount of any ctx — the same one included — asks afresh, and an answer still
 * in flight finds itself no longer current.
 */
export function unmountPrereviewSection(host: HTMLElement): void {
  const marked: MarkedHost = host;
  delete marked[KEY];
  delete marked[MOUNT];
  delete marked[ASKED_ITEM];
  delete marked[LATCH];
  delete marked[NOT_INDEXED];
  delete marked[LATEST];
  clearHost(host);
}
