// src/panel/scope-hint.ts
// The quiet "this section needs a separate grant" hint every scoped panel
// section shares (pre-review, incident records): one lead line, the remedy
// behind a disclosure, and a way to stop seeing it. The pasteable command
// appears only when `scopeCommand` vouches for every gateway-supplied part of
// it; otherwise the guidance names the tool and the scope without pretending to
// know the device. The class names are pre-review's (N8.1's CSS styles them).
import { scopeCommand } from "../shared/scope-command.ts";
import type { ScopeGap } from "../shared/types.ts";

function para(doc: Document, className: string, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

export function renderScopeHint(
  doc: Document,
  opts: {
    readonly lead: string;
    readonly scope: string;
    readonly gap?: ScopeGap;
    readonly onDismiss: () => void;
  },
): HTMLElement {
  const box = doc.createElement("div");
  box.className = "nimbus-prereview__refusal";
  box.append(para(doc, "nimbus-prereview__status", opts.lead));

  const details = doc.createElement("details");
  details.className = "nimbus-prereview__grant";
  const summary = doc.createElement("summary");
  summary.textContent = "How to grant it";
  details.append(summary);
  const cmd = opts.gap === undefined ? null : scopeCommand(opts.gap);
  if (cmd === null) {
    details.append(
      para(
        doc,
        "nimbus-prereview__grant-text",
        `On the gateway, run nimbus clip status to find this device, then nimbus clip scopes to add ${opts.scope} to its scopes.`,
      ),
    );
  } else {
    const p = para(doc, "nimbus-prereview__grant-text", "Run this on the gateway:");
    const code = doc.createElement("code");
    code.textContent = cmd;
    p.append(doc.createElement("br"), code);
    details.append(p);
  }

  const dismiss = doc.createElement("button");
  dismiss.type = "button";
  dismiss.className = "nimbus-prereview__dismiss";
  dismiss.textContent = "Don't show this again";
  dismiss.addEventListener("click", opts.onDismiss);

  box.append(details, dismiss);
  return box;
}
