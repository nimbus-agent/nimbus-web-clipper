/** The header arms that describe a subject: an item, a candidate list, a product or a file. */

import { gatePolicy } from "../../shared/connector-health.ts";
import { paragraph } from "../../shared/dom.ts";
import { formatAge } from "../../shared/freshness.ts";
import { productCorpus, productName } from "../../shared/recognise/registry.ts";
import { safeHttpUrl } from "../../shared/safe-url.ts";
import type { ResolveCandidate } from "../../shared/types.ts";
import { actionButton } from "./elements.ts";
import { headerStatusLine } from "./header-status.ts";
import type { HeaderState } from "./state.ts";

/** `title` for a candidate; `title` + freshness for a resolved item. */
export function candidateLine(doc: Document, c: ResolveCandidate): HTMLElement {
  const href = c.url !== null ? safeHttpUrl(c.url) : null;
  if (href === null) {
    return paragraph(doc, "nimbus-related__header-item", c.title);
  }
  const wrapper = doc.createElement("p");
  wrapper.className = "nimbus-related__header-item";
  const link = doc.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = c.title;
  wrapper.append(link);
  return wrapper;
}

function chooser(
  doc: Document,
  candidates: readonly ResolveCandidate[],
  onChoose: ((c: ResolveCandidate) => void) | undefined,
): HTMLElement {
  const list = doc.createElement("ul");
  list.className = "nimbus-related__candidates";
  for (const c of candidates) {
    const li = doc.createElement("li");
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "nimbus-related__candidate";
    // textContent, never innerHTML — this string comes from the gateway.
    button.textContent = c.title;
    if (onChoose !== undefined) {
      button.addEventListener("click", () => onChoose(c));
    }
    li.append(button);
    list.append(li);
  }
  return list;
}

/**
 * The `service` arm of {@link renderHeader} — a product's own dashboard.
 *
 * `gatePolicy` decides what the connector's state permits: a healthy or `unknown`
 * connector gets no caveat, plus the scope line and — for `healthy` only, when the
 * gateway supplied one — the sync age; `unknown` never gets an age line even when
 * the gateway supplied one (see below) — it covers both an older gateway and an
 * unreadable answer, and neither is nagged.
 * `degraded`/`rate_limited`/`paused` keep the scope line (the lanes below still
 * run) and add a caveat, plus the sync age when the gateway supplied one — the
 * age is what tells the reader whether "recent items may be missing" means
 * minutes or a fortnight. The three withheld states drop the scope line
 * entirely — the lanes below do not run, so claiming Nimbus "can answer" would
 * be false — and render only the one honest sentence, with no age line even
 * when the gateway supplied one: dating a sync whose answers are being
 * withheld invites the reader to think some answer is still available.
 */
export function appendServiceHeader(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "service" }>,
): void {
  const policy = gatePolicy(state.connector.state);
  if (policy.lanes) {
    // The scope line, not the host. Stripped of the item link, the freshness
    // line and the fetch button, this header would otherwise be a bare product
    // name — and the scope is the one fact needed to read the lanes correctly:
    // `{service}` spans the whole connector, so the answer covers every indexed
    // instance, not the one in the address bar.
    box.append(
      paragraph(
        doc,
        "nimbus-related__status",
        `Nimbus can answer across all indexed ${productCorpus(state.product)}.`,
      ),
    );
  }
  if (policy.note !== null) {
    box.append(
      paragraph(
        doc,
        "nimbus-related__status",
        policy.note.replace("%s", productName(state.product)),
      ),
    );
  }
  // `unknown` never gets an age line, even when the gateway happened to include
  // `lastSuccessfulSync` on the row that produced it: `unknown` covers both an
  // older gateway AND an unrecognised eighth state that carried a real
  // timestamp, and the byte-identical-to-today guarantee that state exists for
  // must not depend on which fields the far end happened to send.
  if (
    policy.lanes &&
    state.connector.state !== "unknown" &&
    state.connector.lastSuccessfulSyncMs !== undefined
  ) {
    box.append(
      paragraph(
        doc,
        "nimbus-related__status",
        `Synced ${formatAge(state.connector.lastSuccessfulSyncMs, state.nowMs)}`,
      ),
    );
  }
}

