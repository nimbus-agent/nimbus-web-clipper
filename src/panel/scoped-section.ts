// src/panel/scoped-section.ts
// The one controller behind the panel sections whose route sits behind a scope
// most tokens lack and whose answer can be "not indexed yet": N8.1's Pre-review
// (prereview/prereview-section.ts) and N8.2's Incident record
// (incident/incident-section.ts). Each of those is a thin wrapper that hands
// this module a `ScopedSectionSpec` — its message kinds, response guards,
// renderers and `isNotIndexed` rule. What lives here is everything the two
// share: the key, the latest ctx, the one-shot re-ask latch (PR #160's
// late-answer fix included), the silent outcome that keeps its key, the per-ask
// token that makes a late answer render nothing, and the dismissal that hides
// the hint only once it was saved. No chrome.*, no fetch: `send` is handed in
// by the caller, like deploy-section.ts, so it stays unit-testable in jsdom.
import type { Product } from "../shared/types.ts";
import type { Send } from "./deploy/deploy-section.ts";

/**
 * `pageUrl` is what the request carries; it is NOT part of the section's key.
 * A pull request's tabs (`/files`, `/commits`) are one PR, an incident's
 * sub-pages one incident, and a fresh ask per tab would spend a request to
 * repaint the same answer.
 */
export type ScopedCtx = {
  readonly origin: string;
  readonly product: Product;
  readonly ref: string;
  readonly pageUrl: string;
  readonly itemId?: string;
};

/** The two failures the controller itself observes: a reply its guard refused,
 *  and a `send` that rejected (a closed channel — nothing arrived to parse). */
export type LocalFailure = "malformed" | "unreachable";

export interface ScopedSectionSpec<
  Ok extends { readonly ok: true },
  Fail extends { readonly ok: false },
> {
  /** Names the host-scoped state: `Symbol.for("nimbus.<ns>.section")`. */
  readonly ns: string;
  /** The worker message for the page in `ctx`. */
  readonly request: (ctx: ScopedCtx) => unknown;
  /** The worker message that hides the scope hint from now on. */
  readonly dismissRequest: unknown;
  readonly isResponse: (v: unknown) => v is Ok | Fail;
  readonly isDismissResponse: (v: unknown) => v is { readonly ok: boolean };
  readonly failure: (reason: LocalFailure) => Fail;
  /** Whether a refusal says the page is not indexed yet — the re-ask trigger. */
  readonly isNotIndexed: (res: Fail) => boolean;
  readonly renderFrame: (doc: Document) => {
    readonly section: HTMLElement;
    readonly body: HTMLElement;
  };
  readonly renderLoading: (doc: Document) => HTMLElement;
  readonly renderOk: (doc: Document, res: Ok) => HTMLElement;
  /** `null` is a silent outcome (an old gateway, a dismissed hint). */
  readonly renderFailure: (doc: Document, res: Fail, onDismiss: () => void) => HTMLElement | null;
}

/**
 * Everything the controller remembers about a host. It lives ON THE HOST, not
 * in module state, because panel.js re-evaluates in a fresh scope per injection
 * (deploy-section.ts's `mountDeploySection` gives the full reason).
 */
type SectionState = {
  key?: string;
  /** The live ask's identity — a fresh object per ask. See `isCurrent`. */
  mount?: object;
  /** The `ctx.itemId` the key's first ask was sent with. */
  askedItem?: string;
  /** Set once the key's one re-ask has gone out. */
  latch?: true;
  /** Whether the live ask's answer was a not-indexed refusal. */
  notIndexed?: true;
  /** The newest ctx mounted under the key, for a re-ask when the answer lands late. */
  latest?: ScopedCtx;
};

type StateHost = HTMLElement & { [k: symbol]: SectionState | undefined };

function stateSymbol(ns: string): symbol {
  return Symbol.for(`nimbus.${ns}.section`);
}

function peekState(host: HTMLElement, ns: string): SectionState | undefined {
  return (host as StateHost)[stateSymbol(ns)];
}

