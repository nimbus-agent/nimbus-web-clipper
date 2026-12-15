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

const OWN_ID_PREFIX = "nimbus-";

/** True when the node sits inside one of the extension's own `nimbus-` hosts. */
function isNimbusNode(node: Node): boolean {
  let el: Element | null = node instanceof Element ? node : node.parentElement;
  while (el !== null) {
    if (el.id.startsWith(OWN_ID_PREFIX)) return true;
    el = el.parentElement;
  }
  return false;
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
