/** The confirm steps shown in the header's place before anything leaves the browser. */

import { pdfConfirm } from "../../shared/pdf-view.ts";
import { buildFetchPreview, type ClipPreview } from "../../shared/preview.ts";
import { renderPreview } from "../../shared/preview-view.ts";
import type { FetchTarget } from "../../shared/types.ts";
import { actionButton } from "./elements.ts";

/**
 * The shared shape of EVERY confirm step below — an already-built body (a
 * `renderPreview` box, or the PDF confirm) plus Send/Cancel. Extracted because
 * {@link renderFetchPreview} and {@link renderCapturePreview} were the same
 * eleven lines around a different preview builder; this is the eleven lines,
 * once, and {@link renderPdfConfirm} is its third caller.
 *
 * Rendered into a `nimbus-related__header-state` box — the SAME class
 * `renderHeader` itself uses for its box — so every existing selector scoped
 * to `.nimbus-related__header-state` keeps finding the panel's one primary
 * action, confirm step included.
 *
 * Send and Cancel are built with `actionButton`, exactly like every other
 * panel control (`type="button"`, `textContent`, `addEventListener` — never
 * hand-rolled), and given their OWN stable classes
 * (`nimbus-related__fetch-send` / `nimbus-related__fetch-cancel`), shared by
 * EVERY caller deliberately rather than a parallel pair per caller: each
 * confirms one outbound write before it leaves the browser, and a control
 * that means "yes, send this" should not need its own selector per caller —
 * `panel-in-page.test.ts`'s `clickPreviewSend`/`clickPreviewCancel` test helpers
 * find any of them unmodified. Send acts on a trusted click only
 * (`requireTrusted`), on every caller alike. Distinct from `nimbus-related__fetch`
 * (the button that opens a fetch preview) and from the generic
 * `nimbus-related__action` — a test (or a future control) that means "the
 * Send button" must never be able to land on the Fetch button or on Cancel by
 * picking "the first button" instead. Stacked full-width via
 * `nimbus-related__fetch-actions` (own CSS in panel-in-page/styles.ts),
 * never side by side: this is a narrow right-edge overlay, the same reason
 * the candidate chooser (`nimbus-related__candidates`) stacks its own
 * buttons, and a confirm step's own controls are the last ones that should
 * end up truncated or cramped.
 */
function renderConfirmBox(
  doc: Document,
  body: Node,
  onSend: () => void,
  onCancel: () => void,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-related__header-state";
  box.append(body);
  const actions = doc.createElement("div");
  actions.className = "nimbus-related__fetch-actions";
  actions.append(
    // Send is an outbound write on every caller: a real click only.
    actionButton(doc, "nimbus-related__fetch-send", "Send", onSend, { requireTrusted: true }),
    actionButton(doc, "nimbus-related__fetch-cancel", "Cancel", onCancel),
  );
  box.append(actions);
  return box;
}

/**
 * The "about to fetch" confirm step — names the target rather than asking a
 * bare "Fetch this item?", because a targeted fetch is an I13 WRITE: the
 * gateway reaches out to a configured provider under the user's own stored
 * credential, and the user is authorising THAT, not merely answering yes/no.
 *
 * Built from `buildFetchPreview` (`shared/preview.ts`) — the same preview
 * machinery the popup's clip confirm uses, so the two previews can never
 * describe an outbound request differently from each other or from the
 * request actually sent.
 */
export function renderFetchPreview(
  doc: Document,
  target: FetchTarget,
  onSend: () => void,
  onCancel: () => void,
): HTMLElement {
  return renderConfirmBox(doc, renderPreview(doc, buildFetchPreview(target)), onSend, onCancel);
}

/**
 * The "about to save a copy" confirm step — the last-resort twin of
 * {@link renderFetchPreview} above, over `renderConfirmBox` the same way.
 *
 * `renderPreview` (shared/preview-view.ts) already renders a `ClipPreview`
 * whole — fields, excerpt, and the truncation note — so this needs no field
 * list of its own; it is the same box the popup's own clip confirm renders,
 * built from the same `buildClipPreview`.
 */
export function renderCapturePreview(
  doc: Document,
  preview: ClipPreview,
  onSend: () => void,
  onCancel: () => void,
): HTMLElement {
  return renderConfirmBox(doc, renderPreview(doc, preview), onSend, onCancel);
}

/**
 * The "Nimbus will download this PDF" confirm step — the popup's own PDF
 * confirm (`shared/pdf-view.ts`), in the same box and with the same
 * Send/Cancel as the two previews above.
 */
export function renderPdfConfirm(
  doc: Document,
  url: string,
  onSend: () => void,
  onCancel: () => void,
): HTMLElement {
  return renderConfirmBox(doc, pdfConfirm(doc, url), onSend, onCancel);
}
