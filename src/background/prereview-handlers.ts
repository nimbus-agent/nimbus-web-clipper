// The pre-review handlers (N8.1): pure decision logic with injected deps,
// exactly like deploy-handlers.ts. Nothing here touches chrome.* directly.

import type {
  PrereviewDismissResponse,
  PrereviewRequest,
  PrereviewResponse,
} from "../shared/messages.ts";
import { recognise } from "../shared/recognise/index.ts";
import type { ConfiguredOrigin, Connection } from "../shared/types.ts";
import { withLabel } from "./http-json.ts";
import type { PrereviewClientResult, postPrereview } from "./prereview-client.ts";

export interface PrereviewDeps {
  readonly getConnection: () => Promise<Connection | null>;
  /** The same configured-origin read `handleResolve` uses. */
  readonly getOrigins: () => Promise<readonly ConfiguredOrigin[]>;
  readonly isHintDismissed: () => Promise<boolean>;
  readonly setHintDismissed: (on: boolean) => Promise<void>;
  readonly post: typeof postPrereview;
  readonly doFetch: typeof fetch;
}

/**
 * Ask the gateway for the pre-review brief of the page in `req`.
 *
 * The page URL is RE-RECOGNISED here rather than trusted: it arrives from a
 * content script, and only a `pr` recognition reaches the gateway — anything
 * else is `not_a_pr_page` with no request. What is sent is the recogniser's
 * `resolveUrl`, never the raw page URL.
 *
 * The scope hint's dismissal does NOT skip the request: a token granted
 * `prereview` since the dismissal must start answering without the user
 * un-dismissing anything. Dismissal only rides back on the refusal, for the
 * panel to decide whether to render it.
 */
export async function handlePrereview(
  req: PrereviewRequest,
  deps: PrereviewDeps,
): Promise<PrereviewResponse> {
  const recognition = recognise(req.pageUrl, await deps.getOrigins());
  if (!recognition.ok || recognition.kind !== "pr") {
    return { kind: "prereview", ok: false, reason: "not_a_pr_page" };
  }
  const conn = await deps.getConnection();
  if (conn === null) {
    return { kind: "prereview", ok: false, reason: "unpaired" };
  }
  const res = await deps
    .post(conn.origin, conn.token, recognition.resolveUrl, deps.doFetch)
    .catch((): PrereviewClientResult => ({ ok: false, reason: "server_error" }));
  if (res.ok) {
    return { kind: "prereview", ok: true, brief: res.brief };
  }
  if (res.reason === "unresolved") {
    return { kind: "prereview", ok: false, reason: "unresolved", miss: res.miss };
  }
  if (res.reason === "insufficient_scope") {
    const gap = withLabel(conn.label, res.scopeGap);
    return {
      kind: "prereview",
      ok: false,
      reason: "insufficient_scope",
      // An unreadable pref shows the hint — the fail-safe — never server_error.
      dismissed: await deps.isHintDismissed().catch(() => false),
      // `exactOptionalPropertyTypes`: absent, never an explicit `undefined`.
      ...(gap === undefined ? {} : { scopeGap: gap }),
    };
  }
  return { kind: "prereview", ok: false, reason: res.reason };
}

/**
 * Hide the scope hint from now on. The pre-review request itself is unaffected.
 * A failed write is `ok: false`, never a rejection: nothing was saved, so the
 * hint shows again next time.
 */
export async function handlePrereviewDismiss(
  deps: PrereviewDeps,
): Promise<PrereviewDismissResponse> {
  try {
    await deps.setHintDismissed(true);
    return { kind: "prereview-dismiss", ok: true };
  } catch {
    return { kind: "prereview-dismiss", ok: false };
  }
}