function stateOf(host: HTMLElement, ns: string): SectionState {
  const existing = peekState(host, ns);
  if (existing !== undefined) {
    return existing;
  }
  const fresh: SectionState = {};
  (host as StateHost)[stateSymbol(ns)] = fresh;
  return fresh;
}

function ctxKey(ctx: ScopedCtx): string {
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

/** The one re-ask: the page was not indexed when first asked without an item
 *  id, and the header has since resolved one (most often right after a sync). */
function wantsReask(state: SectionState, ctx: ScopedCtx): boolean {
  return (
    state.notIndexed === true &&
    state.askedItem === undefined &&
    ctx.itemId !== undefined &&
    state.latch !== true
  );
}

/**
 * Idempotent for an unchanged key, like `mountDeploySection`: `paint()` calls
 * this on every repaint.
 */
export function mountScopedSection<
  Ok extends { readonly ok: true },
  Fail extends { readonly ok: false },
>(host: HTMLElement, ctx: ScopedCtx, send: Send, spec: ScopedSectionSpec<Ok, Fail>): void {
  const state = stateOf(host, spec.ns);
  const key = ctxKey(ctx);
  state.latest = ctx;
  if (state.key === key) {
    if (wantsReask(state, ctx)) {
      state.latch = true;
      ask(host, state, ctx, send, spec);
    }
    return;
  }
  state.key = key;
  delete state.latch;
  if (ctx.itemId === undefined) {
    delete state.askedItem;
  } else {
    state.askedItem = ctx.itemId;
  }
  ask(host, state, ctx, send, spec);
}

function ask<Ok extends { readonly ok: true }, Fail extends { readonly ok: false }>(
  host: HTMLElement,
  state: SectionState,
  ctx: ScopedCtx,
  send: Send,
  spec: ScopedSectionSpec<Ok, Fail>,
): void {
  const token = {};
  state.mount = token;
  delete state.notIndexed;
  // Is this ask still the host's live one — not unmounted, not replaced by a
  // newer key or the re-ask? Read through the host, so an unmount (which drops
  // the state) makes it false. A stale answer renders nothing.
  const isCurrent = (): boolean => peekState(host, spec.ns)?.mount === token;

  const doc = host.ownerDocument ?? document;
  host.className = "";
  const { section, body } = spec.renderFrame(doc);
  body.replaceChildren(spec.renderLoading(doc));
  host.replaceChildren(section);

  const onDismiss = (): void => {
    send(spec.dismissRequest)
      .then((res) => {
        // Only a saved choice hides the hint: on `ok: false` it would be back
        // next time, so it stays now too.
        if (isCurrent() && spec.isDismissResponse(res) && res.ok) {
          clearHost(host);
        }
      })
      .catch(() => undefined);
  };

  const paintFailure = (res: Fail): void => {
    const el = spec.renderFailure(doc, res, onDismiss);
    if (el === null) {
      clearHost(host);
      return;
    }
    body.replaceChildren(el);
  };

  const land = (res: unknown): void => {
    if (!isCurrent()) {
      return;
    }
    if (!spec.isResponse(res)) {
      paintFailure(spec.failure("malformed"));
      return;
    }
    if (res.ok) {
      body.replaceChildren(spec.renderOk(doc, res));
      return;
    }
    if (spec.isNotIndexed(res)) {
      state.notIndexed = true;
    }
    paintFailure(res);
    // An item id may have arrived while this answer was in flight; no repaint
    // is guaranteed to follow, so evaluate the re-ask rule here too.
    const latest = state.latest;
    if (latest !== undefined && wantsReask(state, latest)) {
      state.latch = true;
      ask(host, state, latest, send, spec);
    }
  };

  send(spec.request(ctx))
    .then(land)
    .catch(() => {
      if (isCurrent()) {
        paintFailure(spec.failure("unreachable"));
      }
    });
}

/**
 * Take the section off `host` and forget everything about it, so the next
 * mount of any ctx — the same one included — asks afresh, and an answer still
 * in flight finds itself no longer current.
 */
export function unmountScopedSection(host: HTMLElement, ns: string): void {
  delete (host as StateHost)[stateSymbol(ns)];
  clearHost(host);
}
