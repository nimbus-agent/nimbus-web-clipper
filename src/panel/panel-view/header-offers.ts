/** The header arms that offer to go and get the page: fetch it, retry, or save a copy. */

import { offersCapture } from "../../shared/capture-offer.ts";
import { paragraph } from "../../shared/dom.ts";
import { productName } from "../../shared/recognise/registry.ts";
import { actionButton, appendScopeGuidance } from "./elements.ts";
import { headerStatusLine } from "./header-status.ts";
import type { HeaderState } from "./state.ts";

/**
 * The `fetch-blocked` arm of {@link renderHeader} — three terminal reasons, each with its
 * own wording. Extracted to bring `renderHeader` under the cognitive-complexity gate
 * (Sonar `S3776`) WITHOUT collapsing its `if`-chain into a lookup table: that chain is what
 * narrows `state` for the exhaustiveness backstop at the end, and a table would trade a
 * compile-time guarantee for a lint number.
 */
export function appendFetchBlocked(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "fetch-blocked" }>,
): void {
  if (state.reason === "unfetchable") {
    box.append(paragraph(doc, "nimbus-related__status", "Nimbus can't fetch this page."));
    return;
  }
  if (state.reason === "not-configured") {
    // Terminal on purpose: retrying will never work, so this arm stays
    // distinct rather than collapsing into generic guidance with a button.
    box.append(
      paragraph(
        doc,
        "nimbus-related__status",
        `No ${productName(state.product)} connector is configured on your gateway.`,
      ),
    );
    return;
  }
  // needs-fetch-scope. Names the `fetch` scope, not `resolve` — someone who
  // granted `resolve` earlier still cannot fetch, and repeating the `resolve`
  // advice would be a dead end. Same null-fallback convention as `needs-scope`:
  // an unsafe label or scope name leaks neither the label nor `--set`.
  appendScopeGuidance(doc, box, "This pairing can't fetch pages yet.", state.scopeGap);
}

/**
 * The `fetch-retry` arm of {@link renderHeader}. Same reason for existing as
 * {@link appendFetchBlocked}.
 */
export function appendFetchRetry(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "fetch-retry" }>,
  onFetch?: (action: "fetch" | "resolve") => void,
): void {
  if (state.reason === "rate-limited") {
    // rate_limited is returned before any outbound call happens, so retrying
    // is safe to send as a fresh fetch.
    box.append(paragraph(doc, "nimbus-related__status", "Rate limited — try again shortly."));
    box.append(actionButton(doc, "nimbus-related__action", "Try again", () => onFetch?.("fetch")));
    return;
  }
  // still-working: our timeout fired, not a failure — the gateway may still be
  // completing the fetch. The retry must re-check via resolve, never fire a
  // second outbound provider request for work that may already be done.
  box.append(
    paragraph(
      doc,
      "nimbus-related__status",
      "Still working — your gateway may not have finished. Nothing was lost.",
    ),
  );
  box.append(
    actionButton(doc, "nimbus-related__action", "Check again", () => onFetch?.("resolve")),
  );
}

/**
 * Appends the "Save a copy to Nimbus" offer whenever `offersCapture(state)`
 * says the gateway has nothing left to try. Always appended AFTER the
 * caller's own content for that state — never substituted for it — so, in
 * particular, the `unrecognised` arm's "add this site" hint stays above it: a
 * real connector still beats a scrape.
 */
export function appendCaptureOffer(
  doc: Document,
  box: HTMLElement,
  state: HeaderState,
  onCapture: (() => void) | undefined,
): void {
  if (!offersCapture(state)) {
    return;
  }
  box.append(
    actionButton(
      doc,
      "nimbus-related__action nimbus-related__capture",
      "Save a copy to Nimbus",
      () => onCapture?.(),
      { requireTrusted: true },
    ),
  );
}

/**
 * The `not-indexed` arm of {@link renderHeader}. Same reason for existing as
 * {@link appendFetchBlocked}.
 */
export function appendNotIndexed(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "not-indexed" }>,
  onFetch?: (action: "fetch" | "resolve") => void,
): void {
  box.append(paragraph(doc, "nimbus-related__status", headerStatusLine(state) ?? ""));
  // The button appears only when the miss is fetchable — otherwise there is
  // nothing to offer.
  if (state.fetchable) {
    box.append(
      actionButton(
        // A second, stable class beside the shared `nimbus-related__action` —
        // this is the one control a confirm preview's own Send/Cancel controls
        // (see `renderFetchPreview`, confirm.ts) could otherwise be confused with by
        // a selector that picks "the first button" rather than this one by
        // class. See that function's own doc comment.
        doc,
        "nimbus-related__action nimbus-related__fetch",
        `Fetch this from ${productName(state.product)}`,
        () => onFetch?.("fetch"),
      ),
    );
  }
}
