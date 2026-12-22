/** The dep shapes several handlers share. */

import type { Recognition, ResolveError, ResolveOutcome } from "../../shared/types.ts";
import type { RawScopeGap } from "../http-json.ts";

/**
 * Read the stored pairing.
 *
 * Every gateway-touching Deps surface below needs it, and it is spelled once so
 * a change to what a connection carries cannot reach some of them and not
 * others.
 */
export type GetConnection = () => Promise<{ origin: string; token: string; label: string } | null>;

/** What {@link GetConnection} yields once a caller has ruled out `null`: the pairing a
 *  gateway-touching step is handed, derived rather than spelled a second time. */
export type PairedConnection = NonNullable<Awaited<ReturnType<GetConnection>>>;

/**
 * Resolve a page URL to an indexed item.
 *
 * One signature for the two Deps surfaces that take it. It was written out
 * twice, and the two copies had ALREADY drifted in spelling — one wrote the 403
 * detail inline as `{ required, granted }`, the other as `RawScopeGap` — which
 * is how a real divergence starts.
 */
export type ResolveItem = (
  origin: string,
  token: string,
  pageUrl: string,
) => Promise<
  | { ok: true; outcome: ResolveOutcome }
  | { ok: false; reason: ResolveError; scopeGap?: RawScopeGap }
>;

/** A recognition that succeeded — the arm every surface-specific step works on. */
export type RecognisedPage = Extract<Recognition, { readonly ok: true }>;
