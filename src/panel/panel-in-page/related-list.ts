// The Related lane: what it asks the worker about the page, and what it renders.

import { sendMessage } from "../../browser/runtime.ts";
import { declaredCanonicalHref, resolveCanonical } from "../../shared/canonical.ts";
import { isRelatedResponse } from "../../shared/messages.ts";
import type { RelatedHit } from "../../shared/types.ts";
import { type Lane, renderError, renderHits } from "../panel-view.ts";
import { type HeaderBoard, shownHeader, shownItemId } from "./header-board.ts";
import type { PagePin } from "./page-pin.ts";

const RELATED_MESSAGES: Record<string, string> = {
  not_paired: "Pair a browser first (Options).",
  unauthorized: "Pairing expired — re-pair in Options.",
  unreachable: "Can't reach Nimbus — is the gateway running?",
  server_error: "Nimbus had an error fetching related items.",
};

function readContext(): { title: string; canonicalUrl?: string; selection: string } {
  // The SAME reading of the DOM and the SAME judgement the capture path makes,
  // so that
  // WHEN a canonical is accepted, the panel's related-items query names the
  // same address the clip will be filed under. That guarantee is one-sided:
  // on a rejection the clip still gets an identity (ClipPayload.url is the
  // address bar), but `RelatedQuery` (shared/related.ts) has no `url` field
  // at all, so the query below goes out with title and selection and no URL
  // context. Sending `location.href` as a fallback there is a deliberate open
  // question for the repo owner, not something this reads decides on its own.
  const canonical = resolveCanonical(declaredCanonicalHref(document), location.href);
  const selection = window.getSelection()?.toString() ?? "";
  return {
    title: document.title,
    ...(canonical.kind === "resolved" ? { canonicalUrl: canonical.url } : {}),
    selection,
  };
}

export function createRelatedList(deps: { page: PagePin; board: HeaderBoard; paint: () => void }) {
  const { page, board, paint } = deps;
  let relatedBody: (doc: Document) => HTMLElement = (doc) => renderError(doc, "Loading…");
  // Resolve and related land at different times and each triggers a full repaint,
  // so a lane the user collapsed in between would spring back open. Read the live
  // <details> state before replacing it and carry it into the next render.
  let relatedExpanded = true;
  /**
   * The selection a `related` menu entry (or palette selection intent) asked
   * Related about, kept so a LATER selection-less `loadRelated()` asks about it
   * too. Without it, mount's own `loadHeader().then(loadRelated)` — and
   * `reread`'s trailing one — could land after the selection's request and
   * overwrite it with a selection-less answer. Per-page: `reread` clears it.
   */
  let relatedSelection: string | null = null;
  /**
   * @param selection - Overrides the live page selection. The menu path must
   * pass it: the user's next click is usually into this panel, and clicking into
   * the panel collapses the page selection, so by the time an open panel acts on
   * a menu entry `window.getSelection()` may already read empty. `readContext`
   * remains the source on mount, when the selection is still live. Omitted, it
   * defaults to `relatedSelection` — the selection a `related` entry already
   * asked about on this page — so a later selection-less call cannot overwrite
   * that answer with one about nothing.
   */
  async function loadRelated(
    selection: string | undefined = relatedSelection ?? undefined,
  ): Promise<void> {
    const gen = page.generation;
    let res: unknown;
    // The item this panel's header names — `resolved`, or the candidate the
    // user picked out of an ambiguous answer. Reusing `shownHeader(board)` means the
    // lane can never be about a different item than the header above it. Hoisted
    // above the `try` so the success branch below can filter it back out of the
    // gateway's own results (see that branch's own comment for why).
    const shown = shownHeader(board);
    const itemId = shownItemId(shown);
    try {
      const context = readContext();
      res = await sendMessage({
        kind: "related",
        ...context,
        ...(itemId === undefined ? {} : { itemId }),
        ...(selection === undefined ? {} : { selection }),
      });
    } catch {
      if (gen !== page.generation) {
        // A re-read moved this panel on while this request was in flight — the
        // re-read's own loadRelated call owns `relatedBody` now.
        return;
      }
      relatedBody = (doc) => renderError(doc, "Couldn't connect to Nimbus.");
      paint();
      return;
    }
    if (gen !== page.generation) {
      return;
    }
    if (!isRelatedResponse(res)) {
      relatedBody = (doc) => renderError(doc, "Unexpected response.");
    } else if (res.ok) {
      // Defends the old-gateway skew case: a gateway older than this feature
      // ignores `itemId` entirely and applies no exclusion of its own, and the
      // query is this item's own title — which matches this item best of all.
      // Filtering here makes the gateway's own `excludeId` (clip-related.ts)
      // belt-and-braces rather than the sole guard against the page listing
      // itself as its own top related result.
      const items: RelatedHit[] =
        itemId === undefined ? res.items : res.items.filter((h) => h.id !== itemId);
      const nowMs = Date.now();
      relatedBody = (doc) => renderHits(doc, items, nowMs);
    } else {
      const message = RELATED_MESSAGES[res.reason] ?? "Couldn't fetch related items.";
      relatedBody = (doc) => renderError(doc, message);
    }
    paint();
  }

  return {
    load: loadRelated,
    /** The Related lane as this repaint draws it. */
    lane: (): Lane => ({
      id: "related",
      title: "Related",
      expanded: relatedExpanded,
      render: relatedBody,
    }),
    /** Reads the live open/closed state, before a repaint replaces it. */
    readOpen(host: HTMLElement): void {
      const open = host.querySelector<HTMLDetailsElement>('[data-lane="related"]');
      if (open !== null) {
        relatedExpanded = open.open;
      }
    },
    /** Asks about `selection`, and keeps asking about it until a re-read. */
    ask(selection: string): void {
      relatedSelection = selection;
      loadRelated(selection).catch(() => undefined);
    },
    reset(): void {
      relatedSelection = null;
      relatedBody = (doc) => renderError(doc, "Loading…");
      relatedExpanded = true;
    },
  };
}

export type RelatedList = ReturnType<typeof createRelatedList>;
