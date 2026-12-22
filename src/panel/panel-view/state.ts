/** What the shell is given to draw: the header's states, a lane, and the whole panel. */

import type { ConnectorHealth } from "../../shared/connector-health.ts";
import type { ClipPreview } from "../../shared/preview.ts";
import type {
  FetchTarget,
  Product,
  ResolveCandidate,
  ResolvedItem,
  ResolveMatchKind,
  ScopeGap,
} from "../../shared/types.ts";

/**
 * What the panel header says. One state per outcome — never a silent blank.
 *
 * NOTE: `loading` carries no surface line. The design spec's header table lists a
 * "recognised, resolving" state, but that state cannot occur on the client:
 * recognition and resolution are decided together in the service worker and
 * arrive in ONE response, so the panel goes straight from `loading` to a settled
 * state. This is a direct consequence of the spec's own one-round-trip decision.
 */
export type HeaderState =
  | { readonly kind: "loading" }
  | { readonly kind: "unrecognised" }
  | {
      /**
       * A copy the user captured, not connector data. Reached by capturing just
       * now OR by opening the panel on a page captured weeks ago — the panel
       * cannot tell the two apart and must not try, because presenting an old
       * copy as connector data is the dishonesty this arm exists to prevent.
       *
       * NO surface line: an unrecognised page has no recognition to source one
       * from, and its absence is part of the honesty.
       */
      readonly kind: "captured";
      readonly item: ResolvedItem;
      /** Frozen at the moment the header was built, like `resolved`'s own age. */
      readonly ageNowMs: number;
    }
  /**
   * A recognised page with NO indexed item, and that is correct rather than a
   * failure: a product's own dashboard. Deliberately not `not-indexed`, which
   * describes a page that should have resolved and didn't — and which offers a
   * fetch button that would propose indexing a dashboard as an item.
   */
  | {
      readonly kind: "service";
      readonly surface: string;
      readonly product: Product;
      /** Gates the agent lanes below and drives the caveat/withheld copy in this
       *  header — see `gatePolicy`. Never carries `lastError`: that is free-form
       *  upstream text bound for a page DOM and is discarded before this arrives
       *  (see `parseConnectorHealth`'s own doc comment). */
      readonly connector: ConnectorHealth;
      /** Frozen at header-build time, exactly like `resolved`'s own `nowMs` —
       *  so the "Synced … ago" line does not jitter across repaints. */
      readonly nowMs: number;
    }
  /**
   * A recognised source file. Deliberately NOT `not-indexed`, for the same reason
   * `service` is not: `offersCapture` returns true there when `fetchable` is false,
   * which would put "Save a copy to Nimbus" under a miss — and a clipped blob page
   * gives Nimbus neither a checkout nor an indexed repository.
   *
   * `banner` carries the miss sentence, and is ABSENT on a hit and on an older
   * gateway — the panel says nothing it cannot back.
   */
  | { readonly kind: "file"; readonly surface: string; readonly banner?: string }
  | {
      readonly kind: "resolved";
      readonly surface: string;
      readonly item: ResolvedItem;
      readonly matchKind: ResolveMatchKind;
      /**
       * Captured once, when the resolve response lands (`Date.now()` at that
       * moment) — NOT re-read per repaint. So the age is frozen at load: a panel
       * left open for ten minutes keeps saying "indexed 3 min ago".
       *
       * Repaints of a `resolved` header DO happen — resolve and related are
       * fetched in parallel and land independently (panel-in-page/), and
       * `loadRelated()` ends in an unconditional `paint()`, so a `resolved`
       * header is repainted on essentially every panel open, as soon as the
       * related lane settles (often before it, since resolve is usually the
       * faster call). Freezing `nowMs` at response time is exactly what makes
       * those repaints stable: the age line does not jitter (or count up) as
       * the related lane lands or as the panel sits open. If a future lane ever
       * repaints on a TIMER — i.e. calls `paint()` on an interval rather than in
       * response to a new answer — make this a render-time parameter instead of
       * state; a clock reading stored in a state object goes stale by
       * construction and freezing would then hide real staleness.
       */
      readonly nowMs: number;
    }
  /**
   * A candidate the USER picked out of an ambiguous answer. Distinct from
   * `resolved` because a candidate carries no `modified_at`: rendering it as
   * resolved would mean inventing a freshness, which is precisely the invisible
   * staleness this header exists to avoid.
   */
  | { readonly kind: "chosen"; readonly surface: string; readonly candidate: ResolveCandidate }
  | {
      readonly kind: "ambiguous";
      readonly surface: string;
      readonly candidates: readonly ResolveCandidate[];
      readonly truncated: boolean;
    }
  | {
      readonly kind: "not-indexed";
      readonly surface: string;
      readonly product: Product;
      /** Whether the miss can be turned into a targeted fetch — gates the button. */
      readonly fetchable: boolean;
    }
  /**
   * A 403. The token predates the `resolve` scope; the OWNER grants it.
   * `scopeGap` is null when the 403 body carried no scope detail — the panel then
   * falls back to generic guidance rather than inventing a command.
   */
  | { readonly kind: "needs-scope"; readonly surface: string; readonly scopeGap: ScopeGap | null }
  /**
   * `scopeGap` rides only on a PDF clip refused for `insufficient_scope` whose
   * bookmark fallback was saved or queued: the line stays readable on
   * `captureState`, and the pasteable grant command joins it when
   * `scopeCommand` can build one.
   */
  | {
      readonly kind: "error";
      readonly surface: string | null;
      readonly message: string;
      readonly scopeGap?: ScopeGap;
    }
  /** A targeted fetch is in flight — no action to offer while it runs. */
  | { readonly kind: "fetching"; readonly surface: string; readonly product: Product }
  /**
   * The gateway answered the fetch request but declined it. `scopeGap` follows the
   * same null-means-no-detail convention as `needs-scope`, but for the `fetch`
   * scope specifically — repeating `resolve` guidance here would be a dead end for
   * a token that already has `resolve` but not `fetch`.
   */
  | {
      readonly kind: "fetch-blocked";
      readonly surface: string;
      readonly product: Product;
      readonly reason: "unfetchable" | "not-configured" | "needs-fetch-scope";
      readonly scopeGap: ScopeGap | null;
    }
  /**
   * The fetch attempt did not settle: `rate-limited` never left the client (safe
   * to retry the fetch), `still-working` means our timeout fired but the gateway
   * may still finish — retrying must re-check via resolve, not fire a second
   * outbound provider request.
   */
  | {
      readonly kind: "fetch-retry";
      readonly surface: string;
      readonly reason: "rate-limited" | "still-working";
    };