/**
 * The `resolved` arm of {@link renderHeader}, which carries more lines than any other
 * and is the reason that function was over the cognitive-complexity gate (Sonar
 * `S3776`). Extracted verbatim; rendering is unchanged.
 */
export function appendResolvedHeader(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "resolved" }>,
): void {
  box.append(candidateLine(doc, state.item));
  box.append(
    paragraph(
      doc,
      "nimbus-related__status",
      // "Updated", NOT "Indexed". `modifiedAt` is the ITEM's last-modified time
      // as the source system reports it — for a synced PR that is GitHub's own
      // `updated_at`, which can be days old on a row written seconds ago. Saying
      // "Indexed 3 days ago" about an item just fetched is a false claim, and it
      // is the kind this header exists to avoid making.
      //
      // The mislabel survived unit tests and a manual pass because every fixture
      // used a web CLIP, whose `modified_at` IS its clip time — so "Indexed" was
      // accurate by coincidence until the first connector-sourced item appeared.
      `Updated ${formatAge(state.item.modifiedAt, state.nowMs)}`,
    ),
  );
  // Only rung 3 gets a hedge. Rungs 1 and 2 differ by query params, which carry
  // no identity on any surface the recogniser matches; rung 3 got here by
  // discarding path segments, so it may be the parent of the page, not the page.
  if (state.matchKind === "path_trimmed") {
    box.append(
      paragraph(
        doc,
        "nimbus-related__status",
        "Closest match — this page's exact URL isn't indexed.",
      ),
    );
  }
}

/**
 * The `captured` arm of {@link renderHeader}: a copy the user saved, not
 * connector data. Renders NO surface line — an unrecognised page has no
 * recognition to source one from, and that absence is part of the honesty
 * this arm exists to tell. Reuses the exact `Updated <age>` wording the
 * `resolved` arm uses, so two freshness claims in one panel can never word
 * the same fact differently.
 */
export function appendCapturedHeader(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "captured" }>,
  onRecapture: (() => void) | undefined,
): void {
  box.append(candidateLine(doc, state.item));
  box.append(
    paragraph(
      doc,
      "nimbus-related__status",
      `Updated ${formatAge(state.item.modifiedAt, state.ageNowMs)}`,
    ),
  );
  box.append(
    paragraph(
      doc,
      "nimbus-related__status",
      "This is a copy you saved, not data from a connector.",
    ),
  );
  box.append(
    actionButton(doc, "nimbus-related__recapture", "Update this copy", () => onRecapture?.(), {
      requireTrusted: true,
    }),
  );
}

/**
 * The `ambiguous` arm of {@link renderHeader}. Same reason for existing as
 * {@link appendFetchBlocked}.
 */
export function appendAmbiguousHeader(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "ambiguous" }>,
  onChoose?: (c: ResolveCandidate) => void,
): void {
  if (state.truncated) {
    // Upstream deliberately sends an EMPTY list when it would have to truncate:
    // a shortened menu implies the right answer is on it. Say so instead.
    box.append(paragraph(doc, "nimbus-related__status", headerStatusLine(state) ?? ""));
    return;
  }
  box.append(paragraph(doc, "nimbus-related__status", "Several indexed items match this page:"));
  box.append(chooser(doc, state.candidates, onChoose));
}

/**
 * The `file` arm of {@link renderHeader}: the miss sentence when there is one, and
 * nothing at all on a hit or an older gateway (see the arm's own doc comment on
 * `HeaderState`). Same reason for existing as {@link appendFetchBlocked}.
 */
export function appendFileHeader(
  doc: Document,
  box: HTMLElement,
  state: Extract<HeaderState, { kind: "file" }>,
): void {
  const banner = headerStatusLine(state);
  if (banner !== null) {
    box.append(paragraph(doc, "nimbus-related__status", banner));
  }
}
