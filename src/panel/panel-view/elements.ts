/** The panel's small shared pieces: a status line, a button, and the scope-grant guidance. */

import { scopeCommand } from "../../shared/scope-command.ts";
import type { ScopeGap } from "../../shared/types.ts";

export function renderError(doc: Document, message: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = "nimbus-related__status";
  p.textContent = message;
  return p;
}

export function line(doc: Document, className: string, text: string): HTMLElement {
  const el = doc.createElement("p");
  el.className = className;
  el.textContent = text;
  return el;
}

/**
 * Mirrors `chooser`'s button construction: type="button", textContent, addEventListener.
 *
 * `requireTrusted` makes the control act only on `event.isTrusted` — a real
 * user's click. It is set on every control that starts an outbound write
 * (Save a copy, Update this copy, a confirm's Send): on a PDF tab the viewer
 * shell inherits the PDF's origin, so a same-origin page holding it through
 * `window.open()` could `.click()` these controls, and such synthetic clicks
 * are untrusted.
 */
export function actionButton(
  doc: Document,
  className: string,
  text: string,
  onClick: (() => void) | undefined,
  opts: { readonly requireTrusted?: boolean } = {},
): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  if (onClick !== undefined) {
    const requireTrusted = opts.requireTrusted === true;
    button.addEventListener("click", (event: MouseEvent) => {
      if (requireTrusted && !event.isTrusted) {
        return;
      }
      onClick();
    });
  }
  return button;
}

/**
 * A capture status line, plus the pasteable grant command when the line
 * carries a scope gap `scopeCommand` can build one from. Never the generic
 * second line `appendScopeGuidance` adds for a missing gap: the PDF line
 * already names the missing permission.
 */
export function appendCaptureLine(
  doc: Document,
  box: HTMLElement,
  message: string,
  scopeGap: ScopeGap | undefined,
): void {
  if (scopeGap !== undefined && scopeCommand(scopeGap) !== null) {
    appendScopeGuidance(doc, box, message, scopeGap);
    return;
  }
  box.append(line(doc, "nimbus-related__status", message));
}

/**
 * Appends the two-line "can't {resolve,fetch} pages yet" + fix-it-command
 * guidance shared by the `needs-scope` and `fetch-blocked`/`needs-fetch-scope`
 * arms below. `lead` carries the one thing that differs between them (which
 * route the pairing lacks); the fallback-command logic must stay identical
 * between both callers — the null-fallback convention documented at each call
 * site — so it lives here once instead of twice in lockstep.
 */
export function appendScopeGuidance(
  doc: Document,
  box: HTMLElement,
  lead: string,
  scopeGap: ScopeGap | null,
): void {
  box.append(line(doc, "nimbus-related__status", lead));
  // Null when the 403 carried no detail, OR when the device label is not safe to
  // put in a shell command. Both fall back to guidance that names the tool
  // without pretending to know the exact invocation.
  const cmd = scopeGap === null ? null : scopeCommand(scopeGap);
  box.append(
    line(
      doc,
      "nimbus-related__status",
      cmd === null
        ? "Grant it on the gateway: run nimbus clip status to find this device, then nimbus clip scopes."
        : `Grant it on the gateway: ${cmd}`,
    ),
  );
}
