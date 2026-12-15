// src/capture/settle.ts
// Lets a still-rendering page finish before a thin first read is judged: resolves
// once the body has been quiet for `quietMs`, or `maxMs` after the start. Watches
// with a MutationObserver; our own `nimbus-` UI hosts never count as page change.

export const SETTLE_QUIET_MS = 500;
export const SETTLE_MAX_MS = 3000;

export interface SettleOptions {
  quietMs: number;
  maxMs: number;
}

const OWN_HOST = '[id^="nimbus-"]';

/**
 * True when the node sits inside one of the extension's own `nimbus-` hosts.
 * Matched on the `id` attribute through `Element.prototype.closest`, never the
 * `id` / `parentElement` properties: on a `<form>` a control named `id` or
 * `parentElement` replaces them, and the page's DOM is not ours to trust.
 */
function isNimbusNode(node: Node): boolean {
  const el = node instanceof Element ? node : node.parentElement;
  return el !== null && Element.prototype.closest.call(el, OWN_HOST) !== null;
}

/** A record is ours only if its target is, or it touched nodes and all are ours. */
function isIrrelevant(record: MutationRecord): boolean {
  if (isNimbusNode(record.target)) return true;
  const touched = [...record.addedNodes, ...record.removedNodes];
  return touched.length > 0 && touched.every(isNimbusNode);
}

export function waitForSettle(doc: Document, opts: SettleOptions): Promise<void> {
  const body = doc.body;
  if (body === null) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let maxTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver((records) => {
      if (records.every(isIrrelevant)) return;
      clearTimeout(quietTimer);
      quietTimer = setTimeout(finish, opts.quietMs);
    });
    function finish(): void {
      observer.disconnect();
      clearTimeout(quietTimer);
      clearTimeout(maxTimer);
      resolve();
    }
    observer.observe(body, { childList: true, subtree: true, characterData: true });
    quietTimer = setTimeout(finish, opts.quietMs);
    maxTimer = setTimeout(finish, opts.maxMs);
  });
}
