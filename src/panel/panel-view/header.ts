/** The panel header: one arm per `HeaderState`, never a silent blank. */

import { paragraph } from "../../shared/dom.ts";
import { productName } from "../../shared/recognise/registry.ts";
import type { ResolveCandidate } from "../../shared/types.ts";
import { appendCaptureLine, appendScopeGuidance } from "./elements.ts";
import {
  appendCaptureOffer,
  appendFetchBlocked,
  appendFetchRetry,
  appendNotIndexed,
} from "./header-offers.ts";
import { headerStatusLine } from "./header-status.ts";
import {
  appendAmbiguousHeader,
  appendCapturedHeader,
  appendFileHeader,
  appendResolvedHeader,
  appendServiceHeader,
  candidateLine,
} from "./header-subject.ts";
import type { HeaderState } from "./state.ts";

/**
 * The `error` arm of {@link renderHeader}. Handled whole rather than folded into
 * the shared surface line: `surface` is nullable only on this arm, and splitting
 * it would leave the shared tail unable to narrow it to a string.
 */
function appendErrorHeader(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "error" }>,
): void {
  if (state.surface !== null) {
    box.append(paragraph(doc, "nimbus-related__surface", state.surface));
  }
  appendCaptureLine(doc, box, headerStatusLine(state) ?? state.message, state.scopeGap);
}

export function renderHeader(
  doc: Document,
  state: HeaderState,
  onChoose?: (c: ResolveCandidate) => void,
  onFetch?: (action: "fetch" | "resolve") => void,
  onCapture?: () => void,
  onRecapture?: () => void,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-related__header-state";

  if (state.kind === "loading") {
    box.append(paragraph(doc, "nimbus-related__status", "Checking Nimbus…"));
    return box;
  }
  if (state.kind === "captured") {
    appendCapturedHeader(doc, box, state, onRecapture);
    return box;
  }
  if (state.kind === "unrecognised") {
    box.append(
      paragraph(doc, "nimbus-related__surface", "Not a recognised Nimbus surface"),
      paragraph(
        doc,
        "nimbus-related__status",
        "Add this site under Your sites in Options to recognise it.",
      ),
    );
    appendCaptureOffer(doc, box, state, onCapture);
    return box;
  }
  if (state.kind === "error") {
    appendErrorHeader(doc, box, state);
    return box;
  }

  box.append(paragraph(doc, "nimbus-related__surface", state.surface));

  if (state.kind === "service") {
    appendServiceHeader(doc, box, state);
    return box;
  }

  if (state.kind === "file") {
    appendFileHeader(doc, box, state);
    return box;
  }

  if (state.kind === "resolved") {
    appendResolvedHeader(doc, box, state);
    return box;
  }

  if (state.kind === "chosen") {
    box.append(candidateLine(doc, state.candidate));
    return box;
  }

  if (state.kind === "ambiguous") {
    appendAmbiguousHeader(doc, box, state, onChoose);
    return box;
  }

  if (state.kind === "needs-scope") {
    appendScopeGuidance(doc, box, headerStatusLine(state) ?? "", state.scopeGap);
    return box;
  }

  if (state.kind === "fetching") {
    box.append(
      paragraph(doc, "nimbus-related__status", `Fetching from ${productName(state.product)}…`),
    );
    return box;
  }

  if (state.kind === "fetch-blocked") {
    appendFetchBlocked(doc, box, state);
    appendCaptureOffer(doc, box, state, onCapture);
    return box;
  }

  if (state.kind === "fetch-retry") {
    appendFetchRetry(doc, box, state, onFetch);
    return box;
  }

  // Exhaustiveness: every other arm returns above, and `appendNotIndexed` takes
  // only `not-indexed`. A new `HeaderState` arm without a branch above fails to
  // compile on this call instead of falling through to "Not indexed.".
  appendNotIndexed(doc, box, state, onFetch);
  appendCaptureOffer(doc, box, state, onCapture);
  return box;
}
