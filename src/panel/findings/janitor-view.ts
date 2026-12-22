// src/panel/findings/janitor-view.ts
// "Is this resource still used?" — whether paired teammates' Nimbus has mentioned
// a resource id lately.
//
// The wording is the point. The gateway asks ONLY paired teammates' indexes, by
// substring over title and preview — not the reader's own index, not the cloud —
// so its "idle" is a hint about mentions, never a fact about the resource. The
// verdict therefore never says "idle" or anything that reads as a go-ahead, and
// the view offers no action: no button, no link. Any cleanup stays with the user.
//
// Order matters: a teammate's touch outranks the brief's `idle` flag, so an
// inconsistent answer can never read as "nobody uses it".
//
// Gaps are NOT rendered here: `renderDoneLaneBody` (panel-view/lane.ts) appends them.
import type { JanitorFindings } from "../../shared/findings.ts";

type Touch = JanitorFindings["peersTouched"][number];

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function recency(days: number | null): string {
  if (days === null) {
    return "recently";
  }
  if (days === 0) {
    return "today";
  }
  return `${plural(days, "day", "days")} ago`;
}

function line(doc: Document, className: string, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

function renderTouch(doc: Document, touch: Touch): HTMLElement {
  const row = doc.createElement("div");
  row.className = "nimbus-findings__item";
  row.textContent = `${touch.who ?? "A paired teammate"} · ${recency(touch.lastSeenDaysAgo)}`;
  return row;
}

/**
 * @param hasGaps - Whether the answer carries gaps. With none, a brief that asked
 * nobody (every paired peer unreachable by address, which the gateway reports with
 * no gap) needs its own line; with some, the gaps rendered after say why.
 */
export function renderJanitorFindings(
  doc: Document,
  findings: JanitorFindings,
  hasGaps: boolean,
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-findings";

  if (findings.peersTouched.length > 0) {
    box.append(line(doc, "nimbus-findings__verdict", "Still in use."));
    for (const touch of findings.peersTouched) {
      box.append(renderTouch(doc, touch));
    }
    return box;
  }

  if (findings.idle) {
    const window = plural(findings.query.idleDays, "day", "days");
    const who =
      findings.peersClear === 1
        ? `The one teammate asked hasn't had it in their Nimbus in the last ${window}. `
        : `None of the ${findings.peersClear} teammates asked has it in their Nimbus in the last ${window}. `;
    box.append(line(doc, "nimbus-findings__verdict", "No teammate has mentioned it lately."));
    box.append(
      line(
        doc,
        "nimbus-findings__item-detail",
        who +
          "That's a hint, not proof — it checks paired teammates' indexes, not your own or the cloud. " +
          "Any cleanup is yours to do, from your console or with nimbus janitor; this extension never changes anything.",
      ),
    );
    return box;
  }

  box.append(line(doc, "nimbus-findings__verdict", "Can't tell."));
  // "Not every" only when some teammate DID answer: with nobody clear, the gateway's
  // own gap ("no paired peers", an offline peer) is the whole explanation.
  if (findings.proposalSuppressed && findings.peersClear > 0) {
    box.append(
      line(
        doc,
        "nimbus-findings__item-detail",
        "Not every teammate could be asked, so Nimbus won't call it unused.",
      ),
    );
  } else if (findings.peersClear === 0 && !hasGaps) {
    box.append(line(doc, "nimbus-findings__item-detail", "No teammate could be asked."));
  }
  return box;
}