/** A collapsible section of the panel. Phase C2 adds why/impact/expert here. */
export interface Lane {
  readonly id: string;
  readonly title: string;
  readonly expanded: boolean;
  readonly render: (doc: Document) => HTMLElement;
}

export interface PanelState {
  readonly header: HeaderState;
  readonly lanes: readonly Lane[];
  /**
   * Set while the tab has navigated to a DIFFERENT indexed item than the one this
   * panel describes. Rendered between the header and the lanes, so it coexists
   * with every `HeaderState` arm rather than competing with them.
   *
   * `pinnedRef` names the item the panel is still about — one line that attributes
   * every lane below it, which is why the lanes stay live and unstyled: they
   * answer about the pinned item, exactly as the header says. Null when the
   * pinned page was unrecognised and so has no ref.
   *
   * A callback on the state follows `Lane.render` above, rather than growing
   * `renderShell` a fifth positional argument.
   */
  readonly navAway?: { readonly pinnedRef: string | null; readonly onReread: () => void };
  /**
   * One line the panel owes the user about a gesture it could not carry out —
   * today, "still used?" asked of a gateway that cannot answer it here. Rendered
   * between the header and the lanes, as text, with `role="status"`, and
   * focusable from script so the panel can move focus onto it.
   */
  readonly notice?: string;
  /**
   * The pending "about to fetch" confirm target — set the moment the Fetch
   * button (or a rate-limited Try again) is clicked, cleared on Send or
   * Cancel. Rendered INSTEAD of `header`, in the same
   * `nimbus-related__header-state` box `renderHeader` itself would occupy —
   * the same precedence `fetchState` already has over `header` one level up
   * in the caller, for the same reason: a targeted fetch is an I13 WRITE (the
   * gateway reaching out to a configured provider under the user's stored
   * credential), so the target must be named and agreed to before the request
   * goes out, not after.
   */
  readonly fetchPreview?: {
    readonly target: FetchTarget;
    readonly onSend: () => void;
    readonly onCancel: () => void;
  };
  /**
   * The pending "about to save a copy" confirm target — set once `capture`
   * has answered with a preview to show (the 1.3 pref, read in the worker),
   * cleared on Send or Cancel. Rendered INSTEAD of `header`, in the same box
   * `renderHeader` itself would occupy — the identical precedence
   * `fetchPreview` already has above, and for the same reason: a captured
   * clip is an outbound write (`POST /v1/clips`), so what it contains must be
   * named and agreed to before it goes out, not after.
   */
  readonly capturePreview?: {
    readonly preview: ClipPreview;
    readonly onSend: () => void;
    readonly onCancel: () => void;
  };
  /**
   * The pending "Nimbus will download this PDF" confirm — set once `capture`
   * answers a PDF tab with the 1.3 preview on, cleared on Send or Cancel. The
   * same box and the same precedence as `capturePreview`: the gateway
   * downloading the tab's URL is an outbound request the user agrees to first.
   */
  readonly pdfConfirm?: {
    readonly url: string;
    readonly onSend: () => void;
    readonly onCancel: () => void;
  };
  /**
   * A capture refusal — the panel could not read the page, the tab moved on,
   * the page yielded nothing capturable, or the save itself failed. Rendered
   * as its own line BENEATH the header (see `renderShell`), never in place of
   * it: unlike `header`'s own `error` arm, which replaces everything, a
   * refusal must leave the header — and, on every state that can reach this
   * flow, its still-live "Save a copy to Nimbus" offer — on screen so the
   * user has something to retry. See `captureRefusal` in panel-in-page/capture-slot.ts for
   * the full reasoning and the one outcome (a queued clip) that is
   * deliberately NOT routed here.
   *
   * `scopeGap` rides only on a PDF clip refused for `insufficient_scope`; the
   * grant command joins the line when `scopeCommand` can build one.
   */
  readonly captureRefusal?: { readonly message: string; readonly scopeGap?: ScopeGap };
}
