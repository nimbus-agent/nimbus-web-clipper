// The shape of the worker's message routes: one per request kind, each a guard
// plus what to do with a message that passes it.
import type { MessageSender } from "../../browser/runtime.ts";
import type { ExtensionRequest } from "../../shared/messages.ts";
import { markStale } from "../connection-store.ts";

/** The reply callback every route is handed — the wrapped one, never `rawRespond`. */
export type Respond = (res: unknown) => void;

export type RequestKind = ExtensionRequest["kind"];

export type RequestOf<K extends RequestKind> = Extract<ExtensionRequest, { readonly kind: K }>;

export interface Route<M> {
  /** Ties the route to the message it accepts, so a table entry cannot take another kind's. */
  readonly accepts: (value: unknown) => value is M;
  /**
   * `null` when the message fails the guard; otherwise the value the listener
   * must return — `true` to hold the message channel open for an async reply,
   * `false` when nothing will answer.
   */
  readonly run: (message: unknown, respond: Respond, sender: MessageSender) => boolean | null;
}

/** The routes for `K`: a kind without one does not compile. */
export type RoutesFor<K extends RequestKind> = { readonly [P in K]: Route<RequestOf<P>> };

/** A route that says for itself whether and when it replies. */
export function on<M>(
  accepts: (value: unknown) => value is M,
  handle: (message: M, respond: Respond, sender: MessageSender) => boolean,
): Route<M> {
  return {
    accepts,
    run: (message, respond, sender) => (accepts(message) ? handle(message, respond, sender) : null),
  };
}

/** A route that always replies: with what `reply` resolves to, or `failed` if it rejects. */
export function answers<M>(
  accepts: (value: unknown) => value is M,
  reply: (message: M, sender: MessageSender) => Promise<unknown>,
  failed: (message: M) => unknown,
): Route<M> {
  return on(accepts, (message, respond, sender) => {
    reply(message, sender)
      .then(respond)
      .catch(() => {
        respond(failed(message));
      });
    return true;
  });
}

/**
 * True when a response tells us the gateway rejected our token.
 *
 * Checked in ONE place rather than hooked into each handler: every route that can
 * 401 already reports it the same way, so a single wrap around `respond` cannot
 * drift, and adding a route later gets the behaviour for free.
 *
 * Except `clip-pdf`: `postClipPdfTracked` has already noted its 401 against the
 * pairing the request was sent with, and an unpinned mark here would flag a
 * pairing made while the PDF was downloading. `clip-lookup` notes its own 401 the
 * same pinned way (`handleClipLookup`); its refused-token answer is a `state`, not
 * a `reason`, so it never matches here.
 */
function carriesUnauthorized(res: unknown): boolean {
  return (
    typeof res === "object" &&
    res !== null &&
    (res as { kind?: unknown }).kind !== "clip-pdf" &&
    (res as { reason?: unknown }).reason === "unauthorized"
  );
}

/** The one place a 401 is noticed, wrapped around every route's replies. */
export function wrapRespond(rawRespond: Respond): Respond {
  return (res: unknown): void => {
    if (carriesUnauthorized(res)) {
      // Fire-and-forget: the user's answer must not wait on a storage write, and
      // a failed write only means the flag is set on the next 401.
      //
      // `.catch` is REQUIRED, not decoration. `void` does not attach a rejection
      // handler, so a failing `chrome.storage.local.set` here would surface as an
      // unhandled rejection in the service worker — and fail the Vitest run. This
      // is the same `.catch(() => undefined)` the worker uses for its other
      // fire-and-forget calls (`injectPanel`, `endPause`, `ensureAlarm`).
      void markStale().catch(() => undefined);
    }
    rawRespond(res);
  };
}
