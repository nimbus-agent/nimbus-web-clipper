// src/background/scope-hint-handlers.ts
// The two halves of a dismissible scope hint, shared by every panel section
// whose route sits behind a scope most tokens lack — N8.1's pre-review
// (`prereview`) and N8.2's incident record (`incidents`): the refusal that
// carries the dismissal back, and the dismissal itself.

import type { ScopeGap } from "../shared/types.ts";
import { type RawScopeGap, withLabel } from "./http-json.ts";

/** The body of an `insufficient_scope` refusal, less the route's `kind`/`ok`. */
export type ScopeHintRefusal = {
  readonly reason: "insufficient_scope";
  readonly dismissed: boolean;
  readonly scopeGap?: ScopeGap;
};

/**
 * Build the refusal. The dismissal does NOT skip the request upstream of here;
 * it only rides back, for the panel to decide whether to render the hint.
 */
export async function scopeHintRefusal(
  label: string,
  rawGap: RawScopeGap | undefined,
  isHintDismissed: () => Promise<boolean>,
): Promise<ScopeHintRefusal> {
  const gap = withLabel(label, rawGap);
  return {
    reason: "insufficient_scope",
    // An unreadable pref shows the hint — the fail-safe — never server_error.
    dismissed: await isHintDismissed().catch(() => false),
    // `exactOptionalPropertyTypes`: absent, never an explicit `undefined`.
    ...(gap === undefined ? {} : { scopeGap: gap }),
  };
}

/**
 * Hide the hint from now on. A failed write is `ok: false`, never a rejection:
 * nothing was saved, so the hint shows again next time.
 */
export async function dismissScopeHint<K extends string>(
  kind: K,
  setHintDismissed: (on: boolean) => Promise<void>,
): Promise<{ readonly kind: K; readonly ok: true } | { readonly kind: K; readonly ok: false }> {
  try {
    await setHintDismissed(true);
    return { kind, ok: true };
  } catch {
    return { kind, ok: false };
  }
}
